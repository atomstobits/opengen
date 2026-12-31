'use client';

import { usePublicSignup, signupLabel, generationSignupLabel, SignupNote } from './signup-offer';
import {
  buildPlaygroundSignInPresentation,
  resolveFreeOfferPlaygroundTarget,
  selectionMatchesFreeOfferTarget,
  type PlaygroundSignInAuthProviders,
} from './playground-signin-state';
import { GoogleMark } from './playground-signin-banner';
import { memo, useDeferredValue, useMemo, useRef, useState } from 'react';
import { ModelIcon, ProviderIcon } from './brand-icons';
import studio from './playground-studio.module.css';
import {
  estimateAwaitsFirstBill,
  expectedRateUnitsForModality,
  getPublishedRate,
  planGeneration,
} from '@media-router/catalog';
import {
  withAudioOperationEvidence,
  isAudioTask,
  operationLabels,
  resolveRouteUpstreamModelId,
  routeDurationsForOperation,
  routePricingSourceForOperation,
  routePublishedPricingForOperation,
  OWN_SCRIPT_MODEL,
  routeRetirementNotice,
  routeResolutionsForOperation,
  type Catalog,
  type GenerateInput,
  type Job,
  type Model,
  type Operation,
  type Route,
  type RouteMetrics,
} from '@media-router/contracts';
import {
  getGenerationDefinition,
  routeSupportsWatermark,
} from '@media-router/contracts/generation';
import { webEditionClient } from '@opengen/web-edition/client';
import {
  applyWebPromotionDiscountMicros,
  type WebRoutePromotionPreview,
  type WebRoutePromotionTarget,
} from './edition-contract';
import { formatUsdPrice } from './format-usd';
import { DiscountBadge } from './discount-badge';
import { percentOff } from './price-discount';
import { hasCompletionSamples, Icon, resolveSafeHeaderPromoHref } from './ui';
import { formatRouteLabel, routeIdentity } from './route-identity';
export { routeIdentity };
import { eligibleReuseRoutes } from './playground-request';
import { writeComparisonPromptHandoff } from './playground-prefill';
import { RequestError } from './sign-in-expired';
import type { PlaygroundFreeOfferAction } from './playground-free-offer';
import { useScheduledPrices } from './use-scheduled-prices';
import styles from './playground-pricing.module.css';

export const usd = (micros: number) => formatUsdPrice(micros);

export function formatEstimatedCostUsd(micros: number): string {
  return formatUsdPrice(micros);
}

export interface PlaygroundCostSummary {
  reservationMicros: number | null;
  estimatedCostMicros: number | null;
  selectedRouteId: string | null;
  selectedProviderId: string | null;
  selectedProviderName: string | null;
  maxAlternativeMicros: number | null;
  highestProviderId: string | null;
  highestProviderName: string | null;
  savingsPercent: number | null;
  unpricedReason: string | null;
  estimates?: {
    routeId: string;
    price: number | null;
    hold: number | null;
    issue: string | null;
    eligible?: boolean;
  }[];
}

export interface PlaygroundPricingOfferLike {
  readonly routeId: string;
  readonly list: number | null;
  readonly price: number | null;
  readonly hold: number | null | undefined;
  readonly eligible: boolean;
  readonly promotion: WebRoutePromotionPreview | null;
}

/**
 * Selects the active Playground pricing offer. When Smart Routing is active under the default
 * managed cost preference, prefer an eligible route whose active promotion yields a lower
 * discounted cost than the undiscounted planner pick (mirroring backend promotion routing).
 */
export function selectPlaygroundOffer<T extends PlaygroundPricingOfferLike>({
  offers,
  pinnedRouteId,
  plannerRouteId,
  direct,
  preference = 'cost',
  reusePinned = false,
}: {
  offers: readonly T[];
  pinnedRouteId?: string;
  plannerRouteId?: string;
  direct: boolean;
  preference?: 'cost' | 'speed' | 'reliability';
  reusePinned?: boolean;
}): T | undefined {
  if (pinnedRouteId) {
    return offers.find((item) => item.routeId === pinnedRouteId);
  }
  const baseSelected = plannerRouteId
    ? offers.find((item) => item.routeId === plannerRouteId)
    : undefined;
  if (!direct && preference === 'cost' && !reusePinned) {
    let promotedBest: T | undefined;
    for (const item of offers) {
      if (
        !item.eligible ||
        item.price === null ||
        item.promotion === null ||
        item.promotion.discountBps <= 0
      ) {
        continue;
      }
      if (
        !promotedBest ||
        item.price < promotedBest.price! ||
        (item.price === promotedBest.price && item.routeId.localeCompare(promotedBest.routeId) < 0)
      ) {
        promotedBest = item;
      }
    }
    if (promotedBest) {
      const basePrice =
        baseSelected && baseSelected.eligible && baseSelected.price !== null
          ? baseSelected.price
          : Infinity;
      if (
        promotedBest.price! < basePrice ||
        (promotedBest.price === basePrice &&
          (!baseSelected || promotedBest.routeId.localeCompare(baseSelected.routeId) < 0))
      ) {
        return promotedBest;
      }
    }
  }
  return baseSelected;
}

export function computePlaygroundCostSummary({
  modelId,
  operation,
  route,
  routes,
  input,
  catalog,
  billing = 'managed',
  routing,
  maxCostMicros,
  metrics,
}: {
  modelId: string;
  operation: Operation;
  route?: Route;
  routes?: readonly Route[];
  input: GenerateInput['input'];
  catalog: Catalog;
  billing?: GenerateInput['billing'];
  routing?: GenerateInput['routing'];
  maxCostMicros?: number;
  metrics?: RouteMetrics[];
}): PlaygroundCostSummary {
  const pool = (routes ?? catalog.routes).filter(
    (entry) => entry.modelId === modelId && entry.status !== 'retired',
  );
  const executableRouteIds = pool
    .filter((entry) => entry.adapter !== null)
    .map((entry) => entry.id);
  const providerName = (providerId?: string | null) =>
    providerId
      ? (catalog.providers.find((provider) => provider.id === providerId)?.name ?? providerId)
      : null;

  const definition = getGenerationDefinition(modelId, operation);
  const needsProbePrompt =
    operation !== 'text-to-audio' &&
    operation !== 'text-to-speech' &&
    !input.prompt?.trim() &&
    (!definition || definition.promptRequired || definition.commonArguments.includes('prompt'));
  const probePatch: Partial<GenerateInput['input']> = {};
  if (needsProbePrompt) probePatch.prompt = 'Cost estimate probe';
  if (modelId === OWN_SCRIPT_MODEL && !input.script?.trim()) probePatch.script = 'import bpy';
  const hasImageRef = Boolean(input.references?.some((ref) => ref.type === 'image'));
  const hasAnyRef = Boolean(input.references?.length);
  const hasFrames = Boolean(input.firstFrame || input.lastFrame || input.keyframes?.length);
  const allowsImageRef = !definition || definition.capabilities.references.types.includes('image');
  if (
    (operation === 'image-to-3d' && !hasImageRef) ||
    ((operation === 'image-edit' ||
      operation === 'image-upscale' ||
      operation === 'background-remove') &&
      !hasAnyRef &&
      allowsImageRef) ||
    (operation === 'reference-to-video' &&
      !hasAnyRef &&
      !input.elements?.length &&
      !input.draftJobId &&
      allowsImageRef)
  ) {
    probePatch.references = [
      ...(input.references ?? []),
      { type: 'image', asset: { url: 'https://example.com/probe.png' } },
    ];
  } else if (operation === '3d-retexture') {
    if (!input.sourceMesh) {
      probePatch.sourceMesh = { url: 'https://example.com/probe.glb' };
    }
    if (!hasImageRef && !input.prompt?.trim() && !probePatch.prompt && allowsImageRef) {
      probePatch.references = [
        ...(input.references ?? []),
        { type: 'image', asset: { url: 'https://example.com/probe.png' } },
      ];
    }
  } else if (operation === '3d-rig') {
    if (!input.sourceMesh) {
      probePatch.sourceMesh = { url: 'https://example.com/probe.glb' };
    }
  } else if (operation === 'image-to-video' && !hasFrames && !input.draftJobId) {
    probePatch.firstFrame = { url: 'https://example.com/probe.png' };
  } else if (operation === 'world-session' && input.maxDurationSeconds === undefined) {
    probePatch.maxDurationSeconds =
      definition?.capabilities.session?.defaultMaxDurationSeconds ?? 60;
  }
  const effectiveInput: GenerateInput['input'] = Object.keys(probePatch).length
    ? { ...input, ...probePatch }
    : input;

  const baseRequest: GenerateInput = {
    modelId,
    operation,
    input: effectiveInput,
    ...(route ? { routeId: route.id } : {}),
    ...(routing ? { routing } : {}),
    ...(billing ? { billing } : {}),
    ...(maxCostMicros !== undefined ? { maxCostMicros } : {}),
  };

  let plan: ReturnType<typeof planGeneration> | null = null;
  let comparisonPlan: ReturnType<typeof planGeneration> | null = null;
  let planError: string | null = null;
  try {
    plan = planGeneration(baseRequest, { executableRouteIds, metrics });
    comparisonPlan = route
      ? planGeneration({ ...baseRequest, routeId: undefined }, { executableRouteIds, metrics })
      : plan;
  } catch (cause) {
    planError = cause instanceof Error ? cause.message : 'Unpriced mode';
  }

  if (!plan) {
    return {
      reservationMicros: null,
      estimatedCostMicros: null,
      selectedRouteId: route?.id ?? null,
      selectedProviderId: null,
      selectedProviderName: null,
      maxAlternativeMicros: null,
      highestProviderId: null,
      highestProviderName: null,
      savingsPercent: null,
      unpricedReason: planError,
    };
  }

  const selectedCandidate =
    (plan.selectedRouteId
      ? plan.candidates.find((candidate) => candidate.routeId === plan.selectedRouteId)
      : undefined) ??
    (route ? plan.candidates.find((candidate) => candidate.routeId === route.id) : undefined) ??
    plan.candidates.find(
      (candidate) =>
        candidate.estimatedCostMicros !== null && (candidate.issues?.length ?? 0) === 0,
    ) ??
    null;

  const estimatedCostMicros = selectedCandidate?.estimatedCostMicros ?? null;
  const selectedProviderId = selectedCandidate?.providerId ?? null;
  const selectedProviderName = providerName(selectedProviderId);

  const alternativePool = (comparisonPlan?.candidates ?? plan.candidates).filter(
    (candidate) =>
      candidate.routeId !== selectedCandidate?.routeId &&
      candidate.estimatedCostMicros !== null &&
      (candidate.issues?.length ?? 0) === 0,
  );

  alternativePool.sort((left, right) => {
    const costDiff = right.estimatedCostMicros! - left.estimatedCostMicros!;
    if (costDiff !== 0) return costDiff;
    const leftDiffProvider = left.providerId !== selectedProviderId ? 1 : 0;
    const rightDiffProvider = right.providerId !== selectedProviderId ? 1 : 0;
    return rightDiffProvider - leftDiffProvider;
  });

  const highestAlt = alternativePool[0] ?? null;
  const maxAlternativeMicros = highestAlt?.estimatedCostMicros ?? null;
  const highestProviderId = highestAlt?.providerId ?? null;
  const highestProviderName = providerName(highestProviderId);

  const savingsPercent =
    estimatedCostMicros !== null &&
    maxAlternativeMicros !== null &&
    maxAlternativeMicros > estimatedCostMicros
      ? Math.round(((maxAlternativeMicros - estimatedCostMicros) / maxAlternativeMicros) * 100)
      : null;

  return {
    reservationMicros: billing === 'byok' ? null : (plan.reservationMicros ?? null),
    estimatedCostMicros,
    selectedRouteId: selectedCandidate?.routeId ?? null,
    selectedProviderId,
    selectedProviderName,
    estimates: (comparisonPlan ?? plan).candidates.map((candidate) => ({
      routeId: candidate.routeId,
      price: candidate.estimatedCostMicros,
      hold:
        billing === 'byok'
          ? null
          : ((comparisonPlan ?? plan).candidateReservationMicros?.[candidate.routeId] ?? null),
      issue: candidate.issues?.[0]?.message ?? null,
      eligible:
        candidate.executable && candidate.reason === null && (candidate.issues?.length ?? 0) === 0,
    })),
    maxAlternativeMicros,
    highestProviderId,
    highestProviderName,
    savingsPercent: savingsPercent !== null && savingsPercent >= 1 ? savingsPercent : null,
    unpricedReason:
      estimatedCostMicros === null
        ? (selectedCandidate?.reason ?? 'Unpriced mode — inspect route table')
        : null,
  };
}

