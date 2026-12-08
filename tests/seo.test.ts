import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import {
  catalog,
  modelProviders,
  getModel,
  getModelProvider,
  getModelRoutes,
  getRoute,
  getSeries,
  modelSeries,
} from '@media-router/catalog';
import {
  buildPrecomputedModelsCatalog,
  sliceCatalogForModels,
} from '../apps/web/app/catalog-slice';
import {
  HomeOverview,
  JsonLd,
  canonicalUrl,
  providerMetadata,
  providerStructuredData,
  homeStructuredData,
  modelsDatasetStructuredData,
  modelsStructuredData,
  pageMetadata,
  publicIndexingEnabled,
  serializeJsonLd,
  seriesMetadata,
  seriesPageTitle,
  seriesStructuredData,
  siteOrigin,
  sitemapPaths,
} from '../apps/web/app/seo';
import { webEdition } from '@opengen/web-edition';
import sitemap from '../apps/web/app/sitemap';
import robots from '../apps/web/app/robots';
import { GET as llms } from '../apps/web/app/llms.txt/route';
import { groupRoutesByProvider } from '../apps/web/app/provider-order';
import { DOC_PAGES } from '@media-router/docs';
import { agentClients } from '../apps/web/app/docs/clients/clients';

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev'));
afterEach(() => vi.unstubAllEnvs());

describe('public canonical identity', () => {
  it('uses OpenGen and strips playground/query/fragment duplicates from canonical URLs', () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');
    expect(siteOrigin()).toBe('https://opengen.dev');
    expect(canonicalUrl('/minimax/h3?variant=fal%2Fh3-max#providers')).toBe(
      'https://opengen.dev/minimax/h3',
    );
    expect(canonicalUrl('/bytedance/')).toBe('https://opengen.dev/bytedance');
    expect(() => canonicalUrl('//unrelated.example/path')).toThrow('internal');
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://secret:token@opengen.dev');
    expect(() => siteOrigin()).toThrow('without credentials');
  });

  it('provides distinct citation titles, descriptions, and per-series OG images for every provider and model series', () => {
    const providerMeta = modelProviders.map(providerMetadata);
    const seriesMeta = modelSeries.map(seriesMetadata);
    const metadata = [...providerMeta, ...seriesMeta];
    const titles = metadata.map((item) => String(item.title));
    const descriptions = metadata.map((item) => item.description);
    expect(new Set(titles).size).toBe(metadata.length);
    expect(new Set(descriptions).size).toBe(metadata.length);
    expect(titles.every((title) => title.includes('OpenGen'))).toBe(true);
    expect(metadata.every((item) => item.alternates?.canonical)).toBe(true);

    for (let i = 0; i < modelSeries.length; i += 1) {
      const series = modelSeries[i]!;
      const meta = seriesMeta[i]!;
      expect(String(meta.title)).toBe(seriesPageTitle(series));
      expect(String(meta.title)).toContain(`${series.name} API Pricing`);
      const ogImages = meta.openGraph?.images;
      const firstOg = Array.isArray(ogImages) ? ogImages[0] : ogImages;
      const ogUrl =
        typeof firstOg === 'object' && firstOg && 'url' in firstOg ? String(firstOg.url) : '';
      expect(ogUrl).toBe(`https://opengen.dev/${series.id}/opengraph-image`);
    }
  });

  it('keeps preview and operational pages non-indexable without blocking the canonical home', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('OPENGEN_NOINDEX', 'false');
    expect(publicIndexingEnabled()).toBe(true);
    const productionRobots = robots();
    expect(productionRobots).toMatchObject({
      rules: {
        userAgent: '*',
        allow: '/',
        disallow: expect.arrayContaining(['/media/', '/auth/', '/oauth/', '/*?returnTo=']),
      },
      sitemap: 'https://opengen.dev/sitemap.xml',
      host: 'https://opengen.dev',
    });
    expect(productionRobots.rules).not.toMatchObject({
      disallow: expect.arrayContaining(['/app/']),
    });
    const publicPage = pageMetadata({ title: 'OpenGen', description: 'Public catalog', path: '/' });
    const operationalPage = pageMetadata({
      title: 'OpenGen',
      description: 'Public catalog',
      path: '/playground?model=minimax%2Fh3',
      noindex: true,
    });
    expect(publicPage.robots).toMatchObject({ index: true });
    expect(operationalPage.robots).toMatchObject({ index: false, follow: true });
    expect(operationalPage.alternates?.canonical).toBe('https://opengen.dev/playground');

    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://media.example.com');
    expect(robots()).toMatchObject({
      sitemap: 'https://media.example.com/sitemap.xml',
      host: 'https://media.example.com',
    });

    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(publicIndexingEnabled()).toBe(false);
    expect(robots()).toMatchObject({
      rules: { userAgent: '*', disallow: '/' },
      sitemap: 'https://opengen.dev/sitemap.xml',
    });
  });
});

