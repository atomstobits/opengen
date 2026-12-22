import { expectedRateUnitsForModality } from '@media-router/catalog/rate-units';
import {
  operationLabel,
  routePricingSourceForOperation,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  sortOperations,
} from '@media-router/contracts/route-helpers';
import type { Catalog, Model, Operation, Rate, Route } from '@media-router/contracts';
import { formatRouteLabel, routeIdentity } from './route-identity';
import { formatUsdPrice } from './format-usd';
import { discountLabel, percentOff } from './price-discount';

export type PublishedOutputRate = NonNullable<
  NonNullable<Route['publishedPricing']>['outputRates']
>[number];
export type PublishedQuality = NonNullable<PublishedOutputRate['quality']>;

export function preferredDisplayQuality(modelId: string): PublishedQuality | undefined {
  if (modelId.startsWith('openai/gpt-image-')) return 'medium';
  if (modelId === 'xai/grok-imagine-image-2.0') return 'low';
  return undefined;
}

/** A catalog route with its live estimates attached (see `withExpectedCosts`). */
export type PricedRoute = Route & {
  expectedCosts?: Readonly<Record<string, number>>;
  /** Show this route's price, but leave it out of "Cheapest" and "% off". */
  unconfirmed?: true;
};

export function expectedCostKey(
  operation: Operation,
  resolution: string,
  quality?: PublishedQuality,
): string {
  return [operation, resolution.toLowerCase(), quality ?? ''].join('|');
}

export interface DisplayedRouteRate {
  rate: Rate;
  source: Route['pricingSource'];
  qualified: boolean;
  approximate: boolean;
  quality?: PublishedQuality;
  /** The live estimate per unit for a standard request, input media included. */
  expectedMicros?: number;
}

/**
 * Resolves the single rate displayed for a route at a given resolution and optional operation lens.
 * Shared by ProviderPrice and cheapest-route comparison so highlights always match visible prices.
 * On priced routes an approximate rate is our own estimate, not the supplier's partial equivalent.
 */
export function resolveDisplayedRouteRate(
  route: Route,
  resolution: string,
  modality: Model['modality'],
  selectedOperation?: Operation,
): DisplayedRouteRate | null {
  const allowedUnits = expectedRateUnitsForModality(modality);
  if (selectedOperation && !route.operations.includes(selectedOperation)) return null;
  const explicitOpResolutions = selectedOperation
    ? route.operationCapabilities?.[selectedOperation]?.resolutions
    : undefined;
  const allowedResolutions = explicitOpResolutions ?? route.resolutions;
  if (
    resolution &&
    allowedResolutions.length > 0 &&
    !allowedResolutions.some((item) => item.toLowerCase() === resolution.toLowerCase())
  )
    return null;
  if (resolution && explicitOpResolutions !== undefined && explicitOpResolutions.length === 0)
    return null;
  const effectiveOperation =
    selectedOperation ?? (route.operations.length === 1 ? route.operations[0] : undefined);
  const matches = (rate: Rate) =>
    allowedUnits.includes(rate.unit) && rate.resolution.toLowerCase() === resolution.toLowerCase();
  const matchesOperation = (rate: Rate) =>
    !effectiveOperation || !rate.operation || rate.operation === effectiveOperation;
  const published = routePublishedPricingForOperation(route, effectiveOperation);
  const pricingSource = routePricingSourceForOperation(route, effectiveOperation);
  const preferredQuality = preferredDisplayQuality(route.modelId);
  const qualifiedRate = route.rates.find((rate) => matches(rate) && matchesOperation(rate));
  const eligiblePublished = (published?.outputRates ?? []).filter(
    (rate) =>
      matches(rate) &&
      (!rate.operation ||
        (effectiveOperation
          ? rate.operation === effectiveOperation
          : route.operations.includes(rate.operation))),
  );
  const publishedRate =
    (preferredQuality
      ? eligiblePublished.find((rate) => rate.quality === preferredQuality)
      : undefined) ?? eligiblePublished[0];
  let rate: Rate | undefined = qualifiedRate ?? publishedRate;
  if (!rate) return null;
  const quality = qualifiedRate ? preferredQuality : publishedRate?.quality;
  const { expectedCosts } = route as PricedRoute;
  const pricedOperations = expectedCosts
    ? sortOperations(
        rate.operation
          ? [rate.operation]
          : effectiveOperation
            ? [effectiveOperation]
            : route.operations,
      ).filter((operation) => expectedCosts[expectedCostKey(operation, resolution, quality)])
    : [];
  const costs = pricedOperations.map(
    (operation) => expectedCosts![expectedCostKey(operation, resolution, quality)]!,
  );
  const expectedMicros = rate.unit === 'megapixel' ? undefined : costs[0];
  if (expectedMicros && !qualifiedRate && publishedRate?.approximate)
    rate = {
      ...rate,
      // Prices under a cent print every digit, so round those up to a hundredth of a cent.
      usdMicros: expectedMicros < 10_000 ? Math.ceil(expectedMicros / 100) * 100 : expectedMicros,
      ...(costs.some((cost) => cost !== expectedMicros) ? { operation: pricedOperations[0] } : {}),
      note: [
        `Our estimate for a standard request${rate.unit === 'output-second' ? ', per second of a 5-second clip' : ' with a short prompt'}.`,
        rate.note,
      ]
        .filter(Boolean)
        .join(' '),
    };
  return {
    rate,
    source: qualifiedRate ? pricingSource : (published?.source ?? pricingSource),
    qualified: Boolean(qualifiedRate),
    approximate: !qualifiedRate && Boolean(publishedRate?.approximate),
    ...(quality ? { quality } : {}),
    ...(expectedMicros ? { expectedMicros } : {}),
  };
}

