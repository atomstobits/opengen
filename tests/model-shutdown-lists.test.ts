import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  getCollection,
  getModel,
  getModelProvider,
  getSeriesForModel,
  isListedSeries,
  listCollections,
  listedModels,
  listedSeries,
  modelProviders,
  modelSeries,
  seriesHref,
  validateCollectionsCatalog,
} from '@media-router/catalog';
import { modelLifecycles, routeRetirements } from '@media-router/contracts';
import { getDocBySlug, getGuideBySlug, renderDocPageMarkdown } from '@media-router/docs';
import { getSupportedModelsForOperation } from '../packages/docs/src/catalog-models';
import { getCatalogCoverage } from '../apps/web/app/.well-known/discovery';
import {
  renderModelsCatalogMarkdown,
  renderProviderMarkdown,
  renderProvidersDirectoryMarkdown,
  renderExampleDetailMarkdown,
  renderSeriesMarkdown,
  resolveMarkdownRoute,
} from '../apps/web/app/agentic-markdown';
import { buildPrecomputedModelsCatalog } from '../apps/web/app/catalog-slice';
import { firstRequestChoices } from '../apps/web/app/dashboard/first-request';
import { buildDocsSearchIndex } from '../apps/web/app/docs/docs-search-index';
import type { GalleryExample } from '../apps/web/app/example-slug';
import { buildModelFeedEntries } from '../apps/web/app/feed';
import {
  selectHomepageFeaturedSeries,
  selectLatestModelSeries,
} from '../apps/web/app/home-discovery';
import { comparisonDirectory } from '../apps/web/app/home-price-data';
import { GET as llmsFull } from '../apps/web/app/llms-full.txt/route';
import { GET as llmsTxt } from '../apps/web/app/llms.txt/route';
import {
  modelsDatasetStructuredData,
  modelsStructuredData,
  providerMetadata,
  providerStructuredData,
  seriesMetadata,
  seriesStructuredData,
  sitemapPaths,
} from '../apps/web/app/seo';

const ORIGIN = 'https://opengen.dev';
const TODAY = '2026-12-28T00:00:00Z';
/** After every shutdown that the catalog knows of today. */
const AFTER = '2027-03-01T12:00:00Z';
const IMAGE = 'openai/gpt-image-2';
const FLASH = 'qwen/qwen3-tts-flash';
const LABEL = 'Deprecated · Shuts down 2027-02-10';

const dated = Object.entries(modelLifecycles).flatMap(([id, { closesAt }]) =>
  closesAt ? [[id, closesAt] as const] : [],
);
const closings = [
  ...new Set([...dated, ...Object.entries(routeRetirements).map(([id, r]) => [id, r.closesAt])]),
].map(([, closesAt]) => closesAt!);
const at = (moment: string | number) => vi.setSystemTime(new Date(moment));
const ids = (items: readonly { id: string }[]) => items.map(({ id }) => id);

let ui: {
  SeriesCards: typeof import('../apps/web/app/provider-cards').SeriesCards;
  ModelsCatalogView: typeof import('../apps/web/app/models-catalog-view').ModelsCatalogView;
  HomePriceComparison: typeof import('../apps/web/app/home-price-comparison').HomePriceComparison;
  matchingModels: typeof import('../apps/web/app/dashboard/model-search').matchingModels;
  ProvidersPage: typeof import('../apps/web/app/providers/page').default;
  ProviderPage: typeof import('../apps/web/app/[provider]/page').default;
  AboutPage: typeof import('../apps/web/app/about/page').default;
  buildProviderGroups: typeof import('../apps/web/app/dashboard/provider-keys-panel').buildProviderGroups;
  DocPageView: typeof import('../apps/web/app/docs/doc-page-view').DocPageView;
};

beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `
        export { SeriesCards } from './apps/web/app/provider-cards';
        export { ModelsCatalogView } from './apps/web/app/models-catalog-view';
        export { HomePriceComparison } from './apps/web/app/home-price-comparison';
        export { matchingModels } from './apps/web/app/dashboard/model-search';
        export { default as ProvidersPage } from './apps/web/app/providers/page';
        export { default as ProviderPage } from './apps/web/app/[provider]/page';
        export { default as AboutPage } from './apps/web/app/about/page';
        export { buildProviderGroups } from './apps/web/app/dashboard/provider-keys-panel';
        export { DocPageView } from './apps/web/app/docs/doc-page-view';
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    outdir: 'unused',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
    alias: {
      '@opengen/web-edition/client': './apps/web/app/edition-client-oss.ts',
      '@opengen/web-edition': './apps/web/app/edition-oss.ts',
    },
    loader: { '.css': 'empty', '.woff2': 'empty' },
  });
  const mod = { exports: {} as typeof ui };
  new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
    createRequire(import.meta.url),
    mod,
    mod.exports,
  );
  ui = mod.exports;
}, 60_000);

beforeEach(() => {
  vi.stubEnv('OPENGEN_PUBLIC_URL', ORIGIN);
  vi.useFakeTimers({ toFake: ['Date'] });
  at(TODAY);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('the home page', () => {
  it.each([...new Set(closings)])(
    'still builds when a model closes at %s',
    (closesAt) => {
      for (const moment of [Date.parse(closesAt) - 1, Date.parse(closesAt)]) {
        at(moment);
        expect(ids(comparisonDirectory()).sort()).toEqual(ids(listedModels()).sort());
      }
    },
    60_000,
  );

  it('shows the date in the price table, and leaves a model out once it is closed', () => {
    const entry = () => comparisonDirectory().find(({ id }) => id === IMAGE);
    expect(entry()).toMatchObject({ lifecycleLabel: LABEL });
    expect(
      comparisonDirectory().find(({ id }) => id === 'google/nano-banana-3'),
    ).not.toHaveProperty('lifecycleLabel');
    const html = renderToStaticMarkup(
      createElement(ui.HomePriceComparison, { directory: [entry()!] }),
    );
    expect(html).toContain(LABEL);
    at(AFTER);
    expect(entry()).toBeUndefined();
  });

  it('features no series whose models are all closed', () => {
    const closed = getSeriesForModel(IMAGE)!;
    const open = getSeriesForModel('openai/gpt-image-2.6-flare')!;
    expect(ids(selectLatestModelSeries([closed, open])).sort()).toEqual(ids([closed, open]).sort());
    at(AFTER);
    expect(ids(selectLatestModelSeries([closed, open]))).toEqual([open.id]);
    expect(ids(selectHomepageFeaturedSeries([closed, open]))).toEqual([open.id]);
  });
});

describe('lists and counts after every known shutdown', () => {
  const retired = dated.map(([id]) => id);
  beforeEach(() => at(AFTER));

  it('covers every model with a date', () => {
    expect(retired.length).toBeGreaterThan(0);
    expect(listedModels()).toHaveLength(catalog.models.length - retired.length);
    expect(listedSeries().length).toBeLessThan(modelSeries.length);
  });

  it('/models and the collections', () => {
    const { entries, collections } = buildPrecomputedModelsCatalog(catalog);
    expect(ids(entries.map(({ model }) => model))).toEqual(ids(listedModels()));
    for (const { modelIds, modelCount } of [...collections, ...listCollections()]) {
      expect(modelCount).toBe(modelIds.length);
      expect(modelIds.filter((id) => retired.includes(id))).toEqual([]);
    }
    expect(getCollection('image-editing')!.modelIds).not.toContain(IMAGE);
    expect(validateCollectionsCatalog()).toEqual([]);
    // Listed on purpose without a route, so it is not the same as retired.
    expect(ids(entries.map(({ model }) => model))).toContain('qwen/image-2.1');
  });

  it('structured data and descriptions', () => {
    const { numberOfItems, itemListElement } = modelsStructuredData().mainEntity as {
      numberOfItems: number;
      itemListElement: unknown[];
    };
    expect(numberOfItems).toBe(listedModels().length);
    expect(itemListElement).toHaveLength(numberOfItems);
    expect(modelsDatasetStructuredData().description).toContain(
      `${listedModels().length} exact AI image, video, audio, 3D, and interactive world model variants across ${listedSeries().length} series`,
    );
    const openai = getModelProvider('openai')!;
    const listed = listedSeries().filter(({ providerId }) => providerId === 'openai');
    expect(providerMetadata(openai).description).toContain(`Compare ${listed.length} OpenAI`);
    expect(JSON.stringify(providerStructuredData(openai))).not.toContain(`/${IMAGE}"`);
  });

  it('the page of the provider and the provider directory', async () => {
    const openai = renderToStaticMarkup(
      await ui.ProviderPage({ params: Promise.resolve({ provider: 'openai' }) }),
    );
    expect(openai).not.toContain(`href="/${IMAGE}"`);
    expect(openai).toContain('href="/openai/gpt-image-2.6"');
    const listed = listedSeries().filter(({ providerId }) => providerId === 'openai');
    const variants = listed.flatMap(({ modelIds }) => modelIds);
    expect(openai).toContain(
      `Compare ${listed.length} model series, ${variants.length} exact variants`,
    );
    const directory = renderToStaticMarkup(createElement(ui.ProvidersPage));
    expect(directory).toContain(
      `<span>${listed.length} series</span><span>${variants.length} variants</span>`,
    );
    const [mixed] = renderToStaticMarkup(
      createElement(ui.SeriesCards, { series: [getSeriesForModel(FLASH)!] }),
    ).split('</article>');
    expect(mixed).toContain('1 variant<');
    const link = `href="${seriesHref(FLASH)}"`;
    expect(mixed).not.toContain(link);
    at(TODAY);
    const [open] = renderToStaticMarkup(
      createElement(ui.SeriesCards, { series: [getSeriesForModel(FLASH)!] }),
    ).split('</article>');
    expect(open).toContain(link);
  });

  it('the About page and the list of provider keys', () => {
    const about = renderToStaticMarkup(createElement(ui.AboutPage));
    const open = catalog.routes.filter(({ status }) => status !== 'retired');
    for (const count of [listedSeries().length, listedModels().length, open.length])
      expect(about).toMatch(new RegExp(`stat[^>]*>${count}</span>`, 'i'));
    const openai = new Set(
      open.filter(({ id }) => id.startsWith('openai-undisclosed/')).map(({ modelId }) => modelId),
    );
    const row = ui.buildProviderGroups().find(({ providerId }) => providerId === 'openai')!;
    expect(row.modelCount).toBe(openai.size);
  });

  it('llms.txt and discovery', async () => {
    const text = await llmsTxt().text();
    for (const series of modelSeries)
      expect(text.includes(`(${ORIGIN}/${series.id})`), series.id).toBe(isListedSeries(series));
    const open = catalog.routes.filter(({ status }) => status !== 'retired').length;
    expect(text).toContain(`${listedModels().length} exact variants and ${open} documented routes`);
    expect(getCatalogCoverage()).toMatchObject({
      models: listedModels().length,
      series: listedSeries().length,
      activeRoutes: open,
    });
  });

  it('the Markdown lists', () => {
    const models = renderModelsCatalogMarkdown(ORIGIN);
    expect(models).toContain(`## Model Series (${listedSeries().length})`);
    expect(models).toContain(`## Exact Model Variants (${listedModels().length})`);
    const providers = modelProviders.map((provider) => renderProviderMarkdown(provider, ORIGIN));
    for (const id of retired) {
      expect(models).not.toContain(`| \`${id}\` |`);
      expect(providers.join('\n')).not.toContain(`| \`${id}\` |`);
    }
    expect(renderProvidersDirectoryMarkdown(ORIGIN)).toContain(
      `across ${listedSeries().length} model series, ${listedModels().length} exact model variants`,
    );
    // Every row counts the open routes only.
    const pro = models.split('\n').find((line) => line.includes('`tencent/hunyuan-3d-3.1-pro`'))!;
    const open = catalog.routes.filter(
      ({ modelId, status }) => modelId === 'tencent/hunyuan-3d-3.1-pro' && status !== 'retired',
    ).length;
    expect(pro).toContain(`| ${open} |`);
  });

  it('the docs, their search and the dashboard search', () => {
    const search = ids(buildDocsSearchIndex());
    const dashboard = ids(ui.matchingModels('', 'all').map(({ model }) => model));
    expect(dashboard).toEqual(ids(listedModels()));
    const catalogPage = renderToStaticMarkup(
      createElement(ui.DocPageView, {
        page: getDocBySlug('models-and-catalog')!,
        breadcrumbs: [],
      }),
    );
    expect(catalogPage).toContain(`Search ${listedModels().length} exact models`);
    for (const id of retired) {
      expect(search).not.toContain(`model:${id}`);
      for (const operation of ['text-to-image', 'image-edit', 'text-to-speech'] as const)
        expect(
          getSupportedModelsForOperation(operation).map(({ modelId }) => modelId),
        ).not.toContain(id);
    }
  });

  it('keeps the page of a closed model in the sitemap and the feed', () => {
    const { id } = getSeriesForModel(IMAGE)!;
    expect(sitemapPaths()).toContain(`/${id}`);
    expect(ids(buildModelFeedEntries())).toContain(id);
  });
});