describe('truthful server-rendered evidence', () => {
  it('serializes JSON-LD without allowing catalog text to close its script', () => {
    const json = serializeJsonLd({ name: '</script><script>bad()</script>' });
    expect(json).not.toContain('</script>');
    expect(JSON.parse(json).name).toContain('</script>');
    const html = renderToStaticMarkup(createElement(JsonLd, { data: homeStructuredData() }));
    expect(html).toContain('application/ld+json');
    expect(html).toContain('WebPage');
    expect(html).not.toContain('ItemList');
    expect(homeStructuredData().relatedLink).toEqual([
      'https://opengen.dev/models',
      'https://opengen.dev/playground',
    ]);
  });

  it('describes every exact catalog variant at its selectable model-series URL', () => {
    const collection = modelsStructuredData();
    expect(collection).toMatchObject({
      '@type': 'CollectionPage',
      url: 'https://opengen.dev/models',
    });
    const list = collection.mainEntity as {
      numberOfItems: number;
      itemListElement: { name: string; url: string }[];
    };
    expect(list.numberOfItems).toBe(catalog.models.length);
    expect(list.itemListElement.map((item) => item.name)).toEqual(
      catalog.models.map((model) => model.name),
    );
    expect(new Set(list.itemListElement.map((item) => item.url)).size).toBe(catalog.models.length);
    expect(list.itemListElement.find((item) => item.name === 'MiniMax H3 Max')?.url).toBe(
      'https://opengen.dev/minimax/h3?variant=minimax%2Fh3-max',
    );
    expect(JSON.stringify(collection)).not.toMatch(
      /aggregateRating|ratingValue|priceCurrency|offers/,
    );

    const modelsDataset = modelsDatasetStructuredData();
    expect(modelsDataset).toMatchObject({
      '@type': 'Dataset',
      url: 'https://opengen.dev/models',
      isAccessibleForFree: true,
      license: 'https://www.apache.org/licenses/LICENSE-2.0',
    });
    expect(JSON.stringify(modelsDataset)).toContain('https://opengen.dev/v1/models');
    expect(JSON.stringify(modelsDataset)).toContain('https://opengen.dev/models.md');
    expect(JSON.stringify(modelsDataset)).not.toMatch(
      /aggregateRating|ratingValue|priceCurrency|offers/,
    );

    if (webEdition.pricingDatasetStructuredData) {
      const pricingDataset = webEdition.pricingDatasetStructuredData();
      expect(pricingDataset).toMatchObject({
        '@type': 'Dataset',
        url: 'https://opengen.dev/pricing',
        isAccessibleForFree: true,
        license: 'https://www.apache.org/licenses/LICENSE-2.0',
      });
      expect(JSON.stringify(pricingDataset)).toContain('https://opengen.dev/v1/pricing');
      expect(JSON.stringify(pricingDataset)).toContain('https://opengen.dev/pricing.md');
      expect(JSON.stringify(pricingDataset)).not.toMatch(
        /aggregateRating|ratingValue|priceCurrency|offers/,
      );
    }
  });

  it('keeps series ownership separate from derivative authors and invents no prices or ratings', () => {
    const graph = seriesStructuredData(getSeries('minimax/h3')!)['@graph'] as Record<
      string,
      unknown
    >[];
    const family = graph.find((item) => item['@type'] === 'CreativeWorkSeries')!;
    expect(family.creator).toEqual({ '@id': 'https://opengen.dev/minimax#provider' });
    const variants = graph.filter((item) => item['@type'] === 'SoftwareApplication');
    expect(variants).toHaveLength(6);
    expect(variants.some((item) => item.identifier === 'fal/h3-max')).toBe(false);
    expect(variants.find((item) => item.identifier === 'minimax/h3-max')?.creator).toEqual({
      '@type': 'Organization',
      name: 'MiniMax',
    });
    expect(variants.find((item) => item.identifier === 'pika/h3-flex')?.creator).toEqual({
      '@type': 'Organization',
      name: 'Pika',
    });
    expect(JSON.stringify(graph)).not.toMatch(/aggregateRating|ratingValue|priceCurrency|offers/);
    const providerGraph = providerStructuredData(getModelProvider('bytedance')!)[
      '@graph'
    ] as Record<string, unknown>[];
    const providerPage = providerGraph.find((item) => item['@type'] === 'CollectionPage')!;
    expect(providerPage.url).toBe('https://opengen.dev/bytedance');
    expect(providerPage.breadcrumb).toMatchObject({
      itemListElement: [
        { name: 'OpenGen', item: 'https://opengen.dev/' },
        { name: 'Models', item: 'https://opengen.dev/models' },
        { name: 'ByteDance', item: 'https://opengen.dev/bytedance' },
      ],
    });
  });

  it('renders factual overview answers and direct series links without client JavaScript', () => {
    const overview = renderToStaticMarkup(createElement(HomeOverview));
    expect(overview).toContain('What is OpenGen?');
    expect(overview).toContain('image, video, and audio generation APIs');
    expect(overview).toContain('href="/minimax/h3"');
    expect(overview).toContain('documented provider routes');
  });

  it('groups interleaved deployments by serving provider and preserves their route IDs', () => {
    const first = getRoute('fal-undisclosed/bytedance-seedance-2.0')!;
    const middle = getRoute('byteplus-modelark-ap-southeast-1/bytedance-seedance-2.0')!;
    const last = getRoute('fal-seedance-us-account-enabled/bytedance-seedance-2.0')!;
    const deployments = new Map(catalog.deployments.map((item) => [item.id, item]));
    expect(
      groupRoutesByProvider([first, middle, last], deployments).map((route) => route.id),
    ).toEqual([first.id, last.id, middle.id]);
  });

  it('places official provider routes first even when third-party routes precede them', () => {
    const runway = getRoute('runway-undisclosed/bytedance-seedance-2.5')!;
    const replicate = getRoute('replicate-undisclosed/bytedance-seedance-2.5')!;
    const byteplus = getRoute('byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5')!;
    const fal = getRoute('fal-undisclosed/bytedance-seedance-2.5')!;
    const pika = getRoute('pika-undisclosed/bytedance-seedance-2.5')!;
    const deployments = new Map(catalog.deployments.map((item) => [item.id, item]));
    expect(
      groupRoutesByProvider([runway, fal, replicate, byteplus, pika], deployments, [
        'byteplus',
      ]).map((route) => route.id),
    ).toEqual([byteplus.id, runway.id, fal.id, replicate.id, pika.id]);
  });
});