/**
 * The lowest price a page may lead with. A per-second or per-image rate that leaves out the
 * input media the operation needs is raised to the estimate, so no "from" price is out of reach.
 */
export function headlineRate({ rate, approximate, expectedMicros = 0 }: DisplayedRouteRate) {
  return expectedMicros > rate.usdMicros
    ? { usdMicros: expectedMicros, approximate: true }
    : { usdMicros: rate.usdMicros, approximate };
}

/** False when the estimates for the same request show a smaller saving than the two rates do. */
export function savingHolds(low: DisplayedRouteRate, high: DisplayedRouteRate): boolean {
  if (!low.expectedMicros || !high.expectedMicros) return true;
  // Both sides are rounded to a whole percent.
  return (
    percentOff(low.rate.usdMicros, high.rate.usdMicros) <=
    percentOff(low.expectedMicros, high.expectedMicros) + 1
  );
}

export interface CheapestComparisonEntry {
  resolution: string;
  quality?: PublishedQuality;
  operations: Operation[];
  unit: Rate['unit'];
  cheapestMicros: number;
  cheapestApproximate: boolean;
  cheapestQualified: boolean;
  mostExpensiveMicros: number;
  mostExpensiveApproximate: boolean;
  mostExpensiveQualified: boolean;
  mostExpensiveRouteIds: string[];
  mostExpensiveLabels: string[];
  percentOff: number;
  comparedRouteCount: number;
  tiedCheapestCount: number;
}

export interface CheapestRouteHighlight {
  routeId: string;
  /** Maximum rounded savings percentage across comparable (operation, resolution, quality) cohorts. */
  maxPercentOff: number;
  /** Minimum rounded savings percentage across cohorts where this route is cheapest. */
  minPercentOff: number;
  /** Accessible savings summary for the Cheapest tag, e.g. '17% off' or 'Up to 9% off'. */
  savingsLabel: string;
  /** Winning resolutions in display casing (lowercase-normalized set also exposed via resolutions). */
  winningResolutions: string[];
  /** Deduplicated comparison rows rendered inside the hover/focus detail popover. */
  comparisons: CheapestComparisonEntry[];
  /** True when every winning cohort is tied with at least one other route. */
  isTied: boolean;
  /** True when any compared rate (cheapest or most expensive) is an un-qualified/approximate published figure. */
  usesPublishedEstimates: boolean;
}

