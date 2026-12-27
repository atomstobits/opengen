import { createHash } from 'node:crypto';
import type { GenerationArguments } from '@media-router/contracts';
import {
  isPublicHttpsAssetUrl,
  adapterInputIssue,
  assetReferenceUrl,
  frameUrl,
  numericDuration,
  sourceVideoUrl,
  SubmissionLeaseLost,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type AdapterCostEvidence,
  type ProviderAdapter,
} from './adapters.js';
import {
  BytePlusAssetError,
  deleteBytePlusAssets,
  ingestBytePlusAsset,
  resolveBytePlusAssetsConfig,
  type BytePlusAssetsCallOptions,
  type BytePlusAssetsConfig,
  type BytePlusAssetType,
} from './byteplus-assets.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyProviderErrorBody,
  configurationRejected,
  credentialsRejected,
  hasExplicitZeroUsage,
  hasNonEmptyStringField,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';

const models = new Set([
  'dreamina-seedance-2-6-261215',
  'dreamina-seedance-2-5-260628',
  'dreamina-seedance-2-5-flash-261115',
  'dreamina-seedance-2-0-260128',
  'dreamina-seedance-2-0-fast-260128',
  'dreamina-seedance-2-0-mini-260615',
  'seedance-1-0-pro-250528',
  'seedance-1-0-pro-fast-251015',
]);
const ratios = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive']);
const videoTasks = {
  'video-edit': {
    start: 'Edit @Video 1.',
    words: /\b(?:edit|add|delete|remove|modify|replace|change)\b/i,
  },
  'video-extend': { start: 'Extend @Video 1.', words: /\b(?:extend|continue)\b/i },
};

/**
 * BytePlus has no field for the source video, and it reads from the prompt what to do and with which
 * video. The source goes first, as @Video 1. A prompt that leaves out either gets one line in front.
 */
function taskPrompt({ operation, input }: AdapterContext['input'], prompt: string): string {
  if (operation !== 'video-edit' && operation !== 'video-extend') return prompt;
  const { start, words } = videoTasks[operation];
  const oneVideo = !input.references?.some(({ type }) => type === 'video');
  const clear = oneVideo || /(?:video|视频)[\s_-]*1(?!\d)/i.test(prompt);
  return clear && words.test(prompt) ? prompt : `${start} ${prompt}`;
}
export const isBytePlusVideoModel = (model: string) => models.has(model);

