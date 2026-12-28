import { spokenText, isFalAudioTask } from '@media-router/contracts';
import {
  resolveRouteUpstreamModelId,
  type Deployment,
  type GenerateInput,
  type Rate,
  type Route,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import {
  atlasCloudFramesCostExtra,
  billableCharacterCount,
  boundedManagedRouteQuote,
  boundedTokenEstimate,
  estimateCharacterCostMicros,
  resolveAtlasCloudGptImage25DeveloperTier,
  resolveAtlasCloudSeedreamTier,
  type InputMediaHints,
} from '@media-router/catalog';
import { isMiniMaxImageModel } from './minimax-image.js';
import { isMiniMaxTtsModel } from './minimax-tts.js';

/**
 * Providers whose task/prediction APIs do not return authoritative per-request USD charges
 * (or where billing-events polling is unconfigured). On verified output delivery, OpenGen can
 * settle the customer immediately at the agreed frozen published tariff while leaving
 * `upstream_cost_micros = null` for independent supplier-invoice reconciliation.
 */
export const OPAQUE_TARIFF_ADAPTERS = new Set([
  'runway',
  'replicate',
  'minimax',
  'fal',
  'bfl',
  'elevenlabs',
  'atlascloud',
  'meta',
]);

/**
 * Catalog provider adapters eligible for verified-delivery listed-price fallback when exact
 * provider billing/usage is absent, ambiguous, malformed, or times out in deferred billing
 * polling. Synthetic test adapters (e.g. `fixture`) are deliberately excluded.
 */
export const LISTED_PRICE_FALLBACK_ADAPTERS = new Set([
  'alibaba',
  'atlascloud',
  'bfl',
  'byteplus',
  'elevenlabs',
  'fal',
  'google',
  'kling',
  'meta',
  'minimax',
  'openai',
  'pika',
  'replicate',
  'runway',
  'xai',
]);

const BFL_OPAQUE_IMAGE_MODELS = new Set(['flux-3-image', 'flux-3-image-klein']);
const BYTEPLUS_OPAQUE_TTS_MODELS = new Set(['dola-seed-tts-3.0']);
const XAI_OPAQUE_TTS_MODELS = new Set(['grok-tts']);

export interface OpaquePublishedTariffQuote {
  readonly routeId: string;
  readonly operation: GenerateInput['operation'];
  readonly resolution: string | null;
  readonly unit: 'output-second' | 'image' | 'character-1k' | 'model' | 'session-second';
  readonly unitRateMicros: number;
  readonly quantity: number;
  readonly amountMicros: number;
}

export type ListedPriceFallbackQuote =
  | {
      readonly kind: 'published-tariff';
      readonly tariff: OpaquePublishedTariffQuote;
      readonly amountMicros: number;
    }
  | {
      readonly kind: 'listed-quote';
      readonly amountMicros: number;
    };

export function isListedPriceFallbackRoute(
  route: Pick<Route, 'adapter'>,
  deployment?: Pick<Deployment, 'providerId'> | null,
): boolean {
  if (!route.adapter || !LISTED_PRICE_FALLBACK_ADAPTERS.has(route.adapter)) return false;
  if (deployment && !LISTED_PRICE_FALLBACK_ADAPTERS.has(deployment.providerId)) return false;
  return true;
}

export function isOpaqueBillingRoute(route: Pick<Route, 'adapter' | 'upstreamModelId'>): boolean {
  if (!route.adapter) return false;
  // BytePlus Voice Seed TTS 3.0 HTTP streaming and xAI POST /v1/tts return audio without per-request
  // usage/billing fields, so verified audio delivery settles at the agreed published character tariff.
  if (route.adapter === 'byteplus' && BYTEPLUS_OPAQUE_TTS_MODELS.has(route.upstreamModelId))
    return true;
  if (route.adapter === 'xai' && XAI_OPAQUE_TTS_MODELS.has(route.upstreamModelId)) return true;
  if (!OPAQUE_TARIFF_ADAPTERS.has(route.adapter)) return false;
  // First-party MiniMax H3 Image auto-settles from conserved token usage; first-party MiniMax T2A v2
  // auto-settles from returned extra_info.usage_characters.
  if (
    route.adapter === 'minimax' &&
    (isMiniMaxImageModel(route.upstreamModelId) || isMiniMaxTtsModel(route.upstreamModelId))
  )
    return false;
  // First-party BFL FLUX 3 Video returns exact settled credits in get_result.cost; only BFL
  // image endpoints (flux-3-image, flux-3-image-klein) omit cost on poll responses.
  if (route.adapter === 'bfl' && !BFL_OPAQUE_IMAGE_MODELS.has(route.upstreamModelId)) return false;
  // Atlas Cloud Seedance 2.x routes return exact completion_tokens on prediction completion.
  if (route.adapter === 'atlascloud' && route.upstreamModelId.startsWith('bytedance/seedance-2.'))
    return false;
  return true;
}

function publishedRateForRoute(
  route: Route,
  operation: GenerateInput['operation'],
  resolution: string | undefined,
): Rate | undefined {
  const target = (resolution ?? '').toLowerCase();
  const specific = route.rates.find(
    (rate) => rate.operation === operation && (rate.resolution ?? '').toLowerCase() === target,
  );
  if (specific) return specific;
  return route.rates.find(
    (rate) => !rate.operation && (rate.resolution ?? '').toLowerCase() === target,
  );
}

function isAtlasSequentialSeedream(
  route: Pick<Route, 'adapter' | 'modelId'>,
  input: GenerateInput,
): boolean {
  return (
    route.adapter === 'atlascloud' &&
    (route.modelId === 'bytedance/seedream-5.0-lite' ||
      route.modelId === 'bytedance/seedream-4.5' ||
      route.modelId === 'bytedance/seedream-4.0') &&
    (input.input.count ?? 1) > 1
  );
}

const OPTION_TIERED_3D_MODELS = new Set([
  'tripo/tripo-h3.5',
  'tripo/tripo-h3.1',
  'meshy/meshy-7.5',
  'meshy/meshy-7-retexture',
  'bytedance/seed3d-3.0',
  'tencent/hunyuan-3d-3.6',
  'tencent/hunyuan-3d-3.1-pro',
  'tencent/hunyuan-3d-3.1-rapid',
  'hyper3d/rodin-2.5',
  'hyper3d/rodin-2',
  'speridlabs/idol-max',
]);

function isThreeDOp(operation: GenerateInput['operation']): boolean {
  return (
    operation === 'text-to-3d' ||
    operation === 'image-to-3d' ||
    operation === '3d-retexture' ||
    operation === '3d-rig'
  );
}

function hasUnpricedModelExtras(route: Route, input: GenerateInput): boolean {
  const args = input.input;
  const upstream = resolveRouteUpstreamModelId(route, input.operation);
  const count = args.count ?? 1;
  return Boolean(
    (isThreeDOp(input.operation) && OPTION_TIERED_3D_MODELS.has(route.modelId)) ||
    args.draft ||
    args.draftJobId ||
    args.targetAudio ||
    args.layers ||
    args.thinking ||
    args.grounding ||
    args.shots?.length ||
    args.codec ||
    args.bitrateMode ||
    ((upstream === 'grok-imagine-image-2.0' ||
      upstream === 'xai/grok-imagine-image/v2.0/text-to-image') &&
      (count !== 1 || ![undefined, 'low'].includes(args.quality))) ||
    (route.adapter === 'minimax' &&
      !upstream.startsWith('MiniMax-H3-Image') &&
      args.promptExpansion !== undefined &&
      (upstream !== 'MiniMax-H3-Max' ||
        ![false, 'none', 'disabled'].includes(args.promptExpansion))) ||
    ((upstream === 'minimax/h3-max/text-to-video' ||
      upstream === 'minimax/h3-max-turbo/text-to-video' ||
      upstream === 'minimax/h3/text-to-video' ||
      upstream === 'minimax/h3/image-to-video') &&
      ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion)) ||
    (route.adapter === 'fal' &&
      route.modelId === 'google/nano-banana-2' &&
      args.thinkingLevel === 'high') ||
    (route.adapter === 'fal' &&
      route.modelId === 'bfl/flux-3-klein' &&
      args.aspectRatio !== undefined &&
      args.aspectRatio !== 'auto' &&
      args.aspectRatio !== '1:1') ||
    atlasCloudFramesCostExtra(route, input.operation) ||
    // Thinking and the prompt change the price of every request except an upscale.
    (route.adapter === 'atlascloud' &&
      route.modelId === 'google/nano-banana-3' &&
      input.operation !== 'image-upscale') ||
    (route.adapter === 'atlascloud' &&
      route.modelId === 'xai/grok-imagine-image-2.0' &&
      ![undefined, 'low'].includes(args.quality)) ||
    (route.adapter === 'atlascloud' &&
      (route.modelId === 'minimax/h3' || route.modelId === 'minimax/h3-max') &&
      ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion)) ||
    (route.adapter === 'atlascloud' &&
      route.deploymentId === 'atlascloud-developer-undisclosed' &&
      (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
        route.modelId === 'openai/gpt-image-2.5-flare') &&
      (![undefined, 'auto', 'medium'].includes(args.quality) ||
        args.aspectRatio === 'auto' ||
        args.aspectRatio === 'source')) ||
    isAtlasSequentialSeedream(route, input),
  );
}