it('drops a closed model from a dashboard search that is already open', () => {
  const found = () => ids(ui.matchingModels('gpt-image-2', 'image').map(({ model }) => model));
  expect(found()).toContain(IMAGE);
  at(AFTER);
  expect(found()).not.toContain(IMAGE);
});

it('never offers a model that is ending as a first request', () => {
  const asked = firstRequestChoices({ hosted: false })
    .flat()
    .map(({ modelId }) => modelId);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((id) => getModel(id)?.lifecycle)).toEqual([]);
});

it('offers a model that is ending to a key that is limited to it, until it closes', () => {
  const asked = () =>
    firstRequestChoices({ hosted: true, profile: { policy: { modelIds: [IMAGE] } } })
      .flat()
      .filter(({ modelId }) => modelId === IMAGE)
      .map(({ billing }) => billing);
  expect(asked()).toEqual(['managed', 'byok']);
  at(AFTER);
  expect(asked()).toEqual([]);
});

describe('the date before the shutdown', () => {
  it('is on the model cards', () => {
    const { entries } = buildPrecomputedModelsCatalog(catalog);
    const card = (id: string) =>
      renderToStaticMarkup(
        createElement(ui.ModelsCatalogView, {
          entries: entries.filter(({ model }) => model.id === id),
          collections: [],
          regions: [],
        }),
      );
    expect(card(IMAGE)).toContain(LABEL);
    expect(card('google/nano-banana-2')).toContain('>Deprecated<');
    expect(card('google/nano-banana-3')).not.toContain('Deprecated');
    // A card inside a series of several models has its own label.
    const series = renderToStaticMarkup(
      createElement(ui.ModelsCatalogView, { entries, collections: [], regions: [] }),
    );
    const flash = series.split('data-model-id="').find((part) => part.startsWith(`${FLASH}"`))!;
    expect(flash).toContain('Deprecated · Shuts down 2027-03-01');
  });

  it('is on a series card only when every model of the series is ending', () => {
    const card = (id: string) =>
      renderToStaticMarkup(createElement(ui.SeriesCards, { series: [getSeriesForModel(id)!] }));
    expect(card(IMAGE)).toContain(LABEL);
    expect(card(FLASH)).not.toContain('Deprecated');
  });

  it('is in the dashboard search, the docs search and the model directory of the docs', () => {
    const row = ui.matchingModels('gpt image 2', 'image').find(({ model }) => model.id === IMAGE)!;
    expect(row.model.lifecycle).toMatchObject({ shutdownOn: '2027-02-10' });
    expect(buildDocsSearchIndex().find(({ id }) => id === `model:${IMAGE}`)!.section).toContain(
      LABEL,
    );
    const html = renderToStaticMarkup(
      createElement(ui.DocPageView, {
        page: getDocBySlug('models-and-catalog')!,
        breadcrumbs: [],
      }),
    );
    expect(html).toContain(`GPT Image 2 · ${LABEL}`);
  });

  it('is in the Supported Models tables', () => {
    const page = getGuideBySlug('text-to-image')!;
    const row = renderDocPageMarkdown(page, ORIGIN)
      .split('\n')
      .find((line) => line.startsWith('| [') && line.includes(`\`${IMAGE}\``))!;
    expect(row).toContain(`(${LABEL})`);
    const entries = getSupportedModelsForOperation('text-to-image');
    expect(entries.find(({ modelId }) => modelId === IMAGE)!.lifecycleLabel).toBe(LABEL);
    const html = renderToStaticMarkup(createElement(ui.DocPageView, { page, breadcrumbs: [] }));
    expect(html).toContain(`<small>${LABEL}</small>`);
    expect(entries.find(({ modelId }) => modelId === 'google/nano-banana-3')).not.toHaveProperty(
      'lifecycleLabel',
    );
  });

  it('is in llms.txt and the Markdown lists', async () => {
    const line = (text: string, start: string) =>
      text.split('\n').find((entry) => entry.startsWith(start))!;
    expect(line(await llmsTxt().text(), '- [GPT Image 2](')).toContain(`[${LABEL}]`);
    expect(line(await llmsTxt().text(), '- [Qwen3-TTS](')).not.toContain('Deprecated');
    for (const text of [
      renderModelsCatalogMarkdown(ORIGIN),
      renderProviderMarkdown(getModelProvider('openai')!, ORIGIN),
    ]) {
      expect(line(text, `| \`${IMAGE}\``)).toContain(`GPT Image 2 (${LABEL})`);
      expect(line(text, '| [GPT Image 2](')).toContain(LABEL);
    }
  });
});