function settledVideoCost(
  context: AdapterContext & { upstreamId: string },
  body: Record<string, unknown>,
): { billedCostMicros: number | null; costEvidence?: AdapterCostEvidence } {
  if (context.deployment.id !== 'byteplus-modelark-ap-southeast-1' || context.input.input.draft)
    return { billedCostMicros: null };
  const usage = providerObject(body.usage);
  const tokens = usage.completion_tokens;
  if (typeof tokens !== 'number' || !Number.isSafeInteger(tokens) || tokens <= 0)
    return { billedCostMicros: null };
  const resolution = (
    typeof body.resolution === 'string'
      ? body.resolution
      : (context.input.input.resolution ??
        (context.route.upstreamModelId === 'dreamina-seedance-2-6-261215' ? '720p' : ''))
  ).toLowerCase();
  const hasVideoInput = Boolean(
    context.input.input.sourceVideo ||
    (context.input.input.references ?? []).some((ref) => ref.type === 'video'),
  );
  const model = context.route.upstreamModelId;
  let rateMicros: number | null = null;
  if (model === 'dreamina-seedance-2-6-261215') {
    rateMicros =
      resolution === '720p'
        ? hasVideoInput
          ? 7_000_000
          : 11_700_000
        : resolution === '1080p'
          ? hasVideoInput
            ? 7_700_000
            : 12_800_000
          : resolution === '4k'
            ? hasVideoInput
              ? 3_200_000
              : 5_200_000
            : null;
  } else if (model === 'dreamina-seedance-2-5-260628') {
    rateMicros =
      resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 6_400_000
          : 10_700_000
        : resolution === '1080p'
          ? hasVideoInput
            ? 7_000_000
            : 11_700_000
          : null;
  } else if (model === 'dreamina-seedance-2-5-flash-261115') {
    rateMicros =
      resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 4_300_000
          : 7_000_000
        : null;
  } else if (model === 'dreamina-seedance-2-0-260128') {
    rateMicros =
      resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 4_300_000
          : 7_000_000
        : resolution === '1080p'
          ? hasVideoInput
            ? 4_700_000
            : 7_700_000
          : resolution === '4k'
            ? hasVideoInput
              ? 2_400_000
              : 4_000_000
            : null;
  } else if (model === 'dreamina-seedance-2-0-fast-260128') {
    rateMicros =
      resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 3_300_000
          : 5_600_000
        : null;
  } else if (model === 'dreamina-seedance-2-0-mini-260615') {
    rateMicros =
      resolution === '480p' || resolution === '720p'
        ? hasVideoInput
          ? 2_100_000
          : 3_500_000
        : null;
  } else if (model === 'seedance-1-0-pro-250528') {
    rateMicros =
      !hasVideoInput && ['480p', '720p', '1080p'].includes(resolution) ? 2_500_000 : null;
  } else if (model === 'seedance-1-0-pro-fast-251015') {
    rateMicros =
      !hasVideoInput && ['480p', '720p', '1080p'].includes(resolution) ? 1_000_000 : null;
  }
  if (rateMicros === null) return { billedCostMicros: null };
  const settled = (BigInt(tokens) * BigInt(rateMicros) + 999_999n) / 1_000_000n;
  if (settled > BigInt(Number.MAX_SAFE_INTEGER)) return { billedCostMicros: null };
  const billedCostMicros = Number(settled);
  const safeUpstreamId = /^[^\s\u0000-\u001f]{1,180}$/.test(context.upstreamId)
    ? context.upstreamId
    : null;
  const costEvidence: AdapterCostEvidence | undefined = context.costEvidenceScope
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
          reference: `byteplus-video:${safeUpstreamId ?? context.costEvidenceScope.attemptId}`,
          basis: 'qualified-actual-usage',
          complete: true,
          currency: 'USD',
          tariffId: context.route.id,
          tariffVersion: 'byteplus-seedance-video-token',
          qualifiedAccountReference: context.costEvidenceScope.credentialIdentity,
          lines: [
            {
              quantity: tokens,
              unitRateMicros: rateMicros,
              ratePerUnits: 1_000_000,
            },
          ],
        },
      }
    : undefined;
  return { billedCostMicros, ...(costEvidence ? { costEvidence } : {}) };
}