/**
 * Computes the deterministic public list-tariff breakdown for any route with a qualified fixed
 * `image`, `output-second`, or `character-1k` rate. Mirrors `quote()` exclusions so only complete,
 * fixed-tariff managed configurations qualify; returns null for BYOK, token-billed routes,
 * variable-input edits/references, custom sizes, or special unpriced modes.
 */
export function publishedTariffQuote(
  route: Route,
  input: GenerateInput,
  options: { observedQuantity?: number | null } = {},
): OpaquePublishedTariffQuote | null {
  if ((input.billing ?? 'managed') !== 'managed') return null;
  const args = input.input;
  const isAtlasGpt25Dev =
    route.adapter === 'atlascloud' &&
    route.deploymentId === 'atlascloud-developer-undisclosed' &&
    (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
      route.modelId === 'openai/gpt-image-2.5-flare');
  const gptDevTier = isAtlasGpt25Dev ? resolveAtlasCloudGptImage25DeveloperTier(args) : null;
  if (isAtlasGpt25Dev && (!gptDevTier || gptDevTier.dynamic)) return null;
  const rate = publishedRateForRoute(
    route,
    input.operation,
    gptDevTier ? gptDevTier.tier : args.resolution,
  );
  if (!rate) return null;

  const singleUtilityImageInput =
    (input.operation === 'background-remove' || input.operation === 'image-upscale') &&
    args.references?.length === 1 &&
    args.references[0]?.type === 'image';
  const freeVoiceCloneAudioInput =
    (input.operation === 'text-to-speech' || input.operation === 'voice-cloning') &&
    (route.modelId === 'alibaba/cosyvoice-v3-flash' ||
      route.modelId === 'alibaba/cosyvoice-v3-plus' ||
      route.modelId === 'qwen/qwen3-tts') &&
    args.references?.length === 1 &&
    args.references[0]?.type === 'audio';
  const freeMuseImageAudioRefs =
    route.modelId === 'meta/muse-video-2' &&
    input.operation === 'reference-to-video' &&
    Boolean(args.references?.length) &&
    args.references!.every((ref) => ref.type === 'image' || ref.type === 'audio');
  const standard3dInput =
    isThreeDOp(input.operation) &&
    !OPTION_TIERED_3D_MODELS.has(route.modelId) &&
    (input.operation === 'image-to-3d' ||
      input.operation === '3d-retexture' ||
      input.operation === '3d-rig');
  const isWorldSession = input.operation === 'world-session';
  const extraInputs = Boolean(
    (args.references?.length &&
      !singleUtilityImageInput &&
      !freeVoiceCloneAudioInput &&
      !freeMuseImageAudioRefs &&
      !standard3dInput &&
      !isWorldSession) ||
    args.sourceVideo ||
    (args.sourceMesh && !standard3dInput) ||
    args.mask ||
    args.elements?.length ||
    args.keyframes?.length ||
    input.previousJobId,
  );
  if (extraInputs || args.size) return null;

  const count = args.count ?? 1;
  if (hasUnpricedModelExtras(route, input)) return null;

  if (rate.unit === 'character-1k') {
    if (typeof args.prompt !== 'string' || args.prompt.trim().length === 0) return null;
    const total = estimateCharacterCostMicros(
      route,
      rate.usdMicros,
      spokenText(input.operation, args.prompt),
    );
    const quantity = billableCharacterCount(route, spokenText(input.operation, args.prompt));
    if (total === null || !Number.isSafeInteger(total) || total < 0 || quantity <= 0) return null;
    return {
      routeId: route.id,
      operation: input.operation,
      resolution: rate.resolution ?? args.resolution ?? null,
      unit: 'character-1k',
      unitRateMicros: rate.usdMicros,
      quantity,
      amountMicros: total,
    };
  }

  let quantity: number | null;
  let unit: 'output-second' | 'image' | 'model' | 'session-second';
  if (rate.unit === 'output-second') {
    unit = 'output-second';
    const requested =
      typeof args.duration === 'number' && Number.isInteger(args.duration) && args.duration > 0
        ? args.duration
        : null;
    if (requested === null) return null;
    const observed = options.observedQuantity;
    quantity =
      typeof observed === 'number' && Number.isFinite(observed) && observed > requested
        ? observed
        : requested;
  } else if (rate.unit === 'session-second') {
    unit = 'session-second';
    // Never floor short world sessions to maxDurationSeconds when observed active seconds are absent.
    const observed = options.observedQuantity;
    if (typeof observed !== 'number' || !Number.isFinite(observed) || observed <= 0) return null;
    const sessionCaps = getGenerationDefinition(route.modelId, 'world-session')?.capabilities
      .session;
    const minSeconds = sessionCaps?.minBillableSeconds ?? 1;
    const maxSeconds = Math.min(
      sessionCaps?.maxDurationSeconds ?? 3600,
      args.maxDurationSeconds ?? sessionCaps?.maxDurationSeconds ?? 3600,
    );
    quantity = Math.max(minSeconds, Math.min(maxSeconds, Math.ceil(observed)));
  } else if (rate.unit === 'image') {
    unit = 'image';
    quantity = Number.isInteger(count) && count > 0 ? count : null;
  } else if (rate.unit === 'model') {
    unit = 'model';
    quantity = Number.isInteger(count) && count > 0 ? count : null;
  } else {
    return null;
  }
  if (quantity === null) return null;

  const rawTotal = Math.ceil(rate.usdMicros * quantity);
  const RUNWAY_CREDIT_MICROS = 10_000;
  const total =
    route.adapter === 'runway' &&
    route.modelId === 'kling/kling-4.5-preview' &&
    unit === 'output-second'
      ? Math.ceil(rawTotal / RUNWAY_CREDIT_MICROS) * RUNWAY_CREDIT_MICROS
      : rawTotal;
  if (!Number.isSafeInteger(total) || total < 0) return null;
  return {
    routeId: route.id,
    operation: input.operation,
    resolution: rate.resolution ?? args.resolution ?? null,
    unit,
    unitRateMicros: rate.usdMicros,
    quantity,
    amountMicros: total,
  };
}

