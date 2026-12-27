import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  catalog,
  estimateAwaitsFirstBill,
  estimateGenerationPricing,
  getSeriesDetail,
  listedModels,
  listRoutePricing,
  modelProviders,
  modelSeries,
} from '@media-router/catalog';
import type { Model, Operation, Route } from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import { routeResolutionsForOperation } from '@media-router/contracts/route-helpers';
import { getGuideForOperation } from '@media-router/docs';
import { resolveMarkdownRoute } from '../apps/web/app/agentic-markdown';
import {
  buildPrecomputedModelsCatalog,
  sliceCatalogForModels,
} from '../apps/web/app/catalog-slice';
import { standardRequest } from '@media-router/catalog/expected-costs';
import {
  comparisonDirectory,
  docsPriceModels,
  seriesPriceModels,
} from '../apps/web/app/home-price-data';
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
const adapterOf = new Map(catalog.routes.map((route) => [route.id, route.adapter]));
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

/** Next keeps JSX, so compile page components in memory. */
async function compile<T>(contents: string): Promise<T> {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: resolve(import.meta.dirname, '..'), loader: 'tsx' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
    loader: { '.css': 'empty', '.module.css': 'empty' },
    alias: {
      '@opengen/web-edition/client': resolve(
        import.meta.dirname,
        '../apps/web/app/edition-client-oss.ts',
      ),
    },
  });
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0]!.text)(
    createRequire(import.meta.url),
    compiled,
    compiled.exports,
  );
  return compiled.exports as T;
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
  const seconds =
    lowest.unit === 'output-second'
      ? clipSeconds(route)
      : lowest.unit === 'session-second'
        ? sessionSeconds(route)
        : () => 1;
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

