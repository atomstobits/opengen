import { atlasCloudSeedanceTokenRateNano } from '@media-router/catalog';
import {
  isPublicHttpsAssetUrl,
  SubmissionRejected,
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
import { whiteMaskUrl } from './mask.js';
import { customerTariffFloorMicros } from './opaque-tariff.js';
import { readPublicAsset } from './output.js';
import {
  parseRetryAfterHeaderMs,
  providerJson,
  providerObject,
  ProviderPollHttpError,
  submitProviderJson,
} from './provider-http.js';

const ATLASCLOUD_API_BASE = 'https://api.atlascloud.ai/api/v1';
const ATLASCLOUD_AMBIGUOUS_SUBMIT_CODES = new Set([
  'internal_error',
  'timeout',
  'provider_overloaded',
]);

/**
 * Parses an Atlas Cloud USD price string/number (e.g. `"0.5114844"`, `"0.0096"`, `"0.028"`, `"0"`)
 * into integer micro-USD using exact BigInt decimal arithmetic, rounding any sub-micro fraction
 * conservatively upward (`ceil`) so authoritative provider charges are never under-collected.
 */
export function parseAtlasCloudPriceMicros(raw: unknown): number | null {
  let text: string;
  if (typeof raw === 'string') {
    text = raw.trim();
  } else if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    text = raw.toString();
  } else {
    return null;
  }
  if (!text || text.length > 64) return null;
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const intPart = match[1]!;
  const fracPart = match[2] ?? '';
  const exp = match[3] !== undefined ? Number(match[3]) : 0;
  if (!Number.isSafeInteger(exp) || exp < -30 || exp > 12) return null;

  const digits = BigInt(`${intPart}${fracPart}`);
  if (digits === 0n) return 0;
  // Value in micro-USD = digits * 10^(6 + exp - fracPart.length)
  const scale = 6 + exp - fracPart.length;
  let microsBig: bigint;
  if (scale >= 0) {
    microsBig = digits * 10n ** BigInt(scale);
  } else {
    const divisor = 10n ** BigInt(-scale);
    microsBig = (digits + divisor - 1n) / divisor;
  }
  if (microsBig < 0n || microsBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(microsBig);
}

function atlasCloudAuthoritativeCost(
  context: AdapterContext & { upstreamId: string },
  data: Record<string, unknown>,
  options: { succeeded: boolean; partialDelivery?: boolean },
): {
  billedCostMicros: number | null;
  supplierCostMicros?: number;
  costEvidence?: AdapterCostEvidence;
} | null {
  const chargeStatus =
    typeof data.charge_status === 'string' ? data.charge_status.trim().toLowerCase() : '';
  if (chargeStatus !== 'charged') return null;
  const providerChargeMicros = parseAtlasCloudPriceMicros(data.price);
  if (providerChargeMicros === null) return null;
  // Never treat a zero placeholder/promo on a succeeded job as an authoritative $0 customer charge;
  // let callers fall through to token/published-tariff settlement instead.
  if (options.succeeded && providerChargeMicros <= 0) return null;

  const cost =
    !options.succeeded || options.partialDelivery
      ? { billedCostMicros: providerChargeMicros, supplierCostMicros: providerChargeMicros }
      : customerTariffFloorMicros(context.route, context.input, providerChargeMicros, {
          succeeded: options.succeeded,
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
            reference: `atlascloud-billing:${
              /^[^\s\u0000-\u001f]{1,180}$/.test(context.upstreamId)
                ? context.upstreamId
                : context.costEvidenceScope.attemptId
            }`,
            basis: 'provider-billed-usd' as const,
            currency: 'USD' as const,
            // Preserve the exact raw supplier amount reported by Atlas Cloud in authoritative
            // billing evidence separately from any non-fee customer tariff floor.
            amountMicros: providerChargeMicros,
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
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    readAsset?: typeof readPublicAsset;
    billingSettleDelayMs?: number;
  } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const readAsset = options.readAsset ?? readPublicAsset;
  const billingSettleDelayMs = Math.max(0, options.billingSettleDelayMs ?? 1_500);

  function auth(): Record<string, string> {
    if (!env.ATLASCLOUD_API_KEY) {
      throw credentialsRejected('Configure ATLASCLOUD_API_KEY for Atlas Cloud.');
    }
    return { Authorization: `Bearer ${env.ATLASCLOUD_API_KEY}` };
  }

  async function fetchPrediction(
    upstreamId: string,
  ): Promise<{ body: Record<string, unknown>; httpStatus: number }> {
    const url = `${ATLASCLOUD_API_BASE}/model/prediction/${encodeURIComponent(upstreamId)}`;
    const response = await request(url, {
      redirect: 'error',
      headers: auth(),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) {
      return { body: await providerJson(response), httpStatus: response.status };
    }
    // Atlas Cloud mirrors upstream 429/4xx/5xx error codes onto the GET /prediction/:id HTTP status
    // even when the JSON body carries the terminal prediction record (`status: "failed"`,
    // `charge_status: "not_charged"`). Accept non-OK JSON ONLY when it matches this exact upstreamId
    // and reports a recognized terminal status so failed predictions settle instead of polling forever.
    const retryAfterMs = parseRetryAfterHeaderMs(response.headers.get('retry-after'));
    let parsedErrorBody: Record<string, unknown> = {};
    try {
      const parsed = await providerJson(response, 512_000);
      parsedErrorBody = parsed;
      const data = providerObject(parsed.data ?? parsed);
      const status = typeof data.status === 'string' ? data.status.toLowerCase() : '';
      if (
        data.id === upstreamId &&
        (status === 'failed' ||
          status === 'timeout' ||
          status === 'cancelled' ||
          status === 'canceled')
      ) {
        return { body: parsed, httpStatus: response.status };
      }
    } catch {
      // Fall through to standard transient status error.
    }
    throw new ProviderPollHttpError('Atlas Cloud', response.status, parsedErrorBody, {
      retryAfterMs,
    });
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
      'text-to-audio',
      'voice-cloning',
      'image-to-audio',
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
      const { endpoint, body } = built.spec;
      // GPT Image edits where a mask is see-through, as we do. Nano Banana 3 edits where it is white.
      if (typeof body.mask_image === 'string')
        body.mask_image = await whiteMaskUrl('Atlas Cloud', body.mask_image, readAsset);

      const response = await submitProviderJson(
        request,
        'Atlas Cloud',
        `${ATLASCLOUD_API_BASE}/model/${endpoint}`,
        auth(),
        body,
        { providerKind: 'atlascloud' },
      );
      const data = providerObject(response.data ?? response);
      const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : null;
      if (typeof response.code === 'number' && response.code >= 400 && response.code < 500) {
        if (response.code === 408 || id) {
          throw new SubmissionUnknown('Atlas Cloud submission acceptance could not be confirmed.');
        }
        throw classifyHttpRejection('Atlas Cloud', response.code, response, {
          providerKind: 'atlascloud',
        });
      }
      if (typeof response.code === 'number' && response.code >= 500 && response.code <= 599) {
        throw new SubmissionUnknown('Atlas Cloud submission acceptance could not be confirmed.');
      }
      if (typeof response.code === 'number' && response.code >= 1000) {
        const classified = classifyProviderErrorBody(response, { provider: 'atlascloud' });
        if (
          !id &&
          classified.failureCategory !== 'unknown' &&
          !(
            classified.providerCode &&
            ATLASCLOUD_AMBIGUOUS_SUBMIT_CODES.has(classified.providerCode)
          )
        ) {
          throw new SubmissionRejected('Atlas Cloud rejected submission.', {
            failureCategory: classified.failureCategory,
            ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
            ...(classified.field ? { field: classified.field } : {}),
            verifiedZeroBill: true,
          });
        }
        throw new SubmissionUnknown('Atlas Cloud submission acceptance could not be confirmed.');
      }
      if (!id) {
        throw new SubmissionUnknown('Atlas Cloud submission did not return a prediction ID.');
      }
      return { upstreamId: id };
    },
    async poll(context): Promise<ProviderResult> {
      let fetched = await fetchPrediction(context.upstreamId);
      let response = fetched.body;
      let httpStatus = fetched.httpStatus;
      let data = providerObject(response.data ?? response);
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

      const isManagedWorkerPoll =
        (context.input.billing ?? 'managed') === 'managed' &&
        (context.pollPurpose === 'worker' ||
          (context.pollPurpose === undefined && Boolean(context.costEvidenceScope)));

      // Atlas Cloud settles prediction billing asynchronously within ~0.5–1s after marking
      // `status: "completed"`, briefly returning `charge_status: "pending"` without `price`.
      // Perform at most one bounded re-read on managed worker polls (with or without fee
      // admission) so authoritative `price` (`provider-billed-usd`) is captured immediately
      // without delaying output refreshes or BYOK jobs.
      if (
        (status === 'completed' || status === 'succeeded') &&
        isManagedWorkerPoll &&
        typeof data.charge_status === 'string' &&
        data.charge_status.trim().toLowerCase() === 'pending'
      ) {
        if (billingSettleDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, billingSettleDelayMs));
        }
        try {
          const settledFetched = await fetchPrediction(context.upstreamId);
          const settledData = providerObject(settledFetched.body.data ?? settledFetched.body);
          const settledStatus =
            typeof settledData.status === 'string' ? settledData.status.toLowerCase() : '';
          if (settledStatus === 'completed' || settledStatus === 'succeeded') {
            fetched = settledFetched;
            response = settledFetched.body;
            httpStatus = settledFetched.httpStatus;
            data = settledData;
          }
        } catch {
          // Best-effort billing re-read failed; preserve the completed outputs and fall back safely.
        }
      }

      const rawChargeStatus =
        typeof data.charge_status === 'string' ? data.charge_status.trim().toLowerCase() : '';
      const parsedPriceMicros = parseAtlasCloudPriceMicros(data.price);
      const hasBillableCharge =
        (rawChargeStatus === 'charged' && (parsedPriceMicros === null || parsedPriceMicros > 0)) ||
        (parsedPriceMicros !== null &&
          parsedPriceMicros > 0 &&
          rawChargeStatus !== 'refunded' &&
          rawChargeStatus !== 'not_charged' &&
          rawChargeStatus !== 'unbilled');

      if (status === 'cancelled' || status === 'canceled') {
        const settledCancel = atlasCloudAuthoritativeCost(context, data, { succeeded: false });
        const hasBillableUsage =
          hasBillableCharge ||
          (parsedPriceMicros !== null && parsedPriceMicros > 0) ||
          rawChargeStatus === 'pending' ||
          hasNonEmptyOrMalformedArray(data.outputs) ||
          hasNonZeroUsage(data.usage, ['completion_tokens', 'total_tokens', 'output_tokens']) ||
          hasNonZeroUsage(data, ['completion_tokens', 'total_tokens', 'output_tokens']);
        const confirmedZeroCancel =
          !settledCancel &&
          !hasBillableUsage &&
          (rawChargeStatus === 'refunded' ||
            rawChargeStatus === 'not_charged' ||
            rawChargeStatus === 'unbilled');
        return {
          status: 'cancelled',
          error:
            'Atlas Cloud cancelled this prediction. Balance holds are released by the provider.',
          ...(settledCancel ??
            (confirmedZeroCancel
              ? { billedCostMicros: 0, supplierCostMicros: 0, verifiedZeroBill: true }
              : {
                  billedCostMicros: null,
                  ...(isManagedWorkerPoll && rawChargeStatus === 'pending'
                    ? { retryAfterMs: 15_000 }
                    : {}),
                })),
        };
      }

      if (status === 'failed' || status === 'timeout') {
        const envelopeCode =
          typeof response.code === 'number' && response.code !== 200 ? response.code : undefined;
        const envelopeMessage =
          typeof response.message === 'string' && response.message.trim()
            ? response.message.trim()
            : undefined;
        const effectiveHttpStatus =
          httpStatus >= 400 && httpStatus <= 599
            ? httpStatus
            : envelopeCode !== undefined && envelopeCode >= 400 && envelopeCode <= 599
              ? envelopeCode
              : undefined;
        const classified =
          status === 'timeout'
            ? (() => {
                const structuredError = providerFailureError('technical', 'timeout');
                return {
                  failureCategory: 'technical' as const,
                  structuredError,
                  error: structuredError.message,
                };
              })()
            : classifyProviderErrorBody(
                {
                  ...data,
                  ...(envelopeCode !== undefined ? { status_code: envelopeCode } : {}),
                  ...(envelopeMessage !== undefined ? { status_msg: envelopeMessage } : {}),
                },
                {
                  provider: 'atlascloud',
                  ...(effectiveHttpStatus !== undefined ? { httpStatus: effectiveHttpStatus } : {}),
                },
              );
        const settledFailure = hasBillableCharge
          ? atlasCloudAuthoritativeCost(context, data, { succeeded: false })
          : null;
        const hasBillableUsage =
          hasBillableCharge ||
          rawChargeStatus === 'pending' ||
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
          ...(settledFailure
            ? settledFailure
            : hasBillableUsage
              ? {
                  billedCostMicros: null,
                  ...(isManagedWorkerPoll && rawChargeStatus === 'pending'
                    ? { retryAfterMs: 15_000 }
                    : {}),
                }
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
        const settledPolicy = hasBillableCharge
          ? atlasCloudAuthoritativeCost(context, data, { succeeded: false })
          : null;
        const hasBillableUsage =
          hasBillableCharge ||
          rawChargeStatus === 'pending' ||
          hasNonZeroUsage(data.usage, ['completion_tokens', 'total_tokens', 'output_tokens']) ||
          hasNonZeroUsage(data, ['completion_tokens', 'total_tokens', 'output_tokens']);
        const structuredError = providerFailureError('policy', 'output_moderated');
        return {
          status: 'failed',
          failureCategory: 'policy',
          structuredError,
          error: structuredError.message,
          ...(settledPolicy
            ? settledPolicy
            : hasBillableUsage
              ? {
                  billedCostMicros: null,
                  ...(isManagedWorkerPoll && rawChargeStatus === 'pending'
                    ? { retryAfterMs: 15_000 }
                    : {}),
                }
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

      const requestedCount =
        typeof context.input.input.count === 'number' &&
        Number.isInteger(context.input.input.count) &&
        context.input.input.count > 1
          ? context.input.input.count
          : 1;
      const partialDelivery = rawOutputs.length > 0 && rawOutputs.length < requestedCount;

      const settledAuthoritative = atlasCloudAuthoritativeCost(context, data, {
        succeeded: true,
        partialDelivery,
      });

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

      const settledSuccess = settledAuthoritative ?? settledSeedance;

      if (rawOutputs.length === 0 || rawOutputs.some((url) => !isPublicHttpsAssetUrl(url))) {
        // Keep a completed upstream render distinct from a provider failure so billable usage
        // (e.g. authoritative data.price or Seedance completion_tokens) is preserved while delivery
        // fails safely and unsafe URLs are rejected. Without authoritative usage, billedCostMicros
        // stays null and missing delivery prevents listed-price auto-settlement.
        return {
          status: 'succeeded',
          outputs: [],
          error: 'Atlas Cloud returned no usable public HTTPS output URLs.',
          ...(settledSuccess ?? {
            billedCostMicros: null,
            ...(isManagedWorkerPoll && rawChargeStatus === 'pending'
              ? { retryAfterMs: 15_000 }
              : {}),
          }),
          ...(providerDraftId ? { providerDraftId } : {}),
        };
      }

      const outputs = rawOutputs.map((url) => ({
        url,
        mediaType: inferOutputMediaType(url, expectedMediaKind, expectedOutputFormat),
        fidelity: 'unverified' as const,
      }));

      if (settledSuccess) {
        return {
          status: 'succeeded',
          outputs,
          ...settledSuccess,
          ...(providerDraftId ? { providerDraftId } : {}),
        };
      }

      return {
        status: 'succeeded',
        outputs,
        billedCostMicros: null,
        ...(isManagedWorkerPoll && rawChargeStatus === 'pending' ? { retryAfterMs: 15_000 } : {}),
        ...(providerDraftId ? { providerDraftId } : {}),
      };
    },
    async pollBilling(context) {
      const { body: response } = await fetchPrediction(context.upstreamId);
      const data = providerObject(response.data ?? response);
      const succeeded =
        context.terminalStatus !== 'failed' && context.terminalStatus !== 'cancelled';
      const rawOutputs = Array.isArray(data.outputs)
        ? data.outputs.filter((item): item is string => typeof item === 'string')
        : [];
      const requestedCount =
        typeof context.input.input.count === 'number' &&
        Number.isInteger(context.input.input.count) &&
        context.input.input.count > 1
          ? context.input.input.count
          : 1;
      const partialDelivery = rawOutputs.length > 0 && rawOutputs.length < requestedCount;
      const settled = atlasCloudAuthoritativeCost(context, data, {
        succeeded,
        partialDelivery,
      });
      if (settled) return settled;

      const { isSeedance2x } = resolveAtlasCloudOutputMeta(context);
      if (succeeded && isSeedance2x) {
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
        if (completionTokens !== null) {
          return seedanceObservedCost(context, completionTokens);
        }
      }
      const rawStatus = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
      const rawChargeStatus =
        typeof data.charge_status === 'string' ? data.charge_status.trim().toLowerCase() : '';
      const parsedPriceMicros = parseAtlasCloudPriceMicros(data.price);
      const priceMalformed =
        data.price !== undefined &&
        data.price !== null &&
        data.price !== '' &&
        parsedPriceMicros === null;
      const nsfwFlags = Array.isArray(data.has_nsfw_contents) ? data.has_nsfw_contents : [];
      const isTerminalFailurePayload =
        rawStatus === 'failed' ||
        rawStatus === 'timeout' ||
        ((rawStatus === 'completed' || rawStatus === 'succeeded') &&
          rawOutputs.length === 0 &&
          nsfwFlags.some((flag) => flag === true));
      const hasBillableCharge =
        (rawChargeStatus === 'charged' && (parsedPriceMicros === null || parsedPriceMicros > 0)) ||
        (parsedPriceMicros !== null &&
          parsedPriceMicros > 0 &&
          rawChargeStatus !== 'refunded' &&
          rawChargeStatus !== 'not_charged' &&
          rawChargeStatus !== 'unbilled');
      const hasBillableUsage =
        priceMalformed ||
        hasBillableCharge ||
        hasNonEmptyOrMalformedArray(data.outputs) ||
        hasNonZeroUsage(data.usage, ['completion_tokens', 'total_tokens', 'output_tokens']) ||
        hasNonZeroUsage(data, ['completion_tokens', 'total_tokens', 'output_tokens']);
      if (
        !succeeded &&
        !hasBillableUsage &&
        (rawChargeStatus === 'refunded' ||
          rawChargeStatus === 'not_charged' ||
          rawChargeStatus === 'unbilled' ||
          (context.terminalStatus === 'failed' &&
            isTerminalFailurePayload &&
            rawChargeStatus !== 'pending' &&
            rawChargeStatus !== 'charged'))
      ) {
        return { billedCostMicros: 0, supplierCostMicros: 0, verifiedZeroBill: true };
      }
      return {
        billedCostMicros: null,
        ...(rawChargeStatus === 'pending' ? { retryAfterMs: 15_000 } : {}),
      };
    },
  };
}