export function publishedTariffChargeMicros(
  route: Route,
  input: GenerateInput,
  options: { observedQuantity?: number | null } = {},
): number | null {
  return publishedTariffQuote(route, input, options)?.amountMicros ?? null;
}

/**
 * Floors a provider-reported settlement amount at the qualified public list tariff so private
 * operator/account discounts are never disclosed in customer charges, while keeping the raw
 * provider-reported charge in `supplierCostMicros` for private operator accounting.
 * Confirmed zero-cost failures (`succeeded === false && providerCostMicros === 0`) still settle 0.
 *
 * Character-billed TTS routes (`unit === 'character-1k'`) are not floored to the raw input
 * character estimate because providers may legitimately meter fewer characters after tag stripping
 * or text normalization; authoritative pre-discount charges settle directly while
 * `publishedTariffQuote()` remains the reservation and missing-billing fallback basis.
 */
export function customerTariffFloorMicros(
  route: Route,
  input: GenerateInput,
  providerCostMicros: number | null,
  options: { succeeded: boolean; observedQuantity?: number | null },
): { billedCostMicros: number | null; supplierCostMicros: number | null } {
  if (providerCostMicros === null) return { billedCostMicros: null, supplierCostMicros: null };
  if (!options.succeeded && providerCostMicros === 0) {
    return { billedCostMicros: 0, supplierCostMicros: 0 };
  }
  const quote = publishedTariffQuote(route, input, {
    observedQuantity: options.observedQuantity,
  });
  const tariff = quote && quote.unit !== 'character-1k' ? quote.amountMicros : null;
  return {
    billedCostMicros: tariff !== null ? Math.max(tariff, providerCostMicros) : providerCostMicros,
    supplierCostMicros: providerCostMicros,
  };
}

