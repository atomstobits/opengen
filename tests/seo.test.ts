import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, type ComponentType } from 'react';
import type { Metadata } from 'next';
import {
  catalog,
  getModel,
  getModelProvider,
  getModelRoutes,
  getRoute,
  getSeries,
  isListedSeries,
  listedModels,
  listedSeries,
  MIN_SERIES_DESCRIPTION_LENGTH,
  modelProviders,
  modelSeries,
  previewModelSeries,
  validateCatalog,
  validateSeriesDescriptions,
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
  providerPageTitle,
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
  siteStructuredData,
  sitemapEntries,
  sitemapPaths,
} from '../apps/web/app/seo';
import { webEdition } from '@opengen/web-edition';
import { buildSeriesPricingSummary } from '../apps/web/app/series-pricing-summary';
import { renderSeriesMarkdown } from '../apps/web/app/agentic-markdown';
import sitemap, { dynamic as sitemapDynamic } from '../apps/web/app/sitemap';
import robots from '../apps/web/app/robots';
import { GET as llms, dynamic as llmsDynamic } from '../apps/web/app/llms.txt/route';
import { exampleSlug, getCuratedExamplesSync } from '../apps/web/app/example-library';
import { GET as feedGet, dynamic as feedDynamic } from '../apps/web/app/feed.xml/route';
import {
  buildFeedEntries,
  buildModelFeedEntries,
  escapeXml,
  renderAtomFeedXml,
  toRfc3339Timestamp,
} from '../apps/web/app/feed';
import {
  buildHomepageProviderChips,
  selectHomepageFeaturedSeries,
  selectLatestModelSeries,
} from '../apps/web/app/home-discovery';
import { buildDocPageJsonLd, extractHowToStepsFromBlocks } from '../apps/web/app/docs/docs-jsonld';
import { groupRoutesByProvider } from '../apps/web/app/provider-order';
import { DOC_PAGES, getDocBySlug, getGuideBySlug } from '@media-router/docs';
import {
  AGENT_EVIDENCE_DATE,
  AGENT_REVIEW_DATE,
  agentClients,
  buildClientSetupTitle,
} from '../apps/web/app/docs/clients/clients';
import { listPublishedMcpSkills } from '../apps/web/app/skills/skill-catalog-ui';

type PageMetaBundle = {
  layoutMetadata: Metadata;
  NotFound: ComponentType;
  notFoundMetadata: Metadata;
  aboutMetadata: Metadata;
  contactMetadata: Metadata;
  modelsMetadata: Metadata;
  providersMetadata: Metadata;
  docsMetadata: Metadata;
  docsApiMetadata: Metadata;
  docsClientsMetadata: Metadata;
  skillsMetadata: Metadata;
  playgroundMetadata: Metadata;
  compareMetadata: Metadata;
  ModelSeriesPage: typeof import('../apps/web/app/[provider]/[series]/page').default;
  providerIconSrc: typeof import('../apps/web/app/brand-icons').providerIconSrc;
  ProviderIcon: typeof import('../apps/web/app/brand-icons').ProviderIcon;
  HomePriceComparison: typeof import('../apps/web/app/home-price-comparison').HomePriceComparison;
  PrivateActivity: typeof import('../apps/web/app/dashboard/activity').PrivateActivity;
  isNonBrowsableEndpointHref: typeof import('../apps/web/app/docs/markdown-article').isNonBrowsableEndpointHref;
  renderInlineMarkdown: typeof import('../apps/web/app/docs/markdown-article').renderInlineMarkdown;
};

let pages: PageMetaBundle;

beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `
        export { metadata as layoutMetadata } from './apps/web/app/layout';
        export { default as NotFound, metadata as notFoundMetadata } from './apps/web/app/not-found';
        export { metadata as aboutMetadata } from './apps/web/app/about/page';
        export { metadata as contactMetadata } from './apps/web/app/contact/page';
        export { metadata as modelsMetadata } from './apps/web/app/models/page';
        export { metadata as providersMetadata } from './apps/web/app/providers/page';
        export { metadata as docsMetadata } from './apps/web/app/docs/page';
        export { metadata as docsApiMetadata } from './apps/web/app/docs/api/page';
        export { metadata as docsClientsMetadata } from './apps/web/app/docs/clients/page';
        export { metadata as skillsMetadata } from './apps/web/app/skills/page';
        export { metadata as playgroundMetadata } from './apps/web/app/playground/page';
        export { metadata as compareMetadata } from './apps/web/app/playground/compare/page';
        export { default as ModelSeriesPage } from './apps/web/app/[provider]/[series]/page';
        export { providerIconSrc, ProviderIcon } from './apps/web/app/brand-icons';
        export { HomePriceComparison } from './apps/web/app/home-price-comparison';
        export { PrivateActivity } from './apps/web/app/dashboard/activity';
        export { isNonBrowsableEndpointHref, renderInlineMarkdown } from './apps/web/app/docs/markdown-article';
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
    plugins: [
      {
        name: 'css-fixture',
        setup(builder) {
          builder.onLoad({ filter: /\.css$/ }, () => ({
            contents: 'export default {};',
            loader: 'js',
          }));
        },
      },
      {
        name: 'fonts-fixture',
        setup(builder) {
          builder.onLoad({ filter: /apps\/web\/app\/fonts\.ts$/ }, () => ({
            contents: 'export const fontVariableClassName = "";',
            loader: 'js',
          }));
        },
      },
    ],
  });
  const mod = { exports: {} as PageMetaBundle };
  new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
    createRequire(import.meta.url),
    mod,
    mod.exports,
  );
  pages = mod.exports;
});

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

    for (let i = 0; i < modelProviders.length; i += 1) {
      const provider = modelProviders[i]!;
      const meta = providerMeta[i]!;
      const title = String(meta.title);
      expect(title).toBe(providerPageTitle(provider));
      expect(title, `${provider.id} must not stutter AI AI`).not.toMatch(/\bAI\s+AI\b/i);
      if (/ai$/i.test(provider.name)) {
        expect(title).toBe(`${provider.name} Models: API & MCP Pricing | OpenGen`);
      } else {
        expect(title).toBe(`${provider.name} AI Models: API & MCP Pricing | OpenGen`);
      }
      expect(title.length, `${provider.id} provider title <= 60c`).toBeLessThanOrEqual(60);
      expect(meta.description, `${provider.id} provider description mentions API & MCP`).toContain(
        'API & MCP pricing',
      );
      expect(
        String(meta.description).length,
        `${provider.id} provider description <= 165c`,
      ).toBeLessThanOrEqual(165);
      expect(meta.alternates?.types?.['text/markdown']).toBe(
        `https://opengen.dev/${provider.id}.md`,
      );
    }

    for (let i = 0; i < modelSeries.length; i += 1) {
      const series = modelSeries[i]!;
      // tests/model-shutdown-lists.test.ts has the text for a series that is over.
      if (!isListedSeries(series)) continue;
      const meta = seriesMeta[i]!;
      const title = String(meta.title);
      expect(title).toBe(seriesPageTitle(series));
      expect(title).toMatch(
        new RegExp(
          `^${series.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} API & MCP Pricing(?:: | \\| OpenGen$)`,
        ),
      );
      expect(title, `${series.id} includes API & MCP Pricing`).toContain('API & MCP Pricing');
      expect(title, `${series.id} ends with | OpenGen`).toMatch(/\| OpenGen$/);
      expect(title.length, `${series.id} title <= 65c`).toBeLessThanOrEqual(65);
      expect(title, `${series.id} no provider count`).not.toMatch(/\b\d+\s+Providers?\b/i);
      expect(title, `${series.id} compact units`).not.toMatch(/\/image\b|\/sec\b/i);
      expect(meta.description, `${series.id} description includes API & MCP`).toContain(
        'API & MCP',
      );
      expect(
        String(meta.description).length,
        `${series.id} description <= 165c`,
      ).toBeLessThanOrEqual(165);
      const ogImages = meta.openGraph?.images;
      const firstOg = Array.isArray(ogImages) ? ogImages[0] : ogImages;
      const ogUrl =
        typeof firstOg === 'object' && firstOg && 'url' in firstOg ? String(firstOg.url) : '';
      expect(ogUrl).toBe(`https://opengen.dev/${series.id}/opengraph-image`);
      expect(meta.alternates?.types?.['text/markdown']).toBe(`https://opengen.dev/${series.id}.md`);
    }
  });

  it('maintains unique, brand-deduped, Title-Case titles across clients, guides, static pages, and 404', () => {
    expect(String(pages.aboutMetadata.title)).toBe(
      'About — Open-Source AI Media API & MCP Gateway | OpenGen',
    );
    expect(String(pages.contactMetadata.title)).toBe('Contact Support, Legal & Security | OpenGen');
    expect(String(pages.modelsMetadata.title)).toBe(
      'Image, Video, Audio, 3D & World API & MCP Pricing | OpenGen',
    );
    expect(String(pages.providersMetadata.title)).toBe(
      'AI Model Providers & Generation API Directory | OpenGen',
    );
    expect(String(pages.docsMetadata.title)).toBe('OpenGen API, MCP & Self-Hosting Documentation');
    expect(String(pages.docsApiMetadata.title)).toBe('Interactive OpenAPI Reference | OpenGen');
    expect(String(pages.docsClientsMetadata.title)).toBe(
      'Connect MCP, CLI & API to AI Agents | OpenGen',
    );
    expect(String(pages.skillsMetadata.title)).toBe(
      'Video Remix with AI Agents | OpenGen MCP Skills',
    );
    expect(String(pages.playgroundMetadata.title)).toBe(
      'AI Media, 3D & World Playground | OpenGen',
    );
    expect(String(pages.compareMetadata.title)).toBe('Private Model Comparison | OpenGen');
    expect(pages.notFoundMetadata).toMatchObject({
      title: 'Page Not Found | OpenGen',
      robots: { index: false, follow: false },
    });
    const notFoundHtml = renderToStaticMarkup(createElement(pages.NotFound));
    expect(notFoundHtml).toContain('<h1>Page not found</h1>');
    for (const href of [
      '/',
      '/models',
      '/providers',
      '/docs',
      '/skills',
      '/skills/reverse-video',
      '/playground',
    ]) {
      expect(notFoundHtml).toContain(`href="${href}"`);
    }

    const clientTitles = agentClients.map((client) => buildClientSetupTitle(client));
    expect(new Set(clientTitles).size).toBe(agentClients.length);
    for (let i = 0; i < agentClients.length; i += 1) {
      const client = agentClients[i]!;
      const title = clientTitles[i]!;
      expect(title.length, `${client.slug} title length`).toBeGreaterThanOrEqual(38);
      expect(title.length, `${client.slug} title length`).toBeLessThanOrEqual(60);
      expect(title.match(/OpenGen/g)?.length, `${client.slug} single OpenGen`).toBe(1);
      if (client.slug === 'cli') {
        expect(title).toBe('CLI & REST API Setup — Image, Video & Audio | OpenGen');
      } else {
        expect(title, `${client.slug} includes MCP`).toContain('MCP');
      }
    }

    const guidePages = DOC_PAGES.filter((page) => page.frontmatter.section === 'guides');
    expect(guidePages).toHaveLength(26);
    for (const guide of guidePages) {
      const title = guide.frontmatter.title;
      expect(title.length, `${guide.frontmatter.slug} title <= 60c`).toBeLessThanOrEqual(60);
      expect(title.match(/OpenGen/g)?.length, `${guide.frontmatter.slug} single OpenGen`).toBe(1);
    }
    for (const slug of ['text-to-3d', 'image-to-3d', '3d-retexture', '3d-rig', 'world-session']) {
      expect(getGuideBySlug(slug), `Missing guide ${slug}`).toBeDefined();
    }
    expect(getGuideBySlug('self-hosting')?.frontmatter.title).toBe(
      'Self-Host with Docker Compose & PostgreSQL | OpenGen',
    );
    expect(getGuideBySlug('self-hosting')!.frontmatter.description.length).toBeLessThanOrEqual(160);
    expect(
      new URL(String(pages.modelsMetadata.alternates?.types?.['text/markdown'])).pathname,
    ).toBe('/models.md');
    expect(
      new URL(String(pages.providersMetadata.alternates?.types?.['text/markdown'])).pathname,
    ).toBe('/providers.md');
    expect(new URL(String(pages.docsMetadata.alternates?.types?.['text/markdown'])).pathname).toBe(
      '/docs.md',
    );
    expect(new URL(String(pages.aboutMetadata.alternates?.types?.['text/markdown'])).pathname).toBe(
      '/about.md',
    );
    expect(
      new URL(String(pages.contactMetadata.alternates?.types?.['text/markdown'])).pathname,
    ).toBe('/contact.md');
    expect(
      pageMetadata({
        title: 'Models',
        description: 'Catalog',
        path: '/models',
        markdownPath: '/models.md',
      }).alternates?.types?.['text/markdown'],
    ).toBe('https://opengen.dev/models.md');
    expect(getGuideBySlug('webhooks-nextjs')?.frontmatter.title).toBe(
      'Verify Ed25519 Webhooks in Next.js | OpenGen',
    );
    const t2vGuide = getGuideBySlug('text-to-video')!;
    expect(t2vGuide.frontmatter.title).toBe(
      'Text-to-Video API — Model Schemas & Pricing | OpenGen',
    );
    expect(t2vGuide.bodyMarkdown).toContain('generationProfiles');
    expect(t2vGuide.bodyMarkdown).toContain('Seedance 2.5');
    expect(t2vGuide.bodyMarkdown).toContain('Kling 4.0');
    expect(t2vGuide.bodyMarkdown).toContain('Wan 3.0');
    expect(t2vGuide.bodyMarkdown).toContain('MiniMax H3');

    // Every indexed public title across static, provider, series, docs, and client pages is unique.
    const allIndexedTitles = [
      String(pages.modelsMetadata.title),
      String(pages.providersMetadata.title),
      String(pages.aboutMetadata.title),
      String(pages.contactMetadata.title),
      String(pages.docsMetadata.title),
      String(pages.docsApiMetadata.title),
      String(pages.docsClientsMetadata.title),
      String(pages.skillsMetadata.title),
      ...listPublishedMcpSkills().map((skill) => skill.seoTitle),
      ...modelProviders.map((provider) => providerPageTitle(provider)),
      ...modelSeries.map((series) => seriesPageTitle(series)),
      ...DOC_PAGES.map((page) => page.frontmatter.title),
      ...clientTitles,
    ];
    expect(new Set(allIndexedTitles).size).toBe(allIndexedTitles.length);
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
        disallow: expect.arrayContaining([
          '/cdn-cgi/',
          '/media/',
          '/auth/',
          '/oauth/',
          '/playground?',
          '/playground/selection',
          '/v1/generations',
          '/v1/keys',
          '/v1/assets',
          '/v1/balance',
          '/v1/analytics',
          '/v1/models/schema',
          '/v1/billing/',
          '/v1/webhooks',
          '/*?returnTo=',
        ]),
      },
      sitemap: 'https://opengen.dev/sitemap.xml',
      host: 'https://opengen.dev',
    });
    const { disallow } = productionRobots.rules as { disallow: string[] };
    const blocked = (path: string) =>
      disallow.some((rule) =>
        rule.endsWith('$') ? path === rule.slice(0, -1) : path.startsWith(rule),
      );
    // Google makes few visits, so signed-in screens linked from every page must not use them up.
    for (const path of [
      '/app',
      '/app/keys',
      '/app/providers',
      '/billing',
      '/feedback',
      '/playground?model=bytedance%2Fseedance-2.5',
      '/playground/selection',
      '/playground/selection/bytedance/seedance-2.5/text-to-video',
    ])
      expect(blocked(path), `robots.txt must block ${path}`).toBe(true);
    // Keep bare /playground open for link unfurlers while blocking parameterized selection noise.
    expect(blocked('/playground'), 'robots.txt must not block bare /playground').toBe(false);
    // Every page we ask search engines to index has to stay open, whatever gets added later.
    for (const path of [...sitemapPaths(), '/apple-icon.png', '/v1/models', '/v1/pricing'])
      expect(blocked(path), `robots.txt must not block ${path}`).toBe(false);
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