export function formatUsdMicros(usdMicros: number, approximate = false): string {
  return formatUsdPrice(usdMicros, approximate);
}

export function formatRateUnitShort(unit: Rate['unit']): string {
  if (unit === 'image') return 'image';
  if (unit === 'megapixel') return 'MP';
  if (unit === 'character-1k') return '1k chars';
  return 'sec';
}

export function formatRouteUnitPrice(
  usdMicros: number,
  unit: Rate['unit'],
  approximate = false,
): string {
  return `${formatUsdMicros(usdMicros, approximate)} / ${formatRateUnitShort(unit)}`;
}

function compareRouteLabel(
  catalog: Catalog,
  route: Route,
  operation: Operation,
  variantRoutes: readonly Route[],
): string {
  return formatRouteLabel(routeIdentity(catalog, route, operation, variantRoutes));
}

export interface RateSaving {
  operation: Operation;
  resolved: DisplayedRouteRate;
  percent: number;
  highestMicros: number;
  highestApproximate: boolean;
  highestLabels: string[];
}

// Compute the price-level savings and the separate cheapest-route distinction
// together, with one benchmark per exact variant, operation, size, unit and quality.
export function computeRoutePriceComparisons(
  routes: readonly Route[],
  model: Model,
  catalog: Catalog,
  selectedOperation?: Operation,
) {
  const discounts = new Map<string, RateSaving[]>();
  const activeRoutes = routes.filter(
    (route) => route.modelId === model.id && route.status !== 'retired',
  );
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  const operations = selectedOperation
    ? [selectedOperation]
    : sortOperations(activeRoutes.flatMap((route) => route.operations));

  const rawByRoute = new Map<
    string,
    Array<Omit<CheapestComparisonEntry, 'operations'> & { operation: Operation }>
  >();

  for (const operation of operations) {
    const resolutions = new Map<string, string>();
    for (const route of activeRoutes) {
      if (!route.operations.includes(operation)) continue;
      for (const resolution of operationResolutions(route, operation, allowedUnits)) {
        const key = resolution.toLowerCase();
        if (!resolutions.has(key)) resolutions.set(key, resolution);
      }
    }
    for (const [, resolution] of resolutions) {
      const cohortsByUnitQuality = new Map<
        string,
        {
          unit: Rate['unit'];
          quality?: PublishedQuality;
          entries: Array<{ route: Route; resolved: DisplayedRouteRate }>;
        }
      >();
      for (const route of activeRoutes) {
        if ((route as PricedRoute).unconfirmed) continue;
        const resolved = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        if (
          !resolved ||
          !Number.isSafeInteger(resolved.rate.usdMicros) ||
          resolved.rate.usdMicros <= 0
        )
          continue;
        const cohortKey = `${resolved.rate.unit}:${resolved.quality ?? ''}`;
        const bucket = cohortsByUnitQuality.get(cohortKey);
        if (bucket) bucket.entries.push({ route, resolved });
        else
          cohortsByUnitQuality.set(cohortKey, {
            unit: resolved.rate.unit,
            ...(resolved.quality ? { quality: resolved.quality } : {}),
            entries: [{ route, resolved }],
          });
      }

      for (const { unit, quality, entries: priced } of cohortsByUnitQuality.values()) {
        if (priced.length < 2) continue;

        const minMicros = Math.min(...priced.map((entry) => entry.resolved.rate.usdMicros));
        const maxMicros = Math.max(...priced.map((entry) => entry.resolved.rate.usdMicros));
        if (maxMicros <= minMicros) continue;

        const expensiveEntries = priced.filter(
          (entry) => entry.resolved.rate.usdMicros === maxMicros,
        );
        const holds = (low: DisplayedRouteRate) =>
          expensiveEntries.some((high) => savingHolds(low, high.resolved));
        const cheapestEntries = priced.filter(
          ({ resolved: low }) =>
            low.rate.usdMicros === minMicros &&
            holds(low) &&
            priced.every(
              ({ resolved: other }) =>
                !low.expectedMicros ||
                !other.expectedMicros ||
                low.expectedMicros <= other.expectedMicros,
            ),
        );
        const mostExpensiveRouteIds = expensiveEntries.map((entry) => entry.route.id);
        const mostExpensiveLabels = [
          ...new Set(
            expensiveEntries.map((entry) =>
              compareRouteLabel(catalog, entry.route, operation, activeRoutes),
            ),
          ),
        ];
        const mostExpensiveApproximate = expensiveEntries.some(
          (entry) => entry.resolved.approximate,
        );
        const mostExpensiveQualified = expensiveEntries.every((entry) => entry.resolved.qualified);

        for (const { route, resolved } of priced) {
          const percent = percentOff(resolved.rate.usdMicros, maxMicros);
          if (!percent || !holds(resolved)) continue;
          const list = discounts.get(route.id) ?? [];
          list.push({
            operation,
            resolved,
            percent,
            highestMicros: maxMicros,
            highestApproximate: mostExpensiveApproximate,
            highestLabels: mostExpensiveLabels,
          });
          discounts.set(route.id, list);
        }

        for (const winner of cheapestEntries) {
          const list = rawByRoute.get(winner.route.id) ?? [];
          list.push({
            operation,
            resolution,
            ...(quality ? { quality } : {}),
            unit,
            cheapestMicros: minMicros,
            cheapestApproximate: winner.resolved.approximate,
            cheapestQualified: winner.resolved.qualified,
            mostExpensiveMicros: maxMicros,
            mostExpensiveApproximate,
            mostExpensiveQualified,
            mostExpensiveRouteIds,
            mostExpensiveLabels,
            percentOff: percentOff(minMicros, maxMicros),
            comparedRouteCount: priced.length,
            tiedCheapestCount: cheapestEntries.length,
          });
          rawByRoute.set(winner.route.id, list);
        }
      }
    }
  }

  const highlights = new Map<string, CheapestRouteHighlight>();
  for (const [routeId, entries] of rawByRoute) {
    const merged = new Map<string, CheapestComparisonEntry>();
    for (const entry of entries) {
      const key = JSON.stringify([
        entry.resolution.toLowerCase(),
        entry.unit,
        entry.quality ?? '',
        entry.cheapestMicros,
        entry.cheapestApproximate,
        entry.cheapestQualified,
        entry.mostExpensiveMicros,
        entry.mostExpensiveApproximate,
        entry.mostExpensiveQualified,
        entry.mostExpensiveRouteIds,
        entry.tiedCheapestCount,
      ]);
      const existing = merged.get(key);
      if (existing) {
        if (!existing.operations.includes(entry.operation)) {
          existing.operations = sortOperations([...existing.operations, entry.operation]);
        }
      } else {
        const { operation, ...rest } = entry;
        merged.set(key, { ...rest, operations: [operation] });
      }
    }
    const comparisons = [...merged.values()];
    const maxPercentOff = Math.max(...comparisons.map((entry) => entry.percentOff));
    const minPercentOff = Math.min(...comparisons.map((entry) => entry.percentOff));
    const savingsLabel =
      minPercentOff === maxPercentOff || maxPercentOff < 1
        ? discountLabel(maxPercentOff)
        : 'Up to ' + discountLabel(maxPercentOff);
    const winningResolutions = [...new Set(comparisons.map((entry) => entry.resolution))];
    highlights.set(routeId, {
      routeId,
      maxPercentOff,
      minPercentOff,
      savingsLabel,
      winningResolutions,
      comparisons,
      isTied: comparisons.every((entry) => entry.tiedCheapestCount > 1),
      usesPublishedEstimates: comparisons.some(
        (entry) => !entry.cheapestQualified || !entry.mostExpensiveQualified,
      ),
    });
  }

  return { highlights, discounts };
}

