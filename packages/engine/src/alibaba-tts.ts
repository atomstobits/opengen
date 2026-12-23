import { randomUUID } from 'node:crypto';
import type { GenerationArguments } from '@media-router/contracts';
import {
  adapterInputIssue,
  alibabaCredentials,
  classifyAlibabaTaskFailure,
  isPublicHttpsAssetUrl,
  referenceTypeIssue,
  referenceUrls,
  SubmissionLeaseLost,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
  type SubmissionRejectedOptions,
} from './adapters.js';
import { persistInlineOutput, type CaptureProviderOutputs } from './adapter-output.js';
import type { StoreProviderOutput } from './openai.js';
import { detectedMediaType } from './output.js';
import { providerJson, providerObject, submitProviderJson } from './provider-http.js';
import {
  classifyHttpRejection,
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  hasNonZeroUsage,
  preflightRejected,
  readBoundedErrorBody,
} from './failure-classification.js';
import {
  createPublicPinnedFetch,
  PublicTargetRejectedError,
  type PublicResolver,
} from './public-network.js';
import {
  createPublicPinnedWebSocket,
  WebSocketHandshakeError,
  type PublicWebSocketConnection,
  type PublicWebSocketConnector,
} from './public-websocket.js';

const COSYVOICE_MODELS = new Set(['cosyvoice-v3-flash', 'cosyvoice-v3-plus']);
const QWEN_TTS_MODEL = 'qwen3-tts-flash';
const SUPPORTED_REGIONS = new Set(['ap-southeast-1', 'cn-beijing']);
const ALIBABA_OSS_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.oss-[a-z0-9-]+\.aliyuncs\.com$/i;
const DEFAULT_VOICE_ENROLLMENT_DEADLINE_MS = 45_000;
const DEFAULT_VOICE_ENROLLMENT_POLL_MS = 1_000;
const VOICE_ENROLLMENT_PREFIX = 'ogtmp';
const MAX_WS_AUDIO_BYTES = 32_000_000;
const SAFE_REQUEST_REF = /^[^\s\u0000-\u001f]{1,180}$/;

/**
 * Alibaba Model Studio only exposes CosyVoice over the non-real-time HTTP endpoint in Beijing
 * (`cn-beijing`). Singapore (`ap-southeast-1`) serves CosyVoice v3 over the WebSocket inference
 * endpoint (`wss://{host}/api-ws/v1/inference`).
 */
function usesCosyVoiceWebSocket(upstreamModelId: string, endpointRegion: string): boolean {
  return COSYVOICE_MODELS.has(upstreamModelId) && endpointRegion === 'ap-southeast-1';
}

export function alibabaCosyVoiceWebSocketUrl(endpoint: string): string {
  const url = new URL(endpoint);
  url.protocol = 'wss:';
  const trimmedPath = url.pathname.replace(/\/+$/, '');
  if (trimmedPath === '' || trimmedPath === '/api/v1') {
    url.pathname = '/api-ws/v1/inference';
  } else if (trimmedPath.endsWith('/api/v1')) {
    url.pathname = `${trimmedPath.slice(0, -'/api/v1'.length)}/api-ws/v1/inference`;
  } else {
    url.pathname = `${trimmedPath}/api-ws/v1/inference`;
  }
  return url.toString();
}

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

