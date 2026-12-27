import {
  catalog,
  getModel,
  getModelProvider,
  getSeriesDetail,
  usualCodeVideoMicros,
} from '@media-router/catalog';
import { expectedRateUnitsForModality } from '@media-router/catalog/rate-units';
import { webEdition } from '@opengen/web-edition';
import {
  isRetired,
  OWN_SCRIPT_MODEL,
  routePublishedPricingForOperation,
  routeResolutionsForOperation,
  type Catalog,
  type Model,
  type ModelSeries,
  type Operation,
  type Rate,
  type Route,
} from '@media-router/contracts';
import { formatUsdPrice } from './format-usd';
import { formatDisclosedRegion } from './route-identity';
import {
  formatRouteUnitPrice,
  headlineRate,
  resolveDisplayedRouteRate,
  savingHolds,
  summarizeSeriesCardPricing,
  type CardPricingSummary,
  type DisplayedRouteRate,
  type PricedRoute,
  type PublishedQuality,
} from './route-pricing-comparison';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';

const SERIES_TITLE_MAX_CHARS = 65;
const SERIES_DESCRIPTION_MAX_CHARS = 165;
const MIN_TITLE_SAVINGS_PERCENT = 5;
const MIN_TITLE_HEADLINE_SAVINGS_PERCENT = 10;

export interface SeriesProviderPricingRow {
  providerId: string;
  providerName: string;
  official: boolean;
  /** Exact canonical model ID represented by this provider's starting rate (null if unpriced). */
  modelId: string | null;
  /** Exact variant and/or resolution-quality tier represented by this provider's starting rate. */
  scopeLabel: string | null;
  usdMicros: number | null;
  unit: Rate['unit'] | null;
  approximate: boolean;
  qualified: boolean;
  /** Formatted per-unit rate (e.g. "$0.0336 / image", "≈$0.07 / sec") or "Unknown". */
  unitPriceLabel: string;
  /** Formatted cost for 1,000 billing units (e.g. "$33.60", "≈$70.00") or "—". */
  costPer1kLabel: string;
  /** True when this provider offers the lowest starting rate among >= 2 priced providers serving the same exact variant with a price spread. */
  isLowestForVariant: boolean;
  /** Disclosed endpoint regions, noting higher-priced regions when a provider varies by region. */
  regionLabel: string;
  /** Distinct disclosed region codes where this provider serves routes in the series. */
  disclosedRegions: string[];
  routeCount: number;
}

export interface SeriesLowestSummary {
  modelId: string;
  modelName: string;
  resolution: string;
  quality?: PublishedQuality;
  unit: Rate['unit'];
  usdMicros: number;
  approximate: boolean;
  qualified: boolean;
  unitPriceLabel: string;
  compactUnitPrice: string;
  costPer1kLabel: string;
  providerNames: string[];
}

export interface SeriesMultiProviderSavings {
  modelId: string;
  modelName: string;
  resolution: string;
  quality?: PublishedQuality;
  operation: Operation;
  unit: Rate['unit'];
  cheapestMicros: number;
  mostExpensiveMicros: number;
  /** Maximum rounded apples-to-apples cross-provider savings percentage (5–99). */
  maxPercentOff: number;
  /** Minimum rounded cross-provider savings percentage across all positive cross-provider cohorts (1–99). */
  minPercentOff: number;
  /** True when every positive cross-provider comparison cohort in the series shares one rounded percentage. */
  isExact: boolean;
  /** Concise badge label for OG images and UI chips (e.g. "Up to 53% off" or "Save 15%"). */
  label: string;
}

export interface SeriesPricingSummary {
  seriesId: string;
  seriesName: string;
  creatorName?: string;
  modality?: Model['modality'];
  /** Set once every model of the series is retired. */
  retired?: { shutdownOn: string; replacementNames: string[] };
  /** Models that can still take a job. */
  variantCount: number;
  providerCount: number;
  routeCount: number;
  reviewDate?: string;
  commonUnit: Rate['unit'] | null;
  costPer1kColumnHeader: string;
  costPer1kProseUnit: string;
  lowest: SeriesLowestSummary | null;
  /** Code to video has no price per unit. This is what 5 seconds in 1080p usually cost, or a range. */
  usualVideoPrice?: string;
  savings: CardPricingSummary['savings'];
  /**
   * Honest apples-to-apples savings strictly across >= 2 distinct serving providers in the same
   * (variant, operation, resolution, unit, quality) cohort with >= 5% real spread.
   * Used by series `<title>` tags and OG images.
   */
  multiProviderSavings: SeriesMultiProviderSavings | null;
  rows: SeriesProviderPricingRow[];
  /** The first sentence answers "How much does it cost?"; the rest compares providers and regions. */
  proseSentences: string[];
  hasApproximateRates: boolean;
  allDisclosedRegions: string[];
}

export function formatCostPer1kMicros(usdMicros: number, approximate = false): string {
  // 1 unit = usdMicros / 1_000_000 USD -> 1,000 units = usdMicros * 1_000 micros.
  return formatUsdPrice(usdMicros * 1_000, approximate);
}

/**
 * Formats USD micros cleanly for compact headlines (`<title>`, hero summary, OG images),
 * showing up to 2 decimal places unless both decimal places are zero on a non-zero sub-cent rate.
 */
export function formatCompactUsdMicros(usdMicros: number, approximate = false): string {
  return formatUsdPrice(usdMicros, approximate);
}