export function computeCheapestRouteHighlights(
  routes: readonly Route[],
  model: Model,
  catalog: Catalog,
  selectedOperation?: Operation,
): Map<string, CheapestRouteHighlight> {
  return computeRoutePriceComparisons(routes, model, catalog, selectedOperation).highlights;
}

// The all-operations view can show a different price from an individual operation.
// Only attribute a discount to the value the visitor is actually looking at.
export function displayedRateSaving(
  savings: RateSaving[] | undefined,
  displayed: DisplayedRouteRate | null,
  operations: readonly Operation[],
) {
  if (!displayed || !savings) return;
  const matches = savings.filter(
    ({ operation, resolved }) =>
      operations.includes(operation) &&
      resolved.rate.resolution.toLowerCase() === displayed.rate.resolution.toLowerCase() &&
      resolved.rate.usdMicros === displayed.rate.usdMicros &&
      resolved.rate.unit === displayed.rate.unit &&
      resolved.quality === displayed.quality,
  );
  if (!matches.length) return;
  const best = matches.reduce((a, b) => (b.percent > a.percent ? b : a));
  const upTo =
    matches.length < operations.length || matches.some((entry) => entry.percent !== best.percent);
  return { ...best, upTo };
}

export function formatComparisonScope(
  entry: Pick<CheapestComparisonEntry, 'resolution' | 'quality' | 'operations'>,
  selectedOperation?: Operation,
): string {
  const resolutionLabel = entry.quality
    ? `${entry.resolution} (${entry.quality})`
    : entry.resolution;
  if (selectedOperation) return resolutionLabel;
  return `${resolutionLabel} · ${entry.operations.map(operationLabel).join(', ')}`;
}