/** Every listed name is capitalized words, so `Ono_anna` (its name on Replicate) is `Ono Anna`. */
function qwenVoice(voice: string): string {
  return voice
    .trim()
    .toLowerCase()
    .split(/[ _]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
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
    if (error instanceof PublicTargetRejectedError)
      throw new SubmissionRejected(error.message, {
        failureCategory: 'invalid',
        verifiedZeroBill: true,
      });
    throw new SubmissionRejected(
      'Alibaba Model Studio voice enrollment request failed before speech synthesis.',
      {
        failureCategory: 'technical',
        providerCode: 'asset_ingestion_failed',
        verifiedZeroBill: true,
      },
    );
  }
  if (!response.ok) {
    const errorBody = await readBoundedErrorBody(response);
    const classified = classifyProviderErrorBody(errorBody, { httpStatus: response.status });
    throw new SubmissionRejected(
      `Alibaba Model Studio voice enrollment failed (HTTP ${response.status}) before speech synthesis.`,
      {
        failureCategory:
          classified.failureCategory === 'unknown'
            ? response.status >= 500
              ? 'technical'
              : 'invalid'
            : classified.failureCategory,
        providerCode: classified.providerCode ?? 'asset_ingestion_failed',
        ...(classified.field ? { field: classified.field } : {}),
        verifiedZeroBill: true,
      },
    );
  }
  let body: Record<string, unknown>;
  try {
    body = await providerJson(response);
  } catch {
    throw new SubmissionRejected(
      'Alibaba Model Studio voice enrollment returned an unreadable response before speech synthesis.',
      {
        failureCategory: 'technical',
        providerCode: 'asset_ingestion_failed',
        verifiedZeroBill: true,
      },
    );
  }
  if (typeof body.code === 'string' && body.code.length > 0) {
    const classified = classifyProviderErrorBody(body);
    throw new SubmissionRejected(
      'Alibaba Model Studio rejected voice enrollment before speech synthesis.',
      {
        failureCategory:
          classified.failureCategory === 'unknown' ? 'invalid' : classified.failureCategory,
        providerCode: classified.providerCode ?? 'asset_ingestion_failed',
        ...(classified.field ? { field: classified.field } : {}),
        verifiedZeroBill: true,
      },
    );
  }
  return body;
}

async function deleteEnrolledVoice(
  request: typeof fetch,
  endpoint: string,
  apiKey: string,
  voiceId: string,
): Promise<boolean> {
  let response: Response;
  try {
    response = await request(`${endpoint}/services/audio/tts/customization`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'voice-enrollment',
        input: { action: 'delete_voice', voice_id: voiceId },
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return false;
  }
  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    return true;
  }
  let body: Record<string, unknown>;
  try {
    body = await providerJson(response);
  } catch {
    return false;
  }
  const code = typeof body.code === 'string' ? body.code : '';
  if (!response.ok) {
    return /not.?found/i.test(code);
  }
  if (code.length > 0) {
    return /not.?found/i.test(code);
  }
  return true;
}

export interface AlibabaTtsAdapterOptions {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  connectWebSocket?: PublicWebSocketConnector;
  resolve?: PublicResolver;
  storeOutput?: StoreProviderOutput;
  captureOutputs?: CaptureProviderOutputs;
  voiceEnrollmentDeadlineMs?: number;
  voiceEnrollmentPollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function createAlibabaTtsAdapter(options: AlibabaTtsAdapterOptions = {}): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? createPublicPinnedFetch({ resolve: options.resolve });
  const connectWebSocket =
    options.connectWebSocket ?? createPublicPinnedWebSocket({ resolve: options.resolve });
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
    if (
      input.operation !== 'text-to-speech' &&
      !(input.operation === 'voice-cloning' && COSYVOICE_MODELS.has(route.upstreamModelId))
    )
      return 'Unsupported Alibaba speech operation.';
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
    supportedOperations: ['text-to-speech', 'voice-cloning'],
    inputFields: (context) => fieldsFor(context.route.upstreamModelId),
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'alibaba' &&
      deployment.providerId === 'alibaba' &&
      SUPPORTED_REGIONS.has(deployment.endpointRegion) &&
      isAlibabaTtsModel(route.upstreamModelId) &&
      alibabaCredentials(deployment, env) !== null &&
      (!usesCosyVoiceWebSocket(route.upstreamModelId, deployment.endpointRegion) ||
        Boolean(options.captureOutputs || options.storeOutput)),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const creds = alibabaCredentials(context.deployment, env);
      if (!creds)
        throw credentialsRejected(
          `Configure Alibaba Cloud credentials and workspace endpoint for ${context.deployment.endpointRegion}.`,
        );

