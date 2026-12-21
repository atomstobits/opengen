import type { GenerationArguments } from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  referenceUrls,
  referenceTypeIssue,
  frameUrl,
  assetReferenceUrl,
  numericDuration,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type ProviderAdapter,
} from './adapters.js';
import {
  pollProviderJsonWithResponse,
  providerObject,
  ProviderPollHttpError,
  submitProviderJson,
} from './provider-http.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  credentialsRejected,
  hasNonEmptyStringField,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';

const models = new Set(['MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max']);
const ratios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);
const MINIMAX_SUBMIT_REJECT_CODES = new Set([
  1002, 1004, 1008, 1026, 1039, 1041, 1042, 2013, 2014, 2037, 2038, 2045, 2048, 2049, 2054, 2056,
]);
const MINIMAX_TERMINAL_POLL_BASE_RESP_CODES = new Set([1026, 1027, 2013, 2014, 2037, 2038, 2048]);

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
    if (!['text-to-video', 'image-to-video', 'reference-to-video'].includes(input.operation))
      return 'This adapter supports H3 generation; edit and extension operations are not implemented.';
    const base = route.upstreamModelId === 'MiniMax-H3';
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
      (args.firstFrame || args.lastFrame || args.references?.length)
    )
      return 'Text-to-video does not accept references.';
    if (input.operation === 'image-to-video' && (!args.firstFrame || args.references?.length))
      return 'H3 strict frames require firstFrame without mixed references.';
    if (
      input.operation === 'reference-to-video' &&
      (args.firstFrame || args.lastFrame || !args.references?.length)
    )
      return 'H3 omni references cannot mix first/last frames.';
    if (referenceTypeIssue(input, ['image', 'video', 'audio']))
      return 'Unsupported H3 reference type.';
    for (const [type, limit] of [
      ['image', 9],
      ['video', 3],
      ['audio', 3],
    ] as const)
      if (referenceUrls(input, type).length > limit)
        return `H3 supports at most${limit} ${type} references.`;
    if (args.firstFrame && args.aspectRatio && args.aspectRatio !== 'source')
      return 'H3 frames inherit source ratio.';
    if (args.aspectRatio === 'source' && !args.firstFrame)
      return 'Source ratio requires a first frame.';
    if (args.aspectRatio && args.aspectRatio !== 'source' && !ratios.has(args.aspectRatio))
      return 'Unsupported H3 aspect ratio.';
    return null;
  }
  function auth() {
    if (!env.MINIMAX_API_KEY) throw credentialsRejected('Configure MINIMAX_API_KEY for MiniMax.');
    return { Authorization: `Bearer ${env.MINIMAX_API_KEY}` };
  }
  return {
    id: 'minimax',
    supportedOperations: ['text-to-video', 'image-to-video', 'reference-to-video'],
    preflight,
    inputFields: fields,
    isConfigured: (route, deployment) =>
      route.adapter === 'minimax' &&
      deployment.providerId === 'minimax' &&
      models.has(route.upstreamModelId) &&
      Boolean(env.MINIMAX_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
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
            ...(input.input.references ?? []).map((reference) => ({
              type: `${reference.type}_url`,
              [`${reference.type}_url`]: { url: assetReferenceUrl(reference.asset) },
              role: `reference_${reference.type}`,
            })),
          ],
          duration: input.input.duration,
          resolution: input.input.resolution?.toUpperCase(),
          ratio:
            input.input.aspectRatio === 'source' ? 'adaptive' : (input.input.aspectRatio ?? '16:9'),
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
        { providerKind: 'minimax' },
      );
      const hasTaskId = typeof body.task_id === 'string' && body.task_id.trim().length > 0;
      const baseResp = providerObject(body.base_resp);
      if (typeof baseResp.status_code === 'number' && baseResp.status_code !== 0) {
        const classified = classifyProviderErrorBody(
          { ...body, base_resp: baseResp },
          { provider: 'minimax' },
        );
        if (
          !hasTaskId &&
          MINIMAX_SUBMIT_REJECT_CODES.has(baseResp.status_code) &&
          classified.failureCategory !== 'unknown'
        ) {
          throw new SubmissionRejected(classified.error, {
            failureCategory: classified.failureCategory,
            ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
            ...(classified.field ? { field: classified.field } : {}),
            verifiedZeroBill: true,
          });
        }
        throw new SubmissionUnknown('MiniMax submission acceptance could not be confirmed.');
      }
      if (!hasTaskId) throw new SubmissionUnknown();
      return { upstreamId: body.task_id as string };
    },
    async poll(context) {
      const response = await pollProviderJsonWithResponse(
        request,
        `https://api.minimax.io/v2/query/video_generation/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      const classifyFailedTask = (
        taskObj: Record<string, unknown>,
        rawBody: Record<string, unknown>,
        httpStatus?: number,
      ) => {
        const errorPayload = {
          ...taskObj,
          ...(rawBody.base_resp !== undefined ? { base_resp: rawBody.base_resp } : {}),
        };
        const bodyClassified = classifyProviderErrorBody(errorPayload, { provider: 'minimax' });
        const classified =
          bodyClassified.failureCategory !== 'unknown' || httpStatus === undefined
            ? bodyClassified
            : classifyProviderErrorBody(errorPayload, { provider: 'minimax', httpStatus });
        const hasVideo =
          hasNonEmptyStringField(taskObj.content, 'url') ||
          hasNonEmptyStringField(rawBody.content, 'url');
        const usageFields = [
          'total_tokens',
          'output_tokens',
          'video_duration',
          'duration',
        ] as const;
        const hasUsage =
          hasNonZeroUsage(taskObj.usage, usageFields) ||
          hasNonZeroUsage(rawBody.usage, usageFields);
        const confirmedZeroBill =
          bodyClassified.failureCategory !== 'unknown' && !hasVideo && !hasUsage;
        return {
          status: 'failed' as const,
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: confirmedZeroBill ? 0 : null,
          ...(confirmedZeroBill ? { verifiedZeroBill: true } : {}),
        };
      };
      if (!response.ok) {
        const failedTask = providerObject(response.body.task);
        if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 401 &&
          response.status !== 408 &&
          response.status !== 429 &&
          failedTask.status === 'failed'
        ) {
          return classifyFailedTask(failedTask, response.body, response.status);
        }
        throw new ProviderPollHttpError('MiniMax', response.status, response.body, {
          retryAfterMs: response.retryAfterMs,
        });
      }
      const body = response.body;
      const task = providerObject(body.task);
      const baseResp = providerObject(body.base_resp);
      if (
        typeof task.status !== 'string' &&
        typeof baseResp.status_code === 'number' &&
        baseResp.status_code !== 0
      ) {
        if (MINIMAX_TERMINAL_POLL_BASE_RESP_CODES.has(baseResp.status_code)) {
          return classifyFailedTask(task, body);
        }
        throw new Error('MiniMax returned an unrecognized task query response.');
      }
      if (task.status === 'queued' || task.status === 'running')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: task.status === 'queued' ? 'queued' : 'processing',
          }),
        };
      if (task.status === 'cancelled')
        return {
          status: 'cancelled',
          error:
            'MiniMax cancelled this task without a delivered video. Billing requires reconciliation.',
          billedCostMicros: null,
        };
      if (task.status === 'failed') {
        return classifyFailedTask(task, body);
      }
      if (task.status !== 'succeeded')
        throw new Error('MiniMax returned an unrecognized task status.');
      const video = providerObject(task.content);
      if (typeof video.url !== 'string' || !isPublicHttpsAssetUrl(video.url)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      return {
        status: 'succeeded',
        billedCostMicros: null,
        outputs: [{ url: video.url, mediaType: 'video/mp4', fidelity: 'unverified' }],
      };
    },
  };
}
