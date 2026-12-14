import type { GenerationArguments } from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  frameUrl,
  sourceVideoUrl,
  assetReferenceUrl,
  numericDuration,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { providerProgress } from './execution-telemetry.js';

const models = new Set(['MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max']);
const ratios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);

export function createMiniMaxAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const fields = (context: Omit<AdapterContext, 'jobId'>): (keyof GenerationArguments)[] => [
    'prompt',
    'duration',
    'resolution',
    'aspectRatio',
    'firstFrame',
    'lastFrame',
    'sourceVideo',
    'references',
    'audio',
    'count',
    'outputFormat',
    ...(context.route.upstreamModelId === 'MiniMax-H3-Max' ? ['promptExpansion' as const] : []),
  ];
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { input, route, deployment } = context;
    if (deployment.providerId !== 'minimax' || !models.has(route.upstreamModelId))
      return 'Unsupported MiniMax H3 model or deployment.';
    const base = route.upstreamModelId === 'MiniMax-H3';
    const allowedOps = base
      ? ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit', 'video-extend']
      : ['text-to-video', 'image-to-video', 'reference-to-video'];
    if (!allowedOps.includes(input.operation))
      return 'The selected MiniMax H3 variant does not support this operation.';
    if (
      !(base ? ['768P', '2K'] : ['480P', '768P']).includes(
        (input.input.resolution ?? '').toUpperCase(),
      )
    )
      return 'The selected H3 variant does not support this resolution.';
    const minimum = route.upstreamModelId === 'MiniMax-H3-Max' ? 5 : 4;
    if (
      !Number.isInteger(input.input.duration) ||
      numericDuration(input) < minimum ||
      numericDuration(input) > 15
    )
      return `The selected H3 variant requires ${minimum}–15 seconds.`;
    const args = input.input;
    if (args.prompt && args.prompt.length > 7000)
      return 'The native MiniMax prompt limit is 7000 characters.';
    const issue = adapterInputIssue(context, fields(context));
    if (issue) return issue;
    if (args.count !== undefined && args.count !== 1) return 'H3 returns one video per job.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4') return 'H3 returns MP4.';
    if (args.audio === false) return 'This H3 endpoint has no native-audio off control.';
    if (
      input.operation === 'text-to-video' &&
      (args.firstFrame || args.lastFrame || args.sourceVideo || args.references?.length)
    )
      return 'Text-to-video does not accept references.';
    if (
      input.operation === 'image-to-video' &&
      (!args.firstFrame || args.sourceVideo || args.references?.length)
    )
      return 'H3 strict frames require firstFrame without mixed references.';
    if (
      input.operation === 'reference-to-video' &&
      (args.firstFrame || args.lastFrame || args.sourceVideo || !args.references?.length)
    )
      return 'H3 omni references cannot mix first/last frames.';
    if (input.operation === 'video-edit' || input.operation === 'video-extend') {
      if (input.previousJobId)
        return 'MiniMax H3 video editing and extension require an explicit sourceVideo asset.';
      if (!args.sourceVideo || args.firstFrame || args.lastFrame)
        return `MiniMax H3 ${input.operation} requires sourceVideo without first/last frames.`;
    }
    if (referenceTypeIssue(input, ['image', 'video', 'audio']))
      return 'Unsupported H3 reference type.';
    const maxVideoRefs =
      input.operation === 'video-edit' || input.operation === 'video-extend' ? 2 : 3;
    for (const [type, limit] of [
      ['image', 9],
      ['video', maxVideoRefs],
      ['audio', 3],
    ] as const)
      if (referenceUrls(input, type).length > limit)
        return `H3 supports at most${limit} ${type} references.`;
    const hasMediaBasis = Boolean(args.firstFrame || args.sourceVideo);
    if (args.firstFrame && args.aspectRatio && args.aspectRatio !== 'source')
      return 'H3 frames inherit source ratio.';
    if (args.aspectRatio === 'source' && !hasMediaBasis)
      return 'Source ratio requires a first frame or source video.';
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      args.aspectRatio !== 'auto' &&
      !ratios.has(args.aspectRatio)
    )
      return 'Unsupported H3 aspect ratio.';
    return null;
  }
  function auth() {
    if (!env.MINIMAX_API_KEY)
      throw new SubmissionRejected('Configure MINIMAX_API_KEY for MiniMax.');
    return { Authorization: `Bearer ${env.MINIMAX_API_KEY}` };
  }
  return {
    id: 'minimax',
    supportedOperations: [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ],
    preflight,
    inputFields: fields,
    isConfigured: (route, deployment) =>
      route.adapter === 'minimax' &&
      deployment.providerId === 'minimax' &&
      models.has(route.upstreamModelId) &&
      Boolean(env.MINIMAX_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw new SubmissionRejected(issue);
      const { input, route } = context;
      const body = await submitProviderJson(
        request,
        'MiniMax',
        'https://api.minimax.io/v2/video_generation',
        auth(),
        {
          model: route.upstreamModelId,
          content: [
            ...(input.input.prompt === undefined
              ? []
              : [{ type: 'text', text: input.input.prompt }]),
            ...(input.input.firstFrame
              ? [
                  {
                    type: 'image_url',
                    image_url: { url: frameUrl(input, 'first') },
                    role: 'first_frame',
                  },
                ]
              : []),
            ...(input.input.lastFrame
              ? [
                  {
                    type: 'image_url',
                    image_url: { url: frameUrl(input, 'last') },
                    role: 'last_frame',
                  },
                ]
              : []),
            ...(input.input.sourceVideo
              ? [
                  {
                    type: 'video_url',
                    video_url: { url: sourceVideoUrl(input) },
                    role: 'base_video',
                  },
                ]
              : []),
            ...(input.input.references ?? []).map((reference) => ({
              type: `${reference.type}_url`,
              [`${reference.type}_url`]: { url: assetReferenceUrl(reference.asset) },
              role: `reference_${reference.type}`,
            })),
          ],
          duration: input.input.duration,
          resolution: input.input.resolution?.toUpperCase(),
          ratio:
            input.input.aspectRatio === 'source' || input.input.aspectRatio === 'auto'
              ? 'adaptive'
              : (input.input.aspectRatio ?? '16:9'),
          ...(route.upstreamModelId === 'MiniMax-H3-Max'
            ? {
                extra: {
                  prompt_expansion_mode:
                    input.input.promptExpansion === true
                      ? 'balanced'
                      : input.input.promptExpansion === false ||
                          input.input.promptExpansion === 'none'
                        ? 'disabled'
                        : (input.input.promptExpansion ?? 'disabled'),
                },
              }
            : {}),
        },
      );
      if (typeof body.task_id !== 'string' || !body.task_id) throw new SubmissionUnknown();
      return { upstreamId: body.task_id };
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'MiniMax',
        `https://api.minimax.io/v2/query/video_generation/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      const task = providerObject(body.task);
      if (task.status === 'queued' || task.status === 'running')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: task.status === 'queued' ? 'queued' : 'processing',
          }),
        };
      if (task.status === 'failed' || task.status === 'cancelled')
        return {
          status: task.status,
          failureCategory: 'unknown',
          error:
            'MiniMax ended this task without a delivered video. Billing requires reconciliation.',
          billedCostMicros: null,
        };
      const video = providerObject(task.content);
      if (
        task.status !== 'succeeded' ||
        typeof video.url !== 'string' ||
        !isPublicHttpsAssetUrl(video.url)
      )
        throw new Error('MiniMax has not returned a supported video asset.');
      return {
        status: 'succeeded',
        billedCostMicros: null,
        outputs: [{ url: video.url, mediaType: 'video/mp4', fidelity: 'unverified' }],
      };
    },
  };
}
