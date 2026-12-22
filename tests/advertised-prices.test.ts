import { describe, expect, it } from 'vitest';
import {
  catalog,
  estimateGenerationPricing,
  getSeriesDetail,
  modelSeries,
} from '@media-router/catalog';
import type { Model, Operation, Route } from '@media-router/contracts';
import {
  buildPrecomputedModelsCatalog,
  sliceCatalogForModels,
} from '../apps/web/app/catalog-slice';
import { standardRequest } from '../apps/web/app/expected-costs';
import { seriesPriceModels } from '../apps/web/app/home-price-data';
import { percentOff } from '../apps/web/app/price-discount';
import {
  computeRoutePriceComparisons,
  resolveDisplayedRouteRate,
  type CardLowestPrice,
  type CardSavingsSummary,
} from '../apps/web/app/route-pricing-comparison';
import { seriesEstimates } from '../apps/web/app/series-estimates';
import { buildSeriesPricingSummary } from '../apps/web/app/series-pricing-summary';

// Percentages are rounded on both sides, and per-second costs are rounded to a micro-dollar.
const POINT = 1;
const PRICE_TOLERANCE = 1.01;

// Audio estimates are ceilings for an unknown length, so pages compare list rates there.
const priced = catalog.models.filter((model) => model.modality !== 'audio');
const routesOf = (model: Model) =>
  catalog.routes.filter((route) => route.modelId === model.id && route.status !== 'retired');
const providerOf = new Map(
  catalog.deployments.map((deployment) => [deployment.id, deployment.providerId]),
);
const providerNames = new Map(catalog.providers.map(({ id, name }) => [id, name]));

const estimates = new Map<string, number | null>();
/** What `/v1/pricing/estimate` answers for one standard request on this route. */
function estimate(route: Route, operation: Operation, resolution: string, quality?: string) {
  const key = [route.id, operation, resolution.toLowerCase(), quality].join('|');
  const known = estimates.get(key);
  if (known !== undefined) return known;
  let cost: number | null = null;
  for (const aspectRatio of route.adapter ? [undefined, '16:9'] : []) {
    const request = standardRequest(route, operation, resolution, quality, aspectRatio);
    try {
      cost ??=
        (request &&
          estimateGenerationPricing(request, {
            executableRouteIds: [route.id],
            inputMedia: { sourceVideoDurationSeconds: 5 },
          }).candidates.find((candidate) => candidate.routeId === route.id)?.estimatedCostMicros) ??
        null;
    } catch {
      // The route does not run this shape.
    }
  }
  estimates.set(key, cost);
  return cost;
}

type Cohort = { model: Model; operation: Operation; resolution: string; quality?: string };

/** Routes that show a price in this cohort, with the estimate for the same settings. */
function quotes({ model, operation, resolution, quality }: Cohort) {
  return routesOf(model).flatMap((route) => {
    const shown = resolveDisplayedRouteRate(route, resolution, model.modality, operation);
    const cost =
      shown && (shown.quality ?? '') === (quality ?? '')
        ? estimate(route, operation, resolution, quality)
        : null;
    return cost ? [{ route, cost, provider: providerOf.get(route.deploymentId)! }] : [];
  });
}

/** The largest saving between two suppliers that the estimates allow. */
function largestSaving(cohort: Cohort) {
  const costs = quotes(cohort);
  return Math.max(
    0,
    ...costs.flatMap((low) =>
      costs
        .filter((high) => high.provider !== low.provider)
        .map((high) => percentOff(low.cost, high.cost)),
    ),
  );
}

function describeCohort({ model, operation, resolution, quality }: Cohort) {
  return [model.id, operation, resolution, quality].filter(Boolean).join(' ');
}

function checkLowest(lowest: CardLowestPrice | null, wrong: string[], where: string) {
  if (!lowest || lowest.unit === 'megapixel') return;
  const model = priced.find(({ id }) => id === lowest.modelId);
  if (!model) return;
  const route = catalog.routes.find(({ id }) => id === lowest.routeId)!;
  const seconds = lowest.unit === 'output-second' ? clipSeconds(route) : () => 1;
  const costs = route.operations.flatMap((operation) => {
    const cost = estimate(route, operation, lowest.resolution, lowest.quality);
    return cost ? [cost / seconds(operation)] : [];
  });
  if (costs.length && !costs.some((cost) => cost <= lowest.usdMicros * PRICE_TOLERANCE))
    wrong.push(
      `${where}: from ${lowest.usdMicros}, but ${route.id} costs at least ${Math.min(...costs)}`,
    );
}

function clipSeconds(route: Route) {
  return (operation: Operation) => {
    const input = standardRequest(route, operation, '')?.input as { duration?: unknown };
    return typeof input?.duration === 'number' ? input.duration : 5;
  };
}