export interface CompareCheapestFastestResult {
  available: boolean;
  mode: 'fastest' | 'alternate' | 'unavailable';
  label: string;
  title: string;
  href: string | null;
  cheapestRouteId: string | null;
  fastestRouteId: string | null;
  cheapestMicros: number | null;
  fastestP50Ms: number | null;
  sampledCount: number;
}

function summarizeCompareSettings(input: GenerateInput['input']): string {
  const parts: string[] = [];
  if (input.resolution) parts.push(input.resolution);
  if (input.aspectRatio) parts.push(input.aspectRatio);
  if (input.quality) parts.push(`quality=${input.quality}`);
  if (typeof input.seed === 'number') parts.push(`seed=${input.seed}`);
  return parts.join(' · ');
}

function buildCompareHref(
  firstRouteId: string,
  secondRouteId: string,
  settingsSummary: string,
): string {
  const params = new URLSearchParams();
  params.set('routes', `${firstRouteId},${secondRouteId}`);
  if (settingsSummary) params.set('settings', settingsSummary);
  return `/playground/compare?${params.toString()}`;
}

const catalogT2IPricedCache = new WeakMap<
  Catalog,
  { prompt: string; candidates: ReturnType<typeof planGeneration>['candidates'] }
>();

function getCatalogPricedT2I(catalog: Catalog, probePrompt: string) {
  const cached = catalogT2IPricedCache.get(catalog);
  if (cached && cached.prompt === probePrompt) {
    // A route can close while the page is open.
    const closed = new Set(
      catalog.routes.filter(({ status }) => status === 'retired').map(({ id }) => id),
    );
    return cached.candidates.filter(({ routeId }) => !closed.has(routeId));
  }
  const catalogT2IModelIds = [
    ...new Set(
      catalog.routes
        .filter(
          (entry) =>
            entry.status !== 'retired' &&
            entry.adapter !== null &&
            entry.operations.includes('text-to-image'),
        )
        .map((entry) => entry.modelId),
    ),
  ];
  const priced = catalogT2IModelIds
    .flatMap((id) => {
      const active = catalog.routes.filter(
        (entry) =>
          entry.modelId === id &&
          entry.status !== 'retired' &&
          entry.adapter !== null &&
          entry.operations.includes('text-to-image'),
      );
      if (!active.length) return [];
      try {
        const plan = planGeneration(
          {
            modelId: id,
            operation: 'text-to-image',
            input: { prompt: probePrompt, count: 1 },
          },
          { executableRouteIds: active.map((entry) => entry.id) },
        );
        return plan.candidates.filter(
          (candidate) =>
            candidate.estimatedCostMicros !== null && (candidate.issues?.length ?? 0) === 0,
        );
      } catch {
        return [];
      }
    })
    .sort(
      (left, right) =>
        left.estimatedCostMicros! - right.estimatedCostMicros! ||
        left.routeId.localeCompare(right.routeId),
    );
  catalogT2IPricedCache.set(catalog, { prompt: probePrompt, candidates: priced });
  return priced;
}

export function resolveCompareCheapestVsFastest({
  modelId,
  operation,
  routes,
  metrics,
  input,
  catalog,
}: {
  modelId: string;
  operation: Operation;
  routes?: readonly Route[];
  metrics?: RouteMetrics[];
  input: GenerateInput['input'];
  catalog: Catalog;
}): CompareCheapestFastestResult {
  if (operation !== 'text-to-image') {
    return {
      available: false,
      mode: 'unavailable',
      label: 'Compare Cheapest vs. Fastest ↗',
      title: 'Side-by-side comparison currently supports text-to-image routes.',
      href: null,
      cheapestRouteId: null,
      fastestRouteId: null,
      cheapestMicros: null,
      fastestP50Ms: null,
      sampledCount: 0,
    };
  }

  const probePrompt = input.prompt?.trim() ? input.prompt : 'Comparison probe';
  const planModelPricedT2I = (targetModelId: string, modelRoutes: readonly Route[]) => {
    const active = modelRoutes.filter(
      (entry) =>
        entry.modelId === targetModelId &&
        entry.status !== 'retired' &&
        entry.adapter !== null &&
        entry.operations.includes('text-to-image'),
    );
    if (!active.length) return [];
    try {
      const plan = planGeneration(
        {
          modelId: targetModelId,
          operation: 'text-to-image',
          input: { prompt: probePrompt, count: 1 },
        },
        { executableRouteIds: active.map((entry) => entry.id) },
      );
      return plan.candidates.filter(
        (candidate) =>
          candidate.estimatedCostMicros !== null && (candidate.issues?.length ?? 0) === 0,
      );
    } catch {
      return [];
    }
  };

  const activeRoutes = routes ?? catalog.routes;
  const activePriced = planModelPricedT2I(modelId, activeRoutes);
  const catalogPriced = activePriced.length >= 2 ? [] : getCatalogPricedT2I(catalog, probePrompt);

  const poolCandidates = activePriced.length >= 2 ? activePriced : catalogPriced;
  const cheapestCandidate = activePriced[0] ?? catalogPriced[0] ?? null;

  if (!cheapestCandidate || poolCandidates.length < 2) {
    return {
      available: false,
      mode: 'unavailable',
      label: 'Compare Cheapest vs. Fastest ↗',
      title: 'Fastest route unavailable (insufficient latency metrics)',
      href: null,
      cheapestRouteId: cheapestCandidate?.routeId ?? null,
      fastestRouteId: null,
      cheapestMicros: cheapestCandidate?.estimatedCostMicros ?? null,
      fastestP50Ms: null,
      sampledCount: 0,
    };
  }

  const poolIds = new Set(poolCandidates.map((candidate) => candidate.routeId));
  const bestMetricByRoute = new Map<string, { routeId: string; p50CompletionMs: number }>();

  for (const observation of metrics ?? []) {
    if (!poolIds.has(observation.routeId)) continue;
    if (
      observation.configuration?.operation &&
      observation.configuration.operation !== 'text-to-image'
    ) {
      continue;
    }
    if (
      !hasCompletionSamples(observation) ||
      observation.sampleCount < 5 ||
      observation.succeeded < 5 ||
      typeof observation.p50CompletionMs !== 'number'
    ) {
      continue;
    }
    const existing = bestMetricByRoute.get(observation.routeId);
    if (!existing || observation.p50CompletionMs < existing.p50CompletionMs) {
      bestMetricByRoute.set(observation.routeId, {
        routeId: observation.routeId,
        p50CompletionMs: observation.p50CompletionMs,
      });
    }
  }

  const measuredPool = [...bestMetricByRoute.values()].sort(
    (left, right) =>
      left.p50CompletionMs - right.p50CompletionMs || left.routeId.localeCompare(right.routeId),
  );
  const sampledCount = measuredPool.length;
  const settingsSummary = summarizeCompareSettings(input);

  if (sampledCount >= 2) {
    const fastestDistinct = measuredPool.find(
      (entry) => entry.routeId !== cheapestCandidate.routeId,
    );
    if (fastestDistinct) {
      return {
        available: true,
        mode: 'fastest',
        label: 'Compare Cheapest vs. Fastest ↗',
        title: `Compare the cheapest route with the fastest measured route (${Math.round(fastestDistinct.p50CompletionMs)}ms p50).`,
        href: buildCompareHref(cheapestCandidate.routeId, fastestDistinct.routeId, settingsSummary),
        cheapestRouteId: cheapestCandidate.routeId,
        fastestRouteId: fastestDistinct.routeId,
        cheapestMicros: cheapestCandidate.estimatedCostMicros,
        fastestP50Ms: fastestDistinct.p50CompletionMs,
        sampledCount,
      };
    }
  }

  const alternateCandidate = poolCandidates.find(
    (candidate) => candidate.routeId !== cheapestCandidate.routeId,
  );
  if (alternateCandidate) {
    return {
      available: true,
      mode: 'alternate',
      label: 'Compare Cheapest vs. Alternate ↗',
      title:
        'Fastest route unavailable (insufficient latency metrics); open cheapest vs. alternate priced route.',
      href: buildCompareHref(
        cheapestCandidate.routeId,
        alternateCandidate.routeId,
        settingsSummary,
      ),
      cheapestRouteId: cheapestCandidate.routeId,
      fastestRouteId: alternateCandidate.routeId,
      cheapestMicros: cheapestCandidate.estimatedCostMicros,
      fastestP50Ms: null,
      sampledCount,
    };
  }

  return {
    available: false,
    mode: 'unavailable',
    label: 'Compare Cheapest vs. Fastest ↗',
    title: 'Fastest route unavailable (insufficient latency metrics)',
    href: null,
    cheapestRouteId: cheapestCandidate.routeId,
    fastestRouteId: null,
    cheapestMicros: cheapestCandidate.estimatedCostMicros,
    fastestP50Ms: null,
    sampledCount,
  };
}