      const { route, input } = context;
      const args = input.input;
      const isQwen = route.upstreamModelId === QWEN_TTS_MODEL;
      const useWebSocket = usesCosyVoiceWebSocket(
        route.upstreamModelId,
        context.deployment.endpointRegion,
      );
      if (useWebSocket && !(options.captureOutputs || options.storeOutput)) {
        throw configurationRejected(
          'Configure a private output store for Alibaba Model Studio CosyVoice Singapore synthesis.',
        );
      }
      const audioRefs = isQwen ? [] : referenceUrls(input, 'audio');
      const format = isQwen ? 'wav' : (args.outputFormat ?? 'mp3');
      const mediaType: 'audio/wav' | 'audio/mpeg' = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
      const url = isQwen
        ? `${creds.endpoint}/services/aigc/multimodal-generation/generation`
        : `${creds.endpoint}/services/audio/tts/SpeechSynthesizer`;

      let enrolledVoiceId: string | null = null;
      let persistedVoiceId = false;
      const enrollmentDeadlineAt = audioRefs.length === 1 ? now() + enrollmentDeadlineMs : 0;

      const reclaimOnReject = async (
        message: string,
        rejectionOptions: SubmissionRejectedOptions = {},
      ): Promise<never> => {
        const merged: SubmissionRejectedOptions = {
          verifiedZeroBill: true,
          ...rejectionOptions,
        };
        if (enrolledVoiceId) {
          const deleted = await deleteEnrolledVoice(
            request,
            creds.endpoint,
            creds.apiKey,
            enrolledVoiceId,
          );
          if (!deleted) {
            throw new SubmissionRejected(message, {
              ...merged,
              remainingProviderAssetIds: [enrolledVoiceId],
            });
          }
        }
        throw new SubmissionRejected(message, merged);
      };

      const reclaimOnLeaseLoss = async (
        error: SubmissionLeaseLost,
      ): Promise<SubmissionLeaseLost> => {
        if (!enrolledVoiceId || persistedVoiceId) return error;
        const deleted = await deleteEnrolledVoice(
          request,
          creds.endpoint,
          creds.apiKey,
          enrolledVoiceId,
        );
        return deleted
          ? error
          : new SubmissionLeaseLost(error.message, {
              remainingProviderAssetIds: [enrolledVoiceId],
            });
      };

      const verifyLease = async (timeoutMs: number, stageMessage: string): Promise<void> => {
        if (!context.renewSubmissionLease) return;
        try {
          await context.renewSubmissionLease({ timeoutMs: Math.max(1, timeoutMs) });
        } catch (error) {
          if (error instanceof SubmissionLeaseLost) {
            throw await reclaimOnLeaseLoss(error);
          }
          await reclaimOnReject(stageMessage, { failureCategory: 'technical' });
        }
      };

