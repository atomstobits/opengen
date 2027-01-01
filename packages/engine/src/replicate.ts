import {
  resolveRouteUpstreamModelId,
  routeUpstreamModelIds,
  type GenerationArguments,
} from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  frameUrl,
  numericDuration,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import type { StoreProviderOutput } from './openai.js';
import { outputLimitBytes, readPublicAsset } from './output.js';
import {
  pollProviderJson,
  providerJson,
  providerObject,
  submitProviderJson,
} from './provider-http.js';
import { captureProviderResult, type CaptureProviderOutputs } from './adapter-output.js';
import {
  providerExecutionTimings,
  providerFailureError,
  providerProgress,
} from './execution-telemetry.js';
import {
  isReplicateExtendedModel,
  replicateExtendedFields,
  replicateExtendedInput,
  replicateExtendedOutputSpec,
} from './replicate-models.js';
import {
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';

const videoModel = 'bytedance/seedance-2.5';
const imageModel = 'bytedance/seedream-5-pro';
const nanoBanana3Model = 'google/nano-banana-3';
const qwenTtsModel = 'qwen/qwen3-tts';
const minimaxTtsModels = new Set(['minimax/speech-2.8-hd', 'minimax/speech-2.8-turbo']);
const qwenTtsSpeakers = new Set([
  'Aiden',
  'Dylan',
  'Eric',
  'Ono_anna',
  'Ryan',
  'Serena',
  'Sohee',
  'Uncle_fu',
  'Vivian',
]);
const ratios = new Set(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9']);
const nanoBanana3Ratios = new Set([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]);

function nanoBanana3OutputFormat(args: GenerationArguments): 'jpeg' | 'png' {
  if (args.outputFormat === 'jpeg' || args.outputFormat === 'png') return args.outputFormat;
  return args.background === 'transparent' ? 'png' : 'jpeg';
}

/** Exact public model schemas, never an arbitrary Replicate model/input proxy. */
export function createReplicateAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    storeOutput?: StoreProviderOutput;
    captureOutputs?: CaptureProviderOutputs;
    readAsset?: typeof readPublicAsset;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const readAsset = options.readAsset ?? readPublicAsset;
  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] => {
    const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
    if (isReplicateExtendedModel(upstream)) return replicateExtendedFields(context);
    if (upstream === videoModel)
      return [
        'prompt',
        'resolution',
        'duration',
        'aspectRatio',
        'firstFrame',
        'lastFrame',
        'references',
        'audio',
        'outputFormat',
        'watermark',
        'seed',
        'count',
      ];
    if (upstream === nanoBanana3Model)
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'references',
        'outputFormat',
        'thinkingLevel',
        'background',
        'count',
      ];
    if (upstream === qwenTtsModel) return ['prompt', 'voice', 'systemPrompt', 'references'];
    if (minimaxTtsModels.has(upstream)) return ['prompt', 'outputFormat', 'voice', 'speed'];
    return ['prompt', 'resolution', 'aspectRatio', 'references', 'outputFormat', 'count'];
  };
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { route, deployment, input } = context;
    if (deployment.id !== 'replicate-undisclosed') return 'Unsupported Replicate deployment.';
    const upstream = resolveRouteUpstreamModelId(route, input.operation);
    const extended = replicateExtendedInput(context);
    if (extended) return 'error' in extended ? extended.error : null;
    const args = input.input;
    const issue =
      adapterInputIssue(context, fields(context)) ??
      referenceTypeIssue(
        input,
        upstream === videoModel
          ? ['image', 'video', 'audio']
          : upstream === qwenTtsModel
            ? ['audio']
            : ['image'],
      );
    if (issue) return issue;
    const references = referenceUrls(input);
    const audioReferences = referenceUrls(input, 'audio');
    if (args.count !== undefined && args.count !== 1)
      return 'This Replicate adapter returns one output per job.';
    if ([...references, ...audioReferences].some((url) => !isPublicHttpsAssetUrl(url)))
      return 'References must use public HTTPS URLs without embedded credentials.';
    if (upstream === videoModel) {
      if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
        return 'This Replicate Seedance adapter supports generation only.';
      if (!['480p', '720p'].includes((input.input.resolution ?? '').toLowerCase()))
        return 'Replicate Seedance 2.5 supports 480p and720p only.';
      if (
        args.duration !== 'auto' &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 4 ||
          numericDuration(input) > 30)
      )
        return 'Seedance 2.5 duration must be4–30 seconds.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
        return 'Seedance returns MP4 video.';
      if (
        input.operation === 'text-to-video' &&
        (args.references?.length || args.firstFrame || args.lastFrame)
      )
        return 'Text-to-video does not accept references.';
      if (input.operation === 'image-to-video') {
        if (!args.firstFrame || args.references?.length)
          return 'Image-to-video requires a first frame and optional last frame.';
        if (input.input.aspectRatio && input.input.aspectRatio !== 'source')
          return 'This first-frame route inherits the image ratio; omit aspectRatio or choose adaptive.';
      }
      if (
        input.operation === 'reference-to-video' &&
        (!args.references?.length || args.firstFrame || args.lastFrame)
      )
        return 'Reference-to-video supports1–30 reference images.';
      if ((args.prompt ?? '').length > 2000)
        return 'Replicate Seedance prompt exceeds 2,000 characters; it will not be truncated.';
      for (const [type, max] of [
        ['image', 30],
        ['video', 10],
        ['audio', 10],
      ] as const)
        if (referenceUrls(input, type).length > max)
          return `Replicate supports at most ${max} ${type} references.`;
      if (
        referenceUrls(input, 'audio').length &&
        !referenceUrls(input, 'image').length &&
        !referenceUrls(input, 'video').length
      )
        return 'Replicate audio references require an image or video reference.';
      if (args.aspectRatio === 'source' && !args.firstFrame)
        return 'Source ratio requires firstFrame.';
      if (
        input.input.aspectRatio &&
        input.input.aspectRatio !== 'source' &&
        input.input.aspectRatio !== 'auto' &&
        !ratios.has(input.input.aspectRatio)
      )
        return 'Unsupported Seedance aspect ratio.';
    } else if (upstream === imageModel) {
      if (!['text-to-image', 'image-edit'].includes(input.operation))
        return 'This Replicate Seedream adapter supports text images and image edits only.';
      if (!['1K', '2K'].includes((input.input.resolution ?? '').toUpperCase()))
        return 'Standard Seedream supports1K/2K. 1.5K is reserved for layer decomposition.';
      if (args.outputFormat !== undefined && args.outputFormat !== 'png')
        return 'This Seedream adapter requests PNG output.';
      if ((input.input.prompt ?? '').length > 4000)
        return 'Replicate Seedream prompts must not exceed4,000 characters.';
      if (input.operation === 'text-to-image' && references.length)
        return 'Text-to-image does not accept reference images.';
      if (input.operation === 'image-edit' && (references.length < 1 || references.length > 10))
        return 'Seedream edits require1–10 reference images.';
      if (
        input.input.aspectRatio &&
        ![...ratios, '3:2', '2:3', 'source'].includes(input.input.aspectRatio)
      )
        return 'Unsupported Seedream aspect ratio.';
      if (input.operation === 'text-to-image' && input.input.aspectRatio === 'source')
        return 'No input image is available for aspect-ratio matching.';
    } else if (upstream === nanoBanana3Model) {
      if (!['text-to-image', 'image-edit'].includes(input.operation))
        return 'This Replicate Nano Banana 3 adapter supports text-to-image and image editing only.';
      if (!['1K', '2K', '4K', '8K'].includes((args.resolution ?? '1K').toUpperCase()))
        return 'Replicate Nano Banana 3 supports 1K, 2K, 4K, and 8K resolution.';
      if (args.outputFormat !== undefined && !['png', 'jpeg'].includes(args.outputFormat))
        return 'Replicate Nano Banana 3 supports PNG and JPEG output only.';
      if (args.outputFormat === 'png' && args.background !== 'transparent')
        return 'Replicate Nano Banana 3 currently delivers JPEG bytes for non-transparent PNG requests; use outputFormat "jpeg" or route opaque PNG through Google, fal, or Pika.';
      if (args.thinkingLevel !== undefined && !['minimal', 'high'].includes(args.thinkingLevel))
        return 'Replicate Nano Banana 3 supports minimal or high thinkingLevel only.';
      if (args.background !== undefined && !['auto', 'transparent'].includes(args.background))
        return 'Replicate Nano Banana 3 supports auto or transparent background only.';
      if (args.background === 'transparent' && args.outputFormat === 'jpeg')
        return 'Replicate Nano Banana 3 transparent background requires PNG output.';
      if ((args.prompt ?? '').length > 50_000)
        return 'Replicate Nano Banana 3 prompts must not exceed 50,000 characters.';
      if (input.operation === 'text-to-image' && references.length)
        return 'Text-to-image does not accept reference images.';
      if (input.operation === 'image-edit' && (references.length < 1 || references.length > 14))
        return 'Replicate Nano Banana 3 edits require 1–14 reference images.';
      if (input.operation === 'text-to-image' && args.aspectRatio === 'source')
        return 'No input image is available for aspect-ratio matching.';
      if (
        args.aspectRatio &&
        !(input.operation === 'image-edit' && args.aspectRatio === 'source') &&
        !nanoBanana3Ratios.has(args.aspectRatio)
      )
        return 'Unsupported Replicate Nano Banana 3 aspect ratio.';
    } else if (upstream === qwenTtsModel) {
      if (!['text-to-speech', 'voice-cloning', 'voice-design'].includes(input.operation))
        return 'Unsupported Qwen3-TTS operation.';
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'Replicate Qwen3-TTS requires non-empty text.';
      if (args.prompt.length > 10_000)
        return 'Replicate Qwen3-TTS accepts at most 10,000 characters.';
      if (audioReferences.length > 1)
        return 'Replicate Qwen3-TTS supports at most 1 reference audio clip for voice cloning.';
      if (audioReferences.length > 0 && args.voice !== undefined)
        return 'Replicate Qwen3-TTS cannot combine a voice preset with reference audio voice cloning.';
      if (args.voice !== undefined && !qwenTtsSpeakers.has(args.voice))
        return 'Replicate Qwen3-TTS voice must be one of Aiden, Dylan, Eric, Ono_anna, Ryan, Serena, Sohee, Uncle_fu, or Vivian.';
    } else if (minimaxTtsModels.has(upstream)) {
      if (input.operation !== 'text-to-speech')
        return 'Replicate MiniMax Speech supports text-to-speech only.';
      if (!args.prompt || args.prompt.trim().length === 0)
        return 'Replicate MiniMax Speech requires non-empty text.';
      if (args.prompt.length > 10_000)
        return 'Replicate MiniMax Speech accepts at most 10,000 characters.';
      if (args.outputFormat !== undefined && !['mp3', 'wav'].includes(args.outputFormat))
        return 'Replicate MiniMax Speech supports MP3 or WAV output.';
      if (
        args.speed !== undefined &&
        (!Number.isFinite(args.speed) || args.speed < 0.5 || args.speed > 2)
      )
        return 'Replicate MiniMax Speech speed must be between 0.5 and 2.0.';
    } else return 'Unsupported Replicate model.';
    return null;
  }
  function auth() {
    if (!env.REPLICATE_API_TOKEN)
      throw credentialsRejected('Configure REPLICATE_API_TOKEN for Replicate.');
    if (!(options.captureOutputs || options.storeOutput))
      throw configurationRejected('Configure private output storage for Replicate.');
    return { Authorization: `Bearer ${env.REPLICATE_API_TOKEN}` };
  }
  const isAuditedPublicModel = (upstream: string): boolean =>
    [videoModel, imageModel, nanoBanana3Model, qwenTtsModel].includes(upstream) ||
    minimaxTtsModels.has(upstream) ||
    isReplicateExtendedModel(upstream);
  return {
    id: 'replicate',
    supportedOperations: [
      'text-to-image',
      'image-edit',
      'background-remove',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-speech',
      'voice-cloning',
      'voice-design',
      'text-to-3d',
      'image-to-3d',
    ],
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'replicate' &&
      deployment.id === 'replicate-undisclosed' &&
      routeUpstreamModelIds(route).some(isAuditedPublicModel) &&
      Boolean(env.REPLICATE_API_TOKEN && (options.captureOutputs || options.storeOutput)),
    // Replicate's official catalog models report supports_cancelation: false, warn that canceled
    // runs may still be billed, and expose no per-prediction billing API — so cancelling a running
    // managed job would discard output while stranding the reserved credit hold.
    supportsRunningCancel: (_route, _deployment, billing = 'managed') => billing === 'byok',
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const { input, route } = context;
      const upstream = resolveRouteUpstreamModelId(route, input.operation);
      const extended = replicateExtendedInput(context);
      if (extended && 'body' in extended) {
        const body = await submitProviderJson(
          request,
          'Replicate',
          `https://api.replicate.com/v1/models/${upstream}/predictions`,
          auth(),
          { input: extended.body },
        );
        if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
        return { upstreamId: body.id };
      }
      const references = referenceUrls(input);
      const args = input.input;
      const video = upstream === videoModel;
      const isNanoBanana3 = upstream === nanoBanana3Model;
      const isQwenTts = upstream === qwenTtsModel;
      const isMiniMaxTts = minimaxTtsModels.has(upstream);
      const body = await submitProviderJson(
        request,
        'Replicate',
        `https://api.replicate.com/v1/models/${upstream}/predictions`,
        auth(),
        {
          input: isQwenTts
            ? input.operation === 'voice-design'
              ? {
                  mode: 'voice_design',
                  text: args.prompt,
                  voice_description: args.systemPrompt,
                  language: 'auto',
                }
              : referenceUrls(input, 'audio').length === 1
                ? {
                    mode: 'voice_clone',
                    text: args.prompt,
                    reference_audio: referenceUrls(input, 'audio')[0],
                    language: 'auto',
                    ...(args.systemPrompt !== undefined
                      ? { style_instruction: args.systemPrompt }
                      : {}),
                  }
                : {
                    mode: 'custom_voice',
                    text: args.prompt,
                    speaker: args.voice ?? 'Serena',
                    language: 'auto',
                    ...(args.systemPrompt !== undefined
                      ? { style_instruction: args.systemPrompt }
                      : {}),
                  }
            : isMiniMaxTts
              ? {
                  text: args.prompt,
                  voice_id: args.voice ?? 'English_Wiselady',
                  audio_format: args.outputFormat ?? 'mp3',
                  speed: args.speed ?? 1,
                }
              : video
                ? {
                    prompt: input.input.prompt,
                    resolution: (input.input.resolution ?? '').toLowerCase(),
                    duration: input.input.duration === 'auto' ? -1 : input.input.duration,
                    // "adaptive" is required for frames, and for a prompt that edits or extends a clip.
                    aspect_ratio:
                      input.operation === 'image-to-video' || args.aspectRatio === 'auto'
                        ? 'adaptive'
                        : (args.aspectRatio ??
                          (referenceUrls(input, 'video').length ? 'adaptive' : '16:9')),
                    generate_audio: args.audio ?? true,
                    output_format: 'mp4',
                    watermark: args.watermark ?? false,
                    ...(args.seed === undefined ? {} : { seed: args.seed }),
                    ...(input.operation === 'image-to-video'
                      ? {
                          image: frameUrl(input, 'first'),
                          ...(args.lastFrame ? { last_frame_image: frameUrl(input, 'last') } : {}),
                        }
                      : input.operation === 'reference-to-video'
                        ? {
                            reference_images: references,
                            reference_videos: referenceUrls(input, 'video'),
                            reference_audios: referenceUrls(input, 'audio'),
                          }
                        : {}),
                  }
                : isNanoBanana3
                  ? {
                      prompt: args.prompt,
                      resolution: (args.resolution ?? '1K').toUpperCase(),
                      aspect_ratio:
                        args.aspectRatio === 'source'
                          ? 'match_input_image'
                          : (args.aspectRatio ??
                            (input.operation === 'image-edit' ? 'match_input_image' : '1:1')),
                      output_format: nanoBanana3OutputFormat(args) === 'jpeg' ? 'jpg' : 'png',
                      thinking_level: args.thinkingLevel ?? 'high',
                      transparent_background: args.background === 'transparent',
                      ...(input.operation === 'image-edit' ? { image_input: references } : {}),
                    }
                  : {
                      prompt: input.input.prompt,
                      size: (input.input.resolution ?? '').toUpperCase(),
                      aspect_ratio:
                        args.aspectRatio === 'source'
                          ? 'match_input_image'
                          : (args.aspectRatio ??
                            (input.operation === 'image-edit' ? 'match_input_image' : '1:1')),
                      output_format: 'png',
                      layer_decomposition: false,
                      ...(input.operation === 'image-edit' ? { image_input: references } : {}),
                    },
        },
      );
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return { upstreamId: body.id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'Replicate',
        `https://api.replicate.com/v1/predictions/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (body.status === 'starting' || body.status === 'processing')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: body.status === 'starting' ? 'queued' : 'processing',
          }),
        };
      const upstream = resolveRouteUpstreamModelId(context.route, context.input.operation);
      const metrics = providerObject(body.metrics);
      const timings = providerExecutionTimings(metrics.predict_time);
      const metricsMalformed =
        body.metrics !== undefined &&
        body.metrics !== null &&
        (typeof body.metrics !== 'object' || Array.isArray(body.metrics));
      const hasOutput =
        body.output !== undefined &&
        body.output !== null &&
        (!Array.isArray(body.output) || body.output.length > 0);
      const dataRemovedOrMalformed =
        body.data_removed !== undefined &&
        body.data_removed !== null &&
        body.data_removed !== false;
      const hasDeployment = body.deployment !== undefined && body.deployment !== null;
      const modelMismatch =
        body.model !== undefined &&
        body.model !== null &&
        (typeof body.model !== 'string' || body.model !== upstream);
      const isPreComputeZeroBill = (): boolean => {
        const predictTime = metrics.predict_time;
        const predictTimeAbsent = predictTime === undefined || predictTime === null;
        // Require explicit `started_at: null` (not omitted) when `predict_time` is absent,
        // so responses missing both timing fields stay fail-closed (`billedCostMicros: null`).
        const neverStarted = body.started_at === null;
        return (
          context.deployment.id === 'replicate-undisclosed' &&
          isAuditedPublicModel(upstream) &&
          !metricsMalformed &&
          !hasOutput &&
          !dataRemovedOrMalformed &&
          !hasDeployment &&
          !modelMismatch &&
          (predictTime === 0 || (predictTimeAbsent && neverStarted))
        );
      };
      if (body.status === 'aborted' || body.status === 'canceled') {
        const confirmedZeroBill = isPreComputeZeroBill();
        if (confirmedZeroBill) {
          const structuredError = providerFailureError('technical', 'cancelled');
          return {
            status: 'cancelled',
            structuredError,
            error:
              body.status === 'aborted'
                ? 'Replicate aborted the prediction before execution started.'
                : 'Replicate canceled the prediction before execution started.',
            billedCostMicros: 0,
            supplierCostMicros: 0,
            verifiedZeroBill: true,
            ...(timings ? { timings } : {}),
          };
        }
        return {
          status: 'cancelled',
          error:
            body.status === 'aborted'
              ? 'Replicate aborted the prediction without delivered media. Billing requires reconciliation.'
              : 'Replicate canceled the prediction without delivered media. Billing requires reconciliation.',
          billedCostMicros: null,
          ...(timings ? { timings } : {}),
        };
      }
      if (body.status === 'failed') {
        const classified = classifyProviderErrorBody({
          ...(body.error !== undefined ? { error: body.error } : {}),
          ...(body.detail !== undefined ? { detail: body.detail } : {}),
        });
        // Per Replicate billing docs (https://replicate.com/docs/billing#failed-and-canceled-runs,
        // audited 2027-01-01): "For all models, if a run fails, we don't charge you."
        // Private models, dedicated deployments, and composite models that call downstream models
        // are the documented exceptions; this adapter submits exclusively to audited public
        // official single-model endpoints (`POST /v1/models/<owner>/<model>/predictions`).
        // Stay fail-closed (`billedCostMicros: null`) when the error is unclassified, any output
        // is present, output was scrubbed (`data_removed` is not false/null/omitted), `metrics`
        // is malformed, `deployment` is present, or echoed `model` does not match `upstream`.
        const confirmedZeroBill =
          context.deployment.id === 'replicate-undisclosed' &&
          isAuditedPublicModel(upstream) &&
          classified.failureCategory !== 'unknown' &&
          !metricsMalformed &&
          !hasOutput &&
          !dataRemovedOrMalformed &&
          !hasDeployment &&
          !modelMismatch;
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: confirmedZeroBill ? 0 : null,
          ...(confirmedZeroBill ? { supplierCostMicros: 0, verifiedZeroBill: true } : {}),
          ...(timings ? { timings } : {}),
        };
      }
      const extSpec = replicateExtendedOutputSpec(upstream, context.input.input);
      const video = upstream === videoModel;
      const isNanoBanana3 = upstream === nanoBanana3Model;
      const isQwenTts = upstream === qwenTtsModel;
      const isMiniMaxTts = minimaxTtsModels.has(upstream);
      const isTts = isQwenTts || isMiniMaxTts;
      const expectArray = extSpec ? extSpec.isArray : !(video || isNanoBanana3 || isTts);
      const expectedCount = extSpec ? extSpec.count : 1;
      const urls = expectArray
        ? Array.isArray(body.output)
          ? body.output
          : []
        : typeof body.output === 'string'
          ? [body.output]
          : [];
      if (body.status !== 'succeeded')
        throw new Error('Replicate returned an unrecognized prediction status.');
      if (
        urls.length !== expectedCount ||
        urls.some((u) => typeof u !== 'string' || !isPublicHttpsAssetUrl(u))
      ) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
          ...(timings ? { timings } : {}),
        };
      }
      for (const u of urls as string[]) {
        const target = new URL(u);
        if (
          !(
            target.hostname === 'replicate.delivery' ||
            target.hostname.endsWith('.replicate.delivery')
          ) ||
          (target.port && target.port !== '443')
        )
          throw new Error('Unrecognized Replicate output host. Credentials were not sent.');
      }
      const explicitMediaType = extSpec
        ? extSpec.mediaType
        : video
          ? 'video/mp4'
          : isQwenTts
            ? 'audio/wav'
            : isMiniMaxTts
              ? (context.input.input.outputFormat ?? 'mp3') === 'wav'
                ? 'audio/wav'
                : 'audio/mpeg'
              : isNanoBanana3 && nanoBanana3OutputFormat(context.input.input) === 'jpeg'
                ? 'image/jpeg'
                : 'image/png';
      const inferImageMediaType = (u: string) => {
        const lower = u.split('?')[0]!.toLowerCase();
        if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
        if (lower.endsWith('.webp')) return 'image/webp';
        return 'image/png';
      };
      // Persist this private host-checked descriptor before authenticated download. Recovery
      // uses the same prediction ID and attempt credential identity, never another submission.
      if (options.captureOutputs) {
        const captured = await captureProviderResult(
          options.captureOutputs,
          context,
          (urls as string[]).map((u) => ({
            kind: 'url' as const,
            url: u,
            mediaType: explicitMediaType ?? inferImageMediaType(u),
            refreshable: true,
          })),
        );
        return {
          ...captured,
          ...(timings ? { timings } : {}),
        };
      }
      const storedOutputs = [];
      for (const u of urls as string[]) {
        const asset = await readAsset(u, {
          headers: auth(),
          credentialHosts: ['.replicate.delivery'],
          maxBytes: outputLimitBytes,
        });
        const resolvedType = asset.mediaType as
          | 'image/png'
          | 'image/jpeg'
          | 'image/webp'
          | 'video/mp4'
          | 'audio/mpeg'
          | 'audio/wav'
          | 'model/gltf-binary';
        if (explicitMediaType) {
          if (resolvedType !== explicitMediaType)
            throw new Error('Replicate output did not match the requested media type.');
        } else if (!['image/png', 'image/jpeg', 'image/webp'].includes(resolvedType)) {
          throw new Error('Replicate output did not return a supported image media type.');
        }
        const stored = await options.storeOutput!({
          jobId: context.jobId,
          bytes: asset.bytes,
          mediaType: resolvedType,
        });
        storedOutputs.push({ ...stored, mediaType: resolvedType, fidelity: 'unverified' as const });
      }
      return {
        status: 'succeeded',
        billedCostMicros: null,
        outputs: storedOutputs,
        ...(timings ? { timings } : {}),
      };
    },
    async cancel(context) {
      if (!env.REPLICATE_API_TOKEN)
        throw credentialsRejected('Configure REPLICATE_API_TOKEN for Replicate.');
      const response = await request(
        `https://api.replicate.com/v1/predictions/${encodeURIComponent(context.upstreamId)}/cancel`,
        {
          method: 'POST',
          redirect: 'error',
          headers: { Authorization: `Bearer ${env.REPLICATE_API_TOKEN}` },
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (response.ok) {
        const body = providerObject(await providerJson(response).catch(() => ({})));
        if (body.status === 'succeeded' || body.status === 'failed')
          return { status: 'already_terminal', nonBillableConfirmed: false };
        if (body.status === 'canceled')
          return { status: 'confirmed_cancelled', nonBillableConfirmed: false };
        return { status: 'requested', nonBillableConfirmed: false };
      }
      if (response.status === 404 || response.status === 409 || response.status === 422) {
        await response.body?.cancel();
        return { status: 'already_terminal', nonBillableConfirmed: false };
      }
      await response.body?.cancel();
      throw new Error(`Replicate cancel request failed (HTTP ${response.status}).`);
    },
  };
}
