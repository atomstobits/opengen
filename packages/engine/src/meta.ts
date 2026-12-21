import { createHash } from 'node:crypto';
import type { GenerationArguments, Operation } from '@media-router/contracts';
import {
  adapterInputIssue,
  frameUrl,
  isPublicHttpsAssetUrl,
  numericDuration,
  referenceTypeIssue,
  referenceUrls,
  sourceVideoUrl,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { captureProviderResult, type CaptureProviderOutputs } from './adapter-output.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  preflightRejected,
} from './failure-classification.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';

const META_API_BASE_URL = 'https://api.meta.ai/v1';
const META_FIRST_FRAME_PREFIX = 'Open on @Image1 as the first frame. ';
const META_RATIOS = new Set(['16:9', '9:16', '4:3', '3:4', '1:1', '21:9']);
const META_VIDEO_MODELS = new Set(['muse-video-2.0']);
const META_SUPPORTED_OPERATIONS: Operation[] = [
  'text-to-video',
  'image-to-video',
  'reference-to-video',
  'video-edit',
  'video-extend',
];

export function isMetaVideoModel(upstreamModelId: string): boolean {
  return META_VIDEO_MODELS.has(upstreamModelId);
}

function promptMentionsImage1(prompt: string): boolean {
  return /(?:^|[^A-Za-z0-9_@])@Image1(?:$|[^A-Za-z0-9_@])/.test(prompt);
}

function metaImageToVideoPrompt(prompt: string): string {
  return promptMentionsImage1(prompt) ? prompt : `${META_FIRST_FRAME_PREFIX}${prompt}`;
}