const RUNWAY_CREDIT_MICROS = 10_000;

/**
 * Computes the deterministic customer charge breakdown for an opaque-provider job whose output
 * delivery has been verified (`delivery_status === 'available'`). Mirrors `quote()` exclusions
 * so only complete, fixed-tariff configurations qualify; returns null for token-billed routes,
 * variable-input edits/references, custom sizes, or special unpriced modes.
 */
function seedAudioDeliveredTariffQuote(
  route: Route,
  input: GenerateInput,
  options?: { inputMedia?: InputMediaHints },
): OpaquePublishedTariffQuote | null {
  if (
    route.modelId !== 'bytedance/seed-audio-1.5' ||
    !['text-to-speech', 'text-to-audio', 'voice-cloning', 'image-to-audio'].includes(
      input.operation,
    ) ||
    (route.adapter !== 'byteplus' && route.adapter !== 'fal' && route.adapter !== 'atlascloud')
  ) {
    return null;
  }
  if ((input.billing ?? 'managed') !== 'managed') return null;
  const rawDelivered = options?.inputMedia?.deliveredOutputDurationSeconds;
  if (typeof rawDelivered !== 'number' || !Number.isFinite(rawDelivered) || rawDelivered <= 0) {
    return null;
  }
  const rate = publishedRateForRoute(route, input.operation, '');
  if (!rate || rate.unit !== 'output-second') return null;
  const billedSeconds = Math.min(360, rawDelivered);
  const amountMicros = Math.ceil(Number((billedSeconds * rate.usdMicros).toFixed(6)));
  if (!Number.isSafeInteger(amountMicros) || amountMicros <= 0) return null;
  const isExactWholeSeconds =
    Number.isSafeInteger(billedSeconds) &&
    billedSeconds >= 1 &&
    billedSeconds * rate.usdMicros === amountMicros;
  return {
    routeId: route.id,
    operation: input.operation,
    resolution: null,
    unit: 'output-second',
    unitRateMicros: isExactWholeSeconds ? rate.usdMicros : amountMicros,
    quantity: isExactWholeSeconds ? billedSeconds : 1,
    amountMicros,
  };
}

function atlasSequentialSeedreamTariffQuote(
  route: Route,
  input: GenerateInput,
  options?: { inputMedia?: InputMediaHints },
): OpaquePublishedTariffQuote | null {
  if (!isAtlasSequentialSeedream(route, input)) return null;
  if ((input.billing ?? 'managed') !== 'managed') return null;
  if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
  const maxCount = input.input.count ?? 1;
  if (!Number.isInteger(maxCount) || maxCount <= 1) return null;
  const delivered = options?.inputMedia?.deliveredOutputCount;
  if (
    typeof delivered !== 'number' ||
    !Number.isInteger(delivered) ||
    delivered < 1 ||
    delivered > maxCount
  ) {
    return null;
  }
  const tier = resolveAtlasCloudSeedreamTier(route.modelId, input.input);
  if (!tier) return null;
  const rate = publishedRateForRoute(route, input.operation, tier);
  if (!rate || rate.unit !== 'image') return null;
  const amountMicros = rate.usdMicros * delivered;
  if (!Number.isSafeInteger(amountMicros) || amountMicros <= 0) return null;
  return {
    routeId: route.id,
    operation: input.operation,
    resolution: tier,
    unit: 'image',
    unitRateMicros: rate.usdMicros,
    quantity: delivered,
    amountMicros,
  };
}

