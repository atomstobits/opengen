import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  isPublicHttpsAssetUrl,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { MINIMAX_SYSTEM_VOICES } from './minimax-system-voices.js';
import { providerObject, submitProviderJson } from './provider-http.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  hasNonEmptyStringField,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';

const MINIMAX_TTS_MODELS = new Set(['speech-02-hd', 'speech-2.8-hd', 'speech-2.8-turbo']);

export function isMiniMaxTtsModel(upstreamModelId: string): boolean {
  return MINIMAX_TTS_MODELS.has(upstreamModelId);
}

const ttsFields: readonly (keyof GenerationArguments)[] = [
  'prompt',
  'outputFormat',
  'voice',
  'speed',
];

export function createMiniMaxTtsAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (deployment.providerId !== 'minimax' || !isMiniMaxTtsModel(route.upstreamModelId))
      return 'Unsupported MiniMax TTS deployment or model.';
    if (input.operation !== 'text-to-speech')
      return 'MiniMax T2A routes support text-to-speech only.';
    const issue = adapterInputIssue(context, ttsFields);
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0)
      return 'MiniMax TTS requires non-empty text.';
    if (args.prompt.length >= 10_000)
      return 'MiniMax TTS takes up to 9,999 characters per request.';
    if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
      return 'MiniMax TTS supports MP3 or WAV output.';
    if (
      args.speed !== undefined &&
      (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
    )
      return 'MiniMax TTS speed must be between 0.5 and 2.0.';
    if (
      args.voice !== undefined &&
      (input.billing ?? 'managed') !== 'byok' &&
      !MINIMAX_SYSTEM_VOICES.has(args.voice)
    )
      return 'Managed MiniMax TTS accepts documented MiniMax system voice IDs only; custom cloned or designed voices carry separate first-use fees and require billing: "byok".';
    return null;
  }

  return {
    id: 'minimax',
    supportedOperations: ['text-to-speech'],
    inputFields: () => ttsFields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'minimax' &&
      deployment.providerId === 'minimax' &&
      isMiniMaxTtsModel(route.upstreamModelId) &&
      Boolean(env.MINIMAX_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      if (!env.MINIMAX_API_KEY) throw credentialsRejected('Configure MINIMAX_API_KEY for MiniMax.');

      const { route, input } = context;
      const args = input.input;
      const format = args.outputFormat ?? 'mp3';
      const mediaType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';

      const body = await submitProviderJson(
        request,
        'MiniMax',
        'https://api.minimax.io/v1/t2a_v2',
        { Authorization: `Bearer ${env.MINIMAX_API_KEY}` },
        {
          model: route.upstreamModelId,
          text: args.prompt,
          stream: false,
          output_format: 'url',
          voice_setting: {
            voice_id: args.voice ?? 'English_expressive_narrator',
            speed: args.speed ?? 1,
            vol: 1,
            pitch: 0,
          },
          audio_setting: {
            sample_rate: 32_000,
            format,
            channel: 1,
            ...(format === 'mp3' ? { bitrate: 128_000 } : {}),
          },
        },
        {
          timeoutMs: 90_000,
          providerKind: 'minimax',
          renewSubmissionLease: context.renewSubmissionLease,
          leaseMs: context.submissionLeaseMs,
        },
      );

      const baseResp = providerObject(body.base_resp);
      if (typeof baseResp.status_code === 'number' && baseResp.status_code !== 0) {
        const classified = classifyProviderErrorBody(
          { base_resp: baseResp },
          { provider: 'minimax' },
        );
        const hasAudio = hasNonEmptyStringField(body.data, 'audio');
        const hasUsage = hasNonZeroUsage(body.extra_info, [
          'usage_characters',
          'usage_voice_count',
        ]);
        const confirmedZeroBill =
          classified.failureCategory !== 'unknown' && !hasAudio && !hasUsage;
        return {
          immediateResult: {
            status: 'failed',
            failureCategory: classified.failureCategory,
            structuredError: classified.structuredError,
            error: classified.error,
            billedCostMicros: confirmedZeroBill ? 0 : null,
            ...(confirmedZeroBill ? { verifiedZeroBill: true } : {}),
          },
        };
      }

      const data = providerObject(body.data);
      const audioUrl = data.audio;
      if (typeof audioUrl !== 'string' || !isPublicHttpsAssetUrl(audioUrl)) {
        throw new SubmissionUnknown(
          'MiniMax TTS did not return a usable HTTPS audio URL. Billing requires reconciliation.',
        );
      }

      const extraInfo = providerObject(body.extra_info);
      const usageChars = extraInfo.usage_characters;
      const usageVoiceCount = extraInfo.usage_voice_count;
      const hasVoiceFee =
        usageVoiceCount !== undefined &&
        usageVoiceCount !== null &&
        (typeof usageVoiceCount !== 'number' ||
          !Number.isSafeInteger(usageVoiceCount) ||
          usageVoiceCount !== 0);
      const rate = route.rates.find((r) => r.unit === 'character-1k');
      const hasValidUsage =
        !hasVoiceFee &&
        typeof usageChars === 'number' &&
        Number.isSafeInteger(usageChars) &&
        usageChars > 0 &&
        rate !== undefined;
      const computedMicros = hasValidUsage
        ? (BigInt(usageChars) * BigInt(rate.usdMicros) + 999n) / 1000n
        : null;
      const billedCostMicros =
        computedMicros !== null && computedMicros <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(computedMicros)
          : null;
      const traceId =
        typeof body.trace_id === 'string' && /^[^\s\u0000-\u001f]{1,180}$/.test(body.trace_id)
          ? body.trace_id
          : null;
      const costEvidence =
        context.costEvidenceScope && billedCostMicros !== null && hasValidUsage
          ? {
              workspaceId: context.costEvidenceScope.workspaceId,
              jobId: context.costEvidenceScope.jobId,
              routeId: context.costEvidenceScope.routeId,
              credentialIdentity: context.costEvidenceScope.credentialIdentity,
              evidence: {
                attemptId: context.costEvidenceScope.attemptId,
                providerId: context.costEvidenceScope.providerId,
                deploymentId: context.costEvidenceScope.deploymentId,
                upstreamReference: context.costEvidenceScope.upstreamReference,
                reference: `minimax-tts:${traceId ?? context.costEvidenceScope.attemptId}`,
                basis: 'qualified-actual-usage',
                complete: true,
                currency: 'USD',
                tariffId: route.id,
                tariffVersion: 'catalog-character-1k',
                qualifiedAccountReference: context.costEvidenceScope.credentialIdentity,
                lines: [
                  {
                    quantity: usageChars,
                    unitRateMicros: rate.usdMicros,
                    ratePerUnits: 1000,
                  },
                ],
              },
            }
          : undefined;

      return {
        immediateResult: {
          status: 'succeeded',
          billedCostMicros,
          ...(costEvidence ? { costEvidence } : {}),
          outputs: [{ url: audioUrl, mediaType, fidelity: 'unverified' }],
        },
      };
    },
    async poll() {
      throw new Error('MiniMax T2A v2 returns a synchronous result, not a pollable task.');
    },
  };
}