/**
 * Formats a compact, unambiguous headline unit price shared by series `<title>`, hero footers,
 * and Open Graph images:
 * - Image models (`image`): `price/img`
 * - Megapixel-billed image models (`megapixel`): 1 MP standard image equivalent (`≈price/img`),
 *   marked approximate because actual billing scales with output pixel area
 * - Video / per-second audio models (`output-second`): `price/s`
 * - Character-billed TTS models (`character-1k`): `price/1k chars`
 */
export function formatCompactUnitPrice(
  usdMicros: number,
  unit: Rate['unit'],
  approximate = false,
): string {
  if (unit === 'image') {
    return `${formatCompactUsdMicros(usdMicros, approximate)}/img`;
  }
  if (unit === 'megapixel') {
    return `${formatCompactUsdMicros(usdMicros, true)}/img`;
  }
  if (unit === 'output-second' || unit === 'session-second') {
    return `${formatCompactUsdMicros(usdMicros, approximate)}/s`;
  }
  if (unit === 'model') {
    return `${formatCompactUsdMicros(usdMicros, approximate)}/model`;
  }
  return `${formatCompactUsdMicros(usdMicros, approximate)}/1k chars`;
}

function costPer1kHeaderForUnit(unit: Rate['unit'] | null): string {
  if (unit === 'image') return 'Cost per 1,000 images';
  if (unit === 'output-second') return 'Cost per 1,000 sec';
  if (unit === 'session-second') return 'Cost per 1,000 session-sec';
  if (unit === 'model') return 'Cost per 1,000 models';
  if (unit === 'megapixel') return 'Cost per 1,000 MP';
  if (unit === 'character-1k') return 'Cost per 1,000 (1M chars)';
  return 'Cost per 1,000';
}

function costPer1kProseUnitForUnit(unit: Rate['unit'] | null): string {
  if (unit === 'image') return 'per 1,000 images';
  if (unit === 'output-second') return 'per 1,000 sec';
  if (unit === 'session-second') return 'per 1,000 session-sec';
  if (unit === 'model') return 'per 1,000 models';
  if (unit === 'megapixel') return 'per 1,000 MP';
  if (unit === 'character-1k') return 'per 1M chars';
  return 'per 1,000 units';
}

function resolutionRank(resolution: string): number {
  const kMatch = /^(\d+(?:\.\d+)?)k$/i.exec(resolution.trim());
  if (kMatch) return Number(kMatch[1]) * 1000;
  const pMatch = /^(\d+(?:\.\d+)?)p$/i.exec(resolution.trim());
  if (pMatch) return Number(pMatch[1]);
  return Number.POSITIVE_INFINITY;
}

function compareResolution(a: string, b: string): number {
  const diff = resolutionRank(a) - resolutionRank(b);
  return diff !== 0 ? diff : a.localeCompare(b);
}

function formatTierText(resolution: string, quality?: PublishedQuality): string | null {
  const cleanRes = resolution.trim();
  if (cleanRes && quality) return `${cleanRes} (${quality})`;
  if (cleanRes) return cleanRes;
  if (quality) return quality;
  return null;
}