function atlasCompositePublishedTariffQuote(
  route: Route,
  input: GenerateInput,
  options?: { inputMedia?: InputMediaHints },
): OpaquePublishedTariffQuote | null {
  if (route.adapter !== 'atlascloud' || !isOpaqueBillingRoute(route)) return null;
  if ((input.billing ?? 'managed') !== 'managed') return null;
  if (route.modelId === 'bytedance/seed-audio-1.5') return null;
  const composite =
    boundedTokenEstimate(route, input, options) ??
    boundedManagedRouteQuote(route, input, {
      ...options,
      settlementMode: 'settlement',
    });
  if (
    !composite ||
    !Number.isSafeInteger(composite.estimatedCostMicros) ||
    composite.estimatedCostMicros <= 0
  ) {
    return null;
  }
  const amountMicros = composite.estimatedCostMicros;
  const isImageOp =
    input.operation === 'text-to-image' ||
    input.operation === 'image-edit' ||
    input.operation === 'image-upscale' ||
    input.operation === 'background-remove';
  const unit: OpaquePublishedTariffQuote['unit'] = isImageOp ? 'image' : 'output-second';
  const rawCount = isAtlasSequentialSeedream(route, input)
    ? (options?.inputMedia?.deliveredOutputCount ?? 0)
    : (input.input.count ?? 1);
  const canDivideByCount =
    isImageOp && Number.isSafeInteger(rawCount) && rawCount >= 1 && amountMicros % rawCount === 0;
  const quantity = canDivideByCount ? rawCount : 1;
  const unitRateMicros = canDivideByCount ? amountMicros / rawCount : amountMicros;
  const resolution =
    typeof input.input.resolution === 'string' && input.input.resolution.trim().length > 0
      ? input.input.resolution.trim()
      : null;
  return {
    routeId: route.id,
    operation: input.operation,
    resolution,
    unit,
    unitRateMicros,
    quantity,
    amountMicros,
  };
}

function isRunwaySeedanceModel(route: Pick<Route, 'adapter' | 'upstreamModelId'>): boolean {
  return (
    route.adapter === 'runway' &&
    (route.upstreamModelId === 'seedance2_6' ||
      route.upstreamModelId === 'seedance2_5' ||
      route.upstreamModelId === 'seedance2_5_flash')
  );
}

function hasExactRunwaySeedanceUsage(
  route: Pick<Route, 'adapter' | 'upstreamModelId'>,
  input: GenerateInput,
  media: InputMediaHints | undefined,
): boolean {
  const args = input.input;
  const positive = (v: number | null | undefined): boolean =>
    typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (args.draftJobId) {
    const outSec = media?.draftOutputDurationSeconds;
    const inSec = media?.draftInputVideoSeconds;
    return positive(outSec) && typeof inSec === 'number' && Number.isFinite(inSec) && inSec >= 0;
  }
  if (typeof args.duration !== 'number' && !positive(media?.deliveredOutputDurationSeconds)) {
    return false;
  }
  if (args.sourceVideo && !positive(media?.sourceVideoDurationSeconds)) {
    return false;
  }
  const videoRefCount = (args.references ?? []).filter((ref) => ref.type === 'video').length;
  for (let i = 0; i < videoRefCount; i += 1) {
    if (!positive(media?.referenceVideoDurationsSeconds?.[i])) return false;
  }
  const videoElCount = (args.elements ?? []).filter((el) => el.video !== undefined).length;
  for (let i = 0; i < videoElCount; i += 1) {
    if (!positive(media?.elementVideoDurationsSeconds?.[i])) return false;
  }
  if (
    (route.upstreamModelId === 'seedance2_6' || route.upstreamModelId === 'seedance2_5') &&
    !args.draft &&
    (input.operation === 'video-edit' || input.operation === 'video-extend')
  ) {
    const delivered = media?.deliveredOutputVideoDimensions;
    const source = media?.sourceVideoDimensions;
    const hasDelivered = Boolean(
      delivered && positive(delivered.width) && positive(delivered.height),
    );
    const hasUnambiguousSource = Boolean(
      source &&
      positive(source.width) &&
      positive(source.height) &&
      ((Math.min(source.width, source.height) <= 720 &&
        Math.max(source.width, source.height) <= 1_280) ||
        (Math.min(source.width, source.height) > 720 && source.width * source.height > 1_050_000)),
    );
    if (!hasDelivered && !hasUnambiguousSource) return false;
  }
  return true;
}

