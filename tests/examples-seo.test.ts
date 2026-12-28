import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Metadata } from 'next';
import { NextRequest } from 'next/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  getModelProvider,
  getSeries,
  modelSeries,
  previewModelSeries,
} from '@media-router/catalog';
import { DOC_PAGES } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import {
  curatedExamplesForSeries,
  exampleSlug,
  findCuratedExampleBySlug,
  findCuratedExampleBySlugAsync,
  getCuratedExamples,
  getCuratedExamplesSync,
  getEditionGalleryExamples,
  parseExampleSettings,
  starterMedia,
  type GalleryExample,
} from '../apps/web/app/example-library';
import {
  renderExampleDetailMarkdown,
  renderExamplesHubMarkdown,
  renderSeriesMarkdown,
} from '../apps/web/app/agentic-markdown';
import { buildDocPageJsonLd } from '../apps/web/app/docs/docs-jsonld';
import {
  EXAMPLES_HUB_TITLE,
  HomeOverview,
  exampleDetailStructuredData,
  exampleMediaStructuredData,
  exampleMetadata,
  examplesHubMetadata,
  examplesHubStructuredData,
  normalizeIsoUploadDate,
  previewSeriesStructuredData,
  resolveExampleUploadDate,
  seriesReviewDate,
  seriesStructuredData,
  sitemapPaths,
  skillDetailStructuredData,
  skillsHubStructuredData,
} from '../apps/web/app/seo';
import {
  SKILLS_HUB_FAQS,
  SKILLS_HUB_SEO,
  listPublishedMcpSkills,
} from '../apps/web/app/skills/skill-catalog-ui';
import sitemap from '../apps/web/app/sitemap';
import { buildExampleFeedEntries } from '../apps/web/app/feed';
import { GET as feedGet, dynamic as feedDynamic } from '../apps/web/app/feed.xml/route';
import { GET as llmsGet } from '../apps/web/app/llms.txt/route';
import { GET as playgroundGalleryGet } from '../apps/web/app/playground/gallery/[operation]/route';
import { proxy } from '../apps/web/proxy';
import nextConfig from '../apps/web/next.config';

const NOT_FOUND_ERROR = 'NEXT_NOT_FOUND_SENTINEL';

type ExamplesUiBundle = {
  SeriesExamples: typeof import('../apps/web/app/series-examples').SeriesExamples;
  ExamplesPage: typeof import('../apps/web/app/examples/page').default;
  examplesDynamic: string;
  generateExamplesMetadata: () => Metadata;
  ExamplesHub: typeof import('../apps/web/app/examples/examples-hub').ExamplesHub;
  ExampleDetailPage: typeof import('../apps/web/app/examples/[slug]/page').default;
  exampleDetailDynamic: string;
  generateExampleDetailMetadata: (props: {
    params: Promise<{ slug: string }>;
  }) => Promise<Metadata>;
  ModelSeriesPage: typeof import('../apps/web/app/[provider]/[series]/page').default;
  PlaygroundScreen: typeof import('../apps/web/app/playground/screen').PlaygroundScreen;
  SiteHeader: ComponentType<{ active?: string }>;
  Footer: ComponentType;
};

let ui: ExamplesUiBundle;

beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `
        export { SeriesExamples } from './apps/web/app/series-examples';
        export {
          default as ExamplesPage,
          dynamic as examplesDynamic,
          generateMetadata as generateExamplesMetadata,
        } from './apps/web/app/examples/page';
        export { ExamplesHub } from './apps/web/app/examples/examples-hub';
        export {
          default as ExampleDetailPage,
          dynamic as exampleDetailDynamic,
          generateMetadata as generateExampleDetailMetadata,
        } from './apps/web/app/examples/[slug]/page';
        export { default as ModelSeriesPage } from './apps/web/app/[provider]/[series]/page';
        export { PlaygroundScreen } from './apps/web/app/playground/screen';
        export { SiteHeader, Footer } from './apps/web/app/ui';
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
        name: 'test-runtime-mocks',
        setup(builder) {
          builder.onResolve({ filter: /^@opengen\/web-edition$/ }, () => ({
            path: '@opengen/web-edition',
            external: true,
          }));
          builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: 'next-navigation-stub',
            namespace: 'stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export function notFound() { throw new Error(${JSON.stringify(NOT_FOUND_ERROR)}); }
              export function redirect(url) { throw new Error('REDIRECT:' + url); }
              export function permanentRedirect(url) { throw new Error('PERMANENT_REDIRECT:' + url); }
              export function usePathname() { return '/examples'; }
            `,
            loader: 'js',
          }));
        },
      },
    ],
  });

  const baseRequire = createRequire(import.meta.url);
  const customRequire = (id: string) => {
    if (id === '@opengen/web-edition') return { webEdition };
    return baseRequire(id);
  };
  const mod = { exports: {} as ExamplesUiBundle };
  new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
    customRequire,
    mod,
    mod.exports,
  );
  ui = mod.exports;
});

const SYNTHETIC_CURATED_EXAMPLES: readonly GalleryExample[] = [
  {
    id: 'curated-video-01',
    modelId: 'bytedance/seedance-2.5',
    operation: 'text-to-video',
    title: 'Lunar greenhouse morning pour',
    kind: 'video',
    src: '/example-media/curated-video-01.mp4',
    thumbnail: '/example-media/curated-video-01.webp',
    publishedAt: '2026-12-17T07:56:31Z',
    settings: '720p · 16:9 · 15s',
    prompt:
      '0-5s: Wide shot inside a clay-vaulted lunar greenhouse café as a ceramic cup slides cleanly across a basalt counter. 5-15s: A single coral-orange seed arcs slowly into dark soil in one-sixth gravity with tactile room tone only.',
    source: { label: 'OpenGen Studio', url: 'https://opengen.dev/bytedance/seedance-2.5' },
  },
  {
    id: 'curated-image-01',
    modelId: 'openai/gpt-image-2.6-sunburst',
    operation: 'text-to-image',
    title: 'Botanical brass herbarium study',
    kind: 'image',
    src: '/example-media/curated-image-01.webp',
    thumbnail: '/example-media/curated-image-01-thumb.webp',
    settings: '1K · 4:5',
    prompt:
      'Editorial overhead studio photograph of pressed eucalyptus leaves beside brushed brass calipers on heavyweight cotton archival paper, crisp north window light, natural grain, zero text.',
  },
  {
    id: 'curated-audio-01',
    modelId: 'openai/gpt-4o-mini-tts',
    operation: 'text-to-speech',
    title: 'Calm observatory night bulletin',
    kind: 'audio',
    src: '/example-media/curated-audio-01.mp3',
    waveform: '22 48 64 38 72 54 30',
    settings: 'MP3 · 12s',
    prompt:
      'Good evening from the high desert observatory. Skies remain clear across the eastern ridge with dry air and steady visibility through midnight.',
  },
];

function makeRequest(path: string, accept?: string, method = 'GET'): NextRequest {
  const headers = new Headers();
  if (accept !== undefined) headers.set('accept', accept);
  return new NextRequest(new URL(path, 'https://opengen.dev'), { method, headers });
}

function withEditionExamples<T>(examples: readonly GalleryExample[] | undefined, fn: () => T): T {
  const mutable = webEdition as unknown as {
    getGalleryExamplesSync?: () => readonly GalleryExample[];
    getGalleryExamples?: () => Promise<readonly GalleryExample[]>;
  };
  const origSync = mutable.getGalleryExamplesSync;
  const origAsync = mutable.getGalleryExamples;
  mutable.getGalleryExamplesSync = examples ? () => examples : undefined;
  mutable.getGalleryExamples = examples ? async () => examples : undefined;
  try {
    return fn();
  } finally {
    mutable.getGalleryExamplesSync = origSync;
    mutable.getGalleryExamples = origAsync;
  }
}