describe('the Markdown page of a model that is ending', () => {
  const page = (id: string) => renderSeriesMarkdown(getSeriesForModel(id)!, ORIGIN, id);
  const links = `[\`openai/gpt-image-2.6-flare\`](${ORIGIN}/openai/gpt-image-2.6.md?variant=openai%2Fgpt-image-2.6-flare)`;

  it('gives the date and links to the models to use instead', () => {
    const text = page(IMAGE);
    const note = text.split('\n').find((line) => line.startsWith('> **Deprecated'))!;
    expect(note).toMatch(/^> \*\*Deprecated\. Shuts down 2027-02-10\.\*\* /);
    expect(note).toContain('2027-02-09 00:00 UTC');
    expect(note).toContain(links);
    expect(text).toContain('/v1/generations');
  });

  it('says retired after it, and shows no way to generate with it', () => {
    at(AFTER);
    const text = page(IMAGE);
    const note = text.split('\n').find((line) => line.startsWith('> **Retired'))!;
    expect(note).toMatch(/^> \*\*Retired\. Shut down 2027-02-10\.\*\* /);
    expect(note).toContain(links);
    expect(text).not.toContain('Deprecated');
    expect(text).not.toContain('/v1/generations');
    expect(text).not.toContain('/v1/pricing/estimate');
    expect(text).not.toContain('Pricing at a Glance');
    expect(text).not.toContain('Unknown |');
    expect(text).not.toContain('**Lowest price:** Unknown');
    expect(text).toContain('## Agent Prompt');
    const prompt = text.slice(text.indexOf('## Agent Prompt')).split('```')[1]!;
    expect(prompt).toContain('openai/gpt-image-2.6-flare');
    expect(text).not.toContain('## Connect & Call');
  });

  it('says so on the Markdown page of an example too', () => {
    const example: GalleryExample = {
      id: 'mug',
      title: 'A mug',
      modelId: IMAGE,
      operation: 'text-to-image',
      settings: '1K',
      kind: 'image',
      src: '/examples/mug.webp',
      prompt: 'A blue mug',
    };
    expect(renderExampleDetailMarkdown(example, ORIGIN)).toContain('/v1/pricing/estimate');
    at(AFTER);
    const text = renderExampleDetailMarkdown(example, ORIGIN);
    expect(text).toContain('> **Retired. Shut down 2027-02-10.**');
    expect(text).not.toContain('/v1/pricing/estimate');
  });

  it('opens on a model that still runs when the series has one', () => {
    at(AFTER);
    const series = getSeriesForModel(FLASH)!;
    const text = renderSeriesMarkdown(series, ORIGIN);
    expect(text).toContain('Connect & Call `qwen/qwen3-tts`');
    expect(text).toContain('## Exact Model Variants (1)');
    expect(text).toContain('> **Retired. Shut down 2027-03-01.**');
    expect(page(FLASH)).not.toContain('## Connect & Call');
  });
});

