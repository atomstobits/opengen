import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  alibabaCredentials,
  isPublicHttpsAssetUrl,
  referenceTypeIssue,
  referenceUrls,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { providerJson, providerObject, submitProviderJson } from './provider-http.js';
import {
  createPublicPinnedFetch,
  PublicTargetRejectedError,
  type PublicResolver,
} from './public-network.js';

const COSYVOICE_MODELS = new Set(['cosyvoice-v3-flash', 'cosyvoice-v3-plus']);
const QWEN_TTS_MODEL = 'qwen3-tts-flash';
const SUPPORTED_REGIONS = new Set(['ap-southeast-1', 'cn-beijing']);
const ALIBABA_OSS_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.oss-[a-z0-9-]+\.aliyuncs\.com$/i;
const DEFAULT_VOICE_ENROLLMENT_DEADLINE_MS = 45_000;
const DEFAULT_VOICE_ENROLLMENT_POLL_MS = 1_000;
const VOICE_ENROLLMENT_PREFIX = 'ogtmp';

function normalizeAlibabaAudioUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (
    parsed.protocol === 'http:' &&
    !parsed.username &&
    !parsed.password &&
    (!parsed.port || parsed.port === '80') &&
    ALIBABA_OSS_HOST.test(parsed.hostname)
  ) {
    parsed.protocol = 'https:';
    parsed.port = '';
    const upgraded = parsed.toString();
    return isPublicHttpsAssetUrl(upgraded) ? upgraded : null;
  }
  return isPublicHttpsAssetUrl(raw) ? raw : null;
}

export function isAlibabaTtsModel(upstreamModelId: string): boolean {
  return COSYVOICE_MODELS.has(upstreamModelId) || upstreamModelId === QWEN_TTS_MODEL;
}

function fieldsFor(upstreamModelId: string): readonly (keyof GenerationArguments)[] {
  return upstreamModelId === QWEN_TTS_MODEL
    ? ['prompt', 'voice']
    : ['prompt', 'outputFormat', 'voice', 'speed', 'seed', 'references'];
}

function defaultSleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

async function callVoiceEnrollment(
  request: typeof fetch,
  endpoint: string,
  apiKey: string,
  input: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await request(`${endpoint}/services/audio/tts/customization`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'voice-enrollment', input }),
      signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
    });
  } catch (error) {
    if (error instanceof PublicTargetRejectedError) throw new SubmissionRejected(error.message);
    throw new SubmissionRejected(
      'Alibaba Model Studio voice enrollment request failed before speech synthesis.',
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new SubmissionRejected(
      `Alibaba Model Studio voice enrollment failed (HTTP ${response.status}) before speech synthesis.`,
    );
  }
  let body: Record<string, unknown>;
  try {
    body = await providerJson(response);
  } catch {
    throw new SubmissionRejected(
      'Alibaba Model Studio voice enrollment returned an unreadable response before speech synthesis.',
    );
  }
  if (typeof body.code === 'string' && body.code.length > 0) {
    throw new SubmissionRejected(
      'Alibaba Model Studio rejected voice enrollment before speech synthesis.',
    );
  }
  return body;
}

export interface AlibabaTtsAdapterOptions {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  resolve?: PublicResolver;
  voiceEnrollmentDeadlineMs?: number;
  voiceEnrollmentPollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function createAlibabaTtsAdapter(options: AlibabaTtsAdapterOptions = {}): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? createPublicPinnedFetch({ resolve: options.resolve });
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const enrollmentDeadlineMs =
    options.voiceEnrollmentDeadlineMs ?? DEFAULT_VOICE_ENROLLMENT_DEADLINE_MS;
  const enrollmentPollMs =
    options.voiceEnrollmentPollIntervalMs ?? DEFAULT_VOICE_ENROLLMENT_POLL_MS;

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (
      deployment.providerId !== 'alibaba' ||
      !SUPPORTED_REGIONS.has(deployment.endpointRegion) ||
      !isAlibabaTtsModel(route.upstreamModelId)
    )
      return 'Unsupported Alibaba Model Studio TTS deployment or model.';
    if (input.operation !== 'text-to-speech')
      return 'Alibaba Model Studio TTS routes support text-to-speech only.';
    const issue = adapterInputIssue(context, fieldsFor(route.upstreamModelId));
    if (issue) return issue;
    const args = input.input;
    if (!args.prompt || args.prompt.trim().length === 0)
      return 'Alibaba Model Studio TTS requires non-empty text.';