      if (audioRefs.length === 1) {
        await verifyLease(
          Math.min(10_000, enrollmentDeadlineMs),
          'Could not verify attempt lease ownership before voice enrollment.',
        );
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
            {
              failureCategory: 'technical',
              providerCode: 'asset_ingestion_failed',
              verifiedZeroBill: true,
            },
          );
        }
        enrolledVoiceId = voiceId.trim();

        if (context.recordProviderAssetIds) {
          try {
            await context.recordProviderAssetIds([enrolledVoiceId]);
            persistedVoiceId = true;
          } catch {
            await reclaimOnReject(
              'Could not persist temporary Alibaba voice enrollment reference before speech synthesis.',
              { failureCategory: 'technical' },
            );
          }
        }

        while (true) {
          const remaining = enrollmentDeadlineAt - now();
          if (remaining <= 0) {
            await reclaimOnReject(
              'Alibaba Model Studio voice enrollment timed out before speech synthesis.',
              { failureCategory: 'technical', providerCode: 'timeout' },
            );
          }
          await verifyLease(
            Math.min(10_000, remaining),
            'Could not verify attempt lease ownership during voice enrollment.',
          );
          let queried: Record<string, unknown>;
          try {
            queried = await callVoiceEnrollment(
              request,
              creds.endpoint,
              creds.apiKey,
              { action: 'query_voice', voice_id: enrolledVoiceId },
              Math.min(15_000, remaining),
            );
          } catch (error) {
            if (error instanceof SubmissionRejected) {
              await reclaimOnReject(error.message, {
                failureCategory: error.failureCategory,
                providerCode: error.providerCode,
                field: error.field,
                verifiedZeroBill: error.verifiedZeroBill,
              });
            }
            throw error;
          }
          const status = providerObject(queried.output).status;
          if (status === 'OK') break;
          if (status !== 'DEPLOYING') {
            await reclaimOnReject(
              'Alibaba Model Studio rejected the reference audio during voice enrollment.',
              {
                failureCategory: 'invalid',
                providerCode: 'asset_ingestion_failed',
                field: 'input.references',
              },
            );
          }
          const sleepMs = Math.min(enrollmentPollMs, Math.max(0, enrollmentDeadlineAt - now()));
          if (sleepMs <= 0) {
            await reclaimOnReject(
              'Alibaba Model Studio voice enrollment timed out before speech synthesis.',
              { failureCategory: 'technical', providerCode: 'timeout' },
            );
          }
          await sleep(sleepMs);
        }

        await verifyLease(
          10_000,
          'Could not verify attempt lease ownership before speech synthesis.',
        );
      }

      const buildUsageSettlement = (reportedChars: unknown, rawReference: unknown) => {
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
        const referenceId =
          typeof rawReference === 'string' && SAFE_REQUEST_REF.test(rawReference)
            ? rawReference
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
                  reference: `alibaba-tts:${referenceId ?? context.costEvidenceScope.attemptId}`,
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
        return { billedCostMicros, costEvidence };
      };

      const cleanupUnpersistedVoice = async () => {
        if (enrolledVoiceId && !persistedVoiceId) {
          await deleteEnrolledVoice(request, creds.endpoint, creds.apiKey, enrolledVoiceId);
        }
      };

      if (useWebSocket) {
        const wsUrl = alibabaCosyVoiceWebSocketUrl(creds.endpoint);
        const taskId = randomUUID();
        let ws: PublicWebSocketConnection;
        try {
          ws = await connectWebSocket(
            wsUrl,
            { Authorization: `Bearer ${creds.apiKey}` },
            { timeoutMs: 90_000, maxMessageBytes: MAX_WS_AUDIO_BYTES },
          );
        } catch (error) {
          if (error instanceof PublicTargetRejectedError) {
            throw await reclaimOnReject(error.message, {
              failureCategory: 'invalid',
              verifiedZeroBill: true,
            });
          }
          if (error instanceof WebSocketHandshakeError) {
            if (error.status >= 400 && error.status < 500 && error.status !== 408) {
              const rejected = classifyHttpRejection(
                'Alibaba Model Studio',
                error.status,
                error.body,
              );
              throw await reclaimOnReject(rejected.message, {
                failureCategory: rejected.failureCategory,
                providerCode: rejected.providerCode,
                field: rejected.field,
                verifiedZeroBill: rejected.verifiedZeroBill,
              });
            }
            const classified = classifyProviderErrorBody(error.body, {
              httpStatus: error.status,
            });
            throw await reclaimOnReject(
              `Alibaba Model Studio WebSocket handshake failed (HTTP ${error.status}) before speech synthesis.`,
              {
                failureCategory:
                  classified.failureCategory === 'unknown'
                    ? 'technical'
                    : classified.failureCategory,
                providerCode:
                  classified.providerCode ??
                  (error.status === 408
                    ? 'timeout'
                    : error.status >= 500
                      ? 'internal_error'
                      : 'service_unavailable'),
                ...(classified.field ? { field: classified.field } : {}),
                verifiedZeroBill: true,
              },
            );
          }
          const isTimeout =
            error instanceof Error &&
            (error.name === 'TimeoutError' || /timed out|timeout/i.test(error.message));
          throw await reclaimOnReject(
            'Alibaba Model Studio WebSocket connection failed before speech synthesis.',
            {
              failureCategory: 'technical',
              providerCode: isTimeout ? 'timeout' : 'service_unavailable',
              verifiedZeroBill: true,
            },
          );
        }

        const audioChunks: Buffer[] = [];
        let receivedBytes = 0;
        let reportedChars: number | null = null;
        let taskUuid: string | null = null;
        let textSent = false;
        let taskFinished = false;
        let failedEvent: {
          header: Record<string, unknown>;
          payload: Record<string, unknown>;
        } | null = null;

        try {
          ws.sendText(
            JSON.stringify({
              header: {
                action: 'run-task',
                task_id: taskId,
                streaming: 'duplex',
              },
              payload: {
                task_group: 'audio',
                task: 'tts',
                function: 'SpeechSynthesizer',
                model: route.upstreamModelId,
                parameters: {
                  text_type: 'PlainText',
                  voice: enrolledVoiceId ?? args.voice ?? 'longanyang',
                  format,
                  sample_rate: 24_000,
                  ...(args.speed !== undefined ? { rate: args.speed } : {}),
                  ...(args.seed !== undefined ? { seed: args.seed } : {}),
                },
                input: {},
              },
            }),
          );

          for await (const message of ws.messages()) {
            if (message.type === 'binary') {
              receivedBytes += message.data.byteLength;
              if (receivedBytes > MAX_WS_AUDIO_BYTES) {
                throw new SubmissionUnknown(
                  'Alibaba Model Studio audio stream exceeded the supported limit.',
                );
              }
              audioChunks.push(message.data);
              continue;
            }

            let parsed: Record<string, unknown>;
            try {
              parsed = providerObject(JSON.parse(message.data));
            } catch {
              throw new SubmissionUnknown(
                'Alibaba Model Studio returned an unreadable audio stream event. Billing requires reconciliation.',
              );
            }
            const header = providerObject(parsed.header);
            const payload = providerObject(parsed.payload);
            const eventTaskId = typeof header.task_id === 'string' ? header.task_id : null;
            if (eventTaskId !== null && eventTaskId !== taskId) {
              continue;
            }
            const event = typeof header.event === 'string' ? header.event : '';
            if (event === 'task-started') {
              if (typeof header.task_uuid === 'string' && SAFE_REQUEST_REF.test(header.task_uuid)) {
                taskUuid = header.task_uuid;
              }
              if (!textSent) {
                textSent = true;
                ws.sendText(
                  JSON.stringify({
                    header: {
                      action: 'continue-task',
                      task_id: taskId,
                      streaming: 'duplex',
                    },
                    payload: {
                      input: {
                        text: args.prompt,
                      },
                    },
                  }),
                );
                ws.sendText(
                  JSON.stringify({
                    header: {
                      action: 'finish-task',
                      task_id: taskId,
                      streaming: 'duplex',
                    },
                    payload: {
                      input: {},
                    },
                  }),
                );
              }
            } else if (event === 'result-generated') {
              const chars = providerObject(payload.usage).characters;
              if (typeof chars === 'number' && Number.isSafeInteger(chars) && chars > 0) {
                reportedChars = chars;
              }
            } else if (event === 'task-finished') {
              if (typeof header.task_uuid === 'string' && SAFE_REQUEST_REF.test(header.task_uuid)) {
                taskUuid = header.task_uuid;
              }
              const chars = providerObject(payload.usage).characters;
              if (typeof chars === 'number' && Number.isSafeInteger(chars) && chars > 0) {
                reportedChars = chars;
              }
              taskFinished = true;
              ws.close();
              break;
            } else if (event === 'task-failed') {
              failedEvent = { header, payload };
              ws.close();
              break;
            }
          }
        } catch (error) {
          ws.close();
          await cleanupUnpersistedVoice();
          if (error instanceof SubmissionUnknown) throw error;
          throw new SubmissionUnknown(
            'Alibaba Model Studio audio stream was interrupted. Billing requires reconciliation.',
          );
        } finally {
          ws.close();
        }

        if (failedEvent) {
          const { header, payload } = failedEvent;
          const failureUsage = providerObject(payload.usage);
          const errorBody: Record<string, unknown> = {
            ...(typeof header.error_code === 'string' && header.error_code.trim()
              ? { code: header.error_code.trim() }
              : {}),
            ...(typeof header.error_message === 'string' && header.error_message.trim()
              ? { message: header.error_message.trim() }
              : {}),
            ...(Object.keys(failureUsage).length > 0 ? { usage: failureUsage } : {}),
          };
          const classified = classifyProviderErrorBody(errorBody);
          const hasUsage =
            hasNonZeroUsage(failureUsage, ['characters']) ||
            (reportedChars !== null && reportedChars > 0);
          const confirmedZeroBill =
            receivedBytes === 0 && classified.failureCategory !== 'unknown' && !hasUsage;
          await cleanupUnpersistedVoice();
          return {
            ...(enrolledVoiceId && persistedVoiceId ? { providerAssetIds: [enrolledVoiceId] } : {}),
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

        if (!taskFinished || audioChunks.length === 0 || receivedBytes === 0) {
          await cleanupUnpersistedVoice();
          throw new SubmissionUnknown(
            'Alibaba Model Studio returned an incomplete audio stream. Billing requires reconciliation.',
          );
        }
        const bytes = Buffer.concat(audioChunks, receivedBytes);
        if (detectedMediaType(bytes) !== mediaType) {
          await cleanupUnpersistedVoice();
          throw new SubmissionUnknown(
            `Generated audio did not match the requested ${format.toUpperCase()} format.`,
          );
        }
        const { billedCostMicros, costEvidence } = buildUsageSettlement(
          reportedChars,
          taskUuid ?? taskId,
        );
        let persisted: Awaited<ReturnType<typeof persistInlineOutput>>;
        try {
          persisted = await persistInlineOutput(
            options,
            context,
            bytes,
            mediaType,
            billedCostMicros,
          );
        } catch (error) {
          await cleanupUnpersistedVoice();
          throw error;
        }
        await cleanupUnpersistedVoice();
        return {
          ...(enrolledVoiceId && persistedVoiceId ? { providerAssetIds: [enrolledVoiceId] } : {}),
          immediateResult: {
            ...persisted,
            ...(costEvidence ? { costEvidence } : {}),
          },
        };
      }

      const payload = isQwen
        ? {
            model: QWEN_TTS_MODEL,
            input: {
              text: args.prompt,
              voice: qwenVoice(args.voice ?? 'Cherry'),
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

      let body: Record<string, unknown>;
      try {
        body = await submitProviderJson(
          request,
          'Alibaba Model Studio',
          url,
          { Authorization: `Bearer ${creds.apiKey}` },
          payload,
          { timeoutMs: 90_000 },
        );
      } catch (error) {
        if (error instanceof SubmissionRejected) {
          await reclaimOnReject(error.message, {
            failureCategory: error.failureCategory,
            providerCode: error.providerCode,
            field: error.field,
            verifiedZeroBill: error.verifiedZeroBill,
          });
        }
        await cleanupUnpersistedVoice();
        throw error;
      }

      if (typeof body.code === 'string' && body.code.length > 0) {
        await cleanupUnpersistedVoice();
        return {
          ...(enrolledVoiceId && persistedVoiceId ? { providerAssetIds: [enrolledVoiceId] } : {}),
          immediateResult: classifyAlibabaTaskFailure(providerObject(body.output), body),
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
        await cleanupUnpersistedVoice();
        throw new SubmissionUnknown(
          'Alibaba Model Studio did not return a usable HTTPS audio URL. Billing requires reconciliation.',
        );
      }

      const usage = providerObject(body.usage);
      const { billedCostMicros, costEvidence } = buildUsageSettlement(
        usage.characters,
        body.request_id,
      );

      await cleanupUnpersistedVoice();

      return {
        ...(enrolledVoiceId && persistedVoiceId ? { providerAssetIds: [enrolledVoiceId] } : {}),
        immediateResult: {
          status: 'succeeded',
          billedCostMicros,
          ...(costEvidence ? { costEvidence } : {}),
          outputs: [{ url: audioUrl, mediaType, fidelity: 'unverified' }],
        },
      };
    },
    async cleanupAssets(context) {
      if (!context.assetIds.length) return [];
      const creds = alibabaCredentials(context.deployment, env);
      if (!creds) return [...context.assetIds];
      const failed: string[] = [];
      for (const voiceId of context.assetIds) {
        const deleted = await deleteEnrolledVoice(request, creds.endpoint, creds.apiKey, voiceId);
        if (!deleted) failed.push(voiceId);
      }
      return failed;
    },
    async poll() {
      throw new Error(
        'Alibaba Model Studio TTS returns a synchronous result, not a pollable task.',
      );
    },
  };
}
