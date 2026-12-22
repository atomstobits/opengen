import {
  routePricingSourceForOperation,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  sortOperations,
} from '@media-router/contracts/route-helpers';
import type { Model, Operation, Rate, Route } from '@media-router/contracts';
import { expectedRateUnitsForModality } from './rate-units';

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
  /** The route lists a price here, but our estimate refuses the request. */
  refused?: true;
}

/**
 * Resolves the single rate displayed for a route at a given resolution and optional operation lens.
 * Shared by provider tables, cheapest-route comparison and every "from" price, so they always agree.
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
    ...(expectedCosts && !costs.length ? { refused: true as const } : {}),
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

/** One price a page may lead with, and the settings it is for. */
export interface DisplayedPrice {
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

function resolutionRank(resolution: string): number {
  const kMatch = /^(\d+(?:\.\d+)?)k$/i.exec(resolution.trim());
  if (kMatch) return Number(kMatch[1]) * 1000;
  const pMatch = /^(\d+(?:\.\d+)?)p$/i.exec(resolution.trim());
  if (pMatch) return Number(pMatch[1]);
  return Number.POSITIVE_INFINITY;
}

export function compareResolution(a: string, b: string): number {
  const rankDiff = resolutionRank(a) - resolutionRank(b);
  if (rankDiff !== 0) return rankDiff;
  return a.localeCompare(b);
}

export function isBetterLowestPrice(candidate: DisplayedPrice, current: DisplayedPrice): boolean {
  if (candidate.usdMicros !== current.usdMicros) return candidate.usdMicros < current.usdMicros;
  if (candidate.approximate !== current.approximate) return !candidate.approximate;
  if (candidate.qualified !== current.qualified) return candidate.qualified;
  const resDiff = compareResolution(candidate.resolution, current.resolution);
  if (resDiff !== 0) return resDiff < 0;
  if (candidate.modelId !== current.modelId)
    return candidate.modelId.localeCompare(current.modelId) < 0;
  return candidate.routeId.localeCompare(current.routeId) < 0;
}

/** Every price a page may lead with for a model, for one operation or for all of them. */
export function displayedPrices(
  model: Model,
  routes: readonly Route[],
  selectedOperation?: Operation,
): DisplayedPrice[] {
  const allowedUnits = expectedRateUnitsForModality(model.modality);
  const prices: DisplayedPrice[] = [];
  for (const route of routes) {
    if (route.modelId !== model.id || route.status === 'retired') continue;
    for (const operation of route.operations) {
      if (selectedOperation && operation !== selectedOperation) continue;
      const resolutions = operationResolutions(route, operation, allowedUnits);
      // A price without a resolution, such as for an edit, counts only for its own operation.
      if (selectedOperation && !resolutions.length) resolutions.push('');
      for (const resolution of resolutions) {
        const resolved = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        if (
          !resolved ||
          resolved.refused ||
          !Number.isSafeInteger(resolved.rate.usdMicros) ||
          resolved.rate.usdMicros <= 0
        )
          continue;
        prices.push({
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
  return prices;
}

/** The lowest of prices that share one billing unit. */
export function lowestPrice(prices: readonly DisplayedPrice[]): DisplayedPrice | null {
  let lowest: DisplayedPrice | null = null;
  for (const price of prices) if (!lowest || isBetterLowestPrice(price, lowest)) lowest = price;
  return lowest;
}

/** The resolution and quality a "from" price holds for, when other ones cost more. */
export function lowestPriceTier(lowest: DisplayedPrice, prices: readonly DisplayedPrice[]): string {
  const cheapest = new Map<string, number>();
  for (const { resolution, unit, usdMicros } of prices) {
    if (unit !== lowest.unit) continue;
    const key = resolution.toLowerCase();
    cheapest.set(key, Math.min(usdMicros, cheapest.get(key) ?? Infinity));
  }
  const varies = [...cheapest.values()].some((usdMicros) => usdMicros > lowest.usdMicros);
  return [varies && lowest.resolution, lowest.quality].filter(Boolean).join(' ');
}