describe('search engine discovery', () => {
  it('dates a sitemap page only when that page has a date of its own', () => {
    const entries = new Map(sitemapEntries().map((entry) => [entry.path, entry.lastModified]));
    // These took the newest date found anywhere in the docs, so they looked changed every day.
    for (const path of [
      '/about',
      '/contact',
      '/docs',
      '/docs/api',
      '/skills',
      '/skills/reverse-video',
    ]) {
      expect(entries.has(path), path).toBe(true);
      expect(entries.get(path), path).toBeUndefined();
    }
    expect(entries.get('/docs/mcp')).toBe(getDocBySlug('mcp')!.frontmatter.reviewedAt);
    // Changed by a new instruction or a new live test, whichever came last.
    expect(entries.get('/docs/clients')).toBe(
      [AGENT_REVIEW_DATE, AGENT_EVIDENCE_DATE].sort().at(-1),
    );
    expect(entries.get('/models')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // An example is dated by its own publication, not by its model's last price check.
    const examples = getCuratedExamplesSync();
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples)
      expect(entries.get(`/examples/${exampleSlug(example)}`), example.id).toBe(
        example.publishedAt,
      );
    expect(entries.get('/examples')).toBe(
      examples
        .flatMap((example) => example.publishedAt ?? [])
        .toSorted()
        .at(-1),
    );
  });

  it('links every assistant setup guide from the home page', () => {
    const overview = renderToStaticMarkup(createElement(HomeOverview));
    for (const client of agentClients)
      expect(overview).toContain(
        `<a href="/docs/clients/${client.slug}">${client.name.replaceAll('&', '&amp;')}</a>`,
      );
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
      'https://opengen.dev/providers',
      'https://opengen.dev/docs',
    ]);
    const techArticleGraph = buildDocPageJsonLd({
      schemaType: 'TechArticle',
      title: 'Quickstart | OpenGen',
      h1: 'Quickstart',
      description: 'Start calling image, video, and audio models.',
      path: '/docs/quickstart',
      reviewedAt: '2026-12-10',
      breadcrumbs: [
        { name: 'OpenGen', path: '/' },
        { name: 'Docs', path: '/docs' },
        { name: 'Quickstart', path: '/docs/quickstart' },
      ],
    })['@graph'] as Record<string, unknown>[];
    const techArticle = techArticleGraph.find((node) => node['@type'] === 'TechArticle')!;
    expect(techArticle.mainEntityOfPage).toEqual({
      '@type': 'WebPage',
      '@id': 'https://opengen.dev/docs/quickstart',
    });
    expect(techArticle.image).toBe('https://opengen.dev/opengraph-image.png');
    expect(techArticle.author).toEqual({ '@id': 'https://opengen.dev/#organization' });

    const siteGraph = siteStructuredData()['@graph'] as Record<string, unknown>[];
    expect(siteGraph.some((node) => node['@type'] === 'SoftwareApplication')).toBe(false);
    const website = siteGraph.find((node) => node['@type'] === 'WebSite')!;
    expect(String(website.keywords)).toContain('AI media generation API');
    const webApi = siteGraph.find((node) => node['@type'] === 'WebAPI')!;
    expect(webApi).toMatchObject({
      '@type': 'WebAPI',
      '@id': 'https://opengen.dev/#software',
      name: 'OpenGen',
      url: 'https://opengen.dev/',
      documentation: 'https://opengen.dev/docs',
      provider: { '@id': 'https://opengen.dev/#organization' },
      serviceType: 'AI media generation API and MCP gateway',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      },
    });
    if (webEdition.features.hostedLegal) {
      expect(webApi.termsOfService).toBe('https://opengen.dev/terms');
    } else {
      expect(webApi.termsOfService).toBeUndefined();
    }
    for (const disallowedProp of [
      'operatingSystem',
      'applicationCategory',
      'keywords',
      'license',
      'publisher',
    ]) {
      expect(webApi).not.toHaveProperty(disallowedProp);
    }
    expect(JSON.stringify(webApi)).not.toMatch(/aggregateRating|ratingValue|"review"/);

    for (const docPage of DOC_PAGES.filter((page) => page.frontmatter.schemaType === 'HowTo')) {
      const steps = extractHowToStepsFromBlocks(
        docPage.blocks,
        docPage.frontmatter.path,
        'https://opengen.dev',
      );
      expect(steps.length, `${docPage.frontmatter.path} HowTo steps`).toBeGreaterThan(0);
      const howToGraph = buildDocPageJsonLd({
        schemaType: 'HowTo',
        title: docPage.frontmatter.title,
        h1: docPage.frontmatter.h1,
        description: docPage.frontmatter.description,
        path: docPage.frontmatter.path,
        reviewedAt: docPage.frontmatter.reviewedAt,
        breadcrumbs: [
          { name: 'OpenGen', path: '/' },
          { name: 'Docs', path: '/docs' },
          { name: docPage.frontmatter.h1, path: docPage.frontmatter.path },
        ],
        steps,
      })['@graph'] as Record<string, unknown>[];
      const howToNode = howToGraph.find((node) => node['@type'] === 'HowTo') as {
        step: Array<{ '@type': string; name: string; text?: string }>;
      };
      expect(howToNode.step.length).toBeGreaterThan(0);
      for (const step of howToNode.step) {
        expect(step['@type']).toBe('HowToStep');
        expect(
          step.text?.trim().length,
          `${docPage.frontmatter.path} step "${step.name}"`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it('advertises termsOfService on site WebAPI JSON-LD when hostedLegal is enabled', async () => {
    vi.resetModules();
    try {
      vi.doMock('@opengen/web-edition', () => ({
        webEdition: {
          ...webEdition,
          edition: 'ee',
          features: { ...webEdition.features, hostedLegal: true },
        },
      }));
      const hostedSeo = await import('../apps/web/app/seo');
      const hostedGraph = hostedSeo.siteStructuredData()['@graph'] as Record<string, unknown>[];
      expect(hostedGraph.some((node) => node['@type'] === 'SoftwareApplication')).toBe(false);
      const hostedWebApi = hostedGraph.find((node) => node['@type'] === 'WebAPI')!;
      expect(hostedWebApi.termsOfService).toBe('https://opengen.dev/terms');
      expect(hostedWebApi.documentation).toBe('https://opengen.dev/docs');
      expect(hostedWebApi.provider).toEqual({ '@id': 'https://opengen.dev/#organization' });
    } finally {
      vi.doUnmock('@opengen/web-edition');
      vi.resetModules();
    }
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
    expect(list.numberOfItems).toBe(listedModels().length);
    expect(list.itemListElement.map((item) => item.name)).toEqual(
      listedModels().map((model) => model.name),
    );
    expect(new Set(list.itemListElement.map((item) => item.url)).size).toBe(listedModels().length);
    expect(list.itemListElement.find((item) => item.name === 'MiniMax H3 Max')?.url).toBe(
      'https://opengen.dev/minimax/h3#variant-minimax-h3-max',
    );
    expect(list.itemListElement.every((item) => !item.url.includes('?'))).toBe(true);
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
    expect(graph.some((item) => item['@type'] === 'SoftwareApplication')).toBe(false);
    const variants = graph.filter(
      (item) =>
        item['@type'] === 'CreativeWork' && item.additionalType === 'https://schema.org/WebAPI',
    );
    expect(variants).toHaveLength(6);
    expect(
      variants.every((item) => typeof item.genre === 'string' && !('applicationCategory' in item)),
    ).toBe(true);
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

    // Avoid emitting broken 401/405 internal anchors for non-browsable MCP/private REST endpoints in docs HTML.
    for (const nonBrowsable of [
      '/mcp',
      '/mcp/readonly',
      '/v1/keys',
      '/v1/assets',
      '/v1/analytics',
      '/v1/generations',
      '/v1/balance',
    ]) {
      expect(pages.isNonBrowsableEndpointHref(nonBrowsable), nonBrowsable).toBe(true);
    }
    for (const browsable of [
      '/docs/mcp',
      '/v1/models',
      '/v1/routes',
      '/v1/pricing',
      '/.well-known/oauth-protected-resource/mcp',
    ]) {
      expect(pages.isNonBrowsableEndpointHref(browsable), browsable).toBe(false);
    }
    const docsHtml = renderToStaticMarkup(
      createElement(
        'div',
        null,
        pages.renderInlineMarkdown(
          'Use [`/mcp`]({{ORIGIN}}/mcp), [`/mcp/readonly`]({{ORIGIN}}/mcp/readonly), [`POST /v1/keys`]({{ORIGIN}}/v1/keys), [`GET /v1/assets`]({{ORIGIN}}/v1/assets), [`GET /v1/analytics`]({{ORIGIN}}/v1/analytics), [`GET /v1/models`]({{ORIGIN}}/v1/models), [MCP docs](/docs/mcp), and [Glama](https://glama.ai/mcp/connectors/dev.opengen/opengen).',
          'https://opengen.dev',
        ),
      ),
    );
    expect(docsHtml).toContain('<code>/mcp</code>');
    expect(docsHtml).toContain('<code>POST /v1/keys</code>');
    expect(docsHtml).not.toContain('href="/mcp"');
    expect(docsHtml).not.toContain('href="/mcp/readonly"');
    expect(docsHtml).not.toContain('href="/v1/keys"');
    expect(docsHtml).not.toContain('href="/v1/assets"');
    expect(docsHtml).not.toContain('href="/v1/analytics"');
    expect(docsHtml).toContain('href="/v1/models"');
    expect(docsHtml).toContain('href="/docs/mcp"');
    expect(docsHtml).toContain('href="https://glama.ai/mcp/connectors/dev.opengen/opengen"');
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

  it('tells only self-hosted visitors that generation needs an installed gateway', () => {
    const answer = () =>
      renderToStaticMarkup(createElement(HomeOverview)).match(
        /Can I generate through every listed provider\?<\/h3><p>(.*?)<\/p>/,
      )![1]!;
    expect(answer()).toContain('installed gateway');

    const edition = webEdition as { features: typeof webEdition.features };
    const { features } = edition;
    try {
      edition.features = { ...features, billing: true };
      expect(answer()).not.toMatch(/gateway/i);
      expect(answer()).toContain('prepaid credit or your own provider key');
    } finally {
      edition.features = features;
    }
  });

  it('renders factual overview answers and direct series links without client JavaScript', async () => {
    const overview = renderToStaticMarkup(createElement(HomeOverview));
    expect(overview).toContain('What is OpenGen?');
    expect(overview).toContain('image, video, audio, 3D, and interactive world generation APIs');
    expect(overview).toContain('href="/minimax/h3"');
    expect(overview).toContain('documented provider routes');

    const seriesElement = await pages.ModelSeriesPage({
      params: Promise.resolve({ provider: 'openai', series: 'gpt-image-2.6' }),
    });
    const seriesHtml = renderToStaticMarkup(seriesElement);
    expect(seriesHtml).toContain('More models from OpenAI');
    expect(seriesHtml).toContain('href="/openai/gpt-image-2.5"');
    expect(seriesHtml).toContain('Compare other image models');
    expect(seriesHtml).toMatch(
      /href="\/playground\?[^"]+"[^>]*rel="nofollow"|rel="nofollow"[^>]*href="\/playground\?/,
    );
    expect(seriesHtml).toMatch(
      /href="\/v1\/models\/schema\?[^"]+"[^>]*rel="nofollow"|rel="nofollow"[^>]*href="\/v1\/models\/schema\?/,
    );

    // 3D series page renders proper "3D" casing and .glb / multi-view capabilities.
    const tripoHtml = renderToStaticMarkup(
      await pages.ModelSeriesPage({
        params: Promise.resolve({ provider: 'tripo', series: 'tripo-h3.5' }),
      }),
    );
    expect(tripoHtml).toContain('Compare other 3D models');
    expect(tripoHtml).not.toContain('Compare other 3d models');
    expect(tripoHtml).toContain('.glb (glTF Binary)');

    // World series page renders Max duration in QuickEstimate, session capabilities, and research-only badge where applicable.
    const genieHtml = renderToStaticMarkup(
      await pages.ModelSeriesPage({
        params: Promise.resolve({ provider: 'google', series: 'genie-4' }),
      }),
    );
    expect(genieHtml).toContain('aria-label="Max duration"');
    expect(genieHtml).toContain('Session duration');
    expect(genieHtml).toContain('24 fps');
    expect(genieHtml).toContain('Interactive controls');
    expect(genieHtml).not.toContain('research-only-license-badge');

    const lingbotHtml = renderToStaticMarkup(
      await pages.ModelSeriesPage({
        params: Promise.resolve({ provider: 'robbyant', series: 'lingbot-world-2' }),
      }),
    );
    expect(lingbotHtml).toContain('data-testid="research-only-license-badge"');
    expect(lingbotHtml).toContain('Research-only');
  });

  it('answers "How much does X cost?" with the starting price in HTML, Markdown and structured data', async () => {
    for (const series of listedSeries()) {
      const summary = buildSeriesPricingSummary(series);
      const [answer, ...comparison] = summary.proseSentences;
      // Code to video has no price per second. Its answer gives the price of a usual video.
      const price = summary.lowest?.unitPriceLabel ?? 'a 5-second video in 1080p';
      expect(answer, series.id).toContain(price);

      const html = renderToStaticMarkup(
        await pages.ModelSeriesPage({
          params: Promise.resolve({
            provider: series.id.split('/')[0]!,
            series: series.id.split('/')[1]!,
          }),
        }),
      );
      const text = (value: string) =>
        renderToStaticMarkup(createElement('i', null, value)).slice(3, -4);
      expect(html, series.id).toContain(
        `<h3>How much does ${text(series.name)} cost?</h3><p data-testid="series-about-price">${text(answer!)}</p>`,
      );
      // The comparison follows under its own question and does not repeat the price.
      expect(html, series.id).toContain(
        `<p data-testid="series-about-pricing-summary">${text(comparison.join(' '))}</p>`,
      );
      expect(html.split(text(answer!))).toHaveLength(2);

      const markdown = renderSeriesMarkdown(series, 'https://opengen.dev');
      expect(markdown, series.id).toContain(`## How much does ${series.name} cost?\n\n${answer}\n`);
      expect(markdown.split(answer!)).toHaveLength(2);

      const structured = JSON.stringify(seriesStructuredData(series));
      if (summary.lowest)
        expect(structured, series.id).toContain(`pricing from ${summary.lowest.compactUnitPrice}`);
      else {
        // Tokens and GPU time: a usual video says more than a price per unit. No customer key fits.
        expect(structured, series.id).toMatch(/about \$0\.\d\d.*for 5 seconds/);
        const usual = `About ${summary.usualVideoPrice} for 5 seconds in 1080p`;
        expect(html.split(usual), series.id).toHaveLength(3);
        expect(html, series.id).not.toContain('See provider pricing');
        expect(String(seriesMetadata(series).description), series.id).not.toContain('BYOK');
      }
    }
  }, 60_000);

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
  it('lists canonical public paths once and excludes operational URLs', async () => {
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
    expect(sitemapDynamic).toBe('force-dynamic');
    expect((await sitemap()).every((item) => item.url.startsWith('https://opengen.dev/'))).toBe(
      true,
    );
    expect(paths).not.toContain('/playground');
  });

  it('serves a public AI-readable index with canonical sources and no credentials', async () => {
    expect(llmsDynamic).toBe('force-dynamic');
    const response = llms();
    const text = await response.text();
    expect(text).toContain('# OpenGen');
    expect(text).toContain('https://opengen.dev/index.md');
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
    expect(text).toContain('[Atom feed](https://opengen.dev/feed.xml)');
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
    expect(precomputed.entries).toHaveLength(listedModels().length);
    expect(JSON.stringify(precomputed).length).toBeLessThan(JSON.stringify(catalog).length * 0.35);

    const ttsSeries = getSeries('elevenlabs/flash-v2.5');
    if (ttsSeries) {
      expect(seriesMetadata(ttsSeries).description).toContain('via ElevenLabs.');
      expect(seriesMetadata(ttsSeries).description).not.toContain('across ');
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

  it('renders optional edition-supplied llms.txt sections and series editorial guides cleanly', async () => {
    const mutableEdition = webEdition as unknown as {
      extraLlmsSections?: unknown;
      getSeriesEditorialGuides?: unknown;
    };
    const origSections = mutableEdition.extraLlmsSections;
    const origGuide = mutableEdition.getSeriesEditorialGuides;
    try {
      expect(origSections).toEqual([]);
      expect(webEdition.getSeriesEditorialGuides?.('bytedance/seedance-2.5')).toEqual([]);

      mutableEdition.extraLlmsSections = [
        {
          title: 'Edition comparison guides',
          links: [
            {
              label: 'All comparison guides',
              href: '/guides/',
              description: 'Provider pricing breakdowns',
            },
          ],
        },
      ];
      mutableEdition.getSeriesEditorialGuides = (seriesId: string) =>
        seriesId === 'bytedance/seedance-2.5'
          ? [
              { label: 'Seedance 2.5 pricing comparison', href: '/guides/seedance-2-5' },
              { label: 'Seedance 2.5 Flash pricing', href: '/guides/seedance-2-5-flash' },
            ]
          : [];

      const llmsText = await llms().text();
      expect(llmsText).toContain('## Edition comparison guides');
      expect(llmsText).toContain(
        '- [All comparison guides](https://opengen.dev/guides/) — Provider pricing breakdowns',
      );

      const seedance = getSeries('bytedance/seedance-2.5')!;
      const seriesMd = renderSeriesMarkdown(seedance, 'https://opengen.dev');
      expect(seriesMd).toContain(
        '- **Pricing Comparison Guides:** [Seedance 2.5 pricing comparison](https://opengen.dev/guides/seedance-2-5), [Seedance 2.5 Flash pricing](https://opengen.dev/guides/seedance-2-5-flash)',
      );
    } finally {
      mutableEdition.extraLlmsSections = origSections;
      mutableEdition.getSeriesEditorialGuides = origGuide;
    }
  });

  it('serves a valid RFC 4287 Atom 1.0 feed at /feed.xml and advertises it from root layout metadata', async () => {
    expect(feedDynamic).toBe('force-dynamic');
    expect(
      new URL(String(pages.layoutMetadata.alternates?.types?.['application/atom+xml'])).pathname,
    ).toBe('/feed.xml');

    const response = await feedGet();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/atom+xml; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(response.headers.get('cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(response.headers.get('vercel-cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );

    const xml = await response.text();
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n')).toBe(true);
    expect(xml).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(xml).toContain('<id>https://opengen.dev/feed.xml</id>');
    expect(xml).toContain(
      '<link rel="self" type="application/atom+xml" href="https://opengen.dev/feed.xml"/>',
    );
    expect(xml).toContain('<link rel="alternate" type="text/html" href="https://opengen.dev/"/>');
    expect(xml).toContain('<author>\n    <name>OpenGen</name>');

    const entryMatches = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
    expect(entryMatches).toHaveLength(
      modelSeries.length + previewModelSeries.length + getCuratedExamplesSync().length,
    );

    const parsedEntries = entryMatches.map((match) => {
      const block = match[1]!;
      return {
        id: /<id>([^<]+)<\/id>/.exec(block)?.[1] ?? '',
        title: /<title>([^<]+)<\/title>/.exec(block)?.[1] ?? '',
        href: /<link rel="alternate" type="text\/html" href="([^"]+)"\/>/.exec(block)?.[1] ?? '',
        updated: /<updated>([^<]+)<\/updated>/.exec(block)?.[1] ?? '',
        summary: /<summary>([^<]+)<\/summary>/.exec(block)?.[1] ?? '',
        categories: [...block.matchAll(/<category term="([^"]+)"\/>/g)].map((m) => m[1]!),
      };
    });

    // Entries are sorted descending by RFC 3339 updated timestamp with deterministic id tie-breaking.
    const rfc3339Re = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
    for (let i = 0; i < parsedEntries.length; i += 1) {
      const entry = parsedEntries[i]!;
      expect(entry.id).toMatch(/^https:\/\/opengen\.dev\//);
      expect(entry.href).toBe(entry.id);
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.summary.length).toBeGreaterThan(0);
      expect(entry.updated).toMatch(rfc3339Re);
      expect(
        entry.categories.some((cat) => ['video', 'image', 'audio', '3d', 'world'].includes(cat)),
      ).toBe(true);
      if (i > 0) {
        const prev = parsedEntries[i - 1]!;
        expect(prev.updated >= entry.updated).toBe(true);
      }
    }
    // Many prices were last checked on the same day, so the first of them by address leads.
    expect(parsedEntries[0]!.id).toBe('https://opengen.dev/alibaba/happy-horse-1.1');

    // Escapes XML entities, strips invalid XML 1.0 control chars, and merges extra feed items cleanly.
    expect(escapeXml(`A & B <tag> "q" 'a'\u0000`)).toBe(
      'A &amp; B &lt;tag&gt; &quot;q&quot; &apos;a&apos;',
    );
    expect(toRfc3339Timestamp('2026-12-19')).toBe('2026-12-19T00:00:00Z');
    const customXml = renderAtomFeedXml(
      buildFeedEntries([
        {
          id: 'examples/alpha-demo',
          path: '/examples/alpha-demo',
          title: 'Cinema & Rain <4K> "Test"',
          summary: "Curated prompt's <example> & settings",
          updated: '2026-12-25',
          categories: ['video', 'example'],
        },
      ]),
    );
    expect(customXml).toContain('<updated>2026-12-25T00:00:00Z</updated>');
    expect(customXml).toContain('<title>Cinema &amp; Rain &lt;4K&gt; &quot;Test&quot;</title>');
    expect(customXml).toContain(
      '<summary>Curated prompt&apos;s &lt;example&gt; &amp; settings</summary>',
    );
    expect(customXml).toContain('<category term="example"/>');

    // Preview series are included cleanly when present.
    const syntheticPreviewEntries = buildModelFeedEntries({
      series: [],
      previews: [
        {
          id: 'kling/kling-future',
          providerId: 'kling',
          companyId: 'kling',
          name: 'Kling Future',
          tagline: 'Upcoming preview video model.',
          description: 'Upcoming preview video model showcase.',
          modality: 'video',
          availabilityNote: 'Preview only.',
          source: { url: 'https://kling.ai/', checkedAt: '2026-12-22' },
          featuredCaseSlug: 'demo',
          relatedSeriesIds: ['kling/kling-4.5'],
          categories: [{ id: 'all', label: 'All' }],
          showcase: [],
        },
      ],
    });
    expect(syntheticPreviewEntries).toEqual([
      expect.objectContaining({
        id: 'kling/kling-future',
        path: '/kling/kling-future',
        updated: '2026-12-22T00:00:00Z',
        categories: ['video', 'preview'],
      }),
    ]);
  });

  it('keeps a newer model on the homepage when only an older model had its prices checked', () => {
    const [older, newer] = ['alibaba/happy-wan', 'bytedance/seedance-2.6'].map((id) =>
      modelSeries.find((series) => series.id === id)!,
    );
    const pick = selectHomepageFeaturedSeries([older!, newer!], {
      count: 1,
      getMetadata: (series) => ({
        modality: 'video',
        reviewDate: series === older ? '2026-12-28' : '2026-12-22',
        latestModelDate: series === older ? '2026-12-01' : '2026-12-18',
        providerCount: 1,
        routeCount: 1,
      }),
    });
    expect(pick).toEqual([newer]);
  });

  it('dynamically selects newest featured homepage series across all 5 modalities and derives provider chips', async () => {
    const featured = selectHomepageFeaturedSeries(modelSeries);
    expect(featured).toHaveLength(6);
    expect(new Set(featured.map((item) => item.id)).size).toBe(6);

    const modalities = featured.map((item) => getModel(item.modelIds[0]!)?.modality);
    expect(modalities.filter((m) => m === 'video')).toHaveLength(2);
    expect(modalities.filter((m) => m === 'image')).toHaveLength(1);
    expect(modalities.filter((m) => m === 'audio')).toHaveLength(1);
    expect(modalities.filter((m) => m === '3d')).toHaveLength(1);
    expect(modalities.filter((m) => m === 'world')).toHaveLength(1);
    // The cards compare prices per unit. Code to video has none, however new its models are.
    expect(featured[0]!.id).toBe('bytedance/seedance-2.6');
    expect(featured[1]!.id).toBe('google/nano-banana-3');
    expect(featured[2]!.id).toBe('elevenlabs/eleven-v4');

    // Every model provider has an existing SVG asset wired in brand-icons.
    for (const provider of modelProviders) {
      const iconPath = pages.providerIconSrc(provider.id);
      expect(iconPath, `Missing provider icon for ${provider.id}`).not.toBeNull();
      expect(
        existsSync(
          resolve(import.meta.dirname, '../apps/web/public', iconPath!.replace(/^\//, '')),
        ),
        `Missing icon file ${iconPath}`,
      ).toBe(true);
    }

    // Fallback provider monogram renders as an aligned square badge.
    const fallbackBadgeHtml = renderToStaticMarkup(
      createElement(pages.ProviderIcon, { providerId: 'future-provider', size: 20 }),
    );
    expect(fallbackBadgeHtml).toContain('display:inline-grid');
    expect(fallbackBadgeHtml).toContain('place-items:center');
    expect(fallbackBadgeHtml).toContain('border-radius:4px');
    expect(fallbackBadgeHtml).toContain('background:var(--raised)');
    expect(fallbackBadgeHtml).toContain('>FU</span>');

    // HomePriceComparison treats World sessions like Video for mobile per-second columns.
    const { comparisonDirectory } = await import('../apps/web/app/home-price-data');
    const worldDirectory = comparisonDirectory().filter((item) => item.modality === 'world');
    expect(worldDirectory.length).toBeGreaterThan(0);
    const worldCompareHtml = renderToStaticMarkup(
      createElement(pages.HomePriceComparison, { directory: worldDirectory }),
    );
    expect(worldCompareHtml).toContain('data-unit-rate="true"');
    expect(worldCompareHtml).toContain('data-video="true"');
    expect(worldCompareHtml).toContain('/s</span>');

    // PrivateActivity exposes Generations and World sessions view tabs.
    const activityHtml = renderToStaticMarkup(
      createElement(pages.PrivateActivity, {
        workspaceId: 'ws-test',
        recoveryScope: 'scope-test',
        permissions: ['read', 'generate'],
      }),
    );
    expect(activityHtml).toContain('aria-label="Activity view"');
    expect(activityHtml).toContain('>Generations</button>');
    expect(activityHtml).toContain('>World sessions</button>');

    // Deterministic output on repeated calls and automatic promotion of newer catalog launches.
    expect(selectHomepageFeaturedSeries(modelSeries).map((s) => s.id)).toEqual(
      featured.map((s) => s.id),
    );
    const latest = selectLatestModelSeries(modelSeries, { limit: 3 });
    expect(latest).toHaveLength(3);
    // Atlas Cloud's prices share a date, so the newest of its models leads.
    expect(latest[0]!.id).toBe('elevenlabs/eleven-v4');

    const syntheticNewSeries = {
      id: 'acme/future-image-5',
      providerId: 'acme',
      companyId: 'acme',
      name: 'Future Image 5',
      description: 'Synthetic newest image series for dynamic homepage discovery verification.',
      modelIds: ['acme/future-image-5'],
    };
    const withSynthetic = selectHomepageFeaturedSeries([...modelSeries, syntheticNewSeries], {
      count: 3,
      getMetadata: (series) =>
        series.id === syntheticNewSeries.id
          ? {
              modality: 'image',
              reviewDate: '2026-12-31',
              latestModelDate: '2026-12-31',
              providerCount: 2,
              routeCount: 2,
            }
          : {
              modality: getModel(series.modelIds[0]!)!.modality,
              reviewDate: '2026-12-17',
              latestModelDate: '2026-12-10',
              providerCount: 1,
              routeCount: 1,
            },
    });
    expect(withSynthetic.map((s) => s.id)).toContain(syntheticNewSeries.id);

    // Provider chips are derived dynamically from catalog + modelProviders.
    const chips = buildHomepageProviderChips();
    expect(chips.official.map((chip) => chip.href)).toEqual(
      expect.arrayContaining([
        '/bytedance',
        '/google',
        '/openai',
        '/bfl',
        '/alibaba',
        '/minimax',
        '/kling',
        '/xai',
        '/elevenlabs',
        '/meta',
      ]),
    );
    expect(chips.aggregators.map((chip) => chip.name)).toEqual(
      expect.arrayContaining(['fal', 'Replicate', 'Runway', 'Pika', 'Atlas Cloud']),
    );
    expect(chips.aggregators.every((chip) => chip.href === '/models')).toBe(true);

    // Newly onboarded official provider automatically appears with its own crawl link.
    const sampleRoute = catalog.routes[0]!;
    const sampleModel = catalog.models[0]!;
    const sampleDeployment = catalog.deployments[0]!;
    const expandedChips = buildHomepageProviderChips({
      catalogData: {
        providers: [
          ...catalog.providers,
          { id: 'acme', name: 'Acme Labs', website: 'https://acme.example/' },
        ],
        deployments: [
          ...catalog.deployments,
          { ...sampleDeployment, id: 'acme-us', providerId: 'acme' },
        ],
        models: [
          ...catalog.models,
          {
            ...sampleModel,
            id: 'acme/future-image-5',
            name: 'Future Image 5',
            authorProviderIds: ['acme'],
          },
        ],
        routes: [
          ...catalog.routes,
          {
            ...sampleRoute,
            id: 'acme-us/future-image-5',
            modelId: 'acme/future-image-5',
            deploymentId: 'acme-us',
            status: 'documented',
          },
        ],
      },
      providers: [
        ...modelProviders,
        {
          id: 'acme',
          name: 'Acme Labs',
          website: 'https://acme.example/',
          description: 'Synthetic provider.',
        },
      ],
      seriesList: [...modelSeries, syntheticNewSeries],
    });
    expect(expandedChips.official).toContainEqual({
      id: 'acme',
      name: 'Acme Labs',
      href: '/acme',
    });
  });

  it('keeps README.md and apps/cli/README.md model backlinks synced and rejects stale blocks', async () => {
    const execFileAsync = promisify(execFile);
    const { stdout } = await execFileAsync(
      process.execPath,
      [resolve(process.cwd(), 'scripts/build-readme-catalog.mjs'), '--check'],
      { cwd: process.cwd() },
    );
    expect(stdout).toContain(`(${modelSeries.length} live series`);

    const rootReadme = await readFile(resolve(process.cwd(), 'README.md'), 'utf8');
    const cliReadme = await readFile(resolve(process.cwd(), 'apps/cli/README.md'), 'utf8');
    for (const content of [rootReadme, cliReadme]) {
      expect(content).toContain('<!-- BEGIN:SUPPORTED_MODELS -->');
      expect(content).toContain('<!-- END:SUPPORTED_MODELS -->');
      expect(content).toContain('**Video (');
      expect(content).toContain('**Image (');
      expect(content).toContain('**Audio & Speech (');
      for (const series of modelSeries) {
        expect(content).toContain(`[${series.name}](https://opengen.dev/${series.id})`);
      }
    }

    // Verify stale detection & auto-repair via the real syncReadmeCatalog() against a temp directory.
    const { syncReadmeCatalog, replaceSupportedModelsBlock, renderSupportedModelsMarkdown } =
      await import('../scripts/build-readme-catalog.mjs');
    const tempDir = await mkdtemp(join(tmpdir(), 'opengen-readme-sync-'));
    try {
      const tempRootReadme = join(tempDir, 'README.md');
      const tempCliReadme = join(tempDir, 'apps/cli/README.md');
      await mkdir(join(tempDir, 'apps/cli'), { recursive: true });
      await writeFile(
        tempRootReadme,
        '# Test\n\n<!-- BEGIN:SUPPORTED_MODELS -->\n- stale\n<!-- END:SUPPORTED_MODELS -->\n',
      );
      await writeFile(
        tempCliReadme,
        '# CLI\n\n<!-- BEGIN:SUPPORTED_MODELS -->\n- stale\n<!-- END:SUPPORTED_MODELS -->\n',
      );

      await expect(
        syncReadmeCatalog({
          rootDir: process.cwd(),
          check: true,
          targets: [tempRootReadme, tempCliReadme],
        }),
      ).rejects.toThrow(/Supported model links are stale/);

      const synced = await syncReadmeCatalog({
        rootDir: process.cwd(),
        check: false,
        targets: [tempRootReadme, tempCliReadme],
      });
      expect(synced.updated).toEqual([tempRootReadme, tempCliReadme]);
      expect(await readFile(tempRootReadme, 'utf8')).toContain(
        'https://opengen.dev/bytedance/seedance-2.6',
      );
      expect(await readFile(tempRootReadme, 'utf8')).not.toContain('- stale');

      await expect(
        syncReadmeCatalog({
          rootDir: process.cwd(),
          check: true,
          targets: [tempRootReadme, tempCliReadme],
        }),
      ).resolves.toMatchObject({ seriesCount: modelSeries.length, updated: [] });

      const rendered = renderSupportedModelsMarkdown(modelSeries, catalog.models);
      expect(() => replaceSupportedModelsBlock('# No markers\n', rendered, 'README.md')).toThrow(
        /missing <!-- BEGIN:SUPPORTED_MODELS -->/,
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('enforces unique >= 80-char descriptions for every ModelSeries in validateCatalog()', () => {
    expect(validateCatalog()).toEqual([]);
    expect(MIN_SERIES_DESCRIPTION_LENGTH).toBe(80);

    for (const series of modelSeries) {
      expect(
        series.description.trim().length,
        `${series.id} description length >= 80`,
      ).toBeGreaterThanOrEqual(80);
    }

    const gpt26 = getSeries('openai/gpt-image-2.6')!.description;
    const gpt25 = getSeries('openai/gpt-image-2.5')!.description;
    const gpt2 = getSeries('openai/gpt-image-2')!.description;
    expect(new Set([gpt26, gpt25, gpt2]).size).toBe(3);
    expect(gpt26).toContain('complexity');
    expect(gpt25).toContain('low through max');
    expect(gpt2).toContain('low–high');

    const tooShort = validateSeriesDescriptions([
      { id: 'test/short', description: 'Too short description.' },
    ]);
    expect(tooShort).toHaveLength(1);
    expect(tooShort[0]).toContain('too short');

    const validText =
      'A sufficiently detailed factual model series description exceeding eighty characters in length.';
    const duplicated = validateSeriesDescriptions([
      { id: 'test/first', description: validText },
      { id: 'test/second', description: `  ${validText.toUpperCase()}  ` },
    ]);
    expect(duplicated).toHaveLength(1);
    expect(duplicated[0]).toContain('duplicates description of test/first');
  });
});
