import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  isPublicHttpsAssetUrl,
  referenceTypeIssue,
  referenceUrls,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { providerObject, submitProviderJson } from './provider-http.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  hasNonEmptyOrMalformedArray,
  hasNonEmptyStringField,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';

const BYTEPLUS_AUDIO_MODEL = 'dola-seed-audio-1-5-261128';
const BYTEPLUS_AUDIO_ENDPOINT =
  'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations';
const MAX_AUDIO_DURATION_MS = 360_000;

export function isBytePlusAudioModel(upstreamModelId: string): boolean {
  return upstreamModelId === BYTEPLUS_AUDIO_MODEL;
}

const audioFields: readonly (keyof GenerationArguments)[] = [
  'prompt',
  'outputFormat',
  'references',
  'speed',
  'watermark',
];

function speedToSpeechRate(speed: number): number {
  return Math.max(-50, Math.min(100, Math.round((speed - 1) * 100)));
}

export function createBytePlusAudioAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (
      deployment.id !== 'byteplus-modelark-ap-southeast-1' ||
      !isBytePlusAudioModel(route.upstreamModelId)
    )
      return 'Unsupported BytePlus ModelArk audio deployment or model.';
    if (
      !['text-to-speech', 'text-to-audio', 'voice-cloning', 'image-to-audio'].includes(
        input.operation,
      )
    )
      return 'Unsupported Seed Audio operation for BytePlus.';
    const issue =
      adapterInputIssue(context, audioFields) ?? referenceTypeIssue(input, ['audio', 'image']);
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0)
      return 'BytePlus ModelArk Seed Audio 1.5 requires a non-empty prompt.';
    if (args.prompt.length > 10_000)
      return 'BytePlus ModelArk Seed Audio 1.5 accepts at most 10,000 characters.';
    if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
      return 'BytePlus ModelArk Seed Audio 1.5 supports MP3 or WAV output.';
    if (
      args.speed !== undefined &&
      (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
    )
      return 'BytePlus ModelArk Seed Audio 1.5 speed must be between 0.5 and 2.0.';
    if (args.watermark !== undefined && typeof args.watermark !== 'boolean')
      return 'BytePlus ModelArk Seed Audio 1.5 watermark must be boolean.';
    const audioRefs = referenceUrls(input, 'audio');
    const imageRefs = referenceUrls(input, 'image');
    if (audioRefs.length > 6)
      return 'BytePlus ModelArk Seed Audio 1.5 supports at most 6 reference audio clips.';
    if (imageRefs.length > 1)
      return 'BytePlus ModelArk Seed Audio 1.5 supports at most 1 reference image.';
    if (audioRefs.length > 0 && imageRefs.length > 0)
      return 'BytePlus ModelArk Seed Audio 1.5 cannot combine image references with audio references.';
    if ([...audioRefs, ...imageRefs].some((url) => !isPublicHttpsAssetUrl(url)))
      return 'References must use public HTTPS URLs without embedded credentials.';
    return null;
  }

  return {
    id: 'byteplus',
    supportedOperations: ['text-to-audio', 'text-to-speech', 'voice-cloning', 'image-to-audio'],
    inputFields: () => audioFields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'byteplus' &&
      deployment.id === 'byteplus-modelark-ap-southeast-1' &&
      isBytePlusAudioModel(route.upstreamModelId) &&
      Boolean(env.BYTEPLUS_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const apiKey = env.BYTEPLUS_API_KEY;
      if (!apiKey)
        throw credentialsRejected(
          'Configure BYTEPLUS_API_KEY for the Singapore ModelArk deployment.',
        );
      const args = context.input.input;
      const format = args.outputFormat ?? 'mp3';
      const audioRefs = referenceUrls(context.input, 'audio');
      const imageRefs = referenceUrls(context.input, 'image');

      const content: Record<string, unknown>[] = [{ type: 'text', text: args.prompt }];
      for (const url of audioRefs) {
        content.push({
          type: 'audio_url',
          audio_url: { url },
          role: 'reference_audio',
        });
      }
      if (imageRefs[0]) {
        content.push({
          type: 'image_url',
          image_url: { url: imageRefs[0] },
          role: 'reference_image',
        });
      }

      const audioConfig: Record<string, unknown> = {
        sample_rate: 44_100,
        ...(args.speed !== undefined ? { speech_rate: speedToSpeechRate(args.speed) } : {}),
      };

      const body = await submitProviderJson(
        request,
        'BytePlus ModelArk',
        BYTEPLUS_AUDIO_ENDPOINT,
        { Authorization: `Bearer ${apiKey}` },
        {
          model: BYTEPLUS_AUDIO_MODEL,
          content,
          output_format: format,
          audio_config: audioConfig,
          watermark: args.watermark ?? false,
        },
        {
          timeoutMs: 180_000,
          providerKind: 'byteplus',
          renewSubmissionLease: context.renewSubmissionLease,
          leaseMs: context.submissionLeaseMs,
        },
      );

      const error = providerObject(body.error);
      const hasErrorCode =
        (typeof error.code === 'string' && error.code.trim().length > 0) ||
        typeof error.code === 'number';
      const hasErrorMessage = typeof error.message === 'string' && error.message.trim().length > 0;
      if (hasErrorCode || hasErrorMessage) {
        const classified = classifyProviderErrorBody({ error }, { provider: 'byteplus' });
        const isAmbiguous =
          classified.providerCode === 'internal_error' ||
          classified.providerCode === 'timeout' ||
          classified.providerCode === 'provider_overloaded';
        if (!hasErrorCode && (classified.failureCategory === 'unknown' || isAmbiguous)) {
          throw new SubmissionUnknown(
            'BytePlus ModelArk submission acceptance could not be confirmed. Billing requires reconciliation.',
          );
        }
        const hasContentAudio = (container: unknown): boolean => {
          if (container === undefined || container === null) return false;
          if (typeof container !== 'object' || Array.isArray(container)) return true;
          const obj = container as Record<string, unknown>;
          return hasNonEmptyOrMalformedArray(obj.audios) || hasNonEmptyStringField(obj, 'url');
        };
        const hasAudio = Array.isArray(body.content)
          ? body.content.some((item) => hasContentAudio(item))
          : hasContentAudio(body.content);
        const hasUsage = hasNonZeroUsage(body.usage, [
          'duration_ms',
          'output_tokens',
          'total_tokens',
        ]);
        const usageObj =
          body.usage !== null && typeof body.usage === 'object' && !Array.isArray(body.usage)
            ? (body.usage as Record<string, unknown>)
            : null;
        const hasExplicitZeroUsage = usageObj !== null && usageObj.duration_ms === 0 && !hasUsage;
        const confirmedZeroBill =
          !isAmbiguous &&
          classified.failureCategory !== 'unknown' &&
          !hasAudio &&
          !hasUsage &&
          (hasErrorCode || hasExplicitZeroUsage);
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

      const contentObj = Array.isArray(body.content)
        ? providerObject(body.content[0])
        : providerObject(body.content);
      const audios = Array.isArray(contentObj.audios) ? contentObj.audios : [];
      const firstAudio = providerObject(audios[0]);
      if (typeof firstAudio.url !== 'string' || !isPublicHttpsAssetUrl(firstAudio.url)) {
        throw new SubmissionUnknown(
          'BytePlus ModelArk did not return a usable HTTPS audio URL. Billing requires reconciliation.',
        );
      }

      const usage = providerObject(body.usage);
      const durationMs = usage.duration_ms;
      const rate = context.route.rates.find((r) => r.unit === 'output-second');
      const hasValidUsage =
        typeof durationMs === 'number' &&
        Number.isSafeInteger(durationMs) &&
        durationMs > 0 &&
        durationMs <= MAX_AUDIO_DURATION_MS &&
        rate !== undefined;
      const computedMicros = hasValidUsage
        ? (BigInt(durationMs) * BigInt(rate.usdMicros) + 999n) / 1000n
        : null;
      const billedCostMicros =
        computedMicros !== null && computedMicros <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(computedMicros)
          : null;
      const requestId =
        typeof body.id === 'string' && /^[^\s\u0000-\u001f]{1,180}$/.test(body.id) ? body.id : null;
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
                reference: `byteplus-audio:${requestId ?? context.costEvidenceScope.attemptId}`,
                basis: 'qualified-actual-usage' as const,
                complete: true,
                currency: 'USD' as const,
                tariffId: context.route.id,
                tariffVersion: 'catalog-output-second',
                qualifiedAccountReference: context.costEvidenceScope.credentialIdentity,
                lines: [
                  {
                    quantity: durationMs,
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
          outputs: [
            {
              url: firstAudio.url,
              mediaType: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
              fidelity: 'unverified',
            },
          ],
        },
      };
    },
    async poll() {
      throw new Error(
        'BytePlus ModelArk audio generation returns a synchronous result, not a pollable task.',
      );
    },
  };
}