function joinEnglishList(items: readonly string[], word: 'and' | 'or' = 'and'): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} ${word} ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, ${word} ${items[items.length - 1]}`;
}

function collectOperationResolutions(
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
    if (allowedUnits.includes(rate.unit) && (!rate.operation || rate.operation === operation)) {
      add(rate.resolution, true);
    }
  }
  for (const rate of routePublishedPricingForOperation(route, operation)?.outputRates ?? []) {
    if (allowedUnits.includes(rate.unit) && (!rate.operation || rate.operation === operation)) {
      add(rate.resolution, true);
    }
  }
  return result;
}

interface ProviderRateCandidate {
  modelId: string;
  modelName: string;
  modelIndex: number;
  routeId: string;
  region: string | null;
  resolution: string;
  quality?: PublishedQuality;
  unit: Rate['unit'];
  usdMicros: number;
  approximate: boolean;
  qualified: boolean;
}

function isBetterCandidate(a: ProviderRateCandidate, b: ProviderRateCandidate): boolean {
  if (a.usdMicros !== b.usdMicros) return a.usdMicros < b.usdMicros;
  if (a.approximate !== b.approximate) return !a.approximate;
  if (a.qualified !== b.qualified) return a.qualified;
  const resDiff = compareResolution(a.resolution, b.resolution);
  if (resDiff !== 0) return resDiff < 0;
  if (a.modelIndex !== b.modelIndex) return a.modelIndex < b.modelIndex;
  return a.routeId.localeCompare(b.routeId) < 0;
}

const REGION_DISPLAY_ORDER = ['CN', 'SG', 'JP', 'DE', 'US', 'HK', 'Global endpoint'];

function sortRegions(regions: Iterable<string>): string[] {
  return [...new Set(regions)].sort((a, b) => {
    const ia = REGION_DISPLAY_ORDER.indexOf(a);
    const ib = REGION_DISPLAY_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

function computeMultiProviderSavings(
  models: readonly Model[],
  routesByModelId: ReadonlyMap<string, readonly Route[]>,
  deploymentsById: ReadonlyMap<string, Catalog['deployments'][number]>,
): SeriesMultiProviderSavings | null {
  let maxPercentOff = 0;
  let minAllCrossProviderPercent = Number.POSITIVE_INFINITY;
  let best: Omit<SeriesMultiProviderSavings, 'minPercentOff' | 'isExact' | 'label'> | null = null;
  let bestRawRatio = 0;

  for (const model of models) {
    const activeRoutes = (routesByModelId.get(model.id) ?? []).filter(
      (route) => route.status !== 'retired',
    );
    if (activeRoutes.length < 2) continue;

    const allowedUnits = expectedRateUnitsForModality(model.modality);
    const operations = [...new Set(activeRoutes.flatMap((route) => route.operations))];

    for (const operation of operations) {
      const resolutions = new Map<string, string>();
      for (const route of activeRoutes) {
        if (!route.operations.includes(operation)) continue;
        for (const resolution of collectOperationResolutions(route, operation, allowedUnits)) {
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
            entries: Array<{ providerId: string; usdMicros: number; resolved: DisplayedRouteRate }>;
          }
        >();

        for (const route of activeRoutes) {
          const deployment = deploymentsById.get(route.deploymentId);
          if (!deployment || (route as PricedRoute).unconfirmed) continue;
          const resolved = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
          if (
            !resolved ||
            resolved.refused ||
            !Number.isSafeInteger(resolved.rate.usdMicros) ||
            resolved.rate.usdMicros <= 0
          ) {
            continue;
          }
          const cohortKey = `${resolved.rate.unit}:${resolved.quality ?? ''}`;
          const bucket = cohortsByUnitQuality.get(cohortKey);
          const entry = {
            providerId: deployment.providerId,
            usdMicros: resolved.rate.usdMicros,
            resolved,
          };
          if (bucket) bucket.entries.push(entry);
          else {
            cohortsByUnitQuality.set(cohortKey, {
              unit: resolved.rate.unit,
              ...(resolved.quality ? { quality: resolved.quality } : {}),
              entries: [entry],
            });
          }
        }

        for (const { unit, quality, entries } of cohortsByUnitQuality.values()) {
          if (entries.length < 2) continue;
          const distinctProviders = new Set(entries.map((entry) => entry.providerId));
          if (distinctProviders.size < 2) continue;

          // Compare strictly across distinct serving providers within the exact same
          // (variant, operation, resolution, unit, quality) cohort.
          let cohortBestCheapest = 0;
          let cohortBestExpensive = 0;
          let cohortBestRatio = 0;

          for (const cheap of entries) {
            for (const expensive of entries) {
              if (cheap.providerId === expensive.providerId) continue;
              if (expensive.usdMicros <= cheap.usdMicros) continue;
              if (!savingHolds(cheap.resolved, expensive.resolved)) continue;
              const ratio = (expensive.usdMicros - cheap.usdMicros) / expensive.usdMicros;
              if (
                ratio > cohortBestRatio ||
                (ratio === cohortBestRatio &&
                  (cohortBestCheapest === 0 || cheap.usdMicros < cohortBestCheapest))
              ) {
                cohortBestRatio = ratio;
                cohortBestCheapest = cheap.usdMicros;
                cohortBestExpensive = expensive.usdMicros;
              }
            }
          }

          if (cohortBestRatio <= 0 || cohortBestExpensive <= 0) {
            minAllCrossProviderPercent = 0;
            continue;
          }
          const roundedPct = Math.min(99, Math.round(cohortBestRatio * 100));
          if (roundedPct < minAllCrossProviderPercent) {
            minAllCrossProviderPercent = roundedPct;
          }
          if (roundedPct < 1) continue;

          // Require real unrounded spread >= 5% using exact integer math.
          if (
            (cohortBestExpensive - cohortBestCheapest) * 100 <
            cohortBestExpensive * MIN_TITLE_SAVINGS_PERCENT
          ) {
            continue;
          }

          if (
            roundedPct > maxPercentOff ||
            (roundedPct === maxPercentOff &&
              (cohortBestRatio > bestRawRatio ||
                (cohortBestRatio === bestRawRatio &&
                  best !== null &&
                  cohortBestCheapest < best.cheapestMicros)))
          ) {
            maxPercentOff = roundedPct;
            bestRawRatio = cohortBestRatio;
            best = {
              modelId: model.id,
              modelName: model.name,
              resolution,
              ...(quality ? { quality } : {}),
              operation,
              unit,
              cheapestMicros: cohortBestCheapest,
              mostExpensiveMicros: cohortBestExpensive,
              maxPercentOff: roundedPct,
            };
          }
        }
      }
    }
  }

  if (!best || maxPercentOff < MIN_TITLE_SAVINGS_PERCENT) return null;
  const minPercentOff = Number.isFinite(minAllCrossProviderPercent)
    ? minAllCrossProviderPercent
    : maxPercentOff;
  const isExact = minPercentOff === maxPercentOff;
  return {
    ...best,
    minPercentOff,
    isExact,
    label: isExact ? `Save ${maxPercentOff}%` : `Up to ${maxPercentOff}% off`,
  };
}

/**
 * Single authoritative latest source-check ISO date across a series' models, routes,
 * and route/operation pricing sources. Shared by HTML, Markdown twins, JSON-LD, and sitemap.
 */
export function latestSeriesSourceCheckDate(
  models: readonly Model[],
  routes: readonly Route[],
): string | undefined {
  return [
    ...models.map((model) => model.source.checkedAt),
    ...routes.flatMap((route) => [
      route.source.checkedAt,
      route.pricingSource.checkedAt,
      route.publishedPricing?.source.checkedAt,
      ...Object.values(route.operationCapabilities ?? {}).flatMap((cap) => [
        cap?.pricingSource?.checkedAt,
        cap?.publishedPricing?.source.checkedAt,
      ]),
    ]),
  ]
    .filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .at(-1);
}

/**
 * Builds the single-source pricing summary for a model series directly from `@media-router/catalog`
 * and `route-pricing-comparison.ts`. Never invents rates; unknown prices remain omitted/null.
 */
export function buildSeriesPricingSummary(
  series: ModelSeries,
  catalogData: Catalog = catalog,
): SeriesPricingSummary {
  const detail = catalogData === catalog ? getSeriesDetail(series.id) : undefined;
  const models: Model[] = detail
    ? detail.models
    : series.modelIds.flatMap((modelId) => {
        const model = catalogData.models.find((item) => item.id === modelId);
        return model ? [model] : [];
      });
  const modelById = new Map(models.map((model, index) => [model.id, { model, index }]));
  const routes = withExpectedCosts(
    detail ? detail.routes : catalogData.routes.filter((route) => modelById.has(route.modelId)),
  ).filter((route) => route.status !== 'retired');

  const routesByModelId = new Map<string, Route[]>();
  for (const model of models) routesByModelId.set(model.id, []);
  for (const route of routes) routesByModelId.get(route.modelId)?.push(route);

  const deploymentsById = new Map(catalogData.deployments.map((d) => [d.id, d]));
  const providersById = new Map(catalogData.providers.map((p) => [p.id, p]));

  const reviewDate = latestSeriesSourceCheckDate(models, routes);

  const cardPricing = summarizeSeriesCardPricing(models, catalogData, routesByModelId);
  const commonUnit = cardPricing.lowest?.unit ?? null;

  // Group active routes by serving provider.
  const providerBuckets = new Map<
    string,
    {
      providerId: string;
      providerName: string;
      official: boolean;
      routeCount: number;
      disclosedRegions: Set<string>;
      candidates: ProviderRateCandidate[];
    }
  >();

  let hasApproximateRates = false;
  const allDisclosedRegionsSet = new Set<string>();

  for (const route of routes) {
    const modelEntry = modelById.get(route.modelId);
    const deployment = deploymentsById.get(route.deploymentId);
    const provider = deployment ? providersById.get(deployment.providerId) : undefined;
    if (!modelEntry || !deployment || !provider) continue;

    const { model, index: modelIndex } = modelEntry;
    const region = formatDisclosedRegion(deployment.endpointRegion);
    if (region) allDisclosedRegionsSet.add(region);

    let bucket = providerBuckets.get(provider.id);
    if (!bucket) {
      bucket = {
        providerId: provider.id,
        providerName: provider.name,
        official: false,
        routeCount: 0,
        disclosedRegions: new Set<string>(),
        candidates: [],
      };
      providerBuckets.set(provider.id, bucket);
    }
    bucket.routeCount += 1;
    if (model.authorProviderIds.includes(provider.id)) bucket.official = true;
    if (region) bucket.disclosedRegions.add(region);

    const allowedUnits = expectedRateUnitsForModality(model.modality);
    for (const operation of route.operations) {
      for (const resolution of collectOperationResolutions(route, operation, allowedUnits)) {
        const resolved = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
        if (
          !resolved ||
          resolved.refused ||
          !Number.isSafeInteger(resolved.rate.usdMicros) ||
          resolved.rate.usdMicros <= 0
        ) {
          continue;
        }
        const headline = headlineRate(resolved);
        if (headline.approximate) hasApproximateRates = true;
        bucket.candidates.push({
          modelId: model.id,
          modelName: model.name,
          modelIndex,
          routeId: route.id,
          region,
          resolution: resolved.rate.resolution,
          ...(resolved.quality ? { quality: resolved.quality } : {}),
          unit: resolved.rate.unit,
          ...headline,
          qualified: resolved.qualified,
        });
      }
    }
  }

  const rawRows: SeriesProviderPricingRow[] = [];
  for (const bucket of providerBuckets.values()) {
    const units = new Set(bucket.candidates.map((c) => c.unit));
    let best: ProviderRateCandidate | null = null;
    if (units.size === 1) {
      for (const candidate of bucket.candidates) {
        if (!best || isBetterCandidate(candidate, best)) best = candidate;
      }
    }

    const disclosedRegions = sortRegions(bucket.disclosedRegions);
    let regionLabel = disclosedRegions.join(', ');
    if (best && disclosedRegions.length) {
      const lowestRegions = sortRegions(
        bucket.candidates
          .filter(
            (c) =>
              c.modelId === best.modelId &&
              c.unit === best.unit &&
              c.usdMicros === best.usdMicros &&
              c.region !== null,
          )
          .map((c) => c.region!),
      );
      const lowestRegionSet = new Set(lowestRegions);
      const higherRegions = sortRegions(
        bucket.candidates
          .filter(
            (c) =>
              c.modelId === best.modelId &&
              c.unit === best.unit &&
              c.usdMicros > best.usdMicros &&
              c.region !== null &&
              !lowestRegionSet.has(c.region!),
          )
          .map((c) => c.region!),
      );
      const higherRegionSet = new Set(higherRegions);
      const anyPricedRegions = new Set(
        bucket.candidates.flatMap((c) => (c.region !== null ? [c.region] : [])),
      );
      const remainingRegions = disclosedRegions.filter(
        (r) => !lowestRegionSet.has(r) && !higherRegionSet.has(r),
      );
      const otherVariantRegions = remainingRegions.filter((r) => anyPricedRegions.has(r));
      const unpricedRegions = remainingRegions.filter((r) => !anyPricedRegions.has(r));

      const baseLabel = lowestRegions.join(', ');
      const notes: string[] = [];
      if (higherRegions.length > 0) notes.push(`+${higherRegions.join(', ')} higher`);
      if (otherVariantRegions.length > 0) {
        notes.push(`+${otherVariantRegions.join(', ')} other variants`);
      }
      if (unpricedRegions.length > 0) notes.push(`+${unpricedRegions.join(', ')} unpriced`);
      regionLabel = [baseLabel, notes.length ? '(' + notes.join('; ') + ')' : '']
        .filter(Boolean)
        .join(' ');
    }

    const tierText = best ? formatTierText(best.resolution, best.quality) : null;
    const scopeLabel = best
      ? models.length > 1
        ? [best.modelName, tierText].filter(Boolean).join(' · ')
        : tierText
      : null;

    const bestModel = best ? modelById.get(best.modelId)?.model : undefined;
    const isRowOfficial = bestModel
      ? bestModel.authorProviderIds.includes(bucket.providerId)
      : bucket.official;

    rawRows.push({
      providerId: bucket.providerId,
      providerName: bucket.providerName,
      official: isRowOfficial,
      modelId: best ? best.modelId : null,
      scopeLabel,
      usdMicros: best ? best.usdMicros : null,
      unit: best ? best.unit : null,
      approximate: best ? best.approximate : false,
      qualified: best ? best.qualified : false,
      unitPriceLabel: best
        ? formatRouteUnitPrice(best.usdMicros, best.unit, best.approximate)
        : 'Unknown',
      costPer1kLabel:
        best && commonUnit !== null && best.unit === commonUnit
          ? formatCostPer1kMicros(best.usdMicros, best.approximate)
          : '—',
      isLowestForVariant: false,
      regionLabel,
      disclosedRegions,
      routeCount: bucket.routeCount,
    });
  }

  // Sort rows: comparable priced providers (matching commonUnit) by lowest usdMicros ascending
  // (exact before approx, official first on ties), then other priced providers, then unpriced last.
  rawRows.sort((a, b) => {
    const aComparable = a.usdMicros !== null && commonUnit !== null && a.unit === commonUnit;
    const bComparable = b.usdMicros !== null && commonUnit !== null && b.unit === commonUnit;
    if (aComparable !== bComparable) return aComparable ? -1 : 1;
    if (aComparable && bComparable && a.usdMicros !== b.usdMicros) {
      return a.usdMicros! - b.usdMicros!;
    }
    if (aComparable && bComparable && a.approximate !== b.approximate) {
      return a.approximate ? 1 : -1;
    }
    const aHasRate = a.usdMicros !== null;
    const bHasRate = b.usdMicros !== null;
    if (aHasRate !== bHasRate) return aHasRate ? -1 : 1;
    if (a.official !== b.official) return a.official ? -1 : 1;
    return a.providerName.localeCompare(b.providerName);
  });

  // Highlight lowest provider row(s) strictly apples-to-apples within the same exact variant (modelId)
  // when >=2 priced providers share that variant with a real price spread AND match the series-wide lowest rate.
  const seriesLowestMicros = cardPricing.lowest?.usdMicros ?? null;
  const rowsByModelUnit = new Map<string, SeriesProviderPricingRow[]>();
  for (const row of rawRows) {
    if (row.usdMicros === null || !row.modelId || !row.unit) continue;
    const key = `${row.modelId}::${row.unit}`;
    const list = rowsByModelUnit.get(key) ?? [];
    list.push(row);
    rowsByModelUnit.set(key, list);
  }
  for (const cohort of rowsByModelUnit.values()) {
    if (cohort.length < 2) continue;
    const minMicros = Math.min(...cohort.map((row) => row.usdMicros!));
    const maxMicros = Math.max(...cohort.map((row) => row.usdMicros!));
    if (maxMicros <= minMicros) continue;
    if (seriesLowestMicros !== null && minMicros !== seriesLowestMicros) continue;
    for (const row of cohort) {
      if (row.usdMicros === minMicros) row.isLowestForVariant = true;
    }
  }

  const lowest: SeriesLowestSummary | null = cardPricing.lowest
    ? (() => {
        const minMicros = cardPricing.lowest.usdMicros;
        const providerNames = rawRows
          .filter((row) => row.usdMicros === minMicros && (!commonUnit || row.unit === commonUnit))
          .map((row) => row.providerName);
        return {
          modelId: cardPricing.lowest.modelId,
          modelName: cardPricing.lowest.modelName,
          resolution: cardPricing.lowest.resolution,
          ...(cardPricing.lowest.quality ? { quality: cardPricing.lowest.quality } : {}),
          unit: cardPricing.lowest.unit,
          usdMicros: cardPricing.lowest.usdMicros,
          approximate: cardPricing.lowest.approximate,
          qualified: cardPricing.lowest.qualified,
          unitPriceLabel: formatRouteUnitPrice(
            cardPricing.lowest.usdMicros,
            cardPricing.lowest.unit,
            cardPricing.lowest.approximate,
          ),
          compactUnitPrice: formatCompactUnitPrice(
            cardPricing.lowest.usdMicros,
            cardPricing.lowest.unit,
            cardPricing.lowest.approximate,
          ),
          costPer1kLabel: formatCostPer1kMicros(
            cardPricing.lowest.usdMicros,
            cardPricing.lowest.approximate,
          ),
          providerNames,
        };
      })()
    : null;

  const pricedProviderCount = rawRows.filter((row) => row.usdMicros !== null).length;
  const multiProviderSavings =
    pricedProviderCount >= 2
      ? computeMultiProviderSavings(models, routesByModelId, deploymentsById)
      : null;

  const providerCount = rawRows.length;
  const routeCount = routes.length;
  const variantCount = models.filter((model) => !isRetired(model)).length;
  const retired =
    models.length > 0 && variantCount === 0
      ? {
          shutdownOn: models
            .flatMap((model) => model.lifecycle?.shutdownOn ?? [])
            .sort()
            .at(-1)!,
          replacementNames: [
            ...new Set(models.flatMap((model) => model.lifecycle?.replacements ?? [])),
          ].flatMap((id) => getModel(id)?.name ?? []),
        }
      : undefined;
  const allDisclosedRegions = sortRegions(allDisclosedRegionsSet);
  const costPer1kColumnHeader = costPer1kHeaderForUnit(commonUnit);
  const costPer1kProseUnit = costPer1kProseUnitForUnit(commonUnit);

  const usualVideoMicros = routes.flatMap((route) => usualCodeVideoMicros(route) ?? []);
  const usualVideoPrice = [
    ...new Set([Math.min(...usualVideoMicros), Math.max(...usualVideoMicros)]),
  ]
    .filter(Number.isFinite)
    .map((micros) => formatUsdPrice(micros))
    .join(' to ');

  const proseSentences = retired
    ? [
        `${series.name} is retired, and OpenGen takes no new jobs on it. Its shutdown date is ${retired.shutdownOn}.${useInstead(retired)}`,
      ]
    : buildProseSentences({
        seriesName: series.name,
        reviewDate,
        variantCount,
        providerCount,
        routeCount,
        lowest,
        savings: cardPricing.savings,
        rows: rawRows,
        costPer1kProseUnit,
        allDisclosedRegions,
        hasApproximateRates,
        ...(usualVideoPrice ? { usualVideoPrice } : {}),
        usagePrices: [...new Set(routes.flatMap((route) => route.publishedPricing?.summary ?? []))],
      });

  const creatorName =
    detail?.modelProvider.name ??
    providersById.get(series.providerId)?.name ??
    getModelProvider(series.providerId)?.name;
  const modality = models[0]?.modality;

  return {
    seriesId: series.id,
    seriesName: series.name,
    ...(creatorName ? { creatorName } : {}),
    ...(modality ? { modality } : {}),
    ...(retired ? { retired } : {}),
    variantCount,
    providerCount,
    routeCount,
    ...(reviewDate ? { reviewDate } : {}),
    commonUnit,
    costPer1kColumnHeader,
    costPer1kProseUnit,
    lowest,
    savings: cardPricing.savings,
    multiProviderSavings,
    rows: rawRows,
    proseSentences,
    hasApproximateRates,
    allDisclosedRegions,
    ...(usualVideoPrice ? { usualVideoPrice } : {}),
  };
}

function useInstead({ replacementNames }: { replacementNames: readonly string[] }): string {
  return replacementNames.length ? ` Use ${joinEnglishList(replacementNames, 'or')} instead.` : '';
}

function buildProseSentences({
  seriesName,
  reviewDate,
  variantCount,
  providerCount,
  routeCount,
  lowest,
  savings,
  rows,
  costPer1kProseUnit,
  allDisclosedRegions,
  hasApproximateRates,
  usualVideoPrice,
  usagePrices,
}: {
  seriesName: string;
  reviewDate?: string;
  variantCount: number;
  providerCount: number;
  routeCount: number;
  lowest: SeriesLowestSummary | null;
  savings: CardPricingSummary['savings'];
  rows: readonly SeriesProviderPricingRow[];
  costPer1kProseUnit: string;
  allDisclosedRegions: readonly string[];
  hasApproximateRates: boolean;
  /** What a video costs where the price follows the tokens and the GPU time, not a unit. */
  usualVideoPrice?: string;
  usagePrices: readonly string[];
}): string[] {
  const sentences: string[] = [];
  const datePrefix = reviewDate ? `As of ${reviewDate}, ` : '';
  const routeWord = routeCount === 1 ? 'route' : 'routes';
  const variantWord = variantCount === 1 ? 'exact variant' : 'exact variants';

  // Sentence 1: verified starting unit price, cost per 1,000, cheapest provider(s), and coverage.
  if (lowest) {
    const tierText = formatTierText(lowest.resolution, lowest.quality);
    const tierQualifier =
      variantCount > 1
        ? tierText
          ? `, ${lowest.modelName} at ${tierText}`
          : `, ${lowest.modelName}`
        : tierText
          ? `, ${tierText}`
          : '';
    const providerClause = lowest.providerNames.length
      ? ` via ${joinEnglishList(lowest.providerNames)}`
      : '';
    const coverageClause =
      providerCount > 1
        ? `across ${providerCount} serving providers and ${routeCount} regional ${routeWord}${variantCount > 1 ? ` (${variantCount} ${variantWord})` : ''}`
        : routeCount > 1
          ? `across ${routeCount} regional ${routeWord}${variantCount > 1 ? ` (${variantCount} ${variantWord})` : ''}`
          : `across 1 documented route`;
    // Only the hosted site has offers. This text is cached while they start and stop, so it
    // never gives an offer price.
    const offerNote = webEdition.features.billing ? ' A running offer can lower it.' : '';
    // A price marked ≈ is our estimate for one standard request, not a supplier's list price.
    const priceKind = lowest.approximate ? 'an estimated' : 'a list price of';
    sentences.push(
      `${datePrefix}${seriesName} API pricing starts at ${priceKind} ${lowest.unitPriceLabel} (${lowest.costPer1kLabel} ${costPer1kProseUnit}${tierQualifier})${providerClause}, ${coverageClause}.${offerNote}`,
    );
  } else if (usualVideoPrice) {
    sentences.push(
      `${datePrefix}a 5-second video in 1080p with ${seriesName} costs about ${usualVideoPrice}. ${usagePrices.join(' ')}`,
    );
  } else {
    const providerWord = providerCount === 1 ? 'serving provider' : 'serving providers';
    sentences.push(
      `${datePrefix}${seriesName} is documented across ${providerCount} ${providerWord} and ${routeCount} regional ${routeWord} (${variantCount} ${variantWord}); unified per-unit starting pricing is currently unavailable across listed routes.`,
    );
  }

  // Sentence 2: same-variant price spread / savings or provider-alignment note.
  if (savings && savings.maxPercentOff >= 1) {
    const comp = savings.bestComparison;
    const tierText = formatTierText(comp.resolution, comp.quality);
    const scopeText =
      variantCount > 1
        ? tierText
          ? `${savings.modelName} at ${tierText}`
          : savings.modelName
        : (tierText ?? savings.modelName);
    const minRate = formatRouteUnitPrice(comp.cheapestMicros, comp.unit, comp.cheapestApproximate);
    const maxRate = formatRouteUnitPrice(
      comp.mostExpensiveMicros,
      comp.unit,
      comp.mostExpensiveApproximate,
    );
    if (providerCount > 1) {
      sentences.push(
        `Comparing matching configurations on the same variant, documented rates vary by up to ${savings.maxPercentOff}% (${scopeText} ranges from ${minRate} to ${maxRate}).`,
      );
    } else {
      sentences.push(
        `Across regional deployments for matching configurations, documented rates vary by up to ${savings.maxPercentOff}% (${scopeText} ranges from ${minRate} to ${maxRate}).`,
      );
    }
  } else if (providerCount >= 2) {
    const pricedMicros = new Set(rows.flatMap((r) => (r.usdMicros !== null ? [r.usdMicros] : [])));
    const allProviderNames = joinEnglishList(rows.map((r) => r.providerName));
    if (pricedMicros.size === 1 && rows.every((r) => r.usdMicros !== null)) {
      sentences.push(
        `Documented starting rates are aligned across all ${providerCount} listed providers (${allProviderNames}); inspect exact billing terms and primary sources in the route tables for this series.`,
      );
    } else {
      sentences.push(
        `Listed serving providers include ${allProviderNames}; each exact variant and regional deployment keeps its own published rate and billing source in the route tables.`,
      );
    }
  }

  // Sentence 3: endpoint region transparency and primary-source pricing boundaries.
  const approxSentence = hasApproximateRates
    ? ' Figures marked ≈ are estimates for a standard request, not guaranteed final charges.'
    : '';
  const location = allDisclosedRegions.length
    ? `Endpoint regions include ${allDisclosedRegions.join(', ')}. Endpoint location does not establish data residency. `
    : '';
  sentences.push(
    `${location}Published rates come from provider sources. Unknown tariffs are omitted.${approxSentence}`,
  );

  return sentences;
}

function meetsRealSavingsThreshold(
  savings: SeriesMultiProviderSavings,
  minPercent: number,
): boolean {
  if (savings.mostExpensiveMicros <= 0 || savings.cheapestMicros >= savings.mostExpensiveMicros) {
    return false;
  }
  return (
    (savings.mostExpensiveMicros - savings.cheapestMicros) * 100 >=
    savings.mostExpensiveMicros * minPercent
  );
}

/**
 * Formats a concise search- and answer-engine-optimized title strictly from verified catalog rates:
 * - Always includes `API & MCP Pricing` (falling back to `API & MCP` only for ultra-long names) and `| OpenGen`.
 * - Never embeds static provider counts (`: N Providers`).
 * - Shows clear starting price (`/img` for image, `/s` for video, `/1k chars` or `/1k ch` for audio) plus honest
 *   apples-to-apples cross-provider savings when >= 2 priced providers have >= 10% real spread and fit within budget.
 * - Keeps every series title within 65 characters.
 */
export function buildSeriesSeoTitle(series: ModelSeries, summary: SeriesPricingSummary): string {
  if (summary.retired) return `${series.name} API & MCP: Retired | OpenGen`;
  if (!summary.lowest) {
    const candidates = [
      `${series.name} API & MCP Pricing | OpenGen`,
      `${series.name} API & MCP | OpenGen`,
    ];
    return (
      candidates.find((candidate) => candidate.length <= SERIES_TITLE_MAX_CHARS) ??
      candidates[candidates.length - 1]!
    );
  }

  const price = summary.lowest.compactUnitPrice;
  const compactPrice = price.endsWith('/1k chars') ? `${price.slice(0, -5)}ch` : price;
  const savings =
    summary.multiProviderSavings &&
    meetsRealSavingsThreshold(summary.multiProviderSavings, MIN_TITLE_HEADLINE_SAVINGS_PERCENT)
      ? summary.multiProviderSavings
      : null;

  if (savings) {
    const pct = savings.maxPercentOff;
    const savingsClause = savings.isExact ? `Save ${pct}%` : `Up to ${pct}% Off`;
    const candidates = [
      `${series.name} API & MCP Pricing: From ${price}, ${savingsClause} | OpenGen`,
      `${series.name} API & MCP Pricing: ${price}, ${savingsClause} | OpenGen`,
      ...(compactPrice !== price
        ? [
            `${series.name} API & MCP Pricing: From ${compactPrice}, ${savingsClause} | OpenGen`,
            `${series.name} API & MCP Pricing: ${compactPrice}, ${savingsClause} | OpenGen`,
          ]
        : []),
    ];
    const match = candidates.find((candidate) => candidate.length <= SERIES_TITLE_MAX_CHARS);
    if (match) return match;
  }

  const baseCandidates = [
    `${series.name} API & MCP Pricing: From ${price} | OpenGen`,
    `${series.name} API & MCP Pricing: ${price} | OpenGen`,
    ...(compactPrice !== price
      ? [
          `${series.name} API & MCP Pricing: From ${compactPrice} | OpenGen`,
          `${series.name} API & MCP Pricing: ${compactPrice} | OpenGen`,
        ]
      : []),
    `${series.name} API & MCP Pricing | OpenGen`,
    `${series.name} API & MCP | OpenGen`,
  ];
  return (
    baseCandidates.find((candidate) => candidate.length <= SERIES_TITLE_MAX_CHARS) ??
    baseCandidates[baseCandidates.length - 1]!
  );
}

function formatSeriesDescriptionSubject(
  seriesName: string,
  creatorName: string | undefined,
  modality: Model['modality'] | undefined,
): string {
  const nameLower = seriesName.toLowerCase();
  const creatorBase = (creatorName ?? '').replace(/\s+ai$/i, '').trim();
  const isElevenPrefixed = creatorName === 'ElevenLabs' && /\beleven\b/.test(nameLower);
  const hasCreator =
    !creatorName ||
    nameLower.includes(creatorName.toLowerCase()) ||
    (creatorBase.length >= 3 && nameLower.includes(creatorBase.toLowerCase())) ||
    isElevenPrefixed;

  const hasModality =
    (modality === 'video' && /\bvideo\b/.test(nameLower)) ||
    (modality === 'image' && /\b(image|upscal|rmbg|background)\b/.test(nameLower)) ||
    (modality === 'audio' && /\b(audio|tts|speech|voice)\b/.test(nameLower)) ||
    (modality === '3d' && /\b(3d|mesh|rig)\b/.test(nameLower)) ||
    (modality === 'world' && /\b(world|genie|game|director)\b/.test(nameLower));
  const modalityLabel = hasModality
    ? ''
    : modality === 'video'
      ? ' video'
      : modality === 'image'
        ? ' image'
        : modality === 'audio'
          ? ' TTS'
          : modality === '3d'
            ? ' 3D'
            : modality === 'world'
              ? ' world'
              : '';

  const prefix = hasCreator ? '' : `${creatorName} `;
  const parentheticalCreator = isElevenPrefixed ? ' (ElevenLabs)' : '';
  return `${prefix}${seriesName}${parentheticalCreator}${modalityLabel}`;
}

function formatDescriptionProviderClause(providerNames: readonly string[]): string {
  if (providerNames.length === 0) return '';
  if (providerNames.length === 1) return `via ${providerNames[0]}`;
  if (providerNames.length === 2) return `across ${providerNames[0]} & ${providerNames[1]}`;
  if (providerNames.length === 3) {
    return `across ${providerNames[0]}, ${providerNames[1]} & ${providerNames[2]}`;
  }
  return `across ${providerNames[0]}, ${providerNames[1]}, ${providerNames[2]} & ${providerNames.length - 3} more`;
}

/**
 * Formats a concise, unique meta description grounded in single-source catalog pricing,
 * naming the model creator, modality, top serving providers, and verified cross-provider savings.
 */
export function buildSeriesSeoDescription(
  series: ModelSeries,
  summary: SeriesPricingSummary,
): string {
  if (summary.retired)
    return `${series.name} is retired. Its shutdown date is ${summary.retired.shutdownOn}.${useInstead(summary.retired)}`;
  const subject = formatSeriesDescriptionSubject(
    series.name,
    summary.creatorName,
    summary.modality,
  );
  const providerClause = formatDescriptionProviderClause(
    summary.rows.map((row) => row.providerName),
  );
  const savings = summary.multiProviderSavings;
  const savingsClause = savings
    ? savings.isExact
      ? ` — save ${savings.maxPercentOff}%`
      : ` — up to ${savings.maxPercentOff}% off`
    : '';

  if (summary.lowest) {
    const core = `Compare ${subject} API & MCP pricing from ${summary.lowest.compactUnitPrice}${providerClause ? ` ${providerClause}` : ''}${savingsClause}.`;
    const withPayg = `${core} Pay-as-you-go & BYOK.`;
    return withPayg.length <= SERIES_DESCRIPTION_MAX_CHARS ? withPayg : core;
  }

  if (summary.usualVideoPrice) {
    const what = series.id === OWN_SCRIPT_MODEL ? 'your own script' : series.name;
    return `Make a video with ${what} and Blender on our GPUs, by API & MCP or on the website: about ${summary.usualVideoPrice} for 5 seconds in 1080p.`;
  }

  const variantWord = summary.variantCount === 1 ? 'exact variant' : 'exact variants';
  const core = `Compare ${subject} API & MCP access${providerClause ? ` ${providerClause}` : ''} (${summary.variantCount} ${variantWord}).`;
  const withClosing = `${core} Source-linked pricing & BYOK.`;
  return withClosing.length <= SERIES_DESCRIPTION_MAX_CHARS ? withClosing : core;
}