describe('the search result of a series that is over', () => {
  it('says so and names the models to use instead', () => {
    const over = modelSeries.filter((series) => {
      at(AFTER);
      return !isListedSeries(series);
    });
    expect(over.length).toBeGreaterThan(0);
    for (const series of over) {
      at(TODAY);
      expect(seriesMetadata(series).title).not.toContain('retired');
      at(AFTER);
      const { title, description } = seriesMetadata(series);
      const { replacements, shutdownOn } = modelLifecycles[series.modelIds[0]!]!;
      expect(title).toContain(series.name);
      expect(title).toMatch(/retired/i);
      expect(String(title).length).toBeLessThanOrEqual(65);
      expect(description).toContain('retired');
      expect(description).toContain(shutdownOn);
      expect(description).toContain(getModel(replacements![0]!)!.name);
      expect(String(description).length).toBeLessThanOrEqual(165);
      const data = JSON.stringify(seriesStructuredData(series));
      expect(data).toContain(description);
      expect(data).not.toContain('Pricing & Providers');
      expect(JSON.stringify(seriesMetadata(series).openGraph)).toContain('is retired');
    }
  });

  it('stays about prices while one model of the series runs', () => {
    at(AFTER);
    expect(seriesMetadata(getSeriesForModel(FLASH)!).title).not.toContain('retired');
  });
});