export interface BytePlusVideoAdapterOptions {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  assetsPollIntervalMs?: number;
  assetsDeadlineMs?: number;
  assetsRequestTimeoutMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function bytePlusAssetType(type: 'image' | 'video' | 'audio'): BytePlusAssetType {
  if (type === 'video') return 'Video';
  if (type === 'audio') return 'Audio';
  return 'Image';
}

/** Internal video branch of the BytePlus adapter; the image branch remains synchronous. */
export function createBytePlusVideoAdapter(
  options: BytePlusVideoAdapterOptions = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const assetCallOptions: BytePlusAssetsCallOptions = {
    fetch: request,
    ...(options.assetsPollIntervalMs !== undefined
      ? { pollIntervalMs: options.assetsPollIntervalMs }
      : {}),
    ...(options.assetsDeadlineMs !== undefined ? { deadlineMs: options.assetsDeadlineMs } : {}),
    ...(options.assetsRequestTimeoutMs !== undefined
      ? { requestTimeoutMs: options.assetsRequestTimeoutMs }
      : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  };
  const fields: (keyof GenerationArguments)[] = [
    'prompt',
    'resolution',
    'duration',
    'aspectRatio',
    'firstFrame',
    'lastFrame',
    'references',
    'audio',
    'draft',
    'watermark',
    'count',
  ];
  const endpoint = 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks';
  function modelFields(
    modelId: string,
    operation?: AdapterContext['input']['operation'],
  ): (keyof GenerationArguments)[] {
    if (modelId === 'dreamina-seedance-2-6-261215') {
      return [
        'prompt',
        'resolution',
        'aspectRatio',
        'audio',
        'watermark',
        'seed',
        'count',
        'outputFormat',
        ...(operation === 'video-edit' ? [] : (['duration'] as const)),
        ...(operation === 'image-to-video' ? (['firstFrame', 'lastFrame'] as const) : []),
        ...(operation === 'reference-to-video' ? (['references'] as const) : []),
        ...(operation === 'video-edit' || operation === 'video-extend'
          ? (['sourceVideo', 'references'] as const)
          : []),
      ];
    }
    if (modelId.startsWith('seedance-1-0-')) {
      return [
        ...fields.filter(
          (field) =>
            field !== 'audio' &&
            field !== 'draft' &&
            field !== 'references' &&
            (modelId !== 'seedance-1-0-pro-fast-251015' || field !== 'lastFrame'),
        ),
        'seed',
      ];
    }
    return modelId === 'dreamina-seedance-2-5-260628'
      ? fields
      : fields.filter((field) => field !== 'draft');
  }
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    const { route, deployment, input } = context;
    if (deployment.id !== 'byteplus-modelark-ap-southeast-1' || !models.has(route.upstreamModelId))
      return 'This adapter executes explicitly qualified Singapore Seedance routes only.';
    const isV1 = route.upstreamModelId.startsWith('seedance-1-0-');
    const is26 = route.upstreamModelId === 'dreamina-seedance-2-6-261215';
    const supportedOps = isV1
      ? ['text-to-video', 'image-to-video']
      : is26
        ? ['text-to-video', 'image-to-video', 'reference-to-video', 'video-edit', 'video-extend']
        : ['text-to-video', 'image-to-video', 'reference-to-video'];
    if (!supportedOps.includes(input.operation))
      return 'This Seedance adapter supports generation, without implicit edit/extension parameter changes.';
    const is25Standard = route.upstreamModelId === 'dreamina-seedance-2-5-260628';
    const is25Flash = route.upstreamModelId === 'dreamina-seedance-2-5-flash-261115';
    const is25Or26Series = is26 || is25Standard || is25Flash;
    const standard = route.upstreamModelId === 'dreamina-seedance-2-0-260128';
    const rawRes = (
      is26 ? (input.input.resolution ?? '720p') : (input.input.resolution ?? '')
    ).toLowerCase();
    if (
      !(
        is26
          ? ['720p', '1080p', '4k']
          : is25Standard || isV1
            ? ['480p', '720p', '1080p']
            : standard
              ? ['480p', '720p', '1080p', '4k']
              : ['480p', '720p']
      ).includes(rawRes)
    )
      return 'The selected Seedance variant does not support this resolution.';
    const args = input.input;
    if (is26 && input.previousJobId)
      return 'BytePlus Seedance 2.6 requires an explicit sourceVideo asset rather than previousJobId.';
    if (args.draftJobId)
      return 'Native BytePlus Seedance 2.5 drafts cannot be finalized through OpenGen; start a new draft on fal, Pika, or Runway to use draft finalization.';
    const issue = adapterInputIssue(context, modelFields(route.upstreamModelId, input.operation));
    if (issue) return issue;
    if (args.count !== undefined && args.count !== 1) return 'Seedance returns one video per job.';
    if (args.outputFormat !== undefined && args.outputFormat !== 'mp4')
      return 'BytePlus Seedance outputs MP4 through OpenGen.';
    if (
      is26 &&
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > 2_147_483_647)
    )
      return 'BytePlus Seedance 2.6 seed must be an integer from 0 through 2,147,483,647.';
    if (isV1) {
      if (
        !Number.isInteger(numericDuration(input)) ||
        numericDuration(input) < 2 ||
        numericDuration(input) > 12
      )
        return 'Seedance 1.0 requires 2–12 seconds.';
    } else if (input.operation !== 'video-edit') {
      const maximum = is25Or26Series ? 30 : 15;
      if (
        args.duration !== 'auto' &&
        !(is26 && args.duration === undefined) &&
        (!Number.isInteger(numericDuration(input)) ||
          numericDuration(input) < 4 ||
          numericDuration(input) > maximum)
      )
        return `Seedance requires 4–${maximum} seconds or auto.`;
    }
    if (
      input.operation === 'text-to-video' &&
      (args.firstFrame || args.lastFrame || args.references?.length)
    )
      return 'Text-to-video does not accept media.';
    if (input.operation === 'image-to-video' && (!args.firstFrame || args.references?.length))
      return 'Seedance strict frames require firstFrame and cannot mix omni references.';
    if (
      input.operation === 'reference-to-video' &&
      (args.firstFrame || args.lastFrame || !args.references?.length)
    )
      return 'Seedance omni references cannot mix first/last frames.';
    if (input.operation === 'video-edit' || input.operation === 'video-extend') {
      if (!args.sourceVideo)
        return `BytePlus Seedance 2.6 ${input.operation} requires sourceVideo.`;
      if (!(args.prompt ?? '').trim())
        return `BytePlus Seedance 2.6 ${input.operation} requires a prompt.`;
      if (args.firstFrame || args.lastFrame)
        return 'Seedance omni video edit/extend cannot mix first/last frames.';
    }
    if (args.references?.some((ref) => ref.type === 'document'))
      return 'This Seedance adapter does not support document inputs.';
    if (isV1) {
      if (args.references?.some((ref) => ref.type !== 'image'))
        return 'Seedance 1.0 Pro supports image references only.';
      if ((args.references?.length ?? 0) > 4)
        return 'Seedance 1.0 Pro supports at most 4 image references.';
    } else {
      const isEditOrExtend = input.operation === 'video-edit' || input.operation === 'video-extend';
      const maxVideos = is26 || is25Standard ? 10 : is25Flash ? 5 : 3;
      const maxTotal = is26 || is25Standard ? 50 : is25Flash ? 20 : 12;
      for (const [type, limit] of [
        ['image', is26 || is25Standard ? 30 : is25Flash ? 10 : 9],
        ['video', isEditOrExtend ? maxVideos - 1 : maxVideos],
        ['audio', is26 || is25Standard ? 10 : is25Flash ? 5 : 3],
      ] as const)
        if ((args.references ?? []).filter((ref) => ref.type === type).length > limit)
          return `Seedance supports at most ${limit} ${type} references.`;
      if ((args.references?.length ?? 0) + (isEditOrExtend ? 1 : 0) > maxTotal)
        return 'Seedance combined reference limit exceeded.';
      if (
        !is25Or26Series &&
        args.references?.length &&
        !args.references.some((ref) => ref.type === 'image' || ref.type === 'video')
      )
        return 'Seedance 2.0 audio requires visual reference media.';
    }
    if (args.aspectRatio === 'source' && !args.firstFrame && !args.sourceVideo)
      return 'Source ratio requires firstFrame or sourceVideo.';
    if (args.firstFrame && args.aspectRatio && args.aspectRatio !== 'source')
      return 'Seedance frame generation preserves source shape; choose source ratio.';
    if (
      (input.operation === 'video-edit' || input.operation === 'video-extend') &&
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      args.aspectRatio !== 'auto'
    )
      return 'BytePlus Seedance 2.6 video-edit and video-extend preserve source aspect ratio.';
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      args.aspectRatio !== 'auto' &&
      !ratios.has(args.aspectRatio)
    )
      return 'Unsupported Seedance aspect ratio.';
    if (args.draft && (!is25Standard || args.resolution?.toLowerCase() !== '480p'))
      return 'This draft implementation requires Seedance 2.5 at480p.';
    return null;
  }
  function auth() {
    if (!env.BYTEPLUS_API_KEY)
      throw credentialsRejected('Configure BYTEPLUS_API_KEY for Singapore ModelArk.');
    return { Authorization: `Bearer ${env.BYTEPLUS_API_KEY}` };
  }
  return {
    id: 'byteplus',
    supportedOperations: [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ],
    preflight,
    inputFields: (context) => modelFields(context.route.upstreamModelId, context.input.operation),
    isConfigured: (route, deployment) =>
      route.adapter === 'byteplus' &&
      deployment.id === 'byteplus-modelark-ap-southeast-1' &&
      models.has(route.upstreamModelId) &&
      Boolean(env.BYTEPLUS_API_KEY),
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const authHeaders = auth();
      const { route, input } = context;
      const is26 = route.upstreamModelId === 'dreamina-seedance-2-6-261215';
      const latest = is26 || route.upstreamModelId.includes('2-5-');
      const isV1 = route.upstreamModelId.startsWith('seedance-1-0-');
      const firstFrameUrl = input.input.firstFrame ? frameUrl(input, 'first') : undefined;
      const lastFrameUrl = input.input.lastFrame ? frameUrl(input, 'last') : undefined;
      const sourceVidUrl = input.input.sourceVideo ? sourceVideoUrl(input) : undefined;
      const refs = (input.input.references ?? []).map((reference) => ({
        type: reference.type as 'image' | 'video' | 'audio',
        url: assetReferenceUrl(reference.asset)!,
      }));

      const mediaSpecs = new Map<string, { assetType: BytePlusAssetType; url: string }>();
      if (firstFrameUrl) {
        mediaSpecs.set(`Image\0${firstFrameUrl}`, { assetType: 'Image', url: firstFrameUrl });
      }
      if (lastFrameUrl) {
        mediaSpecs.set(`Image\0${lastFrameUrl}`, { assetType: 'Image', url: lastFrameUrl });
      }
      if (sourceVidUrl) {
        mediaSpecs.set(`Video\0${sourceVidUrl}`, { assetType: 'Video', url: sourceVidUrl });
      }
      for (const ref of refs) {
        const assetType = bytePlusAssetType(ref.type);
        mediaSpecs.set(`${assetType}\0${ref.url}`, { assetType, url: ref.url });
      }

      const ingestedUriByKey = new Map<string, string>();
      const createdAssetIds = new Set<string>();
      const persistedAssetIds = new Set<string>();
      let activeAssetsConfig: BytePlusAssetsConfig | null = null;
      const reclaimUnpersistedOnLeaseLoss = async (
        error: SubmissionLeaseLost,
      ): Promise<SubmissionLeaseLost> => {
        const unpersistedIds = [...createdAssetIds].filter((id) => !persistedAssetIds.has(id));
        if (!activeAssetsConfig || unpersistedIds.length === 0) return error;
        const { failed } = await deleteBytePlusAssets(
          unpersistedIds,
          activeAssetsConfig,
          assetCallOptions,
        );
        return failed.length > 0
          ? new SubmissionLeaseLost(error.message, { remainingProviderAssetIds: failed })
          : error;
      };

      if (!isV1 && mediaSpecs.size > 0) {
        const resolution = resolveBytePlusAssetsConfig(env);
        if (!resolution.configured) {
          if (resolution.partialError) throw configurationRejected(resolution.partialError);
        } else {
          activeAssetsConfig = resolution.config;
          const controller = new AbortController();
          const entries = [...mediaSpecs.entries()];
          let firstFailure: unknown = null;
          // Bound per-request upload concurrency to avoid bursting CreateAsset RPM unnecessarily.
          const maxConcurrency = Math.min(3, entries.length);
          let nextIndex = 0;
          const results: { key: string; assetId: string }[] = [];
          let hasFailure = false;
          let leaseLostError: SubmissionLeaseLost | null = null;
          let persistQueue: Promise<void> = Promise.resolve();
          const persistCreatedAssetIds = (): Promise<void> => {
            if (!context.recordProviderAssetIds || createdAssetIds.size === 0) {
              return Promise.resolve();
            }
            const next = persistQueue.then(async () => {
              const snapshot = [...createdAssetIds];
              try {
                await context.recordProviderAssetIds!(snapshot);
                for (const id of snapshot) persistedAssetIds.add(id);
              } catch {
                throw new BytePlusAssetError(
                  'request',
                  'Could not persist temporary BytePlus media asset references before video submission.',
                );
              }
            });
            persistQueue = next.catch(() => {});
            return next;
          };

          const renewWithinBudget = context.renewSubmissionLease
            ? (remainingMs: number) => context.renewSubmissionLease!({ timeoutMs: remainingMs })
            : undefined;

          const workers = Array.from({ length: maxConcurrency }, async () => {
            while (!controller.signal.aborted) {
              const index = nextIndex;
              nextIndex += 1;
              if (index >= entries.length) return;
              const [key, spec] = entries[index]!;
              try {
                const assetId = await ingestBytePlusAsset(
                  spec.url,
                  spec.assetType,
                  resolution.config,
                  {
                    ...assetCallOptions,
                    signal: controller.signal,
                    onBeforeCreate: renewWithinBudget,
                    onAssetCreated: async (id) => {
                      createdAssetIds.add(id);
                      await persistCreatedAssetIds();
                    },
                    onPollTick: renewWithinBudget,
                  },
                );
                results.push({ key, assetId });
              } catch (error) {
                hasFailure = true;
                if (error instanceof SubmissionLeaseLost) {
                  if (!leaseLostError) leaseLostError = error;
                } else if (!firstFailure) {
                  firstFailure = error;
                }
                controller.abort();
                return;
              }
            }
          });
          await Promise.allSettled(workers);
          await persistQueue;

          if (leaseLostError) {
            throw await reclaimUnpersistedOnLeaseLoss(leaseLostError);
          }

          if (hasFailure || results.length !== entries.length) {
            const { failed } = await deleteBytePlusAssets(
              [...createdAssetIds],
              resolution.config,
              assetCallOptions,
            );
            const assetErr = firstFailure instanceof BytePlusAssetError ? firstFailure : null;
            const message =
              assetErr?.message ?? 'BytePlus media asset ingestion failed before video submission.';
            const failureCategory =
              assetErr?.failureCategory ??
              (assetErr?.kind === 'rejected' ? 'invalid' : 'technical');
            const providerCode =
              assetErr?.providerCode ??
              (assetErr?.kind === 'timeout'
                ? 'timeout'
                : assetErr?.retryableStatus
                  ? 'provider_rate_limited'
                  : 'asset_ingestion_failed');
            throw new SubmissionRejected(message, {
              failureCategory,
              providerCode,
              ...(assetErr?.field ? { field: assetErr.field } : {}),
              verifiedZeroBill: true,
              ...(failed.length ? { remainingProviderAssetIds: failed } : {}),
            });
          }

          for (const item of results) {
            ingestedUriByKey.set(item.key, `asset://${item.assetId}`);
          }
        }
      }

      if (context.renewSubmissionLease) {
        try {
          await context.renewSubmissionLease({ timeoutMs: 10_000 });
        } catch (error) {
          if (error instanceof SubmissionLeaseLost) {
            throw await reclaimUnpersistedOnLeaseLoss(error);
          }
          if (activeAssetsConfig && createdAssetIds.size > 0) {
            const { failed } = await deleteBytePlusAssets(
              [...createdAssetIds],
              activeAssetsConfig,
              assetCallOptions,
            );
            throw configurationRejected(
              'Could not verify attempt lease ownership before video submission.',
              failed.length ? { remainingProviderAssetIds: failed } : {},
            );
          }
          throw configurationRejected(
            'Could not verify attempt lease ownership before video submission.',
          );
        }
      }

      const resolveMediaUri = (assetType: BytePlusAssetType, url: string) =>
        ingestedUriByKey.get(`${assetType}\0${url}`) ?? url;

      let body: Record<string, unknown>;
      try {
        body = await submitProviderJson(
          request,
          'BytePlus',
          endpoint,
          authHeaders,
          {
            model: route.upstreamModelId,
            content: [
              ...(input.input.prompt === undefined
                ? []
                : [{ type: 'text', text: taskPrompt(input, input.input.prompt) }]),
              ...(firstFrameUrl
                ? [
                    {
                      type: 'image_url',
                      image_url: { url: resolveMediaUri('Image', firstFrameUrl) },
                      role: 'first_frame',
                    },
                  ]
                : []),
              ...(lastFrameUrl
                ? [
                    {
                      type: 'image_url',
                      image_url: { url: resolveMediaUri('Image', lastFrameUrl) },
                      role: 'last_frame',
                    },
                  ]
                : []),
              ...(sourceVidUrl
                ? [
                    {
                      type: 'video_url',
                      video_url: { url: resolveMediaUri('Video', sourceVidUrl) },
                      role: 'reference_video',
                    },
                  ]
                : []),
              ...refs.map((reference) => ({
                type: `${reference.type}_url`,
                [`${reference.type}_url`]: {
                  url: resolveMediaUri(bytePlusAssetType(reference.type), reference.url),
                },
                role: `reference_${reference.type}`,
              })),
            ],
            resolution: (is26
              ? (input.input.resolution ?? '720p')
              : input.input.resolution
            )?.toLowerCase(),
            duration:
              input.operation === 'video-edit' ||
              input.input.duration === 'auto' ||
              (is26 && input.input.duration === undefined)
                ? -1
                : input.input.duration,
            ratio:
              input.operation === 'video-edit' ||
              input.operation === 'video-extend' ||
              input.input.aspectRatio === 'source' ||
              input.input.aspectRatio === 'auto'
                ? 'adaptive'
                : input.input.aspectRatio,
            ...(isV1 ? {} : { generate_audio: input.input.audio ?? true }),
            watermark: input.input.watermark ?? false,
            ...(input.input.seed === undefined ? {} : { seed: input.input.seed }),
            ...(input.input.draft === undefined ? {} : { draft: input.input.draft }),
            ...(latest && input.operation === 'reference-to-video'
              ? { omni_reference_task_type: 'reference' }
              : is26 && input.operation === 'video-edit'
                ? { omni_reference_task_type: 'edit' }
                : is26 && input.operation === 'video-extend'
                  ? { omni_reference_task_type: 'extend' }
                  : {}),
            ...(context.workspaceId
              ? {
                  safety_identifier: createHash('sha256')
                    .update(`opengen:${context.workspaceId}`)
                    .digest('hex'),
                }
              : {}),
          },
          { providerKind: 'byteplus' },
        );
      } catch (error) {
        if (error instanceof SubmissionRejected && activeAssetsConfig && createdAssetIds.size > 0) {
          const { failed } = await deleteBytePlusAssets(
            [...createdAssetIds],
            activeAssetsConfig,
            assetCallOptions,
          );
          if (failed.length > 0) {
            throw new SubmissionRejected(error.message, {
              failureCategory: error.failureCategory,
              providerCode: error.providerCode,
              field: error.field,
              verifiedZeroBill: error.verifiedZeroBill,
              remainingProviderAssetIds: failed,
            });
          }
        }
        throw error;
      }
      if (typeof body.id !== 'string' || !body.id) throw new SubmissionUnknown();
      return {
        upstreamId: body.id,
        ...(createdAssetIds.size > 0 ? { providerAssetIds: [...createdAssetIds] } : {}),
      };
    },
    async cleanupAssets(context) {
      if (!context.assetIds.length) return [];
      const resolution = resolveBytePlusAssetsConfig(env);
      if (!resolution.configured) return [...context.assetIds];
      const { failed } = await deleteBytePlusAssets(
        context.assetIds,
        resolution.config,
        assetCallOptions,
      );
      return failed;
    },
    async poll(context) {
      const body = await pollProviderJson(
        request,
        'BytePlus',
        `${endpoint}/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      if (body.status === 'queued' || body.status === 'running')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: body.status === 'queued' ? 'queued' : 'processing',
          }),
        };
      if (body.status === 'expired')
        return {
          status: 'unknown',
          error: 'BytePlus task expired; billing requires reconciliation.',
        };
      if (body.status === 'cancelled') {
        const usageFields = [
          'completion_tokens',
          'total_tokens',
          'output_tokens',
          'billed_tokens',
        ] as const;
        const hasOutput = hasNonEmptyStringField(body.content, 'video_url');
        const confirmedZeroBill =
          !hasOutput &&
          !hasNonZeroUsage(body.usage, usageFields) &&
          hasExplicitZeroUsage(body.usage, usageFields);
        if (confirmedZeroBill) {
          const structuredError = providerFailureError('technical', 'cancelled');
          return {
            status: 'cancelled',
            structuredError,
            error: structuredError.message,
            billedCostMicros: 0,
            supplierCostMicros: 0,
            verifiedZeroBill: true,
          };
        }
        return {
          status: 'cancelled',
          error:
            'BytePlus cancelled this task without a delivered video. Billing requires reconciliation.',
          billedCostMicros: null,
        };
      }
      if (body.status === 'failed') {
        const error = body.error ?? undefined;
        const classified = classifyProviderErrorBody(error === undefined ? body : { error }, {
          provider: 'byteplus',
        });
        const hasOutput = hasNonEmptyStringField(body.content, 'video_url');
        const hasUsage = hasNonZeroUsage(body.usage, [
          'completion_tokens',
          'total_tokens',
          'output_tokens',
          'billed_tokens',
        ]);
        const confirmedZeroBill =
          classified.failureCategory !== 'unknown' && !hasOutput && !hasUsage;
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          billedCostMicros: confirmedZeroBill ? 0 : null,
          ...(confirmedZeroBill ? { verifiedZeroBill: true } : {}),
        };
      }
      if (body.status !== 'succeeded')
        throw new Error('BytePlus returned an unrecognized task status.');
      const content = providerObject(body.content);
      if (typeof content.video_url !== 'string' || !isPublicHttpsAssetUrl(content.video_url)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      const settled = settledVideoCost(context, body);
      return {
        status: 'succeeded',
        billedCostMicros: settled.billedCostMicros,
        ...(settled.costEvidence ? { costEvidence: settled.costEvidence } : {}),
        outputs: [{ url: content.video_url, mediaType: 'video/mp4', fidelity: 'unverified' }],
      };
    },
  };
}