function runwaySeedancePublishedTariffQuote(
  route: Route,
  input: GenerateInput,
  options?: { inputMedia?: InputMediaHints },
): OpaquePublishedTariffQuote | null {
  if ((input.billing ?? 'managed') !== 'managed' || !isRunwaySeedanceModel(route)) return null;
  const args = input.input;
  if (
    args.size ||
    args.mask ||
    args.keyframes?.length ||
    input.previousJobId ||
    args.codec ||
    args.bitrateMode ||
    args.targetAudio ||
    args.layers ||
    args.thinking ||
    args.grounding ||
    args.shots?.length
  ) {
    return null;
  }
  if (!hasExactRunwaySeedanceUsage(route, input, options?.inputMedia)) return null;
  const bounded = boundedManagedRouteQuote(route, input, {
    ...options,
    settlementMode: 'settlement',
  });
  if (
    !bounded ||
    !Number.isSafeInteger(bounded.estimatedCostMicros) ||
    bounded.estimatedCostMicros <= 0 ||
    bounded.estimatedCostMicros % RUNWAY_CREDIT_MICROS !== 0
  ) {
    return null;
  }
  const credits = bounded.estimatedCostMicros / RUNWAY_CREDIT_MICROS;
  let resolution: string;
  if (args.draftJobId) {
    resolution = '1080p';
  } else if (args.draft) {
    resolution = '480p';
  } else if (input.operation === 'video-edit' || input.operation === 'video-extend') {
    if (route.upstreamModelId === 'seedance2_5_flash') {
      resolution = '720p';
    } else {
      const delivered = options?.inputMedia?.deliveredOutputVideoDimensions;
      const source = options?.inputMedia?.sourceVideoDimensions;
      const validDims = (
        dims: { width: number; height: number } | null | undefined,
      ): dims is { width: number; height: number } =>
        Boolean(
          dims &&
          Number.isFinite(dims.width) &&
          Number.isFinite(dims.height) &&
          dims.width > 0 &&
          dims.height > 0,
        );
      if (validDims(delivered)) {
        const pixels = delivered.width * delivered.height;
        resolution =
          pixels <= 1_050_000 && Math.max(delivered.width, delivered.height) <= 1_500
            ? '720p'
            : '1080p';
      } else if (validDims(source)) {
        resolution =
          Math.min(source.width, source.height) <= 720 &&
          Math.max(source.width, source.height) <= 1_280
            ? '720p'
            : '1080p';
      } else {
        return null;
      }
    }
  } else {
    const rawRes = (args.resolution ?? '720p').toLowerCase();
    resolution = rawRes === '4k' ? '4K' : rawRes;
  }
  return {
    routeId: route.id,
    operation: input.operation,
    resolution,
    unit: 'output-second',
    unitRateMicros: RUNWAY_CREDIT_MICROS,
    quantity: credits,
    amountMicros: bounded.estimatedCostMicros,
  };
}