describe('the table of shutdowns in the docs', () => {
  const page = getDocBySlug('models-and-catalog')!;

  it('gives the date, the last day for new jobs and what to use instead', async () => {
    const texts = [
      resolveMarkdownRoute('/docs/models-and-catalog.md')!.render() as string,
      await (await llmsFull()).text(),
    ];
    const [section, full] = texts.map((text) =>
      text.split('\n## ').find((part) => part.startsWith('Models that are shutting')),
    ) as [string, string];
    expect(full.slice(0, section.trimEnd().length)).toBe(section.trimEnd());
    const row = section.split('\n').find((line) => line.includes(`\`${IMAGE}\``))!;
    expect(row).toMatch(/^\| \[GPT Image 2\]\(https?:\/\/[^/]+\/openai\/gpt-image-2\)/);
    // Closes at 00:00 UTC on 9 February, so the 8th is the last whole day.
    expect(row).toContain('| 2027-02-10 | 2027-02-08 |');
    expect(row).toContain('GPT Image 2.6 Flare');
    for (const [id] of dated) expect(section).toContain(`\`${id}\``);

    const html = renderToStaticMarkup(createElement(ui.DocPageView, { page, breadcrumbs: [] }));
    const after = html.slice(html.indexOf('id="models-that-are-shutting-down"'));
    for (const [id] of dated) expect(after).toContain(`<code>${id}</code>`);
    expect(after).toContain('<td>2027-02-08</td>');
  });
});
