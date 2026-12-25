import { expectedRateUnitsForModality } from '@media-router/catalog/rate-units';
import {
  compareResolution,
  displayedPrices,
  isBetterLowestPrice,
  lowestPrice,
  operationResolutions,
  resolveDisplayedRouteRate,
  type DisplayedPrice,
  type DisplayedRouteRate,
  type PricedRoute,
  type PublishedQuality,
} from '@media-router/catalog/displayed-price';
import { operationLabel, sortOperations } from '@media-router/contracts/route-helpers';
import type { Catalog, Model, Operation, Rate, Route } from '@media-router/contracts';
import { formatRouteLabel, routeIdentity } from './route-identity';
import { formatUsdPrice } from './format-usd';
import { discountLabel, percentOff } from './price-discount';

export {
  headlineRate,
  preferredDisplayQuality,
  resolveDisplayedRouteRate,
} from '@media-router/catalog/displayed-price';
export type {
  DisplayedPrice as CardLowestPrice,
  DisplayedRouteRate,
  PricedRoute,
  PublishedOutputRate,
  PublishedQuality,
} from '@media-router/catalog/displayed-price';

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
  if (unit === 'model') return 'model';
  if (unit === 'session-second') return 'session sec';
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
          resolved.refused ||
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
  lowest: DisplayedPrice | null;
  savings: CardSavingsSummary | null;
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
  const prices = displayedPrices(model, activeRoutes);
  const lowest = new Set(prices.map(({ unit }) => unit)).size === 1 ? lowestPrice(prices) : null;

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
  let lowest: DisplayedPrice | null = null;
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
