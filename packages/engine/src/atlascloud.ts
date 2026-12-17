import { atlasCloudSeedanceTokenRateNano } from '@media-router/catalog';
import {
  isPublicHttpsAssetUrl,
  SubmissionUnknown,
  type AdapterContext,
  type AdapterCostEvidence,
  type ProviderAdapter,
  type ProviderResult,
} from './adapters.js';
import {
  atlasCloudInputFields,
  buildAtlasCloudPayload,
  isAtlasCloudRouteSupported,
  resolveAtlasCloudOutputMeta,
} from './atlascloud-payloads.js';
import { providerFailureError, providerProgress } from './execution-telemetry.js';
import {
  classifyHttpRejection,
  classifyProviderErrorBody,
  credentialsRejected,
  hasNonEmptyOrMalformedArray,
  hasNonZeroUsage,
  preflightRejected,
} from './failure-classification.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { pollProviderJson, providerObject, submitProviderJson } from './provider-http.js';

const ATLASCLOUD_API_BASE = 'https://api.atlascloud.ai/api/v1';

function inferOutputMediaType(
  url: string,
  expectedKind: 'video' | 'image' | 'audio',
  expectedFormat?: string,
): string {
  if (expectedKind === 'video') return 'video/mp4';
  if (expectedKind === 'audio') {
    if (expectedFormat === 'wav') return 'audio/wav';
    if (expectedFormat === 'mp3') return 'audio/mpeg';
    const lower = url.toLowerCase();
    if (lower.includes('.wav')) return 'audio/wav';
    return 'audio/mpeg';
  }
  if (expectedFormat === 'jpeg') return 'image/jpeg';
  if (expectedFormat === 'webp') return 'image/webp';
  if (expectedFormat === 'png') return 'image/png';
  const lower = url.toLowerCase();
  if (lower.includes('.jpg') || lower.includes('.jpeg')) return 'image/jpeg';
  if (lower.includes('.webp')) return 'image/webp';
  return 'image/png';
}

function seedanceObservedCost(
  context: AdapterContext & { upstreamId: string },
  completionTokens: number,
): {
  billedCostMicros: number | null;
  supplierCostMicros?: number;
  costEvidence?: AdapterCostEvidence;
} {
  const args = context.input.input;
  let hasVideoInput: boolean;
  if (args.draftJobId) {
    if (typeof context.draftHasVideoInput !== 'boolean') {
      // Cannot establish whether the finalized owned draft inherited video inputs ($7.80/M vs $14.345/M);
      // fail closed to pending reconciliation rather than recording an unverified authoritative bill.
      return { billedCostMicros: null };
    }
    hasVideoInput = context.draftHasVideoInput;
  } else {
    hasVideoInput =
      Boolean(args.sourceVideo) ||
      (args.references ?? []).some((ref) => ref.type === 'video') ||
      (args.elements ?? []).some((el) => el.video !== undefined);
  }
  const normalizedRes = (
    args.draft ? '480p' : args.draftJobId ? '1080p' : (args.resolution ?? '720p')
  ).toLowerCase() as '480p' | '720p' | '1080p' | '4k';
  const rateNano = atlasCloudSeedanceTokenRateNano(
    context.route.modelId,
    context.route.deploymentId,
    normalizedRes,
    hasVideoInput,
  );
  if (rateNano === null) {
    return { billedCostMicros: null };
  }
  const rawMicrosBig = (BigInt(completionTokens) * rateNano + 999n) / 1_000n;
  if (rawMicrosBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { billedCostMicros: null };
  }
  const rawMicros = Number(rawMicrosBig);
  const cost = customerTariffFloorMicros(context.route, context.input, rawMicros, {
    succeeded: true,
  });
  const costEvidence: AdapterCostEvidence | undefined =
    context.costEvidenceScope && cost.billedCostMicros !== null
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
            reference: `atlascloud-tokens:${
              /^[^\s\u0000-\u001f]{1,180}$/.test(context.upstreamId)
                ? context.upstreamId
                : context.costEvidenceScope.attemptId
            }`,
            basis: 'qualified-actual-usage' as const,
            complete: true,
            currency: 'USD' as const,
            tariffId: context.route.id,
            tariffVersion: 'atlascloud-seedance-video-token',
            qualifiedAccountReference: context.costEvidenceScope.credentialIdentity,
            lines: [
              {
                quantity: completionTokens,
                unitRateMicros: Number(rateNano),
                ratePerUnits: 1_000,
              },
            ],
          },
        }
      : undefined;

  return {
    billedCostMicros: cost.billedCostMicros,
    ...(cost.supplierCostMicros !== null && cost.supplierCostMicros !== cost.billedCostMicros
      ? { supplierCostMicros: cost.supplierCostMicros }
      : {}),
    ...(costEvidence ? { costEvidence } : {}),
  };
}