function sessionSeconds(route: Route) {
  return (operation: Operation) => {
    const input = standardRequest(route, operation, '')?.input as {
      maxDurationSeconds?: unknown;
    };
    return typeof input?.maxDurationSeconds === 'number' ? input.maxDurationSeconds : 60;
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

/** Reads "From ≈$0.04 / image (1K medium)", as the guide tables and the Markdown pages print it. */
function parsePrice(text: string) {
  const match =
    /(≈?)\$([\d.,]+) \/ (image|MP|session sec|sec|model|1k chars)(?: \(([^)]*)\))?/.exec(text);
  if (!match) return null;
  const [, sign, amount, unit, tier = ''] = match;
  const words = tier.split(' ').filter(Boolean);
  const isQuality = (word: string) => ['low', 'medium', 'high', 'auto'].includes(word);
  return {
    approximate: sign === '≈',
    usdMicros: Number(amount!.replace(',', '')) * 1_000_000,
    unit: unit!,
    quality: words.find(isQuality),
    resolution: words.find((word) => !isQuality(word)),
  };
}

/** The most a printed amount can differ from the exact one. */
const printed = (usdMicros: number) => (usdMicros < 10_000 ? 100 : 5_000);

/** A "from" price must be one that some supplier's estimate reaches, at the tier it names. */
function checkFrom(text: string, model: Model, operation: Operation | undefined, wrong: string[]) {
  const shown = parsePrice(text);
  if (!shown || shown.unit === 'MP' || shown.unit === '1k chars') return;
  const lowest = new Map<string, number>();
  for (const route of routesOf(model))
    for (const op of route.operations.filter((item) => !operation || item === operation)) {
      const resolutions = routeResolutionsForOperation(route, op);
      for (const resolution of resolutions.length ? resolutions : ['']) {
        const cost = estimate(route, op, resolution, shown.quality);
        if (!cost) continue;
        const unitCost =
          cost /
          (shown.unit === 'sec'
            ? clipSeconds(route)(op)
            : shown.unit === 'session sec'
              ? sessionSeconds(route)(op)
              : 1);
        const key = resolution.toLowerCase();
        lowest.set(key, Math.min(unitCost, lowest.get(key) ?? Infinity));
      }
    }
  if (!lowest.size) return;
  const cost = shown.resolution
    ? lowest.get(shown.resolution.toLowerCase())
    : // Without a named resolution, a supplier must sell it that way, or it must hold for each one.
      (lowest.get('') ?? Math.max(...lowest.values()));
  if (!cost || cost > shown.usdMicros * PRICE_TOLERANCE + printed(shown.usdMicros))
    wrong.push(`${model.id} ${operation ?? ''}: "${text}", estimate ${cost}`);
}

const modelById = new Map(priced.map((model) => [model.id, model]));
const markdown = async (path: string) => {
  const match = resolveMarkdownRoute(path);
  if (!match || !('render' in match) || !match.render) throw new Error(`No Markdown at ${path}`);
  return String(await match.render());
};
const cells = (row: string) => row.split(' | ').map((cell) => cell.replace(/^\| | \|$/g, ''));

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
                ? [
                    cost /
                      (lowest.unit === 'output-second'
                        ? clipSeconds(route)(operation)
                        : lowest.unit === 'session-second'
                          ? sessionSeconds(route)(operation)
                          : 1),
                  ]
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

  it('for every operation guide, as a page and as Markdown', async () => {
    const wrong: string[] = [];
    const { MarkdownArticle } = await compile<
      typeof import('../apps/web/app/docs/markdown-article')
    >(`export { MarkdownArticle } from './apps/web/app/docs/markdown-article';`);
    for (const operation of generationOperations) {
      const page = getGuideForOperation(operation)!;
      const html = renderToStaticMarkup(
        createElement(MarkdownArticle, { page, origin: 'https://opengen.dev' }),
      );
      const table = html.slice(html.indexOf('id="supported-models"'));
      const text = await markdown(`${page.frontmatter.path}.md`);
      const rows = text.slice(text.indexOf('## Supported Models')).split('\n');
      for (const route of new Set(catalog.routes.map(({ modelId }) => modelId))) {
        const model = modelById.get(route);
        const row = rows.find((line) => line.includes(`| \`${route}\` |`));
        if (!model || !row) continue;
        const price = cells(row)[4]!;
        expect(table, `${operation} ${route}`).toContain(`>${price}<`);
        const listed = listRoutePricing({ modelId: route, operation }).some(
          ({ rates, publishedPricing }) => rates.length || publishedPricing?.outputRates?.length,
        );
        if (listed && !parsePrice(price)) wrong.push(`${route} ${operation}: "${price}"`);
        checkFrom(price, model, operation, wrong);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('for every row of /models.md and the provider Markdown pages', async () => {
    const wrong: string[] = [];
    const seen = new Set<string>();
    for (const path of ['/models.md', ...modelProviders.map(({ id }) => `/${id}.md`)]) {
      for (const row of (await markdown(path)).split('\n')) {
        const model = modelById.get(/^\| `([^`]+)` \|/.exec(row)?.[1] ?? '');
        if (!model) continue;
        seen.add(model.id);
        checkFrom(cells(row)[6]!, model, undefined, wrong);
      }
    }
    expect(seen.size).toBe(listedModels().filter(({ id }) => modelById.has(id)).length);
    expect(wrong).toEqual([]);
  });

  it('for every "from" price and route on the model Markdown pages', async () => {
    const wrong: string[] = [];
    let routesSeen = 0;
    for (const series of modelSeries) {
      const text = await markdown(`/${series.id}.md`);
      for (const section of text.split('\n### ').slice(1)) {
        const model = modelById.get(/\(`([^`]+)`\)/.exec(section)?.[1] ?? '');
        if (!model) continue;
        const from = section.split('\n').find((line) => line.startsWith('- **Lowest'));
        checkFrom(from!, model, undefined, wrong);
        for (const row of section.split('\n')) {
          const route = routesOf(model).find(({ id }) => row.startsWith(`| \`${id}\` |`));
          if (!route) continue;
          routesSeen += 1;
          // "1K medium image-edit: ≈$0.08 / image; …"
          for (const item of cells(row)[6]!.split(' · ')[0]!.split('; ')) {
            const shown = parsePrice(item);
            if (!shown?.approximate || shown.unit === 'MP') continue;
            const words = item.includes(': ') ? item.split(': ')[0]!.split(' ') : [];
            const named = route.operations.filter((operation) => words.includes(operation));
            const quality = words.find((word) => ['low', 'medium', 'high', 'auto'].includes(word));
            const resolution = route.resolutions.find((entry) => words.includes(entry)) ?? '';
            const costs = (named.length ? named : route.operations).flatMap((operation) => {
              const cost = estimate(route, operation, resolution, quality);
              return cost
                ? [
                    cost /
                      (shown.unit === 'sec'
                        ? clipSeconds(route)(operation)
                        : shown.unit === 'session sec'
                          ? sessionSeconds(route)(operation)
                          : 1),
                  ]
                : [];
            });
            const slack = printed(shown.usdMicros) + shown.usdMicros * (PRICE_TOLERANCE - 1);
            if (costs.some((cost) => Math.abs(cost - shown.usdMicros) > slack))
              wrong.push(`${route.id}: "${item}", estimates ${costs.join(', ')}`);
          }
        }
      }
    }
    expect(routesSeen).toBeGreaterThan(200);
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
            if (!own && adapterOf.get(routeId))
              wrong.push(`${describeCohort(cohort)}: ${routeId} refuses this setting`);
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
          if (!own) {
            if (adapterOf.get(routeId))
              wrong.push(`${describeCohort(cohort)}: ${routeId} refuses this setting`);
            continue;
          }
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

// Nobody has seen Atlas Cloud's bill for these models, and it may be lower than the estimate. So
// pages show the estimate, but never call it the cheapest or measure a saving against it.
describe('an estimate that no bill has confirmed', () => {
  const atlas = catalog.routes.filter(estimateAwaitsFirstBill);
  const models = priced.filter(({ id }) => atlas.some((route) => route.modelId === id));

  it('covers the routes whose own note says the bill may be lower', () => {
    expect(models.map(({ id }) => id).sort()).toEqual([
      'openai/gpt-image-2.5-flare',
      'openai/gpt-image-2.5-sunburst',
      'openai/gpt-image-2.6-flare',
      'openai/gpt-image-2.6-sunburst',
    ]);
    for (const { id, publishedPricing } of atlas) {
      expect(publishedPricing?.conditions.join(' '), id).toContain('may be lower');
      // Atlas Cloud's "-35%" is on its holds, not on a bill.
      expect(JSON.stringify(publishedPricing), id).not.toContain('% off');
    }
  });

  it('is shown at the estimate, and left out of every comparison on the model pages', () => {
    for (const model of models) {
      const { id } = atlas.find((route) => route.modelId === model.id)!;
      const slice = sliceCatalogForModels(catalog, [model], routesOf(model));
      for (const operation of ['text-to-image', 'image-edit'] as const) {
        const shown = resolveDisplayedRouteRate(
          slice.routes.find((route) => route.id === id)!,
          '1K',
          'image',
          operation,
        );
        expect(shown?.rate.usdMicros).toBe(
          estimate(
            atlas.find((route) => route.id === id)!,
            operation,
            '1K',
            'medium',
          ),
        );
      }
      const { highlights, discounts } = computeRoutePriceComparisons(slice.routes, model, slice);
      expect(highlights.has(id)).toBe(false);
      expect(discounts.has(id)).toBe(false);
      const compared = [...highlights.values()].flatMap(({ comparisons }) => comparisons);
      expect(compared.length).toBeGreaterThan(0);
      expect(compared.flatMap((entry) => entry.mostExpensiveRouteIds)).not.toContain(id);
      for (const { low, high } of seriesEstimates(seriesPriceModels([model.id])).discounts.values())
        expect([low.id, high.id]).not.toContain(id);
    }
    const [flare25, flare26] = ['openai/gpt-image-2.5', 'openai/gpt-image-2.6'].map((id) =>
      buildSeriesPricingSummary(modelSeries.find((series) => series.id === id)!),
    );
    expect(flare25!.lowest?.providerNames).toEqual(['Pika']);
    expect(flare26!.lowest?.providerNames).toEqual(['OpenAI']);
    // Pika against Replicate. OpenAI and fal charge the same for 2.6, so there is no saving to name.
    expect(flare25!.multiProviderSavings?.maxPercentOff).toBe(73);
    expect(flare26!.multiProviderSavings).toBeNull();
    // A difference under 1% is not worth a sentence, least of all with 16 decimals.
    expect(flare26!.proseSentences.join(' ')).not.toMatch(/vary by|\d%/);
  });

  it('is not the "highest" price on the home page, in the docs or in the Playground', async () => {
    const { HomePriceComparison, PriceLab, PlaygroundPricing } = await compile<
      typeof import('../apps/web/app/home-price-comparison') &
        typeof import('../apps/web/app/docs/price-lab') &
        typeof import('../apps/web/app/playground-pricing')
    >(`
      export { HomePriceComparison } from './apps/web/app/home-price-comparison';
      export { PriceLab } from './apps/web/app/docs/price-lab';
      export { PlaygroundPricing } from './apps/web/app/playground-pricing';
    `);
    const id = 'openai/gpt-image-2.6-flare';
    const model = catalog.models.find((entry) => entry.id === id)!;
    const pages = {
      home: createElement(HomePriceComparison, {
        directory: comparisonDirectory().filter((entry) => entry.id === id),
      }),
      docs: createElement(PriceLab, { models: docsPriceModels([id]) }),
      playground: createElement(PlaygroundPricing, {
        catalog,
        model,
        routes: routesOf(model),
        draft: {
          modelId: id,
          operation: 'text-to-image',
          input: { prompt: 'Ceramic mug.', resolution: '1K', quality: 'medium' },
        },
        job: null,
        readiness: 'Ready',
        mobileStatus: 'Ready',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
      }),
    };
    for (const [name, page] of Object.entries(pages)) {
      const html = renderToStaticMarkup(page);
      expect(html, name).toContain('Atlas Cloud');
      // OpenAI and fal differ by less than 1%.
      expect(html.match(/(?<!&lt;)\b\d+% off/g), name).toBeNull();
    }
  });
});
