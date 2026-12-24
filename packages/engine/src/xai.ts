import type { GenerationArguments, Operation } from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  frameUrl,
  sourceVideoUrl,
  numericDuration,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
  type ProviderResult,
} from './adapters.js';
import {
  pollProviderJsonWithResponse,
  providerObject,
  ProviderPollHttpError,
  submitProviderBytes,
  submitProviderJson,
} from './provider-http.js';
import { persistInlineOutput, type CaptureProviderOutputs } from './adapter-output.js';
import type { StoreProviderOutput } from './openai.js';
import { detectedMediaType } from './output.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';

const imageModel = 'grok-imagine-image-2.0';
const ttsModel = 'grok-tts';
const ttsFields: (keyof GenerationArguments)[] = ['prompt', 'outputFormat', 'voice', 'speed'];
const videoModels = new Set([
  'grok-imagine-video-1.5',
  'grok-imagine-video-1.5-lite',
  'grok-imagine-video',
]);
const videoRatios = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '5:2']);
const imageRatios = new Set([
  ...videoRatios,
  '2:1',
  '1:2',
  '19.5:9',
  '9:19.5',
  '20:9',
  '9:20',
  'auto',
]);
const isImage = (operation: Operation) =>
  operation === 'text-to-image' || operation === 'image-edit';

/** Provider-reported charge: 10^10 ticks/USD, so 10^4 ticks/micro-USD. */
function observedCostMicros(body: Record<string, unknown>): number | null {
  const ticks = providerObject(body.usage).cost_in_usd_ticks;
  if (typeof ticks !== 'number' || !Number.isSafeInteger(ticks) || ticks < 0) return null;
  // Keep integer precision and conservatively round any sub-micro charge upward.
  return Number((BigInt(ticks) + 9_999n) / 10_000n);
}