/**
 * Atlas Cloud aggregator adapter covering video, image, and audio routes across
 * standard (`atlascloud-undisclosed`), US-hosted (`atlascloud-us`), developer
 * (`atlascloud-developer-undisclosed`), and ultra (`atlascloud-ultra-undisclosed`) deployments.
 */
export function createAtlasCloudAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function auth(): Record<string, string> {
    if (!env.ATLASCLOUD_API_KEY) {
      throw credentialsRejected('Configure ATLASCLOUD_API_KEY for Atlas Cloud.');
    }
    return { Authorization: `Bearer ${env.ATLASCLOUD_API_KEY}` };
  }

  return {
    id: 'atlascloud',
    supportedOperations: [
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-image',
      'image-edit',
      'image-upscale',
      'background-remove',
      'text-to-speech',
    ],
    inputFields: atlasCloudInputFields,
    isConfigured: (route, deployment) =>
      route.adapter === 'atlascloud' &&
      deployment.providerId === 'atlascloud' &&
      isAtlasCloudRouteSupported(route.modelId) &&
      Boolean(env.ATLASCLOUD_API_KEY),
    preflight(context) {
      const built = buildAtlasCloudPayload(context);
      return built.ok ? null : built.error;
    },
    async submit(context) {
      const built = buildAtlasCloudPayload(context, { requireDraftUpstreamId: true });
      if (!built.ok) throw preflightRejected(built.error);

      const response = await submitProviderJson(
        request,
        'Atlas Cloud',
        `${ATLASCLOUD_API_BASE}/model/${built.spec.endpoint}`,
        auth(),
        built.spec.body,
      );
      if (typeof response.code === 'number' && response.code >= 400 && response.code < 500) {
        if (response.code === 408) {
          throw new SubmissionUnknown('Atlas Cloud submission timed out before confirmation.');
        }
        throw classifyHttpRejection('Atlas Cloud', response.code, response);
      }
      if (typeof response.code === 'number' && response.code >= 500) {
        throw new SubmissionUnknown('Atlas Cloud submission acceptance could not be confirmed.');
      }
      const data = providerObject(response.data ?? response);
      const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : null;
      if (!id) {
        throw new SubmissionUnknown('Atlas Cloud submission did not return a prediction ID.');
      }
      return { upstreamId: id };
    },
    async poll(context): Promise<ProviderResult> {
      const response = await pollProviderJson(
        request,
        'Atlas Cloud',
        `${ATLASCLOUD_API_BASE}/model/prediction/${encodeURIComponent(context.upstreamId)}`,
        auth(),
      );
      const data = providerObject(response.data ?? response);
      const status = typeof data.status === 'string' ? data.status.toLowerCase() : '';

      if (
        status === 'created' ||
        status === 'queued' ||
        status === 'processing' ||
        status === 'starting' ||
        status === 'unknown'
      ) {
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: status === 'queued' || status === 'created' ? 'queued' : 'processing',
          }),
        };
      }

      if (status === 'cancelled' || status === 'canceled') {
        return {
          status: 'cancelled',
          error:
            'Atlas Cloud cancelled this prediction. Balance holds are released by the provider.',
          billedCostMicros: null,
        };
      }

      if (status === 'failed' || status === 'timeout') {
        const errorCode = data.error_code ?? response.code;
        const rawError = typeof data.error === 'string' ? data.error : '';
        const isPolicy =
          errorCode === 1039 ||
          errorCode === '1039' ||
          /nsfw|moderation|safety|content.?policy/i.test(rawError);
        const classified = isPolicy
          ? {
              failureCategory: 'policy' as const,
              structuredError: providerFailureError('policy', {
                providerCode: 'content_policy_violation',
              }),
              error: 'Atlas Cloud blocked this generation under content moderation.',
            }
          : status === 'timeout'
            ? {
                failureCategory: 'technical' as const,
                structuredError: providerFailureError('technical', { providerCode: 'timeout' }),
                error: 'Atlas Cloud prediction timed out.',
              }
            : classifyProviderErrorBody({
                ...(typeof response.code === 'number' && response.code !== 200
                  ? { code: response.code }
                  : {}),
                ...(typeof response.message === 'string' && response.message.trim()
                  ? { message: response.message }
                  : {}),
                ...data,
              });
        const hasBillableUsage =
          hasNonEmptyOrMalformedArray(data.outputs) ||
          hasNonZeroUsage(data.usage, ['completion_tokens', 'total_tokens', 'output_tokens']) ||
          hasNonZeroUsage(data, ['completion_tokens', 'total_tokens', 'output_tokens']);
        // Atlas Cloud documents that failed, timed-out, and moderation-blocked predictions without
        // delivered outputs or billable usage release balance holds (https://www.atlascloud.ai/docs/billing/refunds).
        return {
          status: 'failed',
          failureCategory: classified.failureCategory,
          structuredError: classified.structuredError,
          error: classified.error,
          ...(hasBillableUsage
            ? { billedCostMicros: null }
            : { billedCostMicros: 0, supplierCostMicros: 0, verifiedZeroBill: true }),
        };
      }

      if (status !== 'completed' && status !== 'succeeded') {
        return {
          status: 'running',
          progress: providerProgress({ providerPhase: 'processing' }),
        };
      }

      const rawOutputs = Array.isArray(data.outputs)
        ? data.outputs.filter((item): item is string => typeof item === 'string')
        : [];
      const nsfwFlags = Array.isArray(data.has_nsfw_contents) ? data.has_nsfw_contents : [];
      if (rawOutputs.length === 0 && nsfwFlags.some((flag) => flag === true)) {
        const hasBillableUsage =
          hasNonZeroUsage(data.usage, ['completion_tokens', 'total_tokens', 'output_tokens']) ||
          hasNonZeroUsage(data, ['completion_tokens', 'total_tokens', 'output_tokens']);
        return {
          status: 'failed',
          failureCategory: 'policy',
          structuredError: providerFailureError('policy', {
            providerCode: 'content_policy_violation',
          }),
          error: 'Atlas Cloud blocked the output under content moderation.',
          ...(hasBillableUsage
            ? { billedCostMicros: null }
            : { billedCostMicros: 0, supplierCostMicros: 0, verifiedZeroBill: true }),
        };
      }

      // Derive output metadata strictly from route + canonical arguments so polling owned-input
      // operations (e.g. BRIA background-remove / image-edit) never depends on signed input URLs.
      const { expectedMediaKind, expectedOutputFormat, isSeedance2x, isDraft } =
        resolveAtlasCloudOutputMeta(context);

      const rawDraftId =
        typeof data.draft_id === 'string' && data.draft_id.trim() ? data.draft_id.trim() : null;
      const providerDraftId = isDraft ? (rawDraftId ?? context.upstreamId) : undefined;

      const settledSeedance = (() => {
        if (!isSeedance2x) return null;
        const usage = providerObject(data.usage);
        const tokenCandidates = [
          data.completion_tokens,
          usage.completion_tokens,
          data.total_tokens,
          usage.total_tokens,
        ];
        const completionTokens =
          tokenCandidates.find(
            (v): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0,
          ) ?? null;
        return completionTokens !== null ? seedanceObservedCost(context, completionTokens) : null;
      })();

      if (rawOutputs.length === 0 || rawOutputs.some((url) => !isPublicHttpsAssetUrl(url))) {
        // Keep a completed upstream render distinct from a provider failure so billable usage
        // (e.g. Seedance completion_tokens) is preserved while delivery fails safely and unsafe
        // URLs are rejected. Without authoritative usage, billedCostMicros stays null and missing
        // delivery prevents listed-price auto-settlement.
        return {
          status: 'succeeded',
          outputs: [],
          error: 'Atlas Cloud returned no usable public HTTPS output URLs.',
          ...(settledSeedance ?? { billedCostMicros: null }),
          ...(providerDraftId ? { providerDraftId } : {}),
        };
      }

      const outputs = rawOutputs.map((url) => ({
        url,
        mediaType: inferOutputMediaType(url, expectedMediaKind, expectedOutputFormat),
        fidelity: 'unverified' as const,
      }));

      if (settledSeedance) {
        return {
          status: 'succeeded',
          outputs,
          ...settledSeedance,
          ...(providerDraftId ? { providerDraftId } : {}),
        };
      }

      return {
        status: 'succeeded',
        outputs,
        billedCostMicros: null,
        ...(providerDraftId ? { providerDraftId } : {}),
      };
    },
  };
}