    if (route.upstreamModelId === QWEN_TTS_MODEL) {
      if (args.prompt.length > 600)
        return 'Qwen3-TTS Flash accepts at most 600 characters per request.';
      return null;
    }

    if (args.prompt.length > 10_000)
      return 'CosyVoice v3 accepts at most 10,000 characters per request.';
    if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
      return 'CosyVoice v3 supports MP3 or WAV output.';
    if (
      args.speed !== undefined &&
      (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
    )
      return 'CosyVoice v3 speed must be between 0.5 and 2.0.';
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 65_535)
    )
      return 'CosyVoice v3 seed must be an integer between 0 and 65535.';
    const refIssue = referenceTypeIssue(input, ['audio']);
    if (refIssue) return refIssue;
    const audioRefs = referenceUrls(input, 'audio');
    if (audioRefs.length > 1)
      return 'CosyVoice v3 supports at most 1 reference audio clip for voice cloning.';
    if (audioRefs.length > 0 && args.voice !== undefined)
      return 'CosyVoice v3 cannot combine a voice preset/ID with reference audio voice cloning.';
    if (audioRefs.some((url) => !isPublicHttpsAssetUrl(url)))
      return 'References must use public HTTPS URLs without embedded credentials.';
    return null;
  }

  return {
    id: 'alibaba',
    supportedOperations: ['text-to-speech'],
    inputFields: (context) => fieldsFor(context.route.upstreamModelId),
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'alibaba' &&
      deployment.providerId === 'alibaba' &&
      SUPPORTED_REGIONS.has(deployment.endpointRegion) &&
      isAlibabaTtsModel(route.upstreamModelId) &&
      alibabaCredentials(deployment, env) !== null,
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw new SubmissionRejected(issue);
      const creds = alibabaCredentials(context.deployment, env);
      if (!creds)
        throw new SubmissionRejected(
          `Configure Alibaba Cloud credentials and workspace endpoint for ${context.deployment.endpointRegion}.`,
        );

      const { route, input } = context;
      const args = input.input;
      const isQwen = route.upstreamModelId === QWEN_TTS_MODEL;
      const audioRefs = isQwen ? [] : referenceUrls(input, 'audio');
      const format = isQwen ? 'wav' : (args.outputFormat ?? 'mp3');
      const mediaType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
      const url = isQwen
        ? `${creds.endpoint}/services/aigc/multimodal-generation/generation`
        : `${creds.endpoint}/services/audio/tts/SpeechSynthesizer`;

      let enrolledVoiceId: string | null = null;
      const enrollmentDeadlineAt = audioRefs.length === 1 ? now() + enrollmentDeadlineMs : 0;
      if (audioRefs.length === 1) {
        const created = await callVoiceEnrollment(
          request,
          creds.endpoint,
          creds.apiKey,
          {
            action: 'create_voice',
            target_model: route.upstreamModelId,
            prefix: VOICE_ENROLLMENT_PREFIX,
            audio: audioRefs[0],
          },
          Math.min(30_000, enrollmentDeadlineMs),
        );
        const voiceId = providerObject(created.output).voice_id;
        if (typeof voiceId !== 'string' || !voiceId.trim()) {
          throw new SubmissionRejected(
            'Alibaba Model Studio voice enrollment did not return a voice_id before speech synthesis.',
          );
        }
        enrolledVoiceId = voiceId.trim();
      }

      try {
        if (enrolledVoiceId) {
          while (true) {
            const remaining = enrollmentDeadlineAt - now();
            if (remaining <= 0) {
              throw new SubmissionRejected(
                'Alibaba Model Studio voice enrollment timed out before speech synthesis.',
              );
            }
            const queried = await callVoiceEnrollment(
              request,
              creds.endpoint,
              creds.apiKey,
              { action: 'query_voice', voice_id: enrolledVoiceId },
              Math.min(15_000, remaining),
            );
            const status = providerObject(queried.output).status;
            if (status === 'OK') break;
            if (status !== 'DEPLOYING') {
              throw new SubmissionRejected(
                'Alibaba Model Studio rejected the reference audio during voice enrollment.',
              );
            }
            const sleepMs = Math.min(enrollmentPollMs, Math.max(0, enrollmentDeadlineAt - now()));
            if (sleepMs <= 0) {
              throw new SubmissionRejected(
                'Alibaba Model Studio voice enrollment timed out before speech synthesis.',
              );
            }
            await sleep(sleepMs);
          }
        }

        const payload = isQwen
          ? {
              model: QWEN_TTS_MODEL,
              input: {
                text: args.prompt,
                voice: args.voice ?? 'Cherry',
              },
            }
          : {
              model: route.upstreamModelId,
              input: {
                text: args.prompt,
                voice: enrolledVoiceId ?? args.voice ?? 'longanyang',
                format,
                sample_rate: 24_000,
                ...(args.speed !== undefined ? { rate: args.speed } : {}),
                ...(args.seed !== undefined ? { seed: args.seed } : {}),
              },
            };

        const body = await submitProviderJson(
          request,
          'Alibaba Model Studio',
          url,
          { Authorization: `Bearer ${creds.apiKey}` },
          payload,
          { timeoutMs: 90_000 },
        );

        if (typeof body.code === 'string' && body.code.length > 0) {
          return {
            immediateResult: {
              status: 'failed',
              failureCategory: 'unknown',
              error:
                'Alibaba Model Studio TTS generation failed. Billing requires provider reconciliation.',
              billedCostMicros: null,
            },
          };
        }

        const output = providerObject(body.output);
        const audio = providerObject(output.audio);
        const rawAudioUrl =
          typeof audio.url === 'string'
            ? audio.url
            : typeof output.audio_url === 'string'
              ? output.audio_url
              : null;
        const audioUrl = rawAudioUrl ? normalizeAlibabaAudioUrl(rawAudioUrl) : null;
        if (!audioUrl) {
          throw new SubmissionUnknown(
            'Alibaba Model Studio did not return a usable HTTPS audio URL. Billing requires reconciliation.',
          );
        }

        const usage = providerObject(body.usage);
        const reportedChars = usage.characters;
        const rate = route.rates.find((r) => r.unit === 'character-1k');
        const hasValidUsage =
          typeof reportedChars === 'number' &&
          Number.isSafeInteger(reportedChars) &&
          reportedChars > 0 &&
          rate !== undefined;
        const computedMicros = hasValidUsage
          ? (BigInt(reportedChars) * BigInt(rate.usdMicros) + 999n) / 1000n
          : null;
        const billedCostMicros =
          computedMicros !== null && computedMicros <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(computedMicros)
            : null;
        const requestId =
          typeof body.request_id === 'string' && /^[^\s\u0000-\u001f]{1,180}$/.test(body.request_id)
            ? body.request_id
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
                  reference: `alibaba-tts:${requestId ?? context.costEvidenceScope.attemptId}`,
                  basis: 'qualified-actual-usage' as const,
                  complete: true,
                  currency: 'USD' as const,
                  tariffId: route.id,
                  tariffVersion: 'catalog-character-1k',
                  qualifiedAccountReference: context.costEvidenceScope.credentialIdentity,
                  lines: [
                    {
                      quantity: reportedChars,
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
      } finally {
        if (enrolledVoiceId) {
          // Best-effort cleanup of the ephemeral voice so the 1,000-voice account quota is never leaked.
          await callVoiceEnrollment(
            request,
            creds.endpoint,
            creds.apiKey,
            { action: 'delete_voice', voice_id: enrolledVoiceId },
            10_000,
          ).catch(() => {});
        }
      }
    },
    async poll() {
      throw new Error(
        'Alibaba Model Studio TTS returns a synchronous result, not a pollable task.',
      );
    },
  };
}