type PublishedOutputRate = NonNullable<
  NonNullable<Route['publishedPricing']>['outputRates']
>[number];
type PublishedQuality = NonNullable<PublishedOutputRate['quality']>;

function routeDefaultQuality(
  route: Route,
  modelId: string,
  operation: GenerateInput['operation'],
): PublishedQuality | undefined {
  if (modelId.startsWith('openai/gpt-image-')) return 'medium';
  if (modelId === 'xai/grok-imagine-image-2.0') {
    if (route.adapter === 'atlascloud') {
      return 'low';
    }
    if (route.deploymentId === 'xai-undisclosed' || route.deploymentId === 'fal-undisclosed') {
      return operation === 'image-edit' ? 'medium' : 'low';
    }
    if (
      route.deploymentId === 'replicate-undisclosed' ||
      route.deploymentId === 'runway-undisclosed'
    ) {
      return 'medium';
    }
  }
  return undefined;
}

function routeSupportsDraft(route: Route, modelId: string, draft: GenerateInput): boolean {
  if (!route.operations.includes(draft.operation)) return false;
  const args = draft.input;
  if (args.watermark !== undefined && !routeSupportsWatermark(route, draft.operation)) return false;
  const allowedResolutions = routeResolutionsForOperation(route, draft.operation);
  if (
    args.resolution &&
    !allowedResolutions.some((res) => res.toLowerCase() === args.resolution!.toLowerCase())
  ) {
    return false;
  }
  const falMax = modelId === 'minimax/h3-max' && route.adapter === 'fal';
  const falH3 = modelId === 'minimax/h3' && route.adapter === 'fal';
  const allowedDurations = routeDurationsForOperation(route, draft.operation);
  if (typeof args.duration === 'number' && !falMax && !allowedDurations.includes(args.duration)) {
    return false;
  }
  if ((falMax || falH3) && (args.references?.length ?? 0) > 12) {
    return false;
  }
  if (
    (route.adapter === 'byteplus' || route.adapter === 'alibaba') &&
    args.references?.length &&
    (args.firstFrame || args.lastFrame || args.keyframes?.length)
  ) {
    return false;
  }
  if (
    (modelId === 'alibaba/happy-wan' || modelId === 'alibaba/happy-wan-prime') &&
    (route.adapter === 'fal' || route.adapter === 'pika') &&
    (args.prompt ?? '').length > 20_000
  ) {
    return false;
  }
  if (route.adapter === 'atlascloud') {
    if (modelId === 'bfl/flux-3-video' && args.duration === 'auto') return false;
    if (route.deploymentId === 'atlascloud-us' && (args.draft || args.draftJobId)) return false;
    if (
      route.deploymentId === 'atlascloud-developer-undisclosed' &&
      (modelId === 'openai/gpt-image-2.5-sunburst' || modelId === 'openai/gpt-image-2.5-flare') &&
      args.quality !== undefined &&
      args.quality !== 'auto' &&
      args.quality !== 'medium'
    ) {
      return false;
    }
    if (
      args.mask !== undefined &&
      (modelId === 'openai/gpt-image-2' ||
        (route.deploymentId === 'atlascloud-developer-undisclosed' &&
          (modelId === 'openai/gpt-image-2.5-sunburst' ||
            modelId === 'openai/gpt-image-2.5-flare')))
    ) {
      return false;
    }
  }
  if (
    modelId === 'meta/muse-video-2' &&
    route.adapter === 'fal' &&
    ((args.prompt ?? '').length > (draft.operation === 'image-to-video' ? 9_964 : 10_000) ||
      ((draft.operation === 'reference-to-video' || draft.operation === 'video-extend') &&
        (args.references ?? []).some((ref) => ref.type === 'video')))
  ) {
    return false;
  }
  if (
    modelId === 'meta/muse-video-2' &&
    route.adapter === 'meta' &&
    args.aspectRatio === 'source' &&
    (draft.operation === 'image-to-video' ||
      ((draft.operation === 'video-edit' || draft.operation === 'video-extend') &&
        (args.references ?? []).some((ref) => ref.type === 'video')))
  ) {
    return false;
  }
  if (
    modelId === 'meta/muse-video-2' &&
    route.adapter === 'pika' &&
    (args.aspectRatio === 'source' ||
      ((draft.operation === 'reference-to-video' || draft.operation === 'video-extend') &&
        (args.references ?? []).some((ref) => ref.type === 'video')))
  ) {
    return false;
  }
  if (modelId === 'bytedance/seedance-2.6') {
    if (
      route.adapter === 'byteplus' &&
      (args.codec !== undefined || args.bitrateMode !== undefined)
    ) {
      return false;
    }
    if (
      route.adapter === 'fal' &&
      args.seed !== undefined &&
      (draft.operation === 'text-to-video' || draft.operation === 'image-to-video')
    ) {
      return false;
    }
    if (
      route.adapter === 'pika' &&
      (args.codec !== undefined ||
        (draft.operation === 'video-extend' && args.duration === 'auto') ||
        (draft.operation === 'image-to-video' &&
          args.aspectRatio &&
          args.aspectRatio !== 'source' &&
          args.aspectRatio !== 'auto'))
    ) {
      return false;
    }
    if (
      route.adapter === 'runway' &&
      (args.codec !== undefined ||
        args.bitrateMode !== undefined ||
        ((draft.operation === 'video-edit' || draft.operation === 'video-extend') &&
          args.resolution !== undefined) ||
        (draft.operation === 'image-to-video' &&
          (!args.aspectRatio || args.aspectRatio === 'source' || args.aspectRatio === 'auto')) ||
        ((draft.operation === 'text-to-video' || draft.operation === 'reference-to-video') &&
          args.aspectRatio === 'auto'))
    ) {
      return false;
    }
  }
  return true;
}

function runwayTaskMinimumMicros(modelId: string): number {
  if (modelId === 'bytedance/seedance-2.6') return 1_280_000;
  if (modelId === 'bytedance/seedance-2.5') return 800_000;
  if (modelId === 'bytedance/seedance-2.0' || modelId === 'bytedance/seedance-2.0-fast') {
    return 440_000;
  }
  if (modelId === 'bytedance/seedance-2.0-mini') return 280_000;
  if (modelId === 'kling/kling-4.0-flash') return 290_000;
  if (modelId === 'google/gemini-omni-1.2-flash') return 60_000;
  return 0;
}

function findPlaygroundRate(
  route: Route,
  model: Pick<Model, 'id' | 'modality'>,
  draft: GenerateInput,
):
  | {
      rate: PublishedOutputRate;
      qualified: boolean;
      approximate: boolean;
      quality?: string;
    }
  | undefined {
  if (!routeSupportsDraft(route, model.id, draft)) return undefined;
  const args = draft.input;
  const upstream = resolveRouteUpstreamModelId(route, draft.operation);
  const extraInputs = Boolean(
    args.references?.length ||
    (args.sourceVideo &&
      upstream !== 'blackforestlabs/flux-3/edit-video' &&
      upstream !== 'x-ai/grok-imagine-video/video-to-video') ||
    args.mask ||
    args.elements?.length ||
    args.keyframes?.length ||
    draft.previousJobId,
  );
  const frameSurcharge =
    Boolean(args.firstFrame || args.lastFrame) &&
    ((model.id.startsWith('xai/grok-imagine-video') &&
      route.deploymentId !== 'replicate-undisclosed') ||
      model.id.startsWith('google/gemini-omni-') ||
      (route.deploymentId === 'minimax-undisclosed' && model.id.startsWith('minimax/h3')) ||
      (route.deploymentId === 'runway-undisclosed' &&
        (model.id === 'minimax/h3' || model.id === 'minimax/h3-max')));
  const paidExpansion =
    (route.adapter === 'minimax' &&
      !upstream.startsWith('MiniMax-H3-Image') &&
      args.promptExpansion !== undefined &&
      (upstream !== 'MiniMax-H3-Max' ||
        ![false, 'none', 'disabled'].includes(args.promptExpansion))) ||
    ((model.id.startsWith('minimax/h3') ||
      model.id === 'fal/h3-max-turbo' ||
      model.id === 'pika/h3-flex') &&
      !model.id.startsWith('minimax/h3-image') &&
      ![undefined, false, 'none', 'disabled'].includes(args.promptExpansion));
  if (
    extraInputs ||
    frameSurcharge ||
    paidExpansion ||
    args.size ||
    args.draft ||
    args.draftJobId ||
    args.grounding ||
    args.layers ||
    args.thinking ||
    args.targetAudio ||
    args.shots?.length ||
    args.codec ||
    args.bitrateMode
  ) {
    return undefined;
  }
  const targetQuality = args.quality ?? routeDefaultQuality(route, model.id, draft.operation);
  const grokLowOnly =
    upstream === 'grok-imagine-image-2.0' ||
    upstream === 'xai/grok-imagine-image/v2.0/text-to-image' ||
    (route.adapter === 'atlascloud' && model.id === 'xai/grok-imagine-image-2.0');
  const qualified =
    args.duration !== 'auto' &&
    (!grokLowOnly ||
      ((args.count ?? 1) === 1 && (args.quality === undefined || args.quality === 'low')))
      ? getPublishedRate(route, draft.operation, args.resolution)
      : undefined;
  if (qualified) {
    return {
      rate: qualified,
      qualified: true,
      approximate: false,
      ...(targetQuality ? { quality: targetQuality } : {}),
    };
  }
  if (
    route.deploymentId === 'runway-undisclosed' &&
    model.id.startsWith('openai/gpt-image-2.5-') &&
    args.aspectRatio &&
    args.aspectRatio !== '1:1'
  ) {
    return undefined;
  }
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  const publishedPricing = routePublishedPricingForOperation(route, draft.operation);
  const allRates = (publishedPricing?.outputRates ?? []).filter((entry) =>
    allowedUnits.includes(entry.unit),
  );
  const hasQualityTiers = allRates.some((entry) => entry.quality !== undefined);
  const rates = hasQualityTiers
    ? targetQuality
      ? allRates.filter((entry) => entry.quality === targetQuality)
      : []
    : allRates;
  const target = (args.resolution ?? '').toLowerCase();
  const published =
    rates.find(
      (entry) => entry.resolution.toLowerCase() === target && entry.operation === draft.operation,
    ) ??
    rates.find(
      (entry) => entry.resolution.toLowerCase() === target && entry.operation === undefined,
    ) ??
    (!target ? rates[0] : undefined);
  if (!published) return undefined;
  if (
    route.deploymentId === 'runway-undisclosed' &&
    typeof args.duration === 'number' &&
    published.unit === 'output-second' &&
    published.usdMicros * args.duration < runwayTaskMinimumMicros(model.id)
  ) {
    return undefined;
  }
  const quality = published.quality ?? targetQuality;
  return {
    rate: published,
    qualified: false,
    approximate: Boolean(published.approximate),
    ...(quality ? { quality } : {}),
  };
}