/**
 * Returns true only when the specific rate currently displayed for a route matches a winning
 * cheapest comparison cohort for the displayed resolution, quality, price, and operation.
 */
export function isDisplayedRateCheapest(
  highlight: CheapestRouteHighlight | undefined,
  resolved: DisplayedRouteRate | null,
  selectedOperation?: Operation,
): boolean {
  if (!highlight || !resolved) return false;
  const targetRes = resolved.rate.resolution.toLowerCase();
  const targetQuality = resolved.quality ?? '';
  const displayedOp = selectedOperation ?? resolved.rate.operation;
  return highlight.comparisons.some(
    (entry) =>
      entry.resolution.toLowerCase() === targetRes &&
      entry.unit === resolved.rate.unit &&
      (entry.quality ?? '') === targetQuality &&
      entry.cheapestMicros === resolved.rate.usdMicros &&
      (!displayedOp || entry.operations.includes(displayedOp)),
  );
}

export interface CardLowestPrice {
  modelId: string;
  modelName: string;
  routeId: string;
  resolution: string;
  quality?: PublishedQuality;
  unit: Rate['unit'];
  usdMicros: number;
  approximate: boolean;
  qualified: boolean;
}

export interface CardSavingsSummary {
  modelId: string;
  modelName: string;
  /** Maximum savings across comparable cohorts, capped at 99%. */
  maxPercentOff: number;
  /** Minimum positive savings across comparable cohorts. */
  minPercentOff: number;
  /** Plain-language savings badge label rendered on cards, e.g. 'Up to 53% off'. */
  label: string;
  /** Representative winning comparison cohort for tooltip context. */
  bestComparison: CheapestComparisonEntry;
  /** True when any compared rate in the representative cohort is an informational/approximate estimate. */
  usesPublishedEstimates: boolean;
}

export interface CardPricingSummary {
  lowest: CardLowestPrice | null;
  savings: CardSavingsSummary | null;
}

function resolutionRank(resolution: string): number {
  const kMatch = /^(\d+(?:\.\d+)?)k$/i.exec(resolution.trim());
  if (kMatch) return Number(kMatch[1]) * 1000;
  const pMatch = /^(\d+(?:\.\d+)?)p$/i.exec(resolution.trim());
  if (pMatch) return Number(pMatch[1]);
  return Number.POSITIVE_INFINITY;
}

function compareResolution(a: string, b: string): number {
  const rankDiff = resolutionRank(a) - resolutionRank(b);
  if (rankDiff !== 0) return rankDiff;
  return a.localeCompare(b);
}