export function opaquePublishedTariffQuote(
  route: Route,
  input: GenerateInput,
  options?: { inputMedia?: InputMediaHints },
): OpaquePublishedTariffQuote | null {
  if (!isOpaqueBillingRoute(route)) return null;
  if (
    isFalAudioTask(input.operation) &&
    route.adapter === 'fal' &&
    route.modelId === 'bytedance/seed-audio-1.5'
  ) {
    const measured = boundedManagedRouteQuote(route, input, {
      ...options,
      settlementMode: 'settlement',
    });
    if (!measured) return null;
    return {
      routeId: route.id,
      operation: input.operation,
      resolution: null,
      unit: 'output-second',
      unitRateMicros: measured.estimatedCostMicros,
      quantity: 1,
      amountMicros: measured.estimatedCostMicros,
    };
  }
  if (isRunwaySeedanceModel(route)) {
    return runwaySeedancePublishedTariffQuote(route, input, options);
  }
  if (route.modelId === 'bytedance/seed-audio-1.5') {
    return seedAudioDeliveredTariffQuote(route, input, options);
  }
  if (isAtlasSequentialSeedream(route, input)) {
    return atlasSequentialSeedreamTariffQuote(route, input, options);
  }
  if (route.modelId === 'kling/kling-4.5-preview') {
    if ((input.billing ?? 'managed') !== 'managed') return null;
    if (input.operation !== 'text-to-video' && input.operation !== 'image-to-video') return null;
    const args = input.input;
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count !== 1) return null;
    if (route.adapter === 'runway') {
      if (args.draftJobId) {
        if (args.draft) return null;
        if (args.resolution && args.resolution.toLowerCase() !== '1080p') return null;
        const rawDraftOut = options?.inputMedia?.draftOutputDurationSeconds;
        if (typeof rawDraftOut !== 'number' || !Number.isFinite(rawDraftOut) || rawDraftOut <= 0)
          return null;
        const clamped = Math.min(45, Math.max(3, rawDraftOut));
        const credits = Math.max(74, Math.ceil(24.6 * clamped));
        const amountMicros = credits * RUNWAY_CREDIT_MICROS;
        if (!Number.isSafeInteger(amountMicros) || amountMicros <= 0) return null;
        return {
          routeId: route.id,
          operation: input.operation,
          resolution: '1080p',
          unit: 'output-second',
          unitRateMicros: RUNWAY_CREDIT_MICROS,
          quantity: credits,
          amountMicros,
        };
      }
      const res = (args.resolution ?? '1080p').toLowerCase();
      if (res !== '480p' && res !== '1080p') return null;
      if (args.draft && res !== '480p') return null;
      let clamped: number;
      if (typeof args.duration === 'number') {
        if (!Number.isInteger(args.duration) || args.duration < 3 || args.duration > 45)
          return null;
        clamped = args.duration;
      } else {
        const rawDelivered = options?.inputMedia?.deliveredOutputDurationSeconds;
        if (typeof rawDelivered !== 'number' || !Number.isFinite(rawDelivered) || rawDelivered <= 0)
          return null;
        clamped = Math.min(45, Math.max(3, rawDelivered));
      }
      const rateCredits = res === '480p' ? 6.6 : 24.6;
      const minCredits = res === '480p' ? 20 : 74;
      const credits = Math.max(minCredits, Math.ceil(rateCredits * clamped));
      const amountMicros = credits * RUNWAY_CREDIT_MICROS;
      if (!Number.isSafeInteger(amountMicros) || amountMicros <= 0) return null;
      return {
        routeId: route.id,
        operation: input.operation,
        resolution: res,
        unit: 'output-second',
        unitRateMicros: RUNWAY_CREDIT_MICROS,
        quantity: credits,
        amountMicros,
      };
    }
    if (route.adapter === 'fal') {
      if (args.draftJobId) {
        if (args.draft) return null;
        if (args.resolution && args.resolution.toLowerCase() !== '1080p') return null;
        const rawDraftOut = options?.inputMedia?.draftOutputDurationSeconds;
        if (typeof rawDraftOut !== 'number' || !Number.isFinite(rawDraftOut) || rawDraftOut <= 0)
          return null;
        const rate = publishedRateForRoute(route, input.operation, '1080p');
        if (!rate || rate.unit !== 'output-second') return null;
        const seconds = Math.min(45, Math.max(3, Math.round(rawDraftOut)));
        return {
          routeId: route.id,
          operation: input.operation,
          resolution: '1080p',
          unit: 'output-second',
          unitRateMicros: rate.usdMicros,
          quantity: seconds,
          amountMicros: rate.usdMicros * seconds,
        };
      }
      const res = (args.resolution ?? '1080p').toLowerCase();
      if (res !== '480p' && res !== '1080p') return null;
      if (args.draft && res !== '480p') return null;
      let seconds: number;
      if (typeof args.duration === 'number') {
        if (!Number.isInteger(args.duration) || args.duration < 3 || args.duration > 45)
          return null;
        seconds = args.duration;
      } else {
        const rawDelivered = options?.inputMedia?.deliveredOutputDurationSeconds;
        if (typeof rawDelivered !== 'number' || !Number.isFinite(rawDelivered) || rawDelivered <= 0)
          return null;
        seconds = Math.min(45, Math.max(3, Math.round(rawDelivered)));
      }
      const rate = publishedRateForRoute(route, input.operation, res);
      if (!rate || rate.unit !== 'output-second') return null;
      const unitRateMicros = rate.usdMicros;
      return {
        routeId: route.id,
        operation: input.operation,
        resolution: res,
        unit: 'output-second',
        unitRateMicros,
        quantity: seconds,
        amountMicros: unitRateMicros * seconds,
      };
    }
  }
  if (
    route.adapter === 'atlascloud' &&
    route.deploymentId === 'atlascloud-developer-undisclosed' &&
    (route.modelId === 'openai/gpt-image-2.5-sunburst' ||
      route.modelId === 'openai/gpt-image-2.5-flare')
  ) {
    if ((input.billing ?? 'managed') !== 'managed') return null;
    if (input.operation !== 'text-to-image' && input.operation !== 'image-edit') return null;
    const args = input.input;
    if (args.quality !== undefined && args.quality !== 'auto' && args.quality !== 'medium') {
      return null;
    }
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 10) return null;
    const resolved = resolveAtlasCloudGptImage25DeveloperTier(args);
    if (!resolved || resolved.dynamic) return null;
    const rate = publishedRateForRoute(route, input.operation, resolved.tier);
    if (!rate || rate.unit !== 'image') return null;
    const total = rate.usdMicros * count;
    if (!Number.isSafeInteger(total) || total < 0) return null;
    return {
      routeId: route.id,
      operation: input.operation,
      resolution: resolved.tier,
      unit: 'image',
      unitRateMicros: rate.usdMicros,
      quantity: count,
      amountMicros: total,
    };
  }
  if (
    route.modelId === 'meta/muse-video-2' &&
    (route.adapter === 'meta' || route.adapter === 'fal')
  ) {
    if ((input.billing ?? 'managed') !== 'managed') return null;
    const args = input.input;
    const count = args.count ?? 1;
    if (!Number.isInteger(count) || count !== 1) return null;
    if ((args.resolution ?? '720p').toLowerCase() !== '720p') return null;
    if (
      typeof args.duration !== 'number' ||
      !Number.isInteger(args.duration) ||
      args.duration < 4 ||
      args.duration > 30
    ) {
      return null;
    }
    const videoRefs = (args.references ?? []).filter((ref) => ref.type === 'video');
    let inputVideoSec = 0;
    if (args.sourceVideo) {
      const measured = options?.inputMedia?.sourceVideoDurationSeconds;
      if (typeof measured !== 'number' || !Number.isFinite(measured) || measured <= 0) return null;
      inputVideoSec += Math.ceil(measured);
    }
    for (let i = 0; i < videoRefs.length; i += 1) {
      const measured = options?.inputMedia?.referenceVideoDurationsSeconds?.[i];
      if (typeof measured !== 'number' || !Number.isFinite(measured) || measured <= 0) return null;
      inputVideoSec += Math.ceil(measured);
    }
    const cappedInputSec = Math.min(30, inputVideoSec);
    const totalSeconds = args.duration + cappedInputSec;
    return {
      routeId: route.id,
      operation: input.operation,
      resolution: '720p',
      unit: 'output-second',
      unitRateMicros: 80_000,
      quantity: totalSeconds,
      amountMicros: 80_000 * totalSeconds,
    };
  }
  const direct =
    publishedTariffQuote(route, input) ?? atlasCompositePublishedTariffQuote(route, input, options);
  if (direct) return direct;
  if (isThreeDOp(input.operation) && (input.billing ?? 'managed') === 'managed') {
    const bounded = boundedManagedRouteQuote(route, input, options);
    const count = input.input.count ?? 1;
    if (
      bounded &&
      Number.isInteger(count) &&
      count > 0 &&
      (bounded.reservationMicros === undefined ||
        bounded.reservationMicros === bounded.estimatedCostMicros) &&
      Number.isSafeInteger(bounded.estimatedCostMicros) &&
      bounded.estimatedCostMicros > 0
    ) {
      return {
        routeId: route.id,
        operation: input.operation,
        resolution: input.input.resolution ?? null,
        unit: 'model',
        unitRateMicros: Math.ceil(bounded.estimatedCostMicros / count),
        quantity: count,
        amountMicros: bounded.estimatedCostMicros,
      };
    }
  }
  return null;
}