async function withEditionExamplesAsync<T>(
  examples: readonly GalleryExample[] | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const mutable = webEdition as unknown as {
    getGalleryExamplesSync?: () => readonly GalleryExample[];
    getGalleryExamples?: () => Promise<readonly GalleryExample[]>;
  };
  const origSync = mutable.getGalleryExamplesSync;
  const origAsync = mutable.getGalleryExamples;
  mutable.getGalleryExamplesSync = examples ? () => examples : undefined;
  mutable.getGalleryExamples = examples ? async () => examples : undefined;
  try {
    return await fn();
  } finally {
    mutable.getGalleryExamplesSync = origSync;
    mutable.getGalleryExamples = origAsync;
  }
}

async function withEditionHookMode<T>(
  mode: {
    sync?: readonly GalleryExample[];
    async?: readonly GalleryExample[];
  },
  fn: () => Promise<T>,
): Promise<T> {
  const mutable = webEdition as unknown as {
    getGalleryExamplesSync?: () => readonly GalleryExample[];
    getGalleryExamples?: () => Promise<readonly GalleryExample[]>;
  };
  const origSync = mutable.getGalleryExamplesSync;
  const origAsync = mutable.getGalleryExamples;
  mutable.getGalleryExamplesSync = mode.sync ? () => mode.sync! : undefined;
  mutable.getGalleryExamples = mode.async ? async () => mode.async! : undefined;
  try {
    return await fn();
  } finally {
    mutable.getGalleryExamplesSync = origSync;
    mutable.getGalleryExamples = origAsync;
  }
}