function checkSavings(savings: CardSavingsSummary | null, wrong: string[], where: string) {
  if (!savings) return;
  const model = priced.find(({ id }) => id === savings.modelId);
  if (!model) return;
  const { operations, resolution, quality } = savings.bestComparison;
  const allowed = Math.max(
    ...operations.map((operation) => {
      const costs = quotes({ model, operation, resolution, quality }).map(({ cost }) => cost);
      return costs.length ? percentOff(Math.min(...costs), Math.max(...costs)) : 100;
    }),
  );
  if (savings.maxPercentOff > allowed + POINT)
    wrong.push(`${where}: ${savings.label}, estimate allows ${allowed}%`);
}

describe('advertised prices agree with the live estimate', () => {
  it('for every series title, headline and cheapest supplier', () => {
    const wrong: string[] = [];
    for (const series of modelSeries) {
      const summary = buildSeriesPricingSummary(series);
      const { lowest, multiProviderSavings: saving } = summary;
      if (!lowest) continue;
      const model = priced.find(({ id }) => id === lowest.modelId);
      if (!model) continue;
      const rows = summary.rows.filter((row) => lowest.providerNames.includes(row.providerName));
      // Each supplier named as lowest must charge that price for the same tier.
      for (const row of rows) {
        const costs = routesOf(model)
          .filter(({ deploymentId }) => providerOf.get(deploymentId) === row.providerId)
          .flatMap((route) =>
            route.operations.flatMap((operation) => {
              const cost = estimate(route, operation, lowest.resolution, lowest.quality);
              return cost && lowest.unit !== 'megapixel'
                ? [cost / (lowest.unit === 'output-second' ? clipSeconds(route)(operation) : 1)]
                : [];
            }),
          );
        if (costs.length && Math.min(...costs) > lowest.usdMicros * PRICE_TOLERANCE)
          wrong.push(
            `${series.id}: ${row.providerName} named lowest at ${lowest.usdMicros}, costs ${Math.min(...costs)}`,
          );
      }
      if (saving) {
        const cohort = {
          model: priced.find(({ id }) => id === saving.modelId)!,
          operation: saving.operation,
          resolution: saving.resolution,
          quality: saving.quality,
        };
        const allowed = largestSaving(cohort);
        if (saving.maxPercentOff > allowed + POINT)
          wrong.push(
            `${series.id}: ${saving.label} (${describeCohort(cohort)}), estimate allows ${allowed}%`,
          );
      }
      checkSavings(summary.savings, wrong, `${series.id} prose`);
    }
    expect(wrong).toEqual([]);
  });

  it('for every model card', () => {
    const wrong: string[] = [];
    for (const entry of buildPrecomputedModelsCatalog(catalog).entries) {
      const { pricing } = entry.byRegion.all!;
      checkLowest(pricing.lowest, wrong, `${entry.model.id} card`);
      checkSavings(pricing.savings, wrong, `${entry.model.id} card`);
    }
    expect(wrong).toEqual([]);
  });

  it('for every Cheapest tag and discount in the provider tables', () => {
    const wrong: string[] = [];
    for (const model of priced) {
      const slice = sliceCatalogForModels(catalog, [model], routesOf(model));
      const { highlights, discounts } = computeRoutePriceComparisons(slice.routes, model, slice);
      for (const { routeId, comparisons } of highlights.values()) {
        for (const { operations, resolution, quality } of comparisons) {
          for (const operation of operations) {
            const cohort = { model, operation, resolution, quality };
            const costs = quotes(cohort);
            const own = costs.find(({ route }) => route.id === routeId)?.cost;
            const lowest = Math.min(...costs.map(({ cost }) => cost));
            if (own && own > lowest * PRICE_TOLERANCE)
              wrong.push(`${describeCohort(cohort)}: ${routeId} is not the cheapest`);
          }
        }
      }
      for (const [routeId, savings] of discounts) {
        for (const { operation, resolved, percent } of savings) {
          const cohort = {
            model,
            operation,
            resolution: resolved.rate.resolution,
            quality: resolved.quality,
          };
          const costs = quotes(cohort);
          const own = costs.find(({ route }) => route.id === routeId)?.cost;
          if (!own) continue;
          const allowed = percentOff(own, Math.max(...costs.map(({ cost }) => cost)));
          if (percent > allowed + POINT)
            wrong.push(`${describeCohort(cohort)}: ${routeId} ${percent}% off, not ${allowed}%`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('for every saving beside a playground estimate', () => {
    const wrong: string[] = [];
    for (const model of seriesPriceModels(priced.map(({ id }) => id))) {
      for (const { percent, preset, low, high } of seriesEstimates([model]).discounts.values()) {
        const cost = (id: string) =>
          preset.quotes.find(([index]) => model.rates[index]?.id === id)?.[1];
        const [own, other] = [cost(low.id), cost(high.id)];
        if (own && other && percent > percentOff(own, other) + POINT)
          wrong.push(`${model.id}: ${low.id} ${percent}% off, not ${percentOff(own, other)}%`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