function isBetterLowestPrice(candidate: CardLowestPrice, current: CardLowestPrice): boolean {
  if (candidate.usdMicros !== current.usdMicros) return candidate.usdMicros < current.usdMicros;
  if (candidate.approximate !== current.approximate) return !candidate.approximate;
  if (candidate.qualified !== current.qualified) return candidate.qualified;
  const resDiff = compareResolution(candidate.resolution, current.resolution);
  if (resDiff !== 0) return resDiff < 0;
  if (candidate.modelId !== current.modelId)
    return candidate.modelId.localeCompare(current.modelId) < 0;
  return candidate.routeId.localeCompare(current.routeId) < 0;
}

function isBetterComparison(
  candidate: CheapestComparisonEntry,
  current: CheapestComparisonEntry,
): boolean {
  const candidatePct = Math.min(99, candidate.percentOff);
  const currentPct = Math.min(99, current.percentOff);
  if (candidatePct !== currentPct) return candidatePct > currentPct;
  const candidateApprox = candidate.cheapestApproximate || candidate.mostExpensiveApproximate;
  const currentApprox = current.cheapestApproximate || current.mostExpensiveApproximate;
  if (candidateApprox !== currentApprox) return !candidateApprox;
  const candidateQualified = candidate.cheapestQualified && candidate.mostExpensiveQualified;
  const currentQualified = current.cheapestQualified && current.mostExpensiveQualified;
  if (candidateQualified !== currentQualified) return candidateQualified;
  if (candidate.cheapestMicros !== current.cheapestMicros)
    return candidate.cheapestMicros < current.cheapestMicros;
  const resDiff = compareResolution(candidate.resolution, current.resolution);
  if (resDiff !== 0) return resDiff < 0;
  return (candidate.operations[0] ?? '').localeCompare(current.operations[0] ?? '') < 0;
}

function isBetterCardSavings(candidate: CardSavingsSummary, current: CardSavingsSummary): boolean {
  if (candidate.maxPercentOff !== current.maxPercentOff)
    return candidate.maxPercentOff > current.maxPercentOff;
  if (isBetterComparison(candidate.bestComparison, current.bestComparison)) return true;
  if (isBetterComparison(current.bestComparison, candidate.bestComparison)) return false;
  return candidate.modelId.localeCompare(current.modelId) < 0;
}

export function operationResolutions(
  route: Route,
  operation: Operation,
  allowedUnits: readonly Rate['unit'][],
): string[] {
  const explicitOpResolutions = route.operationCapabilities?.[operation]?.resolutions;
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (resolution: string, allowEmpty = false) => {
    const key = resolution.trim().toLowerCase();
    if ((!key && !allowEmpty) || seen.has(key)) return;
    seen.add(key);
    result.push(key ? resolution : '');
  };
  if (explicitOpResolutions !== undefined) {
    for (const resolution of explicitOpResolutions) add(resolution);
    return result;
  }
  const declared = routeResolutionsForOperation(route, operation);
  if (declared.length) {
    for (const resolution of declared) add(resolution);
    return result;
  }
  for (const rate of route.rates) {
    if (allowedUnits.includes(rate.unit) && (!rate.operation || rate.operation === operation))
      add(rate.resolution, true);
  }
  for (const rate of routePublishedPricingForOperation(route, operation)?.outputRates ?? []) {
    if (allowedUnits.includes(rate.unit) && (!rate.operation || rate.operation === operation))
      add(rate.resolution, true);
  }
  return result;
}

/**
 * Summarizes the lowest displayed per-output price and maximum same-cohort route savings
 * for one exact model variant. Reuses resolveDisplayedRouteRate and computeCheapestRouteHighlights
 * so card prices and "% off" labels always agree with the provider comparison table.
 */