/** Image and video jobs both use the provider's documented asynchronous request IDs. */
export function createXaiAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderOutput;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] =>
    context.input.operation === 'text-to-speech' || context.route.upstreamModelId === ttsModel
      ? ttsFields
      : isImage(context.input.operation)
        ? ['prompt', 'resolution', 'aspectRatio', 'references', 'quality', 'count']
        : context.input.operation === 'video-edit' || context.input.operation === 'video-extend'
          ? [
              'prompt',
              'sourceVideo',
              ...(context.input.operation === 'video-extend' ? (['duration'] as const) : []),
              'aspectRatio',
              'audio',
              'count',
              'outputFormat',
            ]
          : [
              'prompt',
              'resolution',
              'duration',
              'aspectRatio',
              'references',
              'firstFrame',
              'audio',
              'count',
              'outputFormat',
            ];
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (deployment.providerId !== 'xai') return 'Unsupported xAI deployment.';
    const args = input.input;
    if (input.operation === 'text-to-speech' || route.upstreamModelId === ttsModel) {
      if (route.upstreamModelId !== ttsModel) return 'Unsupported xAI text-to-speech model.';
      if (input.operation !== 'text-to-speech') return 'xAI Grok TTS supports text-to-speech only.';
      const ttsIssue = adapterInputIssue(context, ttsFields);
      if (ttsIssue) return ttsIssue;
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'xAI Grok TTS requires non-empty text.';
      if (args.prompt.length > 60_000)
        return 'xAI Grok TTS accepts at most 60,000 characters per request.';
      if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
        return 'xAI Grok TTS supports MP3 or WAV output.';
      if (
        args.speed !== undefined &&
        (!Number.isFinite(args.speed) || args.speed < 0.7 || args.speed > 1.5)
      )
        return 'xAI Grok TTS speed must be between 0.7 and 1.5.';
      return null;
    }
    if (
      (input.operation === 'video-edit' || input.operation === 'video-extend') &&
      args.resolution !== undefined
    )
      return 'xAI video edit/extend inherits source dimensions up to 720p; do not request a resolution override.';
    const issue = adapterInputIssue(context, fields(context)) ?? referenceTypeIssue(input);
    if (issue) return issue;
    if (args.count !== undefined && args.count !== 1)
      return 'This xAI adapter returns one output per job.';
    const references = referenceUrls(input);
    if (references.some((url) => !isPublicHttpsAssetUrl(url)))
      return 'xAI reference assets must use public HTTPS URLs without embedded credentials.';
    if (isImage(input.operation)) {
      if (route.upstreamModelId !== imageModel) return 'Unsupported xAI image model.';
      if (!['1K', '2K'].includes((input.input.resolution ?? '').toUpperCase()))
        return 'xAI images support 1K and 2K resolution. No 1.5K substitution is made.';
      if (args.quality !== undefined && !['auto', 'low', 'medium'].includes(args.quality))
        return 'Unsupported xAI image quality.';
      if (
        input.input.aspectRatio &&
        input.input.aspectRatio !== 'source' &&
        !imageRatios.has(input.input.aspectRatio)
      )
        return 'Unsupported xAI image aspect ratio.';
      if (
        input.operation === 'text-to-image' &&
        (references.length || args.aspectRatio === 'source')
      )
        return 'Text-to-image does not accept reference images.';
      if (input.operation === 'image-edit' && references.length !== 1)
        return 'This xAI image-edit adapter requires exactly one reference image.';
      return null;
    }
    if (!videoModels.has(route.upstreamModelId))
      return 'This adapter supports Grok Imagine Video, 1.5, and 1.5 Lite only.';
    if (input.operation === 'video-edit' || input.operation === 'video-extend') {
      if (route.upstreamModelId !== 'grok-imagine-video')
        return 'Video editing/extension requires Grok Imagine Video.';
      if (!args.sourceVideo) return 'xAI video edit/extend requires sourceVideo.';
      if (!(args.prompt ?? '').trim()) return 'xAI video edit/extend requires a prompt.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'xAI video output is MP4.';
      if (args.audio === false) return 'xAI video edit/extend does not expose an audio-off toggle.';
      if (args.aspectRatio && args.aspectRatio !== 'source')
        return 'xAI video edit/extend inherits source aspect ratio; omit aspectRatio or use source.';
      if (input.operation === 'video-extend' && args.duration !== undefined) {
        const d = numericDuration(input);
        if (!Number.isInteger(d) || d < 2 || d > 10)
          return 'xAI video extension duration must be an integer from 2 through 10 seconds.';
      }
      return null;
    }
    if (route.upstreamModelId === 'grok-imagine-video')
      return 'Grok Imagine Video route supports video-edit and video-extend only; use 1.5 or 1.5 Lite for generation.';
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return 'Video editing/extension requires source-derived sizing and is not executed by this adapter.';
    if (!['480p', '720p', '1080p'].includes((input.input.resolution ?? '').toLowerCase()))
      return 'Unsupported xAI video resolution.';
    if (
      !Number.isInteger(numericDuration(input)) ||
      numericDuration(input) < 1 ||
      numericDuration(input) > 15
    )
      return 'xAI video duration must be an integer from 1 through 15 seconds.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      return 'xAI video output is MP4.';
    if (
      input.input.aspectRatio &&
      input.input.aspectRatio !== 'source' &&
      !videoRatios.has(input.input.aspectRatio)
    )
      return 'Unsupported xAI video aspect ratio.';
    if (input.operation !== 'image-to-video' && args.firstFrame)
      return 'firstFrame belongs to image-to-video.';
    if (input.operation !== 'image-to-video' && args.aspectRatio === 'source')
      return 'Source ratio requires a first frame.';
    if (input.operation === 'text-to-video' && references.length)
      return 'Text-to-video does not accept reference images.';
    if (input.operation === 'image-to-video') {
      if (!args.firstFrame || references.length)
        return 'Image-to-video requires exactly one first-frame image.';
      if (input.input.aspectRatio && input.input.aspectRatio !== 'source')
        return 'xAI image-to-video inherits the reference aspect ratio; omit aspectRatio rather than silently ignoring it.';
    }
    if (input.operation === 'reference-to-video') {
      if (route.upstreamModelId !== 'grok-imagine-video-1.5')
        return 'Reference-to-video requires Grok Imagine Video 1.5.';
      if (references.length < 1 || references.length > 14)
        return 'Reference-to-video requires 1–14 reference images.';
      if ((input.input.resolution ?? '').toLowerCase() === '1080p')
        return 'xAI reference-to-video supports up to 720p; no resolution downgrade is made.';
    }
    return null;
  }
  function auth() {
    if (!env.XAI_API_KEY) throw credentialsRejected('Configure XAI_API_KEY for xAI.');
    return { Authorization: `Bearer ${env.XAI_API_KEY}` };
  }
  return {
    id: 'xai',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-speech',
    ],
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'xai' &&
      deployment.providerId === 'xai' &&
      Boolean(env.XAI_API_KEY) &&
      (route.upstreamModelId === ttsModel
        ? Boolean(options.captureOutputs || options.storeOutput)
        : route.upstreamModelId === imageModel || videoModels.has(route.upstreamModelId)),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const { input, route } = context;
      const args = input.input;
      if (input.operation === 'text-to-speech') {
        if (!(options.captureOutputs || options.storeOutput))
          throw configurationRejected('Configure a private output store for xAI text-to-speech.');
        const format = args.outputFormat ?? 'mp3';
        const expectedMediaType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
        const bytes = await submitProviderBytes(
          request,
          'xAI',
          'https://api.x.ai/v1/tts',
          auth(),
          {
            text: args.prompt,
            voice_id: args.voice ?? 'eve',
            language: 'auto',
            output_format: {
              codec: format,
              sample_rate: 24_000,
              ...(format === 'mp3' ? { bit_rate: 128_000 } : {}),
            },
            ...(args.speed !== undefined ? { speed: args.speed } : {}),
          },
          {
            timeoutMs: 90_000,
            maxBytes: 48_000_000,
            renewSubmissionLease: context.renewSubmissionLease,
            leaseMs: context.submissionLeaseMs,
          },
        );
        if (bytes.byteLength === 0 || detectedMediaType(bytes) !== expectedMediaType) {
          throw new SubmissionUnknown('Generated audio did not match the requested format.');
        }
        return {
          immediateResult: await persistInlineOutput(
            options,
            context,
            bytes,
            expectedMediaType,
            null,
          ),
        };
      }
      const references = referenceUrls(input);
      const image = isImage(input.operation);
      if (input.operation === 'video-edit' || input.operation === 'video-extend') {
        const videoEndpoint =
          input.operation === 'video-edit' ? 'videos/edits' : 'videos/extensions';
        const body = await submitProviderJson(
          request,
          'xAI',
          `https://api.x.ai/v1/${videoEndpoint}`,
          auth(),
          {
            model: route.upstreamModelId,
            prompt: args.prompt,
            video: { url: sourceVideoUrl(input) },
            ...(input.operation === 'video-extend' && args.duration !== undefined
              ? { duration: args.duration }
              : {}),
          },
        );
        if (typeof body.request_id !== 'string' || !body.request_id) throw new SubmissionUnknown();
        return { upstreamId: body.request_id };
      }
      const endpoint = image
        ? input.operation === 'image-edit'
          ? 'images/edits'
          : 'images/generations'
        : 'videos/generations';
      const body = await submitProviderJson(
        request,
        'xAI',
        `https://api.x.ai/v1/${endpoint}`,
        auth(),
        {
          model: route.upstreamModelId,
          prompt: input.input.prompt,
          resolution: (input.input.resolution ?? '').toLowerCase(),
          // xAI keeps the shape of the image in an edit, and asks not to set a ratio for one.
          ...(args.aspectRatio && args.aspectRatio !== 'source' && input.operation !== 'image-edit'
            ? { aspect_ratio: args.aspectRatio }
            : {}),
          ...(image
            ? {
                n: 1,
                deferred: true,
                response_format: 'url',
                // Pin documented current defaults rather than change billing with provider auto changes.
                quality: args.quality ?? (input.operation === 'image-edit' ? 'medium' : 'low'),
              }
            : { duration: input.input.duration, generate_audio: args.audio ?? true }),
          ...(input.operation === 'image-edit'
            ? { image: { url: references[0], type: 'image_url' } }
            : input.operation === 'image-to-video'
              ? { image: { url: frameUrl(input, 'first') } }
              : input.operation === 'reference-to-video'
                ? { reference_images: references.map((url) => ({ url })) }
                : {}),
        },
      );
      if (typeof body.request_id !== 'string' || !body.request_id) throw new SubmissionUnknown();
      return { upstreamId: body.request_id };
    },
    async poll(context) {
      if (context.input.operation === 'text-to-speech') {
        throw new Error('xAI text-to-speech returns a synchronous result, not a pollable task.');
      }
      const image = isImage(context.input.operation);
      const response = await pollProviderJsonWithResponse(
        request,
        `https://api.x.ai/v1/${image ? 'images' : 'videos'}/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      const settleCostForBody = (payload: Record<string, unknown>, succeeded: boolean) => {
        const rawSeconds = providerObject(payload.usage).output_seconds;
        const observedQuantity =
          typeof rawSeconds === 'number' && Number.isFinite(rawSeconds) && rawSeconds > 0
            ? rawSeconds
            : null;
        const cost = customerTariffFloorMicros(
          context.route,
          context.input,
          observedCostMicros(payload),
          { succeeded, observedQuantity },
        );
        return {
          billedCostMicros: cost.billedCostMicros,
          ...(cost.supplierCostMicros !== null && cost.supplierCostMicros !== cost.billedCostMicros
            ? { supplierCostMicros: cost.supplierCostMicros }
            : {}),
        };
      };
      if (!response.ok) {
        if (response.status === 410) {
          return {
            status: 'unknown',
            error: 'xAI request expired; billing requires reconciliation.',
          };
        }
        if (response.status === 404) {
          const startedMs = context.attemptStartedAt ? Date.parse(context.attemptStartedAt) : NaN;
          const elapsedMs = Number.isFinite(startedMs) ? Math.max(0, Date.now() - startedMs) : 0;
          const errObj = providerObject(response.body.error);
          const detailText = [
            typeof response.body.error === 'string' ? response.body.error : '',
            errObj.message,
            errObj.code,
            response.body.message,
            response.body.detail,
          ]
            .filter((value): value is string => typeof value === 'string')
            .join(' ');
          if (elapsedMs >= 5 * 60_000 && /(?:not\s*found|expired)/i.test(detailText)) {
            return {
              status: 'unknown',
              error: 'xAI request expired; billing requires reconciliation.',
            };
          }
        }
        if (
          (response.status === 400 || response.status === 422) &&
          response.body.status === 'failed'
        ) {
          const classified = classifyProviderErrorBody(response.body, {
            httpStatus: response.status,
          });
          const settled = settleCostForBody(response.body, false);
          return {
            status: 'failed',
            failureCategory: classified.failureCategory,
            structuredError: classified.structuredError,
            error: classified.error,
            ...settled,
            ...(settled.billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
          };
        }
        throw new ProviderPollHttpError('xAI', response.status, response.body, {
          retryAfterMs: response.retryAfterMs,
        });
      }
      const body = response.body;
      if (body.status === 'pending')
        return {
          status: 'running',
          progress: providerProgress({ providerPhase: null }),
        };
      if (body.status === 'expired')
        return {
          status: 'unknown',
          error: 'xAI request expired; billing requires reconciliation.',
        };
      const settleCost = (succeeded: boolean) => settleCostForBody(body, succeeded);
      if (body.status === 'failed') {
        const classified = classifyProviderErrorBody(body);
        const settled = settleCost(false);
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          ...settled,
          ...(settled.billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
        };
      }
      if (body.status !== 'done') throw new Error('Unrecognized xAI generation status.');
      const asset = image
        ? Array.isArray(body.data) && body.data.length === 1
          ? providerObject(body.data[0])
          : {}
        : providerObject(body.video);
      if (asset.respect_moderation === false || body.respect_moderation === false) {
        const structuredError = providerFailureError('policy', 'output_moderated');
        const settled = settleCost(false);
        return {
          status: 'failed',
          failureCategory: 'policy',
          structuredError,
          error: structuredError.message,
          ...settled,
          ...(settled.billedCostMicros === 0 ? { verifiedZeroBill: true } : {}),
        };
      }
      if (typeof asset.url !== 'string' || !isPublicHttpsAssetUrl(asset.url)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      const result: ProviderResult = {
        status: 'succeeded',
        ...settleCost(true),
        outputs: [
          {
            url: asset.url,
            mediaType: image
              ? ['image/png', 'image/jpeg', 'image/webp'].includes(String(asset.mime_type))
                ? String(asset.mime_type)
                : 'image/jpeg'
              : 'video/mp4',
            fidelity: 'unverified',
          },
        ],
      };
      return result;
    },
  };
}