export function opaquePublishedTariffChargeMicros(
  route: Route,
  input: GenerateInput,
): number | null {
  return opaquePublishedTariffQuote(route, input)?.amountMicros ?? null;
}

/**
 * Computes the catalog listed-price fallback for a succeeded, delivery-verified managed job on
 * any real catalog provider adapter when exact provider billing/usage is missing, ambiguous,
 * malformed, or timed out in deferred billing polling.
 *
 * Uses the fixed published tariff (`route.rates`) when available, or mirrors `planGeneration()`'s
 * bounded token/managed quote (`boundedTokenEstimate` / `boundedManagedRouteQuote`) so every
 * managed-admitted job can settle deterministically on verified output delivery.
 */
export function listedPriceFallbackQuote(
  route: Route,
  input: GenerateInput,
  deployment?: Pick<Deployment, 'providerId'> | null,
  options?: { inputMedia?: InputMediaHints; requireExactRunwayUsage?: boolean },
): ListedPriceFallbackQuote | null {
  if ((input.billing ?? 'managed') !== 'managed' || !isListedPriceFallbackRoute(route, deployment))
    return null;
  const tariff = publishedTariffQuote(route, input);
  if (tariff) {
    return {
      kind: 'published-tariff',
      tariff,
      amountMicros: tariff.amountMicros,
    };
  }
  const isRunwaySeedance25 = isRunwaySeedanceModel(route);
  const isKling45Preview = route.modelId === 'kling/kling-4.5-preview';
  if (isKling45Preview && input.input.draftJobId) {
    const outSec = options?.inputMedia?.draftOutputDurationSeconds;
    if (typeof outSec !== 'number' || !Number.isFinite(outSec) || outSec <= 0) {
      return null;
    }
  } else if (isKling45Preview && typeof input.input.duration !== 'number') {
    const outSec = options?.inputMedia?.deliveredOutputDurationSeconds;
    if (typeof outSec !== 'number' || !Number.isFinite(outSec) || outSec <= 0) {
      return null;
    }
  } else if (isRunwaySeedance25 && (input.input.draftJobId || options?.requireExactRunwayUsage)) {
    if (!hasExactRunwaySeedanceUsage(route, input, options?.inputMedia)) {
      return null;
    }
  }
  if (
    route.modelId === 'bytedance/seed-audio-1.5' &&
    ['text-to-speech', 'text-to-audio', 'voice-cloning', 'image-to-audio'].includes(input.operation)
  ) {
    const seedAudioTariff = seedAudioDeliveredTariffQuote(route, input, options);
    if (!seedAudioTariff) return null;
    return {
      kind: 'published-tariff',
      tariff: seedAudioTariff,
      amountMicros: seedAudioTariff.amountMicros,
    };
  }
  if (isAtlasSequentialSeedream(route, input)) {
    const seqTariff = atlasSequentialSeedreamTariffQuote(route, input, options);
    if (!seqTariff) return null;
    return {
      kind: 'published-tariff',
      tariff: seqTariff,
      amountMicros: seqTariff.amountMicros,
    };
  }
  // Atlas Cloud Seedance 2.x routes settle from exact completion_tokens; when tokens are missing
  // on an auto/omitted-duration, video-edit, or draft-finalization job, fail closed so the job
  // remains pending for reconciliation rather than settling a fixed 5-second estimate.
  if (
    route.adapter === 'atlascloud' &&
    route.modelId.startsWith('bytedance/seedance-2.') &&
    (typeof input.input.duration !== 'number' ||
      input.operation === 'video-edit' ||
      Boolean(input.input.draftJobId))
  ) {
    return null;
  }
  const settlement = { ...options, settlementMode: 'settlement' as const };
  const bounded =
    boundedTokenEstimate(route, input, settlement) ??
    boundedManagedRouteQuote(route, input, settlement);
  if (
    !bounded ||
    !Number.isSafeInteger(bounded.estimatedCostMicros) ||
    bounded.estimatedCostMicros < 0
  ) {
    return null;
  }
  return {
    kind: 'listed-quote',
    amountMicros: bounded.estimatedCostMicros,
  };
}