export function summarizeVariantCardPricing(
  model: Model,
  routes: readonly Route[],
  catalog: Catalog,
): CardPricingSummary {
  const activeRoutes = routes.filter(
    (route) => route.modelId === model.id && route.status !== 'retired',
  );
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  const candidates: CardLowestPrice[] = [];

  for (const route of activeRoutes) {
    for (const operation of route.operations) {
      for (const resolution of operationResolutions(route, operation, allowedUnits)) {
        const resolved = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        if (
          !resolved ||
          !Number.isSafeInteger(resolved.rate.usdMicros) ||
          resolved.rate.usdMicros <= 0
        )
          continue;
        candidates.push({
          modelId: model.id,
          modelName: model.name,
          routeId: route.id,
          resolution: resolved.rate.resolution,
          ...(resolved.quality ? { quality: resolved.quality } : {}),
          unit: resolved.rate.unit,
          ...headlineRate(resolved),
          qualified: resolved.qualified,
        });
      }
    }
  }
  const units = new Set(candidates.map((candidate) => candidate.unit));
  let lowest: CardLowestPrice | null = null;
  if (units.size === 1) {
    for (const candidate of candidates) {
      if (!lowest || isBetterLowestPrice(candidate, lowest)) lowest = candidate;
    }
  }

  const highlights = computeCheapestRouteHighlights(activeRoutes, model, catalog);
  let bestComparison: CheapestComparisonEntry | null = null;
  let maxPercentOff = 0;
  let minPercentOff = Infinity;

  for (const highlight of highlights.values()) {
    for (const comparison of highlight.comparisons) {
      if (
        comparison.cheapestMicros <= 0 ||
        comparison.mostExpensiveMicros <= comparison.cheapestMicros
      )
        continue;
      const pct = Math.min(99, comparison.percentOff);
      if (pct <= 0) continue;
      if (pct > maxPercentOff) maxPercentOff = pct;
      if (pct < minPercentOff) minPercentOff = pct;
      if (!bestComparison || isBetterComparison(comparison, bestComparison)) {
        bestComparison = comparison;
      }
    }
  }

  const savings: CardSavingsSummary | null =
    bestComparison && maxPercentOff > 0
      ? {
          modelId: model.id,
          modelName: model.name,
          maxPercentOff,
          minPercentOff: Number.isFinite(minPercentOff) ? minPercentOff : maxPercentOff,
          label:
            maxPercentOff < 1
              ? discountLabel(maxPercentOff)
              : 'Up to ' + discountLabel(maxPercentOff),
          bestComparison,
          usesPublishedEstimates:
            !bestComparison.cheapestQualified || !bestComparison.mostExpensiveQualified,
        }
      : null;

  return { lowest, savings };
}

/**
 * Aggregates precomputed variant card pricing summaries across a series.
 * Starting price is emitted only when all priced variants share one billing unit;
 * "% off" always comes from same-variant route comparisons.
 */
export function aggregateCardPricingSummaries(
  summaries: readonly CardPricingSummary[],
): CardPricingSummary {
  const units = new Set(
    summaries.flatMap((summary) => (summary.lowest ? [summary.lowest.unit] : [])),
  );
  let lowest: CardLowestPrice | null = null;
  if (units.size === 1) {
    for (const summary of summaries) {
      if (summary.lowest && (!lowest || isBetterLowestPrice(summary.lowest, lowest))) {
        lowest = summary.lowest;
      }
    }
  }

  let savings: CardSavingsSummary | null = null;
  for (const summary of summaries) {
    if (summary.savings && (!savings || isBetterCardSavings(summary.savings, savings))) {
      savings = summary.savings;
    }
  }

  return { lowest, savings };
}

/**
 * Aggregates card pricing across a series of variants. Starting price is emitted only when all
 * priced variants share one billing unit; "% off" always comes from same-variant route comparisons
 * and never compares different variants against one another.
 */
export function summarizeSeriesCardPricing(
  models: readonly Model[],
  catalog: Catalog,
  routesByModelId?: ReadonlyMap<string, readonly Route[]>,
): CardPricingSummary {
  const summaries = models.map((model) => {
    const routes =
      routesByModelId?.get(model.id) ??
      catalog.routes.filter((route) => route.modelId === model.id);
    return summarizeVariantCardPricing(model, routes, catalog);
  });
  return aggregateCardPricingSummaries(summaries);
}