describe('crawler discovery', () => {
  it('lists canonical public paths once and excludes operational URLs', () => {
    const paths = sitemapPaths();
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.length).toBeGreaterThanOrEqual(80);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/',
        '/models',
        '/providers',
        ...(webEdition.features.pricingPage ? ['/pricing'] : []),
        '/bytedance',
        '/minimax/h3',
        '/docs',
        '/docs/api',
        '/docs/quickstart',
        '/docs/guides/image-to-video',
        '/docs/clients',
        '/docs/clients/muse',
        '/docs/clients/grok-bot',
        '/docs/clients/cli',
        '/about',
        '/contact',
        ...DOC_PAGES.map((page) => page.frontmatter.path),
      ]),
    );
    if (!webEdition.features.pricingPage) {
      expect(paths).not.toContain('/pricing');
    }
    expect(paths).not.toContain('/agents');
    expect(paths).not.toContain('/guides/image-to-video');
    expect(JSON.stringify(agentClients).toLowerCase()).not.toContain('treg');
    expect(
      paths.every((path) => !path.includes('?') && !path.includes('#') && !path.startsWith('/api')),
    ).toBe(true);
    expect(sitemap().every((item) => item.url.startsWith('https://opengen.dev/'))).toBe(true);
    expect(paths).not.toContain('/playground');
  });

  it('serves a public AI-readable index with canonical sources and no credentials', async () => {
    const response = llms();
    const text = await response.text();
    expect(text).toContain('# OpenGen');
    expect(text).toContain('https://opengen.dev/minimax/h3');
    expect(text).toContain('[Model catalog](https://opengen.dev/models)');
    expect(text).toContain('https://opengen.dev/models.md');
    expect(text).toContain('[Model providers](https://opengen.dev/providers)');
    expect(text).toContain('[Playground](https://opengen.dev/playground)');
    expect(text).toContain('https://opengen.dev/docs/llms.txt');
    expect(text).toContain('https://opengen.dev/llms-full.txt');
    expect(text).toContain(
      '[Image-to-video walkthrough](https://opengen.dev/docs/guides/image-to-video)',
    );
    expect(text).toContain('https://opengen.dev/docs/guides/image-to-video.md');
    expect(text).toContain('[ChatGPT setup](https://opengen.dev/docs/clients/chatgpt)');
    expect(text).toContain('[Claude setup](https://opengen.dev/docs/clients/claude)');
    expect(text).toContain('[Grok Bot setup](https://opengen.dev/docs/clients/grok-bot)');
    expect(text).toContain('[Muse setup](https://opengen.dev/docs/clients/muse)');
    expect(text).toContain('[Models API](https://opengen.dev/v1/models)');
    expect(text).toContain('Unknown prices and measurements remain unknown');
    expect(text).not.toContain('MR_API_TOKEN=');
    expect(text).not.toContain('Bearer ');
    expect(text).not.toContain('127.0.0.1');
  });

  it('slices series and directory RSC payloads without leaking unrelated models or aliases and pluralizes single-route descriptions', () => {
    const seedance = getSeries('bytedance/seedance-2.5')!;
    const models = seedance.modelIds.map((id) => getModel(id)!);
    const routes = models.flatMap((model) => getModelRoutes(model.id, catalog));
    const sliced = sliceCatalogForModels(catalog, models, routes);

    expect(sliced.models.map((model) => model.id)).toEqual(seedance.modelIds);
    expect(sliced.routes.every((route) => seedance.modelIds.includes(route.modelId))).toBe(true);
    expect(sliced.routeAliases).toBeUndefined();
    const serializedSliced = JSON.stringify(sliced);
    expect(serializedSliced).not.toContain('openai/gpt-image-2');
    expect(serializedSliced).not.toContain('alibaba/wan-3.0');
    expect(serializedSliced.length).toBeLessThan(JSON.stringify(catalog).length * 0.25);

    const precomputed = buildPrecomputedModelsCatalog(catalog);
    expect(precomputed.entries).toHaveLength(catalog.models.length);
    expect(JSON.stringify(precomputed).length).toBeLessThan(JSON.stringify(catalog).length * 0.35);

    const ttsSeries = getSeries('openai/gpt-4o-mini-tts');
    if (ttsSeries) {
      expect(seriesMetadata(ttsSeries).description).toContain('1 regional provider route.');
    }

    // A deployment region literally named "all" must never overwrite the full-model "all" bucket.
    const sampleModel = catalog.models[0]!;
    const sampleRoutes = getModelRoutes(sampleModel.id, catalog);
    const baseRoute = sampleRoutes[0]!;
    const baseDeployment = catalog.deployments.find((d) => d.id === baseRoute.deploymentId)!;
    const baseProvider = catalog.providers.find((p) => p.id === baseDeployment.providerId)!;
    const syntheticCatalog = {
      providers: [baseProvider],
      deployments: [
        { ...baseDeployment, id: 'dep-all', endpointRegion: 'all' },
        { ...baseDeployment, id: 'dep-us', endpointRegion: 'us-east-1' },
      ],
      models: [sampleModel],
      routes: [
        { ...baseRoute, id: 'route-all', deploymentId: 'dep-all' },
        { ...baseRoute, id: 'route-us', deploymentId: 'dep-us' },
      ],
    };
    const syntheticPrecomputed = buildPrecomputedModelsCatalog(syntheticCatalog, []);
    expect(syntheticPrecomputed.regions).toEqual(['us-east-1']);
    expect(syntheticPrecomputed.entries[0]!.regions).toEqual(['us-east-1']);
    expect(syntheticPrecomputed.entries[0]!.byRegion.all?.routeCount).toBe(2);
    expect(syntheticPrecomputed.entries[0]!.byRegion['us-east-1']?.routeCount).toBe(1);
  });
});
