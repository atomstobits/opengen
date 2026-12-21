import {
  resolveRouteUpstreamModelId,
  type GenerationArguments,
  type Operation,
} from '@media-router/contracts';
import { assetUrl } from '@media-router/contracts/generation';
import {
  alibabaCredentials,
  adapterInputIssue,
  assertAlibabaTaskId,
  classifyAlibabaTaskFailure,
  frameUrl,
  isPublicHttpsAssetUrl,
  numericDuration,
  referenceTypeIssue,
  referenceUrls,
  sourceVideoUrl,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { createPublicPinnedFetch, type PublicResolver } from './public-network.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import { credentialsRejected, preflightRejected } from './failure-classification.js';

const happyWanRegions = new Set(['ap-southeast-1', 'us-east-1']);
const happyWanModels = new Set(['happywan', 'happywan-prime']);
const ratios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);

export const isHappyWanModel = (model: string): boolean => happyWanModels.has(model);

function ceilMicros(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const rounded = Math.ceil(Number(value.toFixed(6)));
  return Number.isSafeInteger(rounded) ? rounded : null;
}

/** Alibaba Cloud Model Studio HappyWan & HappyWan Prime adapter across OpenGen's supported Model Studio regions. */
export function createHappyWanAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; resolve?: PublicResolver } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? createPublicPinnedFetch({ resolve: options.resolve });
  const supportedOperations: Operation[] = [
    'text-to-video',
    'image-to-video',
    'reference-to-video',
    'video-edit',
    'video-extend',
  ];
  const baseFields: (keyof GenerationArguments)[] = [
    'prompt',
    'resolution',
    'aspectRatio',
    'audio',
    'watermark',
    'count',
    'outputFormat',
  ];

  function fieldsFor(operation: Operation): (keyof GenerationArguments)[] {
    if (operation === 'image-to-video')
      return [...baseFields, 'duration', 'firstFrame', 'lastFrame'];
    if (operation === 'reference-to-video') return [...baseFields, 'duration', 'references'];
    if (operation === 'video-edit') return [...baseFields, 'sourceVideo', 'references'];
    if (operation === 'video-extend')
      return [...baseFields, 'duration', 'sourceVideo', 'references'];
    return [...baseFields, 'duration'];
  }

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { deployment, route, input } = context;
    if (
      deployment.providerId !== 'alibaba' ||
      !happyWanRegions.has(deployment.endpointRegion) ||
      deployment.id !== `alibaba-model-studio-${deployment.endpointRegion}`
    ) {
      return 'HappyWan is supported only on Singapore and Virginia Model Studio deployments.';
    }
    const upstream = resolveRouteUpstreamModelId(route, input.operation);
    if (!isHappyWanModel(upstream)) return 'Unsupported HappyWan model.';
    if (!supportedOperations.includes(input.operation))
      return 'HappyWan supports text-to-video, image-to-video, reference-to-video, video-edit, and video-extend.';
    if (input.previousJobId)
      return 'Alibaba HappyWan requires an explicit sourceVideo asset rather than previousJobId.';
    const args = input.input;
    const issue =
      adapterInputIssue(context, fieldsFor(input.operation)) ??
      referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (issue) return issue;
    if ((args.prompt ?? '').length > 25_000)
      return 'HappyWan prompt exceeds 25,000 characters; it will not be truncated.';
    if (!['480p', '720p', '1080p'].includes((args.resolution ?? '').toLowerCase()))
      return 'HappyWan supports 480p, 720p, and 1080p resolution.';
    if (args.count !== undefined && args.count !== 1) return 'HappyWan produces one video per job.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      return 'HappyWan adapter returns MP4 video.';

    if (input.operation === 'video-edit') {
      if (args.duration !== undefined)
        return 'HappyWan video-edit preserves source clip duration and does not accept an explicit duration.';
    } else if (
      args.duration !== undefined &&
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 2 ||
        numericDuration(input) > 45)
    ) {
      return 'HappyWan duration must be an integer from 2 through 45 seconds or auto.';
    }

    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    const audioRefs = referenceUrls(input, 'audio');
    if (imageRefs.length > 50) return 'HappyWan supports at most 50 reference images.';
    if (audioRefs.length > 10) return 'HappyWan supports at most 10 reference audio clips.';

    if (input.operation === 'text-to-video') {
      if (!(args.prompt ?? '').trim()) return 'HappyWan text-to-video requires a prompt.';
      if (args.firstFrame || args.lastFrame || args.sourceVideo || args.references?.length)
        return 'Text-to-video does not accept media inputs.';
      if (args.aspectRatio === 'source') return 'Source aspect ratio requires input media.';
      if (args.aspectRatio && args.aspectRatio !== 'auto' && !ratios.has(args.aspectRatio))
        return 'Unsupported HappyWan aspect ratio.';
    } else if (input.operation === 'image-to-video') {
      if (!(args.firstFrame || args.lastFrame) || args.sourceVideo || args.references?.length)
        return 'HappyWan image-to-video requires firstFrame, lastFrame, or both without references.';
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto' &&
        !ratios.has(args.aspectRatio)
      )
        return 'Unsupported HappyWan aspect ratio.';
    } else if (input.operation === 'reference-to-video') {
      if (args.firstFrame || args.lastFrame || args.sourceVideo || !args.references?.length)
        return 'HappyWan reference-to-video requires references without first/last frames.';
      if (videoRefs.length > 10) return 'HappyWan supports at most 10 reference videos.';
      if (
        args.aspectRatio &&
        args.aspectRatio !== 'source' &&
        args.aspectRatio !== 'auto' &&
        !ratios.has(args.aspectRatio)
      )
        return 'Unsupported HappyWan aspect ratio.';
    } else {
      if (!args.sourceVideo || args.firstFrame || args.lastFrame)
        return `HappyWan ${input.operation} requires sourceVideo without first/last frames.`;
      if (videoRefs.length > 9)
        return `HappyWan ${input.operation} supports at most 9 additional reference videos (10 total including sourceVideo).`;
      if (args.aspectRatio && args.aspectRatio !== 'source' && args.aspectRatio !== 'auto')
        return 'HappyWan video-edit and video-extend require adaptive/source aspect ratio.';
    }
    return null;
  }

  function auth(context: AdapterContext) {
    const credentials = alibabaCredentials(context.deployment, env);
    if (!credentials)
      throw credentialsRejected(
        `Configure credentials and workspace endpoint for Alibaba ${context.deployment.endpointRegion}.`,
      );
    return {
      base: credentials.endpoint,
      headers: { Authorization: `Bearer ${credentials.apiKey}` },
    };
  }

  return {
    id: 'alibaba',
    supportedOperations,
    inputFields: (context) => fieldsFor(context.input.operation),
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'alibaba' &&
      deployment.providerId === 'alibaba' &&
      happyWanRegions.has(deployment.endpointRegion) &&
      deployment.id === `alibaba-model-studio-${deployment.endpointRegion}` &&
      isHappyWanModel(route.upstreamModelId) &&
      alibabaCredentials(deployment, env) !== null,
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const credentials = auth(context);
      const { input, route } = context;
      const args = input.input;
      const upstream = resolveRouteUpstreamModelId(route, input.operation);
      const media: Array<{ type: string; url: string }> = [];
      if (input.operation === 'image-to-video') {
        if (args.firstFrame) media.push({ type: 'first_frame', url: frameUrl(input, 'first')! });
        if (args.lastFrame) media.push({ type: 'last_frame', url: frameUrl(input, 'last')! });
      } else if (input.operation === 'reference-to-video') {
        for (const reference of args.references ?? []) {
          media.push({
            type: `reference_${reference.type}`,
            url: assetUrl(reference.asset),
          });
        }
      } else if (input.operation === 'video-edit' || input.operation === 'video-extend') {
        media.push({ type: 'reference_video', url: sourceVideoUrl(input)! });
        for (const reference of args.references ?? []) {
          media.push({
            type: `reference_${reference.type}`,
            url: assetUrl(reference.asset),
          });
        }
      }
      const referenceTaskType =
        input.operation === 'reference-to-video'
          ? 'reference'
          : input.operation === 'video-edit'
            ? 'edit'
            : input.operation === 'video-extend'
              ? 'extend'
              : 'auto';
      const ratio =
        input.operation === 'video-edit' || input.operation === 'video-extend'
          ? 'adaptive'
          : !args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto'
            ? 'adaptive'
            : args.aspectRatio;
      const duration =
        input.operation === 'video-edit' || args.duration === undefined || args.duration === 'auto'
          ? -1
          : args.duration;
      const body = await submitProviderJson(
        request,
        'Alibaba HappyWan',
        `${credentials.base}/services/aigc/video-generation/video-synthesis`,
        { ...credentials.headers, 'X-DashScope-Async': 'enable' },
        {
          model: upstream,
          input: {
            ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
            ...(media.length ? { media } : {}),
          },
          parameters: {
            reference_task_type: referenceTaskType,
            resolution: args.resolution?.toUpperCase(),
            ratio,
            duration,
            audio: args.audio ?? true,
            ...(args.watermark === undefined ? {} : { watermark: args.watermark }),
          },
        },
      );
      return { upstreamId: assertAlibabaTaskId(body) };
    },
    async poll(context) {
      const credentials = auth(context);
      const body = await pollProviderJson(
        request,
        'Alibaba HappyWan',
        `${credentials.base}/tasks/${encodeURIComponent(context.upstreamId)}`,
        credentials.headers,
      );
      const output = providerObject(body.output);
      const state = output.task_status;
      if (state === 'PENDING' || state === 'RUNNING')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: state === 'PENDING' ? 'queued' : 'processing',
          }),
        };
      if (state === 'UNKNOWN')
        return {
          status: 'unknown',
          error: 'The provider cannot resolve this task. Keep its ID for reconciliation.',
        };
      if (state === 'FAILED') return classifyAlibabaTaskFailure(output, body);
      if (state === 'CANCELED')
        return {
          status: 'cancelled',
          error: 'Provider cancelled the task; billing requires reconciliation.',
        };
      if (state !== 'SUCCEEDED') {
        throw new Error('Alibaba HappyWan returned an unrecognized task status.');
      }
      if (typeof output.video_url !== 'string' || !isPublicHttpsAssetUrl(output.video_url)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      const usage = providerObject(body.usage);
      const requestedResolution = (context.input.input.resolution ?? '').toLowerCase();
      const usageResolution =
        typeof usage.resolution === 'string' && /^(480|720|1080)p$/i.test(usage.resolution.trim())
          ? usage.resolution.trim().toLowerCase()
          : '';
      const observedResolution =
        usage.SR === 480 || usage.SR === 720 || usage.SR === 1080
          ? `${usage.SR}p`
          : usageResolution || requestedResolution;
      const rate =
        context.route.rates.find(
          (entry) =>
            entry.resolution.toLowerCase() === observedResolution &&
            entry.unit === 'output-second' &&
            (!entry.operation || entry.operation === context.input.operation),
        ) ??
        context.route.rates.find(
          (entry) =>
            entry.resolution.toLowerCase() === observedResolution &&
            entry.unit === 'output-second' &&
            entry.operation === 'text-to-video',
        );
      const hasInputVideo = Boolean(
        context.input.input.sourceVideo ||
        (context.input.input.references ?? []).some((reference) => reference.type === 'video'),
      );
      let billedCostMicros: number | null = null;
      if (rate) {
        const inputDuration = usage.input_video_duration;
        const outputDuration = usage.output_video_duration;
        const totalDuration = usage.duration;
        if (!hasInputVideo) {
          const hasUnexpectedInputCharge =
            inputDuration !== undefined &&
            (typeof inputDuration !== 'number' ||
              !Number.isFinite(inputDuration) ||
              inputDuration !== 0);
          if (!hasUnexpectedInputCharge) {
            if (
              typeof outputDuration === 'number' &&
              Number.isFinite(outputDuration) &&
              outputDuration >= 0
            ) {
              billedCostMicros = ceilMicros(outputDuration * rate.usdMicros);
            } else if (
              outputDuration === undefined &&
              typeof totalDuration === 'number' &&
              Number.isFinite(totalDuration) &&
              totalDuration >= 0
            ) {
              billedCostMicros = ceilMicros(totalDuration * rate.usdMicros);
            }
          }
        } else if (
          typeof outputDuration === 'number' &&
          Number.isFinite(outputDuration) &&
          outputDuration >= 0 &&
          typeof inputDuration === 'number' &&
          Number.isFinite(inputDuration) &&
          inputDuration >= 0
        ) {
          const isPrime = context.route.upstreamModelId === 'happywan-prime';
          const isSingapore = context.deployment.endpointRegion === 'ap-southeast-1';
          const inputRate = isPrime
            ? isSingapore
              ? ({ '480p': 40_800, '720p': 84_000, '1080p': 168_000 }[observedResolution] ??
                Math.ceil(rate.usdMicros * 0.6))
              : ({ '480p': 38_160, '720p': 76_319, '1080p': 152_639 }[observedResolution] ??
                Math.ceil(rate.usdMicros * 0.6))
            : rate.usdMicros;
          billedCostMicros = ceilMicros(
            outputDuration * rate.usdMicros + inputDuration * inputRate,
          );
        }
      }
      return {
        status: 'succeeded',
        billedCostMicros,
        outputs: [
          {
            url: output.video_url,
            mediaType: 'video/mp4',
            fidelity: 'unverified',
          },
        ],
      };
    },
  };
}