function PublishedRate({
  route,
  model,
  draft,
  details = false,
}: {
  route: Route;
  model: Pick<Model, 'id' | 'modality'>;
  draft: GenerateInput;
  details?: boolean;
}) {
  const resolved = findPlaygroundRate(route, model, draft);
  const rate = resolved?.rate;
  const tariff = routePublishedPricingForOperation(route, draft.operation);
  const pricingSource = routePricingSourceForOperation(route, draft.operation);
  const source = resolved?.qualified ? pricingSource : (tariff?.source ?? pricingSource);
  return (
    <div className={styles.rate}>
      {rate ? (
        <strong>
          {resolved?.approximate && '≈'}
          {usd(rate.usdMicros)} USD /{' '}
          {rate.unit === 'image'
            ? 'output image'
            : rate.unit === 'megapixel'
              ? 'output megapixel'
              : rate.unit === 'character-1k'
                ? '1k characters'
                : rate.unit === 'model'
                  ? '3D model'
                  : rate.unit === 'session-second'
                    ? 'session-sec'
                    : 'output second'}
          {rate.resolution ? ` · ${rate.resolution}` : ''}
        </strong>
      ) : tariff ? (
        <strong>{tariff.summary}</strong>
      ) : (
        <strong>Price unavailable for these settings</strong>
      )}
      <a href={source.url} target="_blank" rel="noreferrer">
        Price source ↗
      </a>
      {details && rate?.note && <p>{rate.note}</p>}
      {details && !resolved?.qualified && tariff && (
        <details>
          <summary>Tariff conditions</summary>
          {rate && <p>{tariff.summary}</p>}
          <ul>
            {tariff.conditions.map((condition) => (
              <li key={condition}>{condition}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function shortRateUnit(unit: PublishedOutputRate['unit']): string {
  if (unit === 'image') return 'image';
  if (unit === 'megapixel') return 'megapixel';
  if (unit === 'character-1k') return '1k chars';
  if (unit === 'model') return '3D model';
  if (unit === 'session-second') return 'session-sec';
  return 'second';
}

type StartingRateCandidate = {
  usdMicros: number;
  unit: PublishedOutputRate['unit'];
  approximate: boolean;
};

function pickLowerStartingRate(
  current: StartingRateCandidate | null,
  candidate: StartingRateCandidate,
): StartingRateCandidate {
  if (
    !current ||
    candidate.usdMicros < current.usdMicros ||
    (candidate.usdMicros === current.usdMicros && !candidate.approximate && current.approximate)
  ) {
    return candidate;
  }
  return current;
}

/**
 * Derives the lowest published starting rate for the active model/operation strictly from
 * `@media-router/catalog` route definitions (never hardcoded; returns null when unpriced).
 */
function lowestPublishedStartingRate(
  routes: readonly Route[],
  model: Pick<Model, 'modality'>,
  operation: GenerateInput['operation'],
): string | null {
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  let best: StartingRateCandidate | null = null;
  for (const route of routes) {
    if (route.status === 'retired' || !route.operations.includes(operation)) continue;
    for (const rate of route.rates) {
      if (rate.operation !== undefined && rate.operation !== operation) continue;
      if (
        !Number.isSafeInteger(rate.usdMicros) ||
        rate.usdMicros <= 0 ||
        !allowedUnits.includes(rate.unit)
      ) {
        continue;
      }
      best = pickLowerStartingRate(best, {
        usdMicros: rate.usdMicros,
        unit: rate.unit,
        approximate: false,
      });
    }
    const published = routePublishedPricingForOperation(route, operation);
    for (const entry of published?.outputRates ?? []) {
      if (entry.operation !== undefined && entry.operation !== operation) continue;
      if (
        !Number.isSafeInteger(entry.usdMicros) ||
        entry.usdMicros <= 0 ||
        !allowedUnits.includes(entry.unit)
      ) {
        continue;
      }
      best = pickLowerStartingRate(best, {
        usdMicros: entry.usdMicros,
        unit: entry.unit,
        approximate: Boolean(entry.approximate),
      });
    }
  }
  if (!best) return null;
  return `${best.approximate ? '≈' : ''}${usd(best.usdMicros)}/${shortRateUnit(best.unit)}`;
}

export const PlaygroundPricing = memo(function PlaygroundPricing({
  catalog,
  model,
  routes,
  draft,
  job,
  readiness,
  mobileStatus,
  busy,
  canGenerate,
  onGenerate,
  onSelectProvider,
  showResult,
  submissionLabel = 'Generate',
  busyLabel,
  primaryActionTestId,
  holdCaption,
  worldSessionHoldMicros,
  resultJumpLabel,
  error,
  freeOfferAction,
  creditNotice,
  signInNotice,
  metrics,
  workspaceId,
}: {
  catalog: Catalog;
  model: Model;
  routes: Route[];
  draft: GenerateInput;
  job: Job | null;
  readiness: string;
  mobileStatus: string;
  busy: boolean;
  canGenerate: boolean;
  onGenerate: () => void;
  onSelectProvider?: (routeId?: string) => void;
  showResult?: boolean;
  submissionLabel?: string;
  busyLabel?: string;
  primaryActionTestId?: string;
  holdCaption?: string;
  worldSessionHoldMicros?: number | null;
  resultJumpLabel?: string;
  error: string;
  freeOfferAction?: PlaygroundFreeOfferAction;
  creditNotice?: {
    kind: 'zero-balance' | 'insufficient-balance';
    billingHref?: string;
    showByokOption?: boolean;
    quickTopUp?: {
      readonly label: string;
      readonly busyLabel?: string;
      readonly busy: boolean;
      readonly error?: string;
      readonly onPay: () => void;
    };
    onChooseOtherAmount?: () => void;
  };
  signInNotice?: {
    loginHref: string;
    billingEnabled: boolean;
    hasDraft: boolean;
    authProviders?: PlaygroundSignInAuthProviders;
    onNavigate?: () => void;
    onOpenInlineAuth?: () => void;
    onContinueWithGoogle?: () => void;
    googleBusy?: boolean;
  };
  metrics?: RouteMetrics[];
  workspaceId?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  const active = routes.find((entry) => entry.id === draft.routeId);
  const activeIdentity = active && routeIdentity(catalog, active, draft.operation, routes);
  const direct = draft.billing === 'byok';
  const seedAudioHold = !direct && model.id === 'bytedance/seed-audio-1.5';
  // Defer free-text prompt fields via React `useDeferredValue` so typing never blocks keystroke
  // INP while still recomputing route eligibility, published rates, exact token-billed image/video
  // quotes, audio character estimates, prompt-length limits, and `maxCostMicros` checks as soon
  // as the keystroke paints.
  const { prompt: _p, negativePrompt: _np, systemPrompt: _sp, ...nonTextInput } = draft.input;
  const nonTextInputKey = JSON.stringify(nonTextInput);
  const deferredPrompt = useDeferredValue(draft.input.prompt);
  const deferredNegativePrompt = useDeferredValue(draft.input.negativePrompt);
  const deferredSystemPrompt = useDeferredValue(draft.input.systemPrompt);
  const pricingInput = useMemo(
    () => ({
      ...nonTextInput,
      ...(deferredPrompt !== undefined ? { prompt: deferredPrompt } : {}),
      ...(deferredNegativePrompt !== undefined ? { negativePrompt: deferredNegativePrompt } : {}),
      ...(deferredSystemPrompt !== undefined ? { systemPrompt: deferredSystemPrompt } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nonTextInputKey, deferredPrompt, deferredNegativePrompt, deferredSystemPrompt],
  );
  const pricingDraft = useMemo<GenerateInput>(
    () => ({ ...draft, input: pricingInput }),
    // Only recompute when pricing-relevant draft envelope fields or deferred pricingInput change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      draft.modelId,
      draft.operation,
      draft.routeId,
      draft.billing,
      draft.routing,
      draft.previousJobId,
      draft.maxCostMicros,
      pricingInput,
    ],
  );
  const startedPrices = useScheduledPrices();
  const {
    priceRoutes,
    displayRoute,
    displayIdentity,
    priceSource,
    unit,
    comparable,
    approximateRange,
    minimum,
    maximum,
    displayTariff,
    displayResolved,
  } = useMemo(() => {
    const eligible = eligibleReuseRoutes(
      model,
      routes,
      catalog.deployments,
      pricingDraft,
      pricingDraft.operation,
    ).filter(
      (route) =>
        route.status !== 'retired' &&
        (!pricingDraft.routeId || route.id === pricingDraft.routeId) &&
        routeSupportsDraft(route, model.id, pricingDraft),
    );
    const chosen =
      eligible.find((route) => route.id === active?.id) ??
      (eligible.length === 1 ? eligible[0] : undefined);
    const chosenIdentity = chosen && routeIdentity(catalog, chosen, pricingDraft.operation, routes);
    const rates = eligible.map((route) => findPlaygroundRate(route, model, pricingDraft));
    const srcs = eligible.map((route, index) => {
      const pricingSource = routePricingSourceForOperation(route, pricingDraft.operation);
      const published = routePublishedPricingForOperation(route, pricingDraft.operation);
      return rates[index]?.qualified
        ? pricingSource.url
        : (published?.source.url ?? pricingSource.url);
    });
    const sharedSource = srcs.every((url) => url === srcs[0]) ? srcs[0] : undefined;
    const firstUnit = rates[0]?.rate.unit;
    const firstQuality = rates[0]?.quality;
    const allComparable =
      rates.length > 0 &&
      rates.every(
        (entry) =>
          entry !== undefined && entry.rate.unit === firstUnit && entry.quality === firstQuality,
      );
    return {
      priceRoutes: eligible,
      displayRoute: chosen,
      displayIdentity: chosenIdentity,
      priceSource: sharedSource,
      unit: firstUnit,
      comparable: allComparable,
      approximateRange: allComparable && rates.some((entry) => entry!.approximate),
      minimum: allComparable ? Math.min(...rates.map((entry) => entry!.rate.usdMicros)) : null,
      maximum: allComparable ? Math.max(...rates.map((entry) => entry!.rate.usdMicros)) : null,
      displayTariff: chosen
        ? routePublishedPricingForOperation(chosen, pricingDraft.operation)
        : undefined,
      displayResolved: chosen ? findPlaygroundRate(chosen, model, pricingDraft) : undefined,
    };
    // `startedPrices` stands for the clock, which publishedPricing getters read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, routes, catalog, pricingDraft, active?.id, startedPrices]);

  const detailsSummary =
    !displayRoute && priceRoutes.length > 1
      ? `View ${priceRoutes.length} regional route prices`
      : 'Pricing details';
  const matchRoutePromotion = webEditionClient.useRoutePromotionMatcher?.();
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const publicSignup = usePublicSignup();
  const liveBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionBanner = promotionsPending ? publicSignup?.offer : liveBanner;
  const costSummary = useMemo(
    () =>
      computePlaygroundCostSummary({
        modelId: model.id,
        operation: pricingDraft.operation,
        route: active,
        routes,
        input: pricingInput,
        catalog,
        billing: pricingDraft.billing,
        routing: pricingDraft.routing,
        maxCostMicros: pricingDraft.maxCostMicros,
        metrics,
      }),
    // `startedPrices` stands for the clock, which the estimate reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      model.id,
      pricingDraft.operation,
      active,
      routes,
      pricingInput,
      catalog,
      pricingDraft.billing,
      pricingDraft.routing,
      pricingDraft.maxCostMicros,
      metrics,
      startedPrices,
    ],
  );

  const resolvedTargetRoute =
    active ??
    (costSummary.selectedRouteId
      ? routes.find((entry) => entry.id === costSummary.selectedRouteId)
      : undefined) ??
    displayRoute;
  const requestedCount =
    typeof pricingDraft.input.count === 'number' &&
    Number.isInteger(pricingDraft.input.count) &&
    pricingDraft.input.count > 0
      ? pricingDraft.input.count
      : 1;
  const offers = useMemo(() => {
    const routesForDraft = eligibleReuseRoutes(
      model,
      routes,
      catalog.deployments,
      pricingDraft,
      pricingDraft.operation,
    ).filter(
      (route) =>
        (!pricingDraft.previousJobId && !pricingDraft.input.draftJobId) || route.id === active?.id,
    );
    return routesForDraft
      .map((route) => {
        const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
        const identity = routeIdentity(catalog, route, pricingDraft.operation, routes);
        const official = model.authorProviderIds.includes(deployment.providerId);
        const target: WebRoutePromotionTarget = {
          routeId: route.id,
          modelId: model.id,
          deploymentId: deployment.id,
          providerId: deployment.providerId,
          modality: model.modality,
          operation: pricingDraft.operation,
          official,
          count: requestedCount,
        };
        const promotion = direct ? null : (matchRoutePromotion?.(target) ?? null);
        const item = costSummary.estimates?.find((x) => x.routeId === route.id);
        const list = item?.issue ? null : (item?.price ?? null);
        const price =
          promotion && list !== null ? applyWebPromotionDiscountMicros(list, promotion) : list;
        const hold =
          promotion && item?.hold != null
            ? applyWebPromotionDiscountMicros(item.hold, promotion)
            : item?.hold;
        const eligible = item ? (item.eligible ?? (!item.issue && list !== null)) : false;
        return {
          routeId: route.id,
          route,
          identity,
          official,
          target,
          promotion,
          list,
          price,
          hold,
          eligible,
          issue: item?.issue,
        };
      })
      .sort(
        (a, b) =>
          (a.price ?? Infinity) - (b.price ?? Infinity) || a.route.id.localeCompare(b.route.id),
      );
  }, [
    model,
    routes,
    catalog,
    pricingDraft,
    active?.id,
    requestedCount,
    direct,
    matchRoutePromotion,
    costSummary,
  ]);
  const selected = selectPlaygroundOffer({
    offers,
    pinnedRouteId: active?.id,
    plannerRouteId: resolvedTargetRoute?.id,
    direct,
    preference: draft.routing?.preference ?? 'cost',
    reusePinned: Boolean(draft.previousJobId || draft.input.draftJobId),
  });
  const activePromotion = selected?.promotion ?? null;
  const activePromoTarget = selected?.target;
  const selectedListMicros = selected?.list ?? costSummary.estimatedCostMicros;
  const discountedEstimatedCostMicros = selected?.price ?? null;
  // A fallback may need a larger hold and may not qualify for the primary promotion.
  // Keep the planner's full list-price reservation separate from per-route previews.
  const fallback = draft.routing?.fallback === true;
  const holdBeforePromotions = fallback && offers.some((offer) => offer.promotion);
  const draftHold =
    fallback || !activePromotion
      ? costSummary.reservationMicros
      : (selected?.hold ??
        (costSummary.reservationMicros != null
          ? applyWebPromotionDiscountMicros(costSummary.reservationMicros, activePromotion)
          : undefined));
  const hasPaidFallbackExposure =
    fallback &&
    offers.some(
      (offer) =>
        offer.routeId !== selected?.routeId &&
        offer.eligible &&
        offer.promotion?.promotionId !== activePromotion?.promotionId,
    );
  const guaranteedZeroHold =
    Boolean(activePromotion?.coversFullCost) && draftHold === 0 && !hasPaidFallbackExposure;
  const highest = Math.max(
    0,
    ...offers.map(({ route, issue, price }) =>
      issue || estimateAwaitsFirstBill(route) ? 0 : (price ?? 0),
    ),
  );
  function savingsBadge(item: (typeof offers)[number] | undefined) {
    if (!item || item.price === null || item.price <= 0 || item.issue) return null;
    const percent =
      item.promotion?.discountPercent ||
      (estimateAwaitsFirstBill(item.route) ? 0 : percentOff(item.price, highest));
    return <DiscountBadge percent={percent} className={studio.discount} />;
  }
  const ssrPublicFreeTarget =
    signInNotice && promotionsPending && !direct && requestedCount === 1
      ? resolveFreeOfferPlaygroundTarget(promotionBanner, catalog)
      : null;
  const ssrModelMatchesFreeOffer = Boolean(
    ssrPublicFreeTarget &&
    selectionMatchesFreeOfferTarget(ssrPublicFreeTarget, {
      modelId: model.id,
      operation: pricingDraft.operation,
      ...(active?.id ? { routeId: active.id } : {}),
      direct,
    }) &&
    promotionBanner?.requiresSignUp &&
    (promotionBanner.freeQuotaLimit ?? 0) > 0,
  );
  const teaser =
    signInNotice && requestedCount === 1
      ? activePromotion
        ? activePromotion.kind === 'free-generations' && !activePromotion.coversFullCost
          ? activePromotion.badgeLabel
          : activePromotion.secondaryBadgeLabel
        : ssrModelMatchesFreeOffer && promotionBanner
          ? promotionBanner.headline
          : undefined
      : undefined;
  const effectiveCreditNotice =
    creditNotice?.kind === 'zero-balance' &&
    (guaranteedZeroHold || (!fallback && promotionsPending && Boolean(activePromoTarget)))
      ? undefined
      : creditNotice;

  const modelHasFreeOffer = Boolean(teaser) || activePromotion?.kind === 'free-generations';
  const signInPresentation = signInNotice
    ? buildPlaygroundSignInPresentation({
        billingEnabled: signInNotice.billingEnabled,
        hasDraft: signInNotice.hasDraft,
        modelHasFreeOffer,
        hasTeaser: Boolean(teaser),
        promotionBanner,
        authProviders: signInNotice.authProviders,
        labels: {
          signup: signupLabel,
          generationSignup: generationSignupLabel,
        },
      })
    : null;
  const signupOffer = signInPresentation?.signupOffer ?? null;
  const secondarySignupPromo = signInPresentation?.secondarySignupPromo ?? null;
  const signedInFreeRemaining =
    !signInNotice && activePromotion?.coversFullCost
      ? activePromotion.remainingFreeUnits
      : undefined;
  const safeCrossModelPromoHref =
    !signInNotice &&
    !activePromotion?.coversFullCost &&
    promotionBanner &&
    !promotionBanner.requiresSignUp &&
    (promotionBanner.freeRemainingUnits ?? 0) > 0
      ? resolveSafeHeaderPromoHref(promotionBanner.ctaHref)
      : null;
  const signedInCrossModelPromo =
    safeCrossModelPromoHref && promotionBanner
      ? { ...promotionBanner, ctaHref: safeCrossModelPromoHref }
      : null;

  const compareInfo = useMemo(
    () =>
      draft.operation === 'text-to-image'
        ? resolveCompareCheapestVsFastest({
            modelId: model.id,
            operation: draft.operation,
            routes,
            metrics,
            input: pricingInput,
            catalog,
          })
        : {
            available: false,
            mode: 'unavailable' as const,
            label: 'Compare Cheapest vs. Fastest ↗',
            title: 'Comparison is available for text-to-image routes.',
            href: null,
            cheapestRouteId: null,
            fastestRouteId: null,
            cheapestMicros: null,
            fastestP50Ms: null,
            sampledCount: 0,
          },
    [model.id, draft.operation, routes, metrics, pricingInput, catalog],
  );

  const freeReadyState =
    !error &&
    !busy &&
    !signInNotice &&
    canGenerate &&
    submissionLabel === 'Generate' &&
    guaranteedZeroHold;
  const effectiveReadiness = freeReadyState
    ? 'Free generation ready — no credit deducted. Select Generate free to submit.'
    : readiness;
  const effectiveMobileStatus = freeReadyState
    ? 'Free generation ready · No credit deducted'
    : mobileStatus;

  const resolvedBillingHref =
    creditNotice?.billingHref === '/billing'
      ? '/billing?topup=1&returnTo=%2Fplayground'
      : creditNotice?.billingHref;
  const quickTopUp = resolvedBillingHref ? effectiveCreditNotice?.quickTopUp : undefined;
  const chooseOtherAmountClick = effectiveCreditNotice?.onChooseOtherAmount;
  const isInsufficientError = effectiveCreditNotice?.kind === 'insufficient-balance';
  const showErrorBillingActions = Boolean(
    isInsufficientError && (resolvedBillingHref || !webEditionClient.features.billing),
  );

  return (
    <section
      className={styles.pricing}
      id="playground-pricing"
      data-signed-out={!!signInNotice}
      tabIndex={-1}
      aria-label={`${model.name} pricing`}
    >
      <div className={styles.summaryStrip}>
        <details className={styles.details}>
          <summary>{detailsSummary}</summary>
          <div className={styles.detailsBody}>
            {displayRoute ? (
              <div className={styles.rateSummary}>
                <PublishedRate route={displayRoute} model={model} draft={draft} />
                <span className={styles.routeBadge}>{formatRouteLabel(displayIdentity!)}</span>
              </div>
            ) : (
              <div className={styles.rateSummary}>
                <strong className={styles.rangeLabel}>
                  {minimum !== null && maximum !== null
                    ? `${approximateRange ? '≈' : ''}${usd(minimum)}${minimum === maximum ? '' : `–${usd(maximum)}`} USD / ${unit === 'image' ? 'output image' : unit === 'megapixel' ? 'output megapixel' : unit === 'character-1k' ? '1k characters' : unit === 'model' ? '3D model' : unit === 'session-second' ? 'session-sec' : 'output second'}${draft.input.resolution ? ` · ${draft.input.resolution}` : ''}`
                    : priceRoutes.length
                      ? 'Rates vary by provider and endpoint region'
                      : 'Price unavailable for these settings'}
                </strong>
                {priceSource && minimum !== null && (
                  <a href={priceSource} target="_blank" rel="noreferrer">
                    Price source ↗
                  </a>
                )}
              </div>
            )}

            {displayRoute && displayResolved?.rate.note && (
              <p className={styles.explainer}>{displayResolved.rate.note}</p>
            )}
            {displayRoute && !displayResolved?.qualified && displayTariff && (
              <div className={styles.tariffConditions}>
                {displayResolved?.rate && <p>{displayTariff.summary}</p>}
                <ul>
                  {displayTariff.conditions.map((condition) => (
                    <li key={condition}>{condition}</li>
                  ))}
                </ul>
              </div>
            )}

            {!displayRoute && priceRoutes.length > 1 && (
              <ul className={styles.routeList}>
                {priceRoutes.map((route) => {
                  const identity = routeIdentity(catalog, route, draft.operation, routes);
                  return (
                    <li key={route.id}>
                      <b>{formatRouteLabel(identity)}</b>
                      <PublishedRate route={route} model={model} draft={draft} details />
                    </li>
                  );
                })}
              </ul>
            )}

            <dl className={styles.facts}>
              <div>
                <dt>Active route selection</dt>
                <dd>
                  {activeIdentity
                    ? formatRouteLabel(activeIdentity)
                    : 'Automatic · selected at submission'}
                </dd>
              </div>
              <div>
                <dt>Billing source</dt>
                <dd>{direct ? 'Your provider account' : 'OpenGen workspace credit'}</dd>
              </div>
              {(!draft.routeId || draft.maxCostMicros != null) && (
                <div>
                  <dt>Maximum spend</dt>
                  <dd>
                    {draft.maxCostMicros != null ? `${usd(draft.maxCostMicros)} USD` : 'No cap set'}
                  </dd>
                </div>
              )}
              <div>
                <dt>Credit hold at submission</dt>
                <dd>
                  {direct
                    ? 'No OpenGen hold'
                    : guaranteedZeroHold
                      ? '$0.00 (free generation)'
                      : draft.operation === 'world-session'
                        ? 'Reserved on Start · unused released on Stop'
                        : 'Reserved at submission'}
                </dd>
              </div>
              <div>
                <dt>Actual settlement</dt>
                <dd>{direct ? 'Billed by provider' : 'Shown in private result'}</dd>
              </div>
            </dl>
            <p className={styles.explainer}>
              {direct
                ? 'Your provider sets the final charge. With unknown pricing, OpenGen cannot enforce a provider charge limit.'
                : draft.routeId && draft.maxCostMicros == null
                  ? 'Published rates are list prices. Eligibility and workspace/key caps are checked at admission.'
                  : 'Published rates are list prices. Eligibility and spend caps are checked again at admission.'}
            </p>
          </div>
        </details>
      </div>

      {error && (
        <div className={styles.error} role="alert">
          <p className={styles.errorText}>
            <RequestError text={error} />
          </p>
          {(freeOfferAction || showErrorBillingActions) && (
            <div className={styles.errorActions}>
              {freeOfferAction &&
                (freeOfferAction.onApply ? (
                  <button
                    type="button"
                    className={styles.freeOfferAction}
                    onClick={freeOfferAction.onApply}
                    data-testid="playground-error-free-offer-cta"
                  >
                    <Icon name="spark" size={14} />
                    <span>{freeOfferAction.label}</span>
                    <Icon name="arrow" size={14} />
                  </button>
                ) : (
                  <a
                    className={styles.freeOfferAction}
                    href={freeOfferAction.href}
                    data-testid="playground-error-free-offer-cta"
                  >
                    <Icon name="spark" size={14} />
                    <span>{freeOfferAction.label}</span>
                    <Icon name="arrow" size={14} />
                  </a>
                ))}
              {showErrorBillingActions &&
                (quickTopUp && resolvedBillingHref ? (
                  <>
                    <button
                      type="button"
                      className={styles.creditAction}
                      disabled={quickTopUp.busy}
                      onClick={quickTopUp.onPay}
                      data-testid="playground-error-quick-topup-cta"
                    >
                      {quickTopUp.busy
                        ? (quickTopUp.busyLabel ?? 'Opening Stripe…')
                        : quickTopUp.label}
                    </button>
                    <a
                      className={styles.creditSecondaryAction}
                      href={resolvedBillingHref}
                      onClick={chooseOtherAmountClick}
                      data-testid="playground-error-choose-amount-cta"
                    >
                      Choose other amount
                    </a>
                  </>
                ) : resolvedBillingHref ? (
                  <a
                    className={styles.creditAction}
                    href={resolvedBillingHref}
                    onClick={chooseOtherAmountClick}
                    data-testid="playground-error-add-credit-cta"
                  >
                    Add workspace credit →
                  </a>
                ) : (
                  <a className={styles.creditAction} href="/app/providers">
                    Configure provider keys (BYOK) →
                  </a>
                ))}
            </div>
          )}
          {showErrorBillingActions && quickTopUp?.error && (
            <p className={styles.quickTopUpError} data-testid="playground-error-quick-topup-error">
              {quickTopUp.error}
            </p>
          )}
        </div>
      )}
      <div className={styles.actionDock}>
        {error && (
          <div className={styles.mobileDockError} role="alert">
            <p className={styles.errorText}>
              <RequestError text={error} />
            </p>
            {(freeOfferAction || showErrorBillingActions) && (
              <div className={styles.mobileDockErrorActions}>
                {freeOfferAction &&
                  (freeOfferAction.onApply ? (
                    <button
                      type="button"
                      className={styles.mobileFreeOfferAction}
                      onClick={freeOfferAction.onApply}
                      data-testid="playground-mobile-error-free-offer-cta"
                    >
                      <Icon name="spark" size={13} />
                      <span>{freeOfferAction.label}</span>
                      <Icon name="arrow" size={13} />
                    </button>
                  ) : (
                    <a
                      className={styles.mobileFreeOfferAction}
                      href={freeOfferAction.href}
                      data-testid="playground-mobile-error-free-offer-cta"
                    >
                      <Icon name="spark" size={13} />
                      <span>{freeOfferAction.label}</span>
                      <Icon name="arrow" size={13} />
                    </a>
                  ))}
                {showErrorBillingActions &&
                  (quickTopUp && resolvedBillingHref ? (
                    <>
                      <button
                        type="button"
                        className={styles.mobileQuickTopUpAction}
                        disabled={quickTopUp.busy}
                        onClick={quickTopUp.onPay}
                        data-testid="playground-mobile-error-quick-topup-cta"
                      >
                        {quickTopUp.busy
                          ? (quickTopUp.busyLabel ?? 'Opening Stripe…')
                          : quickTopUp.label}
                      </button>
                      <a
                        className={styles.mobileChooseAmountAction}
                        href={resolvedBillingHref}
                        onClick={chooseOtherAmountClick}
                        data-testid="playground-mobile-error-choose-amount-cta"
                      >
                        Choose other amount
                      </a>
                    </>
                  ) : resolvedBillingHref ? (
                    <a
                      className={styles.mobileQuickTopUpAction}
                      href={resolvedBillingHref}
                      onClick={chooseOtherAmountClick}
                      data-testid="playground-mobile-error-add-credit-cta"
                    >
                      Add credit →
                    </a>
                  ) : (
                    <a className={styles.mobileChooseAmountAction} href="/app/providers">
                      Use BYOK →
                    </a>
                  ))}
              </div>
            )}
            {showErrorBillingActions && quickTopUp?.error && (
              <p className={styles.mobileQuickTopUpError}>{quickTopUp.error}</p>
            )}
          </div>
        )}
        {!error && effectiveCreditNotice && (
          <div className={styles.mobileDockCredit} role="status">
            <div className={styles.mobileDockCreditRow}>
              <span>
                {effectiveCreditNotice.kind === 'insufficient-balance'
                  ? 'Insufficient credit'
                  : '$0.00 credit'}
              </span>
              <span className={styles.mobileDockCreditActions}>
                {signedInCrossModelPromo && (
                  <a
                    href={signedInCrossModelPromo.ctaHref}
                    data-testid="playground-mobile-credit-free-offer-cta"
                  >
                    {signedInCrossModelPromo.ctaLabel}
                    {signedInCrossModelPromo.freeRemainingUnits != null
                      ? ` (${signedInCrossModelPromo.freeRemainingUnits})`
                      : ''}{' '}
                    →
                  </a>
                )}
                {quickTopUp && resolvedBillingHref ? (
                  <>
                    <button
                      type="button"
                      className={styles.mobileQuickTopUpAction}
                      disabled={quickTopUp.busy}
                      onClick={quickTopUp.onPay}
                      data-testid="playground-mobile-credit-quick-topup-cta"
                    >
                      {quickTopUp.busy
                        ? (quickTopUp.busyLabel ?? 'Opening Stripe…')
                        : quickTopUp.label}
                    </button>
                    <a
                      className={styles.mobileChooseAmountAction}
                      href={resolvedBillingHref}
                      onClick={chooseOtherAmountClick}
                      data-testid="playground-mobile-credit-choose-amount-cta"
                    >
                      Choose other amount
                    </a>
                  </>
                ) : resolvedBillingHref ? (
                  <a href={resolvedBillingHref} onClick={chooseOtherAmountClick}>
                    Add credit →
                  </a>
                ) : (
                  <a href="/app/providers">Use BYOK →</a>
                )}
              </span>
            </div>
            {quickTopUp?.error && (
              <p className={styles.mobileQuickTopUpError} role="alert">
                {quickTopUp.error}
              </p>
            )}
          </div>
        )}
        <p className={styles.desktopStatus} role="status" aria-atomic="true">
          {error ? 'Review the request error above.' : effectiveReadiness}
        </p>
        <p className={styles.mobileStatus} role="status" aria-atomic="true">
          {error ? 'Review the request error above.' : effectiveMobileStatus}
        </p>

        <button
          type="button"
          className={studio.priceButton}
          aria-label="Compare providers"
          aria-haspopup="dialog"
          disabled={busy || !offers.length}
          onClick={() => dialog.current?.showModal()}
        >
          <span>
            <strong className={studio.provider}>
              {activePromoTarget && (
                <ProviderIcon providerId={activePromoTarget.providerId} size={18} />
              )}
              {selected?.identity.label ?? 'Smart routing'}
              {selected?.official && <small>Official</small>}
            </strong>
            <span className={studio.compare}>
              {offers.length > 1 ? `Compare ${offers.length} routes` : 'View route'}{' '}
              <Icon name="arrow" size={15} />
            </span>
          </span>
          <span className={studio.money} aria-live="polite" data-testid="playground-cost-pill">
            {worldSessionHoldMicros != null ? (
              <>
                <span>
                  <strong>{usd(worldSessionHoldMicros)}</strong>
                </span>
                <small>{holdCaption ?? 'Active credit hold'}</small>
              </>
            ) : discountedEstimatedCostMicros !== null ? (
              <>
                <span>
                  {activePromotion &&
                    activePromotion.discountPercent > 0 &&
                    selectedListMicros != null && <s>{usd(selectedListMicros)}</s>}
                  {savingsBadge(selected)}
                  <strong>
                    {activePromotion?.coversFullCost ? 'Free' : usd(discountedEstimatedCostMicros)}
                  </strong>
                </span>
                <small>
                  {holdCaption
                    ? holdCaption
                    : draftHold != null && draftHold > discountedEstimatedCostMicros
                      ? `Estimated hold${holdBeforePromotions ? ' before promotions' : ''} ${usd(draftHold)}`
                      : seedAudioHold
                        ? draft.operation === 'video-dubbing'
                          ? 'Max hold · 12 min'
                          : draft.operation === 'audio-separation'
                            ? 'Max hold · 15 stems'
                            : 'Max hold · 6 min'
                        : 'Estimated cost'}
                </small>
              </>
            ) : (
              <span className={styles.costPillUnpriced}>
                {isAudioTask(draft.operation)
                  ? 'Complete inputs for price'
                  : 'Unpriced mode — inspect route table'}
              </span>
            )}
          </span>
        </button>
        {teaser && (
          <div className={studio.offer}>
            <Icon name="spark" />
            <span>
              <strong>{teaser}</strong>
              <small>New verified Google or GitHub personal accounts.</small>
            </span>
          </div>
        )}
        {!signInNotice && activePromotion?.coversFullCost && (
          <div className={styles.signedInFreePill} data-testid="playground-free-quota-badge">
            <Icon name="spark" size={14} />
            <span>
              <strong>
                {activePromotion.remainingFreeUnits != null && activePromotion.quotaLimit != null
                  ? `${activePromotion.remainingFreeUnits} of ${activePromotion.quotaLimit} free generations left`
                  : activePromotion.badgeLabel}
              </strong>
              {guaranteedZeroHold ? ' · No credit deducted' : ' · Paid fallback may reserve credit'}
            </span>
          </div>
        )}
        {!signInNotice &&
          !activePromotion?.coversFullCost &&
          activePromotion?.ineligibilityNote && (
            <p className={styles.promoNote} data-testid="playground-promo-ineligible">
              {activePromotion.ineligibilityNote}
            </p>
          )}
        {signedInCrossModelPromo && (
          <p className={styles.promoNote} data-testid="playground-free-promo-link">
            <a href={signedInCrossModelPromo.ctaHref}>{signedInCrossModelPromo.headline} →</a>
          </p>
        )}
        <dialog
          className={studio.modal}
          ref={dialog}
          aria-label="Compare providers"
          onClick={(e) => {
            if (e.target === dialog.current) dialog.current.close();
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <header>
            <h2>Compare providers</h2>
            <button
              type="button"
              aria-label="Close comparison"
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </header>
          <div className={studio.body}>
            <strong className={studio.provider}>
              <ModelIcon modelId={model.id} size={18} /> {model.name} ·{' '}
              {operationLabels[draft.operation]}
            </strong>
            <p>
              {draft.operation === 'world-session'
                ? 'Bounded per-second world session estimate up to your selected duration cap. Starting reserves up to the maximum hold; you pay only for active usage and unused credit is released when you stop.'
                : seedAudioHold
                  ? draft.operation === 'video-dubbing'
                    ? 'Dubbing is billed on the longer of the source video and the new audio. The hold covers up to twelve minutes.'
                    : draft.operation === 'audio-separation'
                      ? 'Billed per source minute per returned track. The maximum hold covers up to 15 stems.'
                      : draft.operation === 'video-translation'
                        ? 'Translation is billed by source duration, up to six minutes.'
                        : 'These amounts reserve up to six minutes of audio. You pay for actual usage and unused credit is released.'
                  : 'Catalog estimates for this draft. Availability and final charges depend on your account and inputs.'}
            </p>
            {offers.map((item) => (
              <button
                key={item.route.id}
                type="button"
                className={studio.quote}
                aria-pressed={item === selected}
                disabled={
                  busy ||
                  !onSelectProvider ||
                  !!item.issue ||
                  item.price === null ||
                  !!draft.input.draftJobId ||
                  !!draft.previousJobId
                }
                onClick={() => {
                  if (item.route.id !== draft.routeId) onSelectProvider?.(item.route.id);
                  dialog.current?.close();
                }}
              >
                <span className={studio.provider}>
                  <ProviderIcon providerId={item.target.providerId} size={16} />
                  {item.identity.label}
                  {item.official && <small>Official</small>}
                </span>
                <span className={studio.quoteCost}>
                  {savingsBadge(item)}
                  {item.price == null
                    ? 'Check inputs'
                    : item.promotion?.coversFullCost
                      ? 'Free'
                      : usd(item.price)}
                </span>
                <small>
                  {[
                    item.identity.region,
                    withAudioOperationEvidence(item.route, draft.operation).status ===
                    'live-verified'
                      ? 'Verified'
                      : 'Documented',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                <small>
                  {item === selected
                    ? active
                      ? '✓ Selected'
                      : 'Smart routing'
                    : item.price != null && item.price === offers[0]?.price
                      ? seedAudioHold
                        ? 'Lowest hold'
                        : 'Lowest estimate'
                      : ''}
                </small>
                {item.route.retirement?.scope === 'route' && (
                  <small className={studio.full}>
                    {routeRetirementNotice(item.route.retirement)}
                  </small>
                )}
                {item.issue ? (
                  <small className={studio.full}>{item.issue}</small>
                ) : (
                  item.hold != null &&
                  item.price != null &&
                  item.hold > item.price && (
                    <small className={studio.full}>Estimated credit hold {usd(item.hold)}</small>
                  )
                )}
              </button>
            ))}
            {active && !draft.previousJobId && !draft.input.draftJobId && (
              <button
                className="button button-outline"
                type="button"
                disabled={busy}
                onClick={() => {
                  onSelectProvider?.();
                  dialog.current?.close();
                }}
              >
                Use smart routing
              </button>
            )}
            {draft.operation === 'text-to-image' && (
              <div className={styles.compareRow}>
                {compareInfo.available && compareInfo.href ? (
                  <a
                    className={styles.compareAction}
                    href={compareInfo.href}
                    title={compareInfo.title}
                    data-testid="playground-compare-cheapest-fastest"
                    onClick={() => {
                      if (
                        draft.input.prompt?.trim() &&
                        compareInfo.cheapestRouteId &&
                        compareInfo.fastestRouteId
                      ) {
                        writeComparisonPromptHandoff({
                          prompt: draft.input.prompt,
                          routeIds: [compareInfo.cheapestRouteId, compareInfo.fastestRouteId],
                          workspaceId,
                        });
                      }
                    }}
                  >
                    {compareInfo.label}
                  </a>
                ) : (
                  <button
                    type="button"
                    className={styles.compareActionDisabled}
                    disabled
                    title={compareInfo.title}
                    data-testid="playground-compare-cheapest-fastest"
                  >
                    {compareInfo.label}
                  </button>
                )}
              </div>
            )}
          </div>
        </dialog>
        <div
          className={`${styles.actionRow}${
            signInNotice && signInNotice.onContinueWithGoogle && signInNotice.authProviders?.oidc
              ? ` ${styles.actionRowSplit}`
              : ''
          }`}
        >
          {signInNotice && signInPresentation ? (
            <>
              <a
                className={`button button-dark ${styles.primaryAction}`}
                href={signInNotice.loginHref}
                rel="nofollow"
                onClick={(event) => {
                  signInNotice.onNavigate?.();
                  if (
                    signInNotice.onOpenInlineAuth &&
                    event.button === 0 &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey
                  ) {
                    event.preventDefault();
                    signInNotice.onOpenInlineAuth();
                  }
                }}
                data-testid="playground-signin-cta"
                data-has-draft={signInNotice.hasDraft ? 'true' : undefined}
              >
                <span>{signInPresentation.ctaLabel}</span>
                <kbd className={styles.shortcutHint} aria-hidden="true">
                  ⌘↵
                </kbd>
                <Icon name="arrow" size={14} />
              </a>
              {signInNotice.onContinueWithGoogle && signInNotice.authProviders?.oidc && (
                <button
                  type="button"
                  className={styles.googleQuickAction}
                  disabled={signInNotice.googleBusy}
                  onClick={signInNotice.onContinueWithGoogle}
                  data-testid="playground-signin-google-cta"
                >
                  {/google/i.test(signInNotice.authProviders.oidcLabel ?? '') && (
                    <GoogleMark size={16} />
                  )}
                  <span>
                    {signInNotice.googleBusy
                      ? 'Opening…'
                      : signInNotice.authProviders.oidcLabel?.trim() || 'SSO'}
                  </span>
                </button>
              )}
            </>
          ) : (
            <button
              className="button button-dark"
              type="button"
              data-testid={primaryActionTestId}
              disabled={busy || !canGenerate}
              onClick={onGenerate}
            >
              {busy
                ? (busyLabel ?? 'Submitting…')
                : submissionLabel === 'Generate' && guaranteedZeroHold
                  ? signedInFreeRemaining != null
                    ? `Generate free (${signedInFreeRemaining} left)`
                    : 'Generate free'
                  : submissionLabel}
              {!busy && canGenerate && (
                <kbd className={styles.shortcutHint} aria-hidden="true">
                  ⌘↵
                </kbd>
              )}
              <Icon name="arrow" size={14} />
            </button>
          )}
        </div>

        {signInNotice?.billingEnabled && <SignupNote offer={signupOffer} />}
        <nav className={styles.jumps} aria-label="Playground sections">
          <a href="#playground-input">Input</a>
          <a href="#playground-pricing">Pricing</a>
          <a href="#playground-account">Account</a>
          {showResult && (
            <a href="#playground-result">
              {resultJumpLabel ?? 'Result'}
              {job ? ` · ${job.status.replaceAll('-', ' ')}` : ''}
            </a>
          )}
        </nav>
      </div>
      {effectiveCreditNotice && (
        <div
          className={styles.creditCallout}
          data-testid="playground-credit-callout"
          aria-live="polite"
        >
          <p>
            <strong>
              {effectiveCreditNotice.kind === 'insufficient-balance'
                ? 'Insufficient workspace credit.'
                : '$0.00 available credit.'}
            </strong>{' '}
            {effectiveCreditNotice.kind === 'insufficient-balance'
              ? freeOfferAction
                ? resolvedBillingHref
                  ? `Try ${freeOfferAction.modelName} at $0${freeOfferAction.remainingFreeUnits != null ? ` (${freeOfferAction.remainingFreeUnits} left)` : ''}, or top up your workspace credit for this model.`
                  : `Try ${freeOfferAction.modelName} at $0${freeOfferAction.remainingFreeUnits != null ? ` (${freeOfferAction.remainingFreeUnits} left)` : ''}, or add workspace credit / switch Pay with to BYOK.`
                : signedInCrossModelPromo
                  ? resolvedBillingHref
                    ? `${signedInCrossModelPromo.headline} at $0, or top up your workspace credit for this model.`
                    : `${signedInCrossModelPromo.headline} at $0, or add workspace credit / switch Pay with to BYOK.`
                  : resolvedBillingHref
                    ? 'Top up your workspace credit, then try generating again.'
                    : 'Add workspace credit on your gateway or switch Pay with to BYOK, then try generating again.'
              : signedInCrossModelPromo
                ? resolvedBillingHref
                  ? effectiveCreditNotice.showByokOption
                    ? `${signedInCrossModelPromo.headline} at $0, or add prepaid credit / switch Pay with to your provider account for this model.`
                    : `${signedInCrossModelPromo.headline} at $0, or add prepaid credit to generate with this model.`
                  : effectiveCreditNotice.showByokOption
                    ? `${signedInCrossModelPromo.headline} at $0, or switch Pay with to your provider account (BYOK) / fund workspace credit on your gateway.`
                    : `${signedInCrossModelPromo.headline} at $0, or connect a provider key (BYOK) / fund workspace credit on your gateway.`
                : resolvedBillingHref
                  ? effectiveCreditNotice.showByokOption
                    ? 'Add prepaid credit or switch Pay with to your provider account.'
                    : 'Add prepaid credit to generate with OpenGen.'
                  : effectiveCreditNotice.showByokOption
                    ? 'Switch Pay with to your provider account (BYOK) or fund workspace credit on your gateway.'
                    : 'Connect a provider key (BYOK) or fund workspace credit on your gateway.'}
          </p>
          <div className={styles.creditActions}>
            {effectiveCreditNotice.kind === 'insufficient-balance' && freeOfferAction ? (
              freeOfferAction.onApply ? (
                <button
                  type="button"
                  className={styles.freeOfferAction}
                  onClick={freeOfferAction.onApply}
                  data-testid="playground-credit-free-offer-cta"
                >
                  <Icon name="spark" size={14} />
                  <span>{freeOfferAction.label}</span>
                  <Icon name="arrow" size={14} />
                </button>
              ) : (
                <a
                  className={styles.freeOfferAction}
                  href={freeOfferAction.href}
                  data-testid="playground-credit-free-offer-cta"
                >
                  <Icon name="spark" size={14} />
                  <span>{freeOfferAction.label}</span>
                  <Icon name="arrow" size={14} />
                </a>
              )
            ) : (
              signedInCrossModelPromo && (
                <a
                  className={styles.freeOfferAction}
                  href={signedInCrossModelPromo.ctaHref}
                  data-testid="playground-credit-free-offer-cta"
                >
                  <Icon name="spark" size={14} />
                  <span>
                    {signedInCrossModelPromo.ctaLabel}
                    {signedInCrossModelPromo.freeRemainingUnits != null
                      ? ` (${signedInCrossModelPromo.freeRemainingUnits} left)`
                      : ''}
                  </span>
                  <Icon name="arrow" size={14} />
                </a>
              )
            )}
            {quickTopUp && resolvedBillingHref ? (
              <>
                <button
                  type="button"
                  className={styles.creditAction}
                  disabled={quickTopUp.busy}
                  onClick={quickTopUp.onPay}
                  data-testid="playground-credit-quick-topup-cta"
                >
                  {quickTopUp.busy ? (quickTopUp.busyLabel ?? 'Opening Stripe…') : quickTopUp.label}
                </button>
                <a
                  className={styles.creditSecondaryAction}
                  href={resolvedBillingHref}
                  onClick={chooseOtherAmountClick}
                  data-testid="playground-credit-choose-amount-cta"
                >
                  Choose other amount
                </a>
              </>
            ) : resolvedBillingHref ? (
              <a
                className={styles.creditAction}
                href={resolvedBillingHref}
                onClick={chooseOtherAmountClick}
              >
                Add workspace credit →
              </a>
            ) : (
              <a className={styles.creditAction} href="/app/providers">
                Configure provider keys (BYOK) →
              </a>
            )}
          </div>
          {quickTopUp?.error && (
            <p
              className={styles.quickTopUpError}
              role="alert"
              data-testid="playground-quick-topup-error"
            >
              {quickTopUp.error}
            </p>
          )}
        </div>
      )}
      {signInNotice && signInPresentation && (
        <div className={styles.signInCallout} data-testid="playground-signin-callout">
          <div className={styles.signInSummary}>
            {signInPresentation.draftSavedBadge && (
              <span className={styles.draftBadge} data-testid="playground-draft-saved-badge">
                <span className={styles.draftBadgeDot} aria-hidden="true" />
                {signInPresentation.draftSavedBadge}
              </span>
            )}
            <p>
              {signInPresentation.reassurancePrefix} · {signInPresentation.draftLine}
            </p>
            {signInPresentation.methodsSummary && (
              <p className={styles.signInMethods}>
                Continue with {signInPresentation.methodsSummary}
              </p>
            )}
          </div>
          {secondarySignupPromo && (
            <p className={styles.signInPromo} data-testid="playground-signin-promo">
              <a
                href={secondarySignupPromo.ctaHref}
                onClick={signInNotice.onNavigate}
                rel={
                  secondarySignupPromo.ctaHref.startsWith('/auth/login') ? 'nofollow' : undefined
                }
              >
                <span>New account offer:</span> <strong>{secondarySignupPromo.headline} →</strong>
              </a>
            </p>
          )}
        </div>
      )}
    </section>
  );
});