beforeEach(() => {
  vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');
  // While every model with an example is still sold.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T00:00:00Z') });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('synchronous curated gallery contract and slug helpers', () => {
  it('generates deterministic, URL-safe, collision-free slugs for all curated examples and edge cases', () => {
    const all = [...SYNTHETIC_CURATED_EXAMPLES, ...starterMedia];
    const slugs = all.map((item) => exampleSlug(item));
    expect(new Set(slugs).size).toBe(all.length);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }

    // Identical model/operation/title with different IDs (including punctuation-only diffs) never collide.
    const a = exampleSlug({
      id: 'same/id',
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      title: 'Identical Title',
    });
    const b = exampleSlug({
      id: 'same-id',
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      title: 'Identical Title',
    });
    expect(a).not.toBe(b);
    expect(a).toBe(
      exampleSlug({
        id: 'same/id',
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        title: 'Identical Title',
      }),
    );

    // Non-ASCII / punctuation-only titles fall back cleanly.
    const emojiSlug = exampleSlug({
      id: 'emoji-1',
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      title: '✨ — !!!',
    });
    expect(emojiSlug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it('resolves curated examples synchronously across OSS mode and edition-provided galleries', () => {
    const ossExamples = getCuratedExamplesSync();
    expect(ossExamples.length).toBeGreaterThan(0);
    expect(ossExamples.every((item) => item.src.startsWith('/playground-examples/'))).toBe(true);
    const firstOss = ossExamples[0]!;
    expect(findCuratedExampleBySlug(exampleSlug(firstOss))?.id).toBe(firstOss.id);
    expect(findCuratedExampleBySlug('does-not-exist-slug')).toBeUndefined();
    expect(curatedExamplesForSeries('unknown/series')).toEqual([]);

    withEditionExamples(SYNTHETIC_CURATED_EXAMPLES, () => {
      const combined = getCuratedExamplesSync();
      expect(combined.length).toBe(SYNTHETIC_CURATED_EXAMPLES.length + ossExamples.length);
      for (const sample of SYNTHETIC_CURATED_EXAMPLES) {
        expect(findCuratedExampleBySlug(exampleSlug(sample))?.id).toBe(sample.id);
      }
      const seedanceExamples = curatedExamplesForSeries('bytedance/seedance-2.5');
      expect(seedanceExamples.some((item) => item.id === 'curated-video-01')).toBe(true);
      const ttsExamples = curatedExamplesForSeries('openai/gpt-4o-mini-tts');
      expect(ttsExamples.map((item) => item.id)).toEqual(['curated-audio-01']);
    });

    expect(parseExampleSettings('720p · 16:9 · 15s · Audio on')).toEqual({
      resolution: '720p',
      aspectRatio: '16:9',
      duration: '15s',
      audio: 'Audio on',
    });
    expect(parseExampleSettings('PNG')).toEqual({});
  });
});

describe('Layer 1: series SSR prompts, media JSON-LD, and series Markdown', () => {
  it('renders full prompts inside SSR <details> and links to /examples/<slug> even when examples.length > 1', () => {
    const secondVideo: GalleryExample = {
      id: 'curated-video-02',
      modelId: 'bytedance/seedance-2.5-flash',
      operation: 'image-to-video',
      title: 'Diner espresso counter freeze',
      kind: 'video',
      src: '/example-media/curated-video-02.mp4',
      thumbnail: '/example-media/curated-video-02.webp',
      settings: '1080p · 16:9 · 10s',
      prompt:
        'A continuous 10-second tracking shot across a retro chrome diner counter where every floating coffee droplet freezes in mid-air while the protagonist calmly turns a newspaper page with unmistakable tactile detail at the very end of the full prompt.',
    };
    const twoExamples = [SYNTHETIC_CURATED_EXAMPLES[0]!, secondVideo];
    const html = renderToStaticMarkup(
      createElement(ui.SeriesExamples, {
        examples: twoExamples,
        models: [
          { id: 'bytedance/seedance-2.5', name: 'Seedance 2.5' },
          { id: 'bytedance/seedance-2.5-flash', name: 'Seedance 2.5 Flash' },
        ],
      }),
    );

    expect(html).toContain('<details');
    expect(html).toContain('<summary>Prompt &amp; settings</summary>');
    expect(html).toContain('tactile room tone only.');
    expect(html).toContain('unmistakable tactile detail at the very end of the full prompt.');
    expect(html).toContain(`href="/examples/${exampleSlug(twoExamples[0]!)}"`);
    expect(html).toContain(`href="/examples/${exampleSlug(secondVideo)}"`);
    expect(html).toContain('href="/examples"');
    expect(html).toContain('rel="nofollow"');
  });

  it('emits truthful VideoObject, ImageObject, and AudioObject JSON-LD with verified uploadDate, thumbnailUrl, and zero fabricated metrics', () => {
    const seedance = getSeries('bytedance/seedance-2.5')!;
    const videoGraph = seriesStructuredData(seedance, [SYNTHETIC_CURATED_EXAMPLES[0]!])[
      '@graph'
    ] as Record<string, unknown>[];
    const videoNode = videoGraph.find((node) => node['@type'] === 'VideoObject')!;
    expect(videoNode).toBeDefined();
    expect(videoNode.name).toBe('Lunar greenhouse morning pour');
    expect(String(videoNode.description)).toContain('lunar greenhouse café');
    expect(videoNode.contentUrl).toBe('https://opengen.dev/example-media/curated-video-01.mp4');
    expect(videoNode.thumbnailUrl).toBe('https://opengen.dev/example-media/curated-video-01.webp');
    expect(videoNode.uploadDate).toBe('2026-12-17T07:56:31Z');
    expect(videoNode.encodingFormat).toBe('video/mp4');
    const seriesPageNode = videoGraph.find((node) => node['@type'] === 'CollectionPage')!;
    expect(seriesPageNode.hasPart).toEqual([{ '@id': videoNode['@id'] }]);

    const gptImage = getSeries('openai/gpt-image-2.6')!;
    const imageGraph = seriesStructuredData(gptImage, [SYNTHETIC_CURATED_EXAMPLES[1]!])[
      '@graph'
    ] as Record<string, unknown>[];
    const imageNode = imageGraph.find((node) => node['@type'] === 'ImageObject')!;
    expect(imageNode).toBeDefined();
    expect(imageNode.encodingFormat).toBe('image/webp');
    expect(imageNode.thumbnailUrl).toBe(
      'https://opengen.dev/example-media/curated-image-01-thumb.webp',
    );
    expect(imageNode.uploadDate).toBeUndefined();

    const tts = getSeries('openai/gpt-4o-mini-tts')!;
    const audioGraph = seriesStructuredData(tts, [SYNTHETIC_CURATED_EXAMPLES[2]!])[
      '@graph'
    ] as Record<string, unknown>[];
    const audioNode = audioGraph.find((node) => node['@type'] === 'AudioObject')!;
    expect(audioNode).toBeDefined();
    expect(audioNode.encodingFormat).toBe('audio/mpeg');
    expect(audioNode.thumbnailUrl).toBeUndefined();
    expect(audioNode.uploadDate).toBeUndefined();

    const serialized = JSON.stringify({ videoGraph, imageGraph, audioGraph });
    expect(serialized).not.toMatch(
      /datePublished|interactionStatistic|userInteractionCount|aggregateRating|ratingValue|priceCurrency|offers/,
    );
  });

  it('renders media JSON-LD and SSR prompt details on ModelSeriesPage and emits Curated Prompt Examples in series Markdown', async () => {
    const seedance26 = getSeries('bytedance/seedance-2.6')!;
    const seriesEl = await ui.ModelSeriesPage({
      params: Promise.resolve({ provider: 'bytedance', series: 'seedance-2.6' }),
    });
    const seriesHtml = renderToStaticMarkup(seriesEl);
    expect(seriesHtml).toContain('VideoObject');
    expect(seriesHtml).toContain('<summary>Prompt &amp; settings</summary>');
    expect(seriesHtml).toContain('Wooden sailboat on alpine lake at sunrise');
    expect(seriesHtml).toContain('calm alpine lake at golden sunrise');

    const seedance26Md = renderSeriesMarkdown(seedance26, 'https://opengen.dev');
    expect(seedance26Md).toContain('## Curated Prompt Examples');
    expect(seedance26Md).toContain('Wooden sailboat on alpine lake at sunrise');
    expect(seedance26Md).toContain('https://opengen.dev/examples/');
    expect(seedance26Md).toContain('720p · 4 seconds · 16:9 · Audio on');

    // A series with zero curated examples omits the section cleanly in OSS mode.
    const tts = getSeries('openai/gpt-4o-mini-tts')!;
    expect(renderSeriesMarkdown(tts, 'https://opengen.dev')).not.toContain(
      '## Curated Prompt Examples',
    );

    // With edition curated audio example wired, the section appears.
    withEditionExamples(SYNTHETIC_CURATED_EXAMPLES, () => {
      const ttsMd = renderSeriesMarkdown(tts, 'https://opengen.dev');
      expect(ttsMd).toContain('## Curated Prompt Examples (1)');
      expect(ttsMd).toContain('Calm observatory night bulletin');
      expect(ttsMd).toContain(
        `https://opengen.dev/examples/${exampleSlug(SYNTHETIC_CURATED_EXAMPLES[2]!)}`,
      );
    });
  });
});

describe('Layer 2: /examples hub, /examples/[slug] detail pages, and discovery surfaces', () => {
  it('marks /examples and /examples/[slug] force-dynamic and emits accurate metadata respecting OPENGEN_PUBLIC_URL', async () => {
    expect(ui.examplesDynamic).toBe('force-dynamic');
    expect(ui.exampleDetailDynamic).toBe('force-dynamic');

    vi.stubEnv('OPENGEN_PUBLIC_URL', 'http://127.0.0.1:4320');
    const hubMeta = ui.generateExamplesMetadata();
    expect(hubMeta.title).toBe(EXAMPLES_HUB_TITLE);
    expect(hubMeta.robots).toMatchObject({ index: true, follow: true });
    expect(hubMeta.alternates?.canonical).toBe('http://127.0.0.1:4320/examples');
    expect(hubMeta.alternates?.types?.['text/markdown']).toBe('http://127.0.0.1:4320/examples.md');

    const sample = getCuratedExamplesSync()[0]!;
    const slug = exampleSlug(sample);
    const detailMeta = await ui.generateExampleDetailMetadata({
      params: Promise.resolve({ slug }),
    });
    expect(String(detailMeta.title)).toContain(sample.title);
    expect(String(detailMeta.title)).toContain('OpenGen');
    expect(detailMeta.robots).toMatchObject({ index: true, follow: true });
    expect(detailMeta.alternates?.canonical).toBe(`http://127.0.0.1:4320/examples/${slug}`);
    expect(detailMeta.alternates?.types?.['text/markdown']).toBe(
      `http://127.0.0.1:4320/examples/${slug}.md`,
    );

    const missingMeta = await ui.generateExampleDetailMetadata({
      params: Promise.resolve({ slug: 'unknown-curated-slug' }),
    });
    expect(missingMeta.robots).toMatchObject({ index: false, follow: false });

    // Helper functions match page metadata directly and produce unique titles, descriptions, and canonicals.
    expect(examplesHubMetadata().title).toBe(EXAMPLES_HUB_TITLE);
    expect(exampleMetadata(sample).alternates?.canonical).toBe(
      `http://127.0.0.1:4320/examples/${slug}`,
    );
    const allCurated = getCuratedExamplesSync();
    const allMeta = allCurated.map((item) => exampleMetadata(item));
    expect(new Set(allMeta.map((m) => String(m.title))).size).toBe(allCurated.length);
    expect(new Set(allMeta.map((m) => String(m.description))).size).toBe(allCurated.length);
    expect(new Set(allMeta.map((m) => String(m.openGraph?.description))).size).toBe(
      allCurated.length,
    );
    expect(new Set(allMeta.map((m) => String(m.twitter?.description))).size).toBe(
      allCurated.length,
    );
    expect(new Set(allMeta.map((m) => String(m.alternates?.canonical))).size).toBe(
      allCurated.length,
    );
    for (let i = 0; i < allCurated.length; i += 1) {
      const desc = String(allMeta[i]!.description);
      expect(desc.length, `${allCurated[i]!.id} description <= 160c`).toBeLessThanOrEqual(160);
      expect(desc, `${allCurated[i]!.id} includes example title`).toContain(allCurated[i]!.title);
      expect(allMeta[i]!.openGraph?.description).toBe(desc);
      expect(allMeta[i]!.twitter?.description).toBe(desc);
    }

    // Distinct examples sharing model + settings with no prompt or a shared boilerplate prompt prefix
    // must never collide on meta/OG/Twitter descriptions or truncate the OpenGen CTA mid-phrase.
    const promptlessA: GalleryExample = {
      id: 'bg-a',
      modelId: 'bria/remove-background',
      operation: 'background-remove',
      title: 'The opening in a cup handle',
      kind: 'image',
      src: '/example-media/bg-a.webp',
      settings: '960 × 960',
    };
    const promptlessB: GalleryExample = {
      ...promptlessA,
      id: 'bg-b',
      title: 'A carton against pale stone',
      src: '/example-media/bg-b.webp',
    };
    const sharedPrefix =
      'Use case: precise local image edit. Input image: the edit target, the full frame of an existing photograph. Reconstruct finer detail within the visible forms while preserving the same composition and image boundaries. ';
    const sharedPromptExamples: GalleryExample[] = [
      {
        id: 'up-a',
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        title: 'An astrolabe under a loupe',
        kind: 'image',
        src: '/example-media/up-a.webp',
        settings: '2×',
        prompt: `${sharedPrefix}Preserve the original aged brass finish.`,
      },
      {
        id: 'up-b',
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        title: 'The LUMEN label',
        kind: 'image',
        src: '/example-media/up-b.webp',
        settings: '2×',
        prompt: `${sharedPrefix}Preserve the warm amber glass and black lettering.`,
      },
      {
        id: 'up-c',
        modelId: 'clarity/clarity-upscaler',
        operation: 'image-upscale',
        title: 'Weathered bookshop lettering',
        kind: 'image',
        src: '/example-media/up-c.webp',
        settings: '2×',
        prompt: `${sharedPrefix}Preserve the painted timber fascia and reflections.`,
      },
    ];
    const syntheticMeta = [promptlessA, promptlessB, ...sharedPromptExamples].map((item) =>
      exampleMetadata(item),
    );
    const syntheticDescs = syntheticMeta.map((m) => String(m.description));
    expect(new Set(syntheticDescs).size).toBe(5);
    for (const desc of syntheticDescs) {
      expect(desc.length).toBeLessThanOrEqual(160);
      expect(desc).toMatch(/Compare API & MCP pricing on OpenGen\.$/);
      expect(desc).not.toContain('.…');
    }

    const syntheticFeed = buildExampleFeedEntries([
      promptlessA,
      promptlessB,
      ...sharedPromptExamples,
    ]);
    expect(new Set(syntheticFeed.map((entry) => entry.summary)).size).toBe(5);
    expect(syntheticFeed[0]!.summary).toContain(promptlessA.title);
    expect(syntheticFeed[1]!.summary).toContain(promptlessB.title);

    // Short prompt without terminal punctuation gets a clean period before the CTA suffix.
    const shortPromptMeta = exampleMetadata({
      ...sharedPromptExamples[0]!,
      id: 'up-short',
      prompt: 'Sharpen brass engraving',
    });
    expect(String(shortPromptMeta.description)).toBe(
      'An astrolabe under a loupe — Clarity Upscaler image upscaling example (2×). Prompt: Sharpen brass engraving. Compare API & MCP pricing on OpenGen.',
    );

    // A shared link shows the whole picture, not the small one for cards.
    const pictureMeta = exampleMetadata({
      ...sharedPromptExamples[0]!,
      id: 'up-small',
      thumbnail: '/example-media/up-a-thumb.webp',
    });
    const sharedImages = JSON.stringify(pictureMeta.openGraph?.images);
    expect(sharedImages).toContain(sharedPromptExamples[0]!.src);
    expect(sharedImages).not.toContain('-thumb');

    // Long title + settings falls back cleanly without chopping the CTA mid-phrase, and extreme titles stay <= 160c.
    const longLeadMeta = exampleMetadata({
      ...SYNTHETIC_CURATED_EXAMPLES[0]!,
      id: 'long-lead',
      title: 'Dusk commuter train crossing misty iron bridge',
      settings: '480p Draft -> 1080p final · 3 seconds · 16:9 · Native audio',
    });
    expect(String(longLeadMeta.description).length).toBeLessThanOrEqual(160);
    expect(String(longLeadMeta.description)).not.toMatch(/Compare[^.]*…$/);

    const ultraLongTitleMeta = exampleMetadata({
      ...promptlessA,
      id: 'ultra-long',
      title: 'A'.repeat(180),
    });
    expect(String(ultraLongTitleMeta.description).length).toBeLessThanOrEqual(160);
    expect(String(ultraLongTitleMeta.description)).toMatch(/…$/);
  });

  it('renders /examples hub SSR HTML with all curated examples, JSON-LD, and filter controls', async () => {
    await withEditionExamplesAsync(SYNTHETIC_CURATED_EXAMPLES, async () => {
      const html = renderToStaticMarkup(await ui.ExamplesPage());
      expect(html).toContain('CollectionPage');
      expect(html).toContain('ItemList');
      expect(html).toContain('BreadcrumbList');
      expect(html).toContain('Filter curated examples');
      for (const sample of SYNTHETIC_CURATED_EXAMPLES) {
        expect(html).toContain(`href="/examples/${exampleSlug(sample)}"`);
        expect(html).toContain(sample.title);
      }
      expect(html).toContain('href="/bytedance/seedance-2.5"');
      expect(html).toContain('href="/openai/gpt-image-2.6"');
      expect(html).toContain('rel="nofollow"');
      expect(html).toContain('private to their owning workspace');
    });

    const hubJsonLd = examplesHubStructuredData(SYNTHETIC_CURATED_EXAMPLES);
    const graph = hubJsonLd['@graph'] as Record<string, unknown>[];
    expect(graph.some((node) => node['@type'] === 'BreadcrumbList')).toBe(true);
    const collection = graph.find((node) => node['@type'] === 'CollectionPage')!;
    expect(collection.mainEntity).toMatchObject({
      '@type': 'ItemList',
      numberOfItems: 3,
    });
    expect(JSON.stringify(hubJsonLd)).not.toMatch(
      /uploadDate|interactionStatistic|aggregateRating|ratingValue|offers/,
    );
  });

  it('renders /examples/[slug] with player, full prompt, settings, nofollow Playground CTA, series pricing CTA, related examples, and media JSON-LD', async () => {
    await withEditionExamplesAsync(SYNTHETIC_CURATED_EXAMPLES, async () => {
      for (const [sample, expectedType, expectedSeries] of [
        [SYNTHETIC_CURATED_EXAMPLES[0]!, 'VideoObject', '/bytedance/seedance-2.5'],
        [SYNTHETIC_CURATED_EXAMPLES[1]!, 'ImageObject', '/openai/gpt-image-2.6'],
        [SYNTHETIC_CURATED_EXAMPLES[2]!, 'AudioObject', '/openai/gpt-4o-mini-tts'],
      ] as const) {
        const slug = exampleSlug(sample);
        const element = await ui.ExampleDetailPage({
          params: Promise.resolve({ slug }),
        });
        const html = renderToStaticMarkup(element);

        expect(html).toContain(sample.title);
        expect(html).toContain(sample.prompt!);
        expect(html).toContain(sample.settings);
        expect(html).toContain(`href="${expectedSeries}"`);
        expect(html).toContain('API &amp; MCP pricing');
        expect(html).toMatch(
          /href="\/playground\?[^"]+"[^>]*rel="nofollow"|rel="nofollow"[^>]*href="\/playground\?/,
        );
        expect(html).toContain(`href="/examples/${slug}.md"`);
        expect(html).toContain(expectedType);
        expect(html).toContain('BreadcrumbList');
        if (sample.kind === 'video') expect(html).toContain('<video');
        if (sample.kind === 'image') expect(html).toContain('<img');
        if (sample.kind === 'audio') expect(html).toContain('<audio');

        const jsonLd = exampleDetailStructuredData(sample);
        const graph = jsonLd['@graph'] as Record<string, unknown>[];
        const breadcrumb = graph.find((node) => node['@type'] === 'BreadcrumbList')!;
        expect(breadcrumb.itemListElement).toEqual([
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://opengen.dev/' },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Examples',
            item: 'https://opengen.dev/examples',
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: sample.title,
            item: `https://opengen.dev/examples/${slug}`,
          },
        ]);
        const webPage = graph.find((node) => node['@type'] === 'WebPage')!;
        const mainEntity = webPage.mainEntity as Record<string, unknown>;
        expect(mainEntity['@type']).toBe(expectedType);
        if (expectedType === 'VideoObject') {
          expect(mainEntity.thumbnailUrl).toMatch(/^https:\/\/opengen\.dev\/.+\.webp$/);
          expect(mainEntity.uploadDate).toMatch(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/,
          );
        }
        expect(JSON.stringify(jsonLd)).not.toMatch(
          /datePublished|interactionStatistic|userInteractionCount|aggregateRating|ratingValue|offers/,
        );
      }

      await expect(
        ui.ExampleDetailPage({ params: Promise.resolve({ slug: 'missing-example-slug' }) }),
      ).rejects.toThrow(NOT_FOUND_ERROR);
    });
  });

  it('wires /examples and /examples/[slug] into sitemap, /llms.txt, Markdown twins, RFC 8288 Link headers, and site navigation', async () => {
    const firstOss = getCuratedExamplesSync()[0]!;
    const firstOssSlug = exampleSlug(firstOss);

    // Sitemap includes /examples and all curated example detail routes.
    const ossPaths = sitemapPaths();
    expect(ossPaths).toContain('/examples');
    expect(ossPaths).toContain(`/examples/${firstOssSlug}`);
    expect(
      (await sitemap()).some(
        (entry) => entry.url === `https://opengen.dev/examples/${firstOssSlug}`,
      ),
    ).toBe(true);

    withEditionExamples(SYNTHETIC_CURATED_EXAMPLES, () => {
      const eePaths = sitemapPaths();
      expect(eePaths).toContain('/examples');
      for (const sample of SYNTHETIC_CURATED_EXAMPLES) {
        expect(eePaths).toContain(`/examples/${exampleSlug(sample)}`);
      }
    });

    // /feed.xml dynamically includes curated /examples/[slug] items in both OSS and edition modes.
    expect(feedDynamic).toBe('force-dynamic');
    const ossFeedXml = await (await feedGet()).text();
    expect(ossFeedXml).toContain(`<id>https://opengen.dev/examples/${firstOssSlug}</id>`);
    expect(ossFeedXml).toContain('<category term="example"/>');

    await withEditionExamplesAsync(SYNTHETIC_CURATED_EXAMPLES, async () => {
      const eeFeedXml = await (await feedGet()).text();
      for (const sample of SYNTHETIC_CURATED_EXAMPLES) {
        const sampleSlug = exampleSlug(sample);
        expect(eeFeedXml).toContain(`<id>https://opengen.dev/examples/${sampleSlug}</id>`);
        expect(eeFeedXml).toContain(`<category term="${sample.kind}"/>`);
      }
    });

    // /llms.txt lists /examples under Core links.
    const llmsText = await llmsGet().text();
    expect(llmsText).toContain('https://opengen.dev/examples');
    expect(llmsText).toContain('https://opengen.dev/examples.md');

    // /examples.md & /examples/[slug].md + HTML RFC 8288 Link headers + unknown slug 404.
    const hubMdRes = proxy(makeRequest('/examples.md', 'text/html'));
    expect(hubMdRes.status).toBe(200);
    expect(hubMdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(hubMdRes.headers.get('x-robots-tag')).toBe('noindex, follow');
    expect(hubMdRes.headers.get('link')).toBe('<https://opengen.dev/examples>; rel="canonical"');
    const hubMd = await hubMdRes.text();
    expect(hubMd).toContain('# AI Video, Image, Audio & 3D Model Examples & Prompts');
    expect(hubMd).toContain(`https://opengen.dev/examples/${firstOssSlug}.md`);
    expect(hubMd).not.toMatch(/https?:\/\/[^\s`)]+`/);

    const hubHtmlRes = proxy(makeRequest('/examples', 'text/html'));
    expect(hubHtmlRes.headers.get('x-middleware-next')).toBe('1');
    expect(hubHtmlRes.headers.get('vary')).toContain('Accept');
    expect(hubHtmlRes.headers.get('link')).toBe(
      '<https://opengen.dev/examples.md>; rel="alternate"; type="text/markdown"',
    );

    const detailMdRes = proxy(makeRequest(`/examples/${firstOssSlug}.md`, 'text/html'));
    expect(detailMdRes.status).toBe(200);
    expect(detailMdRes.headers.get('x-robots-tag')).toBe('noindex, follow');
    expect(detailMdRes.headers.get('link')).toBe(
      `<https://opengen.dev/examples/${firstOssSlug}>; rel="canonical"`,
    );
    const detailMd = await detailMdRes.text();
    expect(detailMd).toContain(firstOss.title);
    expect(detailMd).toContain(firstOss.prompt!);
    expect(detailMd).not.toMatch(/https?:\/\/[^\s`)]+`/);

    const detailHtmlRes = proxy(makeRequest(`/examples/${firstOssSlug}`, 'text/html'));
    expect(detailHtmlRes.headers.get('x-middleware-next')).toBe('1');
    expect(detailHtmlRes.headers.get('link')).toBe(
      `<https://opengen.dev/examples/${firstOssSlug}.md>; rel="alternate"; type="text/markdown"`,
    );

    const negotiatedDetailRes = proxy(makeRequest(`/examples/${firstOssSlug}`, 'text/markdown'));
    expect(negotiatedDetailRes.status).toBe(200);
    expect(await negotiatedDetailRes.text()).toBe(detailMd);

    const missingDetailMd = proxy(makeRequest('/examples/does-not-exist.md', 'text/markdown'));
    expect(missingDetailMd.status).toBe(404);

    // Next.js Vary headers cover /examples and /examples/:slug.
    const configuredHeaders = (await nextConfig.headers?.()) ?? [];
    expect(configuredHeaders.some((rule) => rule.source === '/examples')).toBe(true);
    expect(configuredHeaders.some((rule) => rule.source.startsWith('/examples/:slug'))).toBe(true);

    // Site navigation, footer, and HomeOverview link directly to /examples.
    const headerHtml = renderToStaticMarkup(createElement(ui.SiteHeader, { active: 'examples' }));
    const footerHtml = renderToStaticMarkup(createElement(ui.Footer));
    const overviewHtml = renderToStaticMarkup(createElement(HomeOverview));
    expect(headerHtml).toContain('href="/examples"');
    expect(footerHtml).toContain('href="/examples"');
    expect(overviewHtml).toContain('href="/examples"');

    // The footer is on every page, so it carries the setup guides people search for most.
    const setupGuides = [...footerHtml.matchAll(/href="(\/docs\/clients\/[^"]+)"/g)].map(
      ([, href]) => href,
    );
    expect(setupGuides).toEqual(
      ['claude', 'claude-code', 'chatgpt', 'cursor', 'codex'].map(
        (slug) => `/docs/clients/${slug}`,
      ),
    );
    expect(sitemapPaths()).toEqual(expect.arrayContaining(setupGuides));
  });

  it('degrades cleanly with empty curated gallery and handles prompts containing backticks safely', () => {
    const emptyHubHtml = renderToStaticMarkup(createElement(ui.ExamplesHub, { items: [] }));
    expect(emptyHubHtml).toContain('No curated showcase examples');
    expect(emptyHubHtml).toContain('href="/models"');
    expect(emptyHubHtml).toContain('href="/playground"');

    const emptyHubMd = renderExamplesHubMarkdown('https://opengen.dev', []);
    expect(emptyHubMd).toContain('0 verified outputs');
    expect(emptyHubMd).toContain('https://opengen.dev/models');

    const emptyJsonLd = examplesHubStructuredData([]);
    const graph = emptyJsonLd['@graph'] as Record<string, unknown>[];
    expect(
      (graph.find((n) => n['@type'] === 'CollectionPage')!.mainEntity as Record<string, unknown>)
        .numberOfItems,
    ).toBe(0);

    // Empty catalog produces zero curated examples without throwing.
    expect(
      getCuratedExamplesSync({
        ...catalog,
        routes: [],
      }),
    ).toEqual([]);

    // Prompts containing triple backticks are fenced safely in Markdown.
    const backtickExample: GalleryExample = {
      ...SYNTHETIC_CURATED_EXAMPLES[0]!,
      id: 'backtick-test',
      prompt: 'Render ```json\n{"ok": true}\n``` on a glowing CRT screen.',
    };
    const backtickMd = renderExampleDetailMarkdown(backtickExample, 'https://opengen.dev');
    expect(backtickMd).toContain('````text');
    expect(backtickMd).toContain('{"ok": true}');
  });

  it('supports sync-only and async-only edition gallery hooks consistently across Playground, /examples, /examples/[slug], series pages, and /feed.xml', async () => {
    const sample = SYNTHETIC_CURATED_EXAMPLES[0]!;
    const slug = exampleSlug(sample);

    // 1. Sync-only edition (getGalleryExamplesSync defined, async getGalleryExamples undefined).
    await withEditionHookMode({ sync: SYNTHETIC_CURATED_EXAMPLES }, async () => {
      expect((await getEditionGalleryExamples()).map((e) => e.id)).toEqual(
        SYNTHETIC_CURATED_EXAMPLES.map((e) => e.id),
      );
      expect((await findCuratedExampleBySlugAsync(slug))?.id).toBe(sample.id);

      // Playground deep-link (&example=<id>) and gallery JSON API must both succeed without 404.
      const playgroundEl = await ui.PlaygroundScreen({
        query: {
          model: sample.modelId,
          operation: sample.operation,
          example: sample.id,
        },
      });
      const playgroundHtml = renderToStaticMarkup(playgroundEl);
      expect(playgroundHtml).toContain('playground-page');

      const galleryApiRes = await playgroundGalleryGet(
        new Request('https://opengen.dev/playground/gallery/text-to-video'),
        { params: Promise.resolve({ operation: 'text-to-video' }) },
      );
      const galleryApiItems = (await galleryApiRes.json()) as GalleryExample[];
      expect(galleryApiItems.some((item) => item.id === sample.id)).toBe(true);

      const hubHtml = renderToStaticMarkup(await ui.ExamplesPage());
      expect(hubHtml).toContain(`href="/examples/${slug}"`);

      const detailHtml = renderToStaticMarkup(
        await ui.ExampleDetailPage({ params: Promise.resolve({ slug }) }),
      );
      expect(detailHtml).toContain(sample.title);
      expect(detailHtml).toContain(`href="/examples/${slug}.md"`);

      const detailMeta = await ui.generateExampleDetailMetadata({
        params: Promise.resolve({ slug }),
      });
      expect(detailMeta.alternates?.types?.['text/markdown']).toBe(
        `https://opengen.dev/examples/${slug}.md`,
      );

      expect(sitemapPaths()).toContain(`/examples/${slug}`);
      expect(await (await feedGet()).text()).toContain(
        `<id>https://opengen.dev/examples/${slug}</id>`,
      );
      expect(proxy(makeRequest(`/examples/${slug}.md`, 'text/html')).status).toBe(200);
    });

    // 2. Async-only edition (legacy getGalleryExamples defined, getGalleryExamplesSync undefined).
    await withEditionHookMode({ async: SYNTHETIC_CURATED_EXAMPLES }, async () => {
      expect((await getEditionGalleryExamples()).map((e) => e.id)).toEqual(
        SYNTHETIC_CURATED_EXAMPLES.map((e) => e.id),
      );
      expect((await getCuratedExamples()).some((item) => item.id === sample.id)).toBe(true);
      expect((await findCuratedExampleBySlugAsync(slug))?.id).toBe(sample.id);
      expect(findCuratedExampleBySlug(slug)).toBeUndefined();

      // Series page links to /examples/<slug>, and hub/detail/feed/Playground all resolve it without 404.
      const seriesHtml = renderToStaticMarkup(
        await ui.ModelSeriesPage({
          params: Promise.resolve({ provider: 'bytedance', series: 'seedance-2.5' }),
        }),
      );
      expect(seriesHtml).toContain(`href="/examples/${slug}"`);

      const hubHtml = renderToStaticMarkup(await ui.ExamplesPage());
      expect(hubHtml).toContain(`href="/examples/${slug}"`);

      const detailHtml = renderToStaticMarkup(
        await ui.ExampleDetailPage({ params: Promise.resolve({ slug }) }),
      );
      expect(detailHtml).toContain(sample.title);
      expect(detailHtml).toContain(sample.prompt!);
      // Sync-only Markdown twin link is omitted when synchronous lookup cannot serve it.
      expect(detailHtml).not.toContain(`href="/examples/${slug}.md"`);

      const detailMeta = await ui.generateExampleDetailMetadata({
        params: Promise.resolve({ slug }),
      });
      expect(detailMeta.alternates?.canonical).toBe(`https://opengen.dev/examples/${slug}`);
      expect(detailMeta.alternates?.types?.['text/markdown']).toBeUndefined();

      expect(await (await feedGet()).text()).toContain(
        `<id>https://opengen.dev/examples/${slug}</id>`,
      );

      const playgroundEl = await ui.PlaygroundScreen({
        query: {
          model: sample.modelId,
          operation: sample.operation,
          example: sample.id,
        },
      });
      expect(renderToStaticMarkup(playgroundEl)).toContain('playground-page');

      const galleryApiRes = await playgroundGalleryGet(
        new Request('https://opengen.dev/playground/gallery/text-to-video'),
        { params: Promise.resolve({ operation: 'text-to-video' }) },
      );
      const galleryApiItems = (await galleryApiRes.json()) as GalleryExample[];
      expect(galleryApiItems.some((item) => item.id === sample.id)).toBe(true);
    });
  });
});

const ISO_UPLOAD_DATE_WITH_TZ_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;

function collectVideoObjectNodes(value: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = node as Record<string, unknown>;
    const rawType = record['@type'];
    if (rawType === 'VideoObject' || (Array.isArray(rawType) && rawType.includes('VideoObject'))) {
      found.push(record);
    }
    for (const child of Object.values(record)) visit(child);
  };
  visit(value);
  return found;
}

function assertValidVideoObject(
  node: Record<string, unknown>,
  contextLabel: string,
  publicDir: string,
) {
  expect(
    typeof node.name === 'string' && node.name.trim().length > 0,
    `${contextLabel}: VideoObject requires non-empty name`,
  ).toBe(true);
  expect(
    typeof node.description === 'string' && node.description.trim().length > 0,
    `${contextLabel}: VideoObject requires non-empty description`,
  ).toBe(true);

  const mediaUrl =
    typeof node.contentUrl === 'string'
      ? node.contentUrl
      : typeof node.embedUrl === 'string'
        ? node.embedUrl
        : '';
  expect(mediaUrl, `${contextLabel}: VideoObject requires https contentUrl or embedUrl`).toMatch(
    /^https:\/\/[^/\s]+\/.+/,
  );

  expect(
    typeof node.thumbnailUrl === 'string' ? node.thumbnailUrl : '',
    `${contextLabel}: VideoObject requires absolute https thumbnailUrl`,
  ).toMatch(/^https:\/\/[^/\s]+\/.+/);
  const thumbUrl = new URL(String(node.thumbnailUrl));
  expect(thumbUrl.protocol).toBe('https:');
  expect(thumbUrl.pathname).not.toMatch(/\.(?:mp4|webm|mov|m4v|mp3|wav|ogg|m4a)$/i);
  if (
    thumbUrl.origin === 'https://opengen.dev' &&
    thumbUrl.pathname.startsWith('/playground-examples/')
  ) {
    expect(
      existsSync(resolve(publicDir, thumbUrl.pathname.slice(1))),
      `${contextLabel}: VideoObject thumbnailUrl asset missing on disk: ${thumbUrl.pathname}`,
    ).toBe(true);
  }

  const uploadDate = typeof node.uploadDate === 'string' ? node.uploadDate : '';
  expect(
    uploadDate,
    `${contextLabel}: VideoObject requires ISO-8601 uploadDate with timezone`,
  ).toMatch(ISO_UPLOAD_DATE_WITH_TZ_RE);
  expect(Number.isNaN(Date.parse(uploadDate))).toBe(false);

  expect(JSON.stringify(node)).not.toMatch(
    /interactionStatistic|userInteractionCount|aggregateRating|ratingValue|"offers"/,
  );
}

describe('VideoObject JSON-LD Schema.org & Google Video rich-result contract', () => {
  it('validates every emitted VideoObject across all model series, curated examples, previews, skills, and docs', () => {
    const publicDir = resolve(process.cwd(), 'apps/web/public');
    const allCurated = getCuratedExamplesSync();
    const videoExamples = allCurated.filter((item) => item.kind === 'video');
    expect(videoExamples.length).toBeGreaterThanOrEqual(11);

    // 1. Every /examples/[slug] detail page
    let detailVideoCount = 0;
    for (const example of allCurated) {
      const jsonLd = exampleDetailStructuredData(example);
      const videos = collectVideoObjectNodes(jsonLd);
      if (example.kind === 'video') {
        expect(videos, `Expected VideoObject on /examples/${exampleSlug(example)}`).toHaveLength(1);
        detailVideoCount += 1;
        assertValidVideoObject(videos[0]!, `/examples/${exampleSlug(example)}`, publicDir);
        expect(videos[0]!.uploadDate).toBe(resolveExampleUploadDate(example));
      } else {
        expect(videos).toHaveLength(0);
      }
    }
    expect(detailVideoCount).toBe(videoExamples.length);

    // 2. Every /[provider]/[series] model page
    let seriesVideoCount = 0;
    for (const series of modelSeries) {
      const examples = curatedExamplesForSeries(series.id);
      const jsonLd = seriesStructuredData(series, examples);
      const videos = collectVideoObjectNodes(jsonLd);
      const expectedCount = examples.filter((item) => item.kind === 'video').length;
      expect(videos, `VideoObject count mismatch on /${series.id}`).toHaveLength(expectedCount);
      for (const node of videos) {
        seriesVideoCount += 1;
        assertValidVideoObject(node, `/${series.id}`, publicDir);
      }
    }
    expect(seriesVideoCount).toBe(videoExamples.length);

    // 3. Every preview series, /skills, /skills/[slug], and /docs/* structured-data builder
    for (const preview of previewModelSeries) {
      const provider = getModelProvider(preview.providerId)!;
      for (const node of collectVideoObjectNodes(previewSeriesStructuredData(preview, provider))) {
        assertValidVideoObject(node, `/${preview.id}`, publicDir);
      }
    }

    const publishedSkills = listPublishedMcpSkills();
    const skillsHubJsonLd = skillsHubStructuredData({
      name: SKILLS_HUB_SEO.title,
      description: SKILLS_HUB_SEO.description,
      skills: publishedSkills.map((s) => ({ slug: s.slug, title: s.title, tagline: s.tagline })),
      faqs: SKILLS_HUB_FAQS,
    });
    for (const node of collectVideoObjectNodes(skillsHubJsonLd)) {
      assertValidVideoObject(node, '/skills', publicDir);
    }

    for (const skill of publishedSkills) {
      const detailJsonLd = skillDetailStructuredData({
        slug: skill.slug,
        title: skill.title,
        description: skill.seoDescription,
        skillDocPath: skill.skillDocPath,
        tools: skill.tools,
        faqs: skill.faqs,
      });
      for (const node of collectVideoObjectNodes(detailJsonLd)) {
        assertValidVideoObject(node, `/skills/${skill.slug}`, publicDir);
      }
    }

    for (const docPage of DOC_PAGES) {
      const docJsonLd = buildDocPageJsonLd({
        schemaType: docPage.frontmatter.schemaType,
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
      });
      for (const node of collectVideoObjectNodes(docJsonLd)) {
        assertValidVideoObject(node, docPage.frontmatter.path, publicDir);
      }
    }
  });

  it('normalizes verified ISO-8601 dates strictly and omits VideoObject when thumbnailUrl or uploadDate is missing or invalid', () => {
    expect(normalizeIsoUploadDate('2026-12-19')).toBe('2026-12-19T00:00:00Z');
    expect(normalizeIsoUploadDate('2026-12-18T19:59:21-08:00')).toBe('2026-12-19T03:59:21Z');
    expect(normalizeIsoUploadDate('2026-12-17T07:56:31.500Z')).toBe('2026-12-17T07:56:31Z');
    // Rejects timezone-less timestamps, impossible calendar dates, and garbage strings.
    expect(normalizeIsoUploadDate('2026-12-19T12:00:00')).toBeUndefined();
    expect(normalizeIsoUploadDate('2026-02-30')).toBeUndefined();
    expect(normalizeIsoUploadDate('2026-02-30T00:00:00Z')).toBeUndefined();
    expect(normalizeIsoUploadDate('not-a-date')).toBeUndefined();
    expect(normalizeIsoUploadDate('')).toBeUndefined();

    const baseVideo: GalleryExample = {
      ...SYNTHETIC_CURATED_EXAMPLES[0]!,
      publishedAt: '2026-12-18T19:59:21-08:00',
    };
    const validNode = exampleMediaStructuredData(baseVideo);
    expect(validNode).not.toBeNull();
    expect(validNode?.['@type']).toBe('VideoObject');
    expect(validNode?.uploadDate).toBe('2026-12-19T03:59:21Z');

    // Thumbnail-less video -> omit VideoObject cleanly on both detail and series pages.
    const noThumbVideo: GalleryExample = { ...baseVideo, thumbnail: undefined };
    expect(exampleMediaStructuredData(noThumbVideo)).toBeNull();
    expect(collectVideoObjectNodes(exampleDetailStructuredData(noThumbVideo))).toEqual([]);
    const detailGraphNoThumb = exampleDetailStructuredData(noThumbVideo)['@graph'] as Record<
      string,
      unknown
    >[];
    const webPageNoThumb = detailGraphNoThumb.find((n) => n['@type'] === 'WebPage')!;
    expect(webPageNoThumb.mainEntity).toBeUndefined();
    expect(String(webPageNoThumb.description)).toContain('lunar greenhouse');

    const seedance = getSeries('bytedance/seedance-2.5')!;
    const seriesGraphNoThumb = seriesStructuredData(seedance, [noThumbVideo])['@graph'] as Record<
      string,
      unknown
    >[];
    expect(collectVideoObjectNodes(seriesGraphNoThumb)).toEqual([]);
    const seriesPageNoThumb = seriesGraphNoThumb.find((n) => n['@type'] === 'CollectionPage')!;
    expect(seriesPageNoThumb.hasPart).toBeUndefined();

    // Non-image, insecure external http://, or data: thumbnail -> omit VideoObject.
    expect(
      exampleMediaStructuredData({ ...baseVideo, thumbnail: '/example-media/video.mp4' }),
    ).toBeNull();
    expect(
      exampleMediaStructuredData({ ...baseVideo, thumbnail: 'http://insecure.example/thumb.webp' }),
    ).toBeNull();
    expect(
      exampleMediaStructuredData({ ...baseVideo, thumbnail: 'data:image/png;base64,AAAA' }),
    ).toBeNull();

    // Missing publishedAt — even for a known catalog model with a catalog review date — must
    // omit VideoObject rather than substituting unrelated catalog/pricing review dates.
    const undatedCatalogVideo: GalleryExample = {
      ...baseVideo,
      publishedAt: undefined,
    };
    expect(seriesReviewDate(seedance)).toBeTruthy();
    expect(resolveExampleUploadDate(undatedCatalogVideo)).toBeUndefined();
    expect(exampleMediaStructuredData(undatedCatalogVideo)).toBeNull();
    expect(collectVideoObjectNodes(exampleDetailStructuredData(undatedCatalogVideo))).toEqual([]);
    expect(collectVideoObjectNodes(seriesStructuredData(seedance, [undatedCatalogVideo]))).toEqual(
      [],
    );

    // Unknown model with no publishedAt, or explicitly invalid publishedAt -> omit VideoObject.
    expect(
      exampleMediaStructuredData({
        ...baseVideo,
        modelId: 'unknown/model-not-in-catalog',
        publishedAt: undefined,
      }),
    ).toBeNull();
    expect(
      exampleMediaStructuredData({
        ...baseVideo,
        publishedAt: '2026-12-19T12:00:00',
      }),
    ).toBeNull();
  });

  it('supports kind="3d" (3DModel JSON-LD, .glb MIME, zero-WebGL hub thumbnails, vercel.json glb exclusion) and explicit license metadata', async () => {
    const sample3d: GalleryExample = {
      id: 'curated-3d-01',
      modelId: 'tripo/tripo-h3.5',
      operation: 'text-to-3d',
      title: 'Matte stoneware espresso mug',
      kind: '3d',
      src: '/playground-examples/tripo-h3-5-mug.glb',
      thumbnail: '/playground-examples/tripo-h3-5-mug.webp',
      publishedAt: '2026-12-25',
      settings: 'GLB · PBR 1K',
      prompt: 'Matte terracotta stoneware espresso mug with clean studio turntable lighting.',
    };
    const sampleResearchWorld: GalleryExample = {
      id: 'curated-world-lingbot-01',
      modelId: 'robbyant/lingbot-world-2',
      operation: 'world-session',
      title: 'Stone temple garden interactive world',
      kind: 'video',
      src: '/playground-examples/lingbot-world-2-garden.mp4',
      thumbnail: '/playground-examples/lingbot-world-2-garden.webp',
      publishedAt: '2026-12-25',
      settings: '960p · Non-commercial research only · 10s',
      license: 'CC BY-NC-SA 4.0 — non-commercial research only',
      prompt: 'Quiet stone temple garden with stepping stones over clear water.',
    };

    // 1. 3DModel JSON-LD & MIME inference & NON_IMAGE_MEDIA_EXT_RE guard.
    const node3d = exampleMediaStructuredData(sample3d) as Record<string, unknown> | null;
    expect(node3d).not.toBeNull();
    expect(node3d?.['@type']).toBe('3DModel');
    expect(node3d?.encodingFormat).toBe('model/gltf-binary');
    expect(node3d?.contentUrl).toBe('https://opengen.dev/playground-examples/tripo-h3-5-mug.glb');
    expect(node3d?.thumbnailUrl).toBe(
      'https://opengen.dev/playground-examples/tripo-h3-5-mug.webp',
    );

    // A .glb path must never be accepted as an image thumbnailUrl.
    const badThumbNode = exampleMediaStructuredData({
      ...sample3d,
      thumbnail: '/playground-examples/tripo-h3-5-mug.glb',
    }) as Record<string, unknown> | null;
    expect(badThumbNode?.thumbnailUrl).toBeUndefined();

    // 2. Research-only license attribution in JSON-LD, Markdown, and detail page.
    const worldNode = exampleMediaStructuredData(sampleResearchWorld) as Record<
      string,
      unknown
    > | null;
    expect(worldNode?.['@type']).toBe('VideoObject');
    expect(worldNode?.conditionsOfAccess).toBe('CC BY-NC-SA 4.0 — non-commercial research only');
    expect(worldNode?.license).toBe('https://creativecommons.org/licenses/by-nc-sa/4.0/');

    const hubMd = renderExamplesHubMarkdown('https://opengen.dev', [sample3d, sampleResearchWorld]);
    expect(hubMd).toContain('## 3D Examples (1)');
    expect(hubMd).toContain('1 3D');
    const detailMd = renderExampleDetailMarkdown(sampleResearchWorld, 'https://opengen.dev');
    expect(detailMd).toContain(
      '- **License / Usage Terms:** CC BY-NC-SA 4.0 — non-commercial research only',
    );

    // 3. Hub SSR renders 3D stat chip, 3D filter button, and .webp poster (never .glb in <img src>).
    await withEditionExamplesAsync([sample3d, sampleResearchWorld], async () => {
      const hubElement = await ui.ExamplesPage();
      const hubHtml = renderToStaticMarkup(hubElement);
      expect(hubHtml).toContain('AI Video, Image, Audio &amp; 3D Examples &amp; Prompts');
      expect(hubHtml).toContain('<span>3D</span>');
      expect(hubHtml).toContain('src="/playground-examples/tripo-h3-5-mug.webp"');
      expect(hubHtml).not.toContain('src="/playground-examples/tripo-h3-5-mug.glb"');

      const detailElement = await ui.ExampleDetailPage({
        params: Promise.resolve({ slug: exampleSlug(sampleResearchWorld) }),
      });
      const detailHtml = renderToStaticMarkup(detailElement);
      expect(detailHtml).toContain('CC BY-NC-SA 4.0 — non-commercial research only');
    });

    // 4. oss/apps/web/vercel.json excludes .glb/.gltf from the catch-all Vary-Accept route.
    const vercelConfig = JSON.parse(
      (await import('node:fs')).readFileSync(
        resolve(process.cwd(), 'apps/web/vercel.json'),
        'utf8',
      ),
    ) as { routes: Array<{ src: string }> };
    const catchAll = vercelConfig.routes.at(-1)!;
    expect(catchAll.src).toContain('glb|gltf');
    expect(new RegExp(catchAll.src).test('/tripo/preview.glb')).toBe(false);
  });
});