/** First-party Meta Model API asynchronous video adapter (`POST /v1/videos` -> `GET /v1/videos/{id}`). */
export function createMetaAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    captureOutputs?: CaptureProviderOutputs;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function fields(context: Omit<AdapterContext, 'jobId'>): readonly (keyof GenerationArguments)[] {
    const operation = context.input.operation;
    if (operation === 'text-to-video') {
      return ['prompt', 'resolution', 'duration', 'aspectRatio', 'audio', 'count', 'outputFormat'];
    }
    if (operation === 'image-to-video') {
      return [
        'prompt',
        'firstFrame',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    }
    if (operation === 'reference-to-video') {
      return [
        'prompt',
        'references',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    }
    if (operation === 'video-edit' || operation === 'video-extend') {
      return [
        'prompt',
        'sourceVideo',
        'references',
        'resolution',
        'duration',
        'aspectRatio',
        'audio',
        'count',
        'outputFormat',
      ];
    }
    return [];
  }

  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (deployment.providerId !== 'meta' || deployment.id !== 'meta-undisclosed') {
      return 'Unsupported Meta deployment.';
    }
    if (!META_VIDEO_MODELS.has(route.upstreamModelId)) {
      return 'Unsupported Meta video model.';
    }
    const operation = input.operation;
    if (!META_SUPPORTED_OPERATIONS.includes(operation)) {
      return 'Unsupported Meta video operation.';
    }
    if (input.previousJobId) {
      return 'Meta Muse Video 2 requires an explicit input.sourceVideo asset rather than previousJobId.';
    }
    const allowedFields = fields(context);
    const issue =
      adapterInputIssue(context, [...allowedFields]) ??
      referenceTypeIssue(input, ['image', 'video', 'audio']);
    if (issue) return issue;

    const args = input.input;
    const prompt = args.prompt ?? '';
    if (!prompt.trim()) return 'Meta Muse Video 2 requires a non-empty prompt.';
    const effectivePrompt =
      operation === 'image-to-video' ? metaImageToVideoPrompt(prompt) : prompt;
    if (effectivePrompt.length > 32_000) {
      return 'Meta Muse Video 2 prompt exceeds 32,000 characters; it will not be truncated.';
    }
    if ((args.resolution ?? '720p').toLowerCase() !== '720p') {
      return 'Meta Muse Video 2 supports 720p output resolution only.';
    }
    const duration = numericDuration(input);
    if (!Number.isInteger(duration) || duration < 4 || duration > 30) {
      return 'Meta Muse Video 2 duration must be an integer from 4 through 30 seconds.';
    }
    if (args.count !== undefined && args.count !== 1) {
      return 'Meta Muse Video 2 returns one video per job.';
    }
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') {
      return 'Meta Muse Video 2 outputs MP4 video only.';
    }
    if (args.audio === false) {
      return 'Meta Muse Video 2 generates always-on native audio and does not support disabling audio.';
    }

    const imageRefs = referenceUrls(input, 'image');
    const videoRefs = referenceUrls(input, 'video');
    const audioRefs = referenceUrls(input, 'audio');
    const first = frameUrl(input, 'first');
    const source = sourceVideoUrl(input);

    const allMediaUrls = [
      ...(first ? [first] : []),
      ...(source ? [source] : []),
      ...imageRefs,
      ...videoRefs,
      ...audioRefs,
    ];
    if (allMediaUrls.some((url) => !isPublicHttpsAssetUrl(url))) {
      return 'Meta Muse Video 2 media inputs must use public HTTPS URLs without embedded credentials.';
    }
    if (imageRefs.length > 20) {
      return 'Meta Muse Video 2 supports at most 20 reference images.';
    }
    if (audioRefs.length > 5) {
      return 'Meta Muse Video 2 supports at most 5 reference audio clips.';
    }

    if (operation === 'text-to-video') {
      if (args.aspectRatio && !META_RATIOS.has(args.aspectRatio)) {
        return 'Unsupported Meta Muse Video 2 aspect ratio.';
      }
      return null;
    }

    if (operation === 'image-to-video') {
      if (!first) return 'Meta Muse Video 2 image-to-video requires firstFrame.';
      if (args.aspectRatio === 'source') {
        return 'Official Meta Muse Video 2 image-to-video requires an explicit aspectRatio (16:9, 9:16, 4:3, 3:4, 1:1, or 21:9); source aspect-ratio matching is supported on fal.';
      }
      if (args.aspectRatio && !META_RATIOS.has(args.aspectRatio)) {
        return 'Unsupported Meta Muse Video 2 aspect ratio.';
      }
      return null;
    }

    if (operation === 'reference-to-video') {
      if (imageRefs.length + videoRefs.length + audioRefs.length === 0) {
        return 'Meta Muse Video 2 reference-to-video requires at least one reference asset.';
      }
      if (videoRefs.length > 5) {
        return 'Meta Muse Video 2 supports at most 5 reference videos.';
      }
      if (args.aspectRatio && !META_RATIOS.has(args.aspectRatio)) {
        return 'Unsupported Meta Muse Video 2 aspect ratio.';
      }
      return null;
    }

    if (!source) {
      return `Meta Muse Video 2 ${operation} requires sourceVideo.`;
    }
    if (operation === 'video-edit' && videoRefs.length > 4) {
      return 'Meta Muse Video 2 video-edit supports at most 4 additional reference videos (5 total including sourceVideo).';
    }
    if (operation === 'video-extend' && videoRefs.length > 5) {
      return 'Meta Muse Video 2 video-extend supports at most 5 reference videos.';
    }
    if (args.aspectRatio === 'source') {
      if (videoRefs.length > 0) {
        return 'Official Meta Muse Video 2 supports source aspect-ratio preservation only with a single input video; pass an explicit aspectRatio when combining extra video references.';
      }
      return null;
    }
    if (args.aspectRatio && !META_RATIOS.has(args.aspectRatio)) {
      return 'Unsupported Meta Muse Video 2 aspect ratio.';
    }
    return null;
  }

  function auth(): Record<string, string> {
    const apiKey = env.META_API_KEY || env.MODEL_API_KEY;
    if (!apiKey) {
      throw credentialsRejected('Configure META_API_KEY for Meta Model API.');
    }
    return { Authorization: `Bearer ${apiKey}` };
  }

  return {
    id: 'meta',
    supportedOperations: META_SUPPORTED_OPERATIONS,
    inputFields: fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'meta' &&
      deployment.providerId === 'meta' &&
      deployment.id === 'meta-undisclosed' &&
      META_VIDEO_MODELS.has(route.upstreamModelId) &&
      Boolean(env.META_API_KEY || env.MODEL_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);

      const { input, route } = context;
      const args = input.input;
      const operation = input.operation;
      const imageRefs = referenceUrls(input, 'image');
      const videoRefs = referenceUrls(input, 'video');
      const audioRefs = referenceUrls(input, 'audio');
      const first = frameUrl(input, 'first');
      const source = sourceVideoUrl(input);

      const prompt =
        operation === 'image-to-video'
          ? metaImageToVideoPrompt(args.prompt ?? '')
          : (args.prompt ?? '');

      const preserveSourceRatio =
        (operation === 'video-edit' || operation === 'video-extend') &&
        args.aspectRatio === 'source' &&
        videoRefs.length === 0;

      const payload: Record<string, unknown> = {
        model: route.upstreamModelId,
        prompt,
        duration: numericDuration(input),
        ...(!preserveSourceRatio
          ? {
              resolution: '720p',
              ratio: args.aspectRatio ?? '16:9',
            }
          : {}),
      };

      if (operation === 'image-to-video' && first) {
        payload.reference_images = [{ image_url: first }];
      } else if (imageRefs.length > 0) {
        payload.reference_images = imageRefs.map((image_url) => ({ image_url }));
      }

      if (operation === 'video-edit' && source) {
        payload.reference_videos = [source, ...videoRefs].map((video_url) => ({ video_url }));
      } else if (videoRefs.length > 0) {
        payload.reference_videos = videoRefs.map((video_url) => ({ video_url }));
      }

      if (operation === 'video-extend' && source) {
        payload.previous_video = { video_url: source };
      }

      if (audioRefs.length > 0) {
        payload.reference_audios = audioRefs.map((audio_url) => ({ audio_url }));
      }

      if (context.workspaceId) {
        payload.safety_identifier = createHash('sha256')
          .update(`opengen:${context.workspaceId}`)
          .digest('hex')
          .slice(0, 64);
      }

      const body = await submitProviderJson(
        request,
        'Meta',
        `${META_API_BASE_URL}/videos`,
        auth(),
        payload,
      );
      if (typeof body.id !== 'string' || !body.id.trim()) {
        throw new SubmissionUnknown('Meta did not return a video job identifier.');
      }
      return { upstreamId: body.id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'Meta',
        `${META_API_BASE_URL}/videos/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (body.status === 'queued') {
        return {
          status: 'running',
          progress: providerProgress({ providerPhase: 'queued' }),
        };
      }
      if (body.status === 'in_progress') {
        return {
          status: 'running',
          progress: providerProgress({ providerPhase: 'processing' }),
        };
      }
      if (body.status === 'failed') {
        const err = providerObject(body.error);
        const isPolicy = err.code === 'content_policy_violation' || err.code === 'user_blocked';
        const classified = isPolicy
          ? {
              failureCategory: 'policy' as const,
              structuredError: providerFailureError('policy', 'content_policy_violation'),
              error:
                'Meta rejected this video under its content policy. Billing requires provider reconciliation.',
            }
          : classifyProviderErrorBody(body);
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: null,
        };
      }
      if (body.status === 'cancelled' || body.status === 'canceled') {
        return {
          status: 'cancelled',
          error:
            'Meta cancelled this video without delivered media. Billing requires reconciliation.',
          billedCostMicros: null,
        };
      }
      if (body.status === 'expired') {
        return {
          status: 'unknown',
          error: 'Meta video task expired; billing requires reconciliation.',
        };
      }
      if (body.status !== 'completed') {
        throw new Error('Unrecognized Meta video job status.');
      }
      const contentUrl = `${META_API_BASE_URL}/videos/${encodeURIComponent(context.upstreamId)}/content`;
      if (options.captureOutputs) {
        return captureProviderResult(
          options.captureOutputs,
          context,
          [{ kind: 'url', url: contentUrl, mediaType: 'video/mp4', refreshable: true }],
          null,
        );
      }
      return {
        status: 'succeeded',
        billedCostMicros: null,
        outputs: [{ url: contentUrl, mediaType: 'video/mp4', fidelity: 'unverified' }],
      };
    },
  };
}
