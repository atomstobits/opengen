import { build } from 'esbuild';
import { createRequire } from 'node:module';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getModel, getSeries, getSeriesForModel } from '@media-router/catalog';
import { buildModelConnectGuide, renderModelConnectMarkdown } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { renderSeriesMarkdown } from '../apps/web/app/agentic-markdown';
import { exampleSlug, starterMedia } from '../apps/web/app/example-library';
import { playgroundDestination, playgroundTargets } from '../apps/web/app/playground/targets';
import { sitemapPaths } from '../apps/web/app/seo';
import {
  buildSeriesPricingSummary,
  buildSeriesSeoDescription,
  buildSeriesSeoTitle,
} from '../apps/web/app/series-pricing-summary';

const NOT_FOUND = 'NEXT_NOT_FOUND_SENTINEL';
const IMAGE = 'openai/gpt-image-2';
const RAPID = 'tencent/hunyuan-3d-3.1-rapid';
const PRO = 'tencent/hunyuan-3d-3.1-pro';
const before = () => vi.setSystemTime(new Date('2026-12-28T00:00:00Z'));
const after = () => vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));

type Page<P> = (props: { params: Promise<P> }) => Promise<ReactElement>;
type Ui = {
  SeriesPage: Page<{ provider: string; series: string }>;
  SeriesImage: (props: {
    params: Promise<{ provider: string; series: string }>;
  }) => Promise<{ element: ReactElement }>;
  PlaygroundScreen: (props: { query: Record<string, string> }) => Promise<ReactElement>;
  ExamplesPage: () => Promise<ReactElement>;
  ExamplePage: Page<{ slug: string }>;
};
let ui: Ui;

beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `
        export { default as SeriesPage } from './apps/web/app/[provider]/[series]/page';
        export { default as SeriesImage } from './apps/web/app/[provider]/[series]/opengraph-image';
        export { PlaygroundScreen } from './apps/web/app/playground/screen';
        export { default as ExamplesPage } from './apps/web/app/examples/page';
        export { default as ExamplePage } from './apps/web/app/examples/[slug]/page';
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react/jsx-runtime'],
    plugins: [
      {
        name: 'stubs',
        setup(builder) {
          builder.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default {};' }));
          builder.onResolve({ filter: /^@opengen\/web-edition$/ }, ({ path }) => ({
            path,
            external: true,
          }));
          builder.onResolve({ filter: /^next\/(navigation|og)$/ }, ({ path }) => ({
            path,
            namespace: 'stub',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: `
              export function notFound() { throw new Error(${JSON.stringify(NOT_FOUND)}); }
              export function redirect(url) { throw new Error('REDIRECT:' + url); }
              export const permanentRedirect = redirect;
              export const usePathname = () => '/';
              export class ImageResponse { constructor(element) { this.element = element; } }
            `,
          }));
        },
      },
    ],
  });
  const baseRequire = createRequire(import.meta.url);
  const mod = { exports: {} as Ui };
  new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
    (id: string) => (id === '@opengen/web-edition' ? { webEdition } : baseRequire(id)),
    mod,
    mod.exports,
  );
  ui = mod.exports;
});

beforeEach(() => {
  vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');
  vi.useFakeTimers({ toFake: ['Date'] });
  before();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const seriesPage = async (id: string) => {
  const [provider, series] = id.split('/') as [string, string];
  return renderToStaticMarkup(
    await ui.SeriesPage({ params: Promise.resolve({ provider, series }) }),
  );
};
const playground = async (query: string) =>
  renderToStaticMarkup(
    await ui.PlaygroundScreen({ query: Object.fromEntries(new URLSearchParams(query)) }),
  );
const count = (html: string, text: string) => html.split(text).length - 1;
/** What a reader sees before the page body starts. */
const top = (html: string) => html.slice(0, html.indexOf('id="providers"'));
const card = (html: string, id: string) =>
  html
    .split('series-observation-note')[0]!
    .split('data-testid="series-variant"')
    .find((part) => part.includes(`data-model-id="${id}"`))!;
const pageLinks = [
  'href="/openai/gpt-image-2.6?variant=openai%2Fgpt-image-2.6-flare"',
  'href="/openai/gpt-image-2.6?variant=openai%2Fgpt-image-2.6-sunburst"',
  'href="/openai/gpt-image-2.5?variant=openai%2Fgpt-image-2.5-flare"',
];
const playgroundLinks = [
  'href="/playground?model=openai%2Fgpt-image-2.6-flare"',
  'href="/playground?model=openai%2Fgpt-image-2.6-sunburst"',
  'href="/playground?model=openai%2Fgpt-image-2.5-flare"',
];

describe('the page of a model that shuts down', () => {
  it('gives the date near the title and says once in the card what to do', async () => {
    const html = await seriesPage(IMAGE);
    const label = 'Deprecated · Shuts down 2027-02-10';
    expect(count(top(html), label)).toBe(1);
    expect(top(html)).toContain('href="#variant-openai-gpt-image-2"');
    const own = card(html, IMAGE);
    expect(count(own, label)).toBe(1);
    expect(own).toContain('2027-02-09 00:00 UTC');
    for (const link of pageLinks) expect(own).toContain(link);
    expect(own).toContain('GPT Image 2.6 Flare</a>');
    // The table has seven routes. The notice above it already gives the date.
    expect(own).toContain('<table');
    expect(own).not.toContain('Closes 2027');
    expect(own).not.toContain('This model shuts down');
  });

  it('keeps the closing date on a single route that its provider removes', async () => {
    const html = await seriesPage('tencent/hunyuan-3d-3.1');
    expect(card(html, PRO)).toContain('Closes 2027-02-07 00:00 UTC');
    expect(card(html, RAPID)).not.toContain('Closes 2027');
    expect(top(html)).toContain('Hunyuan 3D 3.1 Rapid: Deprecated · Shuts down 2027-02-08');
  });

  it.each([
    [IMAGE, '2027-02-10', pageLinks[0]!],
    ['openai/gpt-4o-mini-tts', '2027-01-06', 'href="/elevenlabs/flash-v2.5"'],
  ])('says that %s is retired and offers nothing to run', async (id, day, link) => {
    after();
    const html = await seriesPage(id);
    expect(count(html, `Retired · Shut down ${day}`)).toBe(1);
    expect(top(html)).toContain(`Retired · Shut down ${day}`);
    expect(top(html)).toContain(link);
    expect(html).toContain(getModel(id)!.description.slice(0, 40));
    for (const gone of [
      'id="estimate"',
      'href="#estimate"',
      'id="connect"',
      'href="#connect"',
      '<table',
      'Provider order',
      'See provider pricing',
      'Which providers are listed?',
      'serving provider',
      'in Playground',
      `/playground?model=${encodeURIComponent(id)}`,
      'maxCostMicros',
    ])
      expect(html, gone).not.toContain(gone);
    expect(html).not.toMatch(/\b0 (?:variant|provider)/);
  });

  it.each([
    ['qwen/qwen3-tts', 'qwen/qwen3-tts-flash'],
    ['alibaba/cosyvoice-v3', 'alibaba/cosyvoice-v3-plus'],
    ['tencent/hunyuan-3d-3.1', RAPID],
  ])('lets a live model lead on %s once %s is retired', async (seriesId, retired) => {
    after();
    const live = getSeries(seriesId)!.modelIds.find((id) => id !== retired)!;
    const html = await seriesPage(seriesId);
    expect([...html.matchAll(/data-model-id="([^"]+)" data-media/g)].map(([, id]) => id)).toEqual([
      live,
      retired,
    ]);
    expect(top(html)).toContain('<span>1 variant</span>');
    expect(top(html)).toMatch(/Retired · Shut down 2027-0/);
    expect(/href="([^"]+)"[^>]*>Model source/.exec(top(html))?.[1]).toBe(
      getModel(live)!.source.url,
    );
    const connect = html.slice(html.indexOf('id="connect"'), html.indexOf('id="about"'));
    expect(connect).toContain(live);
    expect(connect).not.toContain(`"${retired}"`);
    const own = card(html, retired);
    expect(own).toContain('Retired · Shut down');
    expect(own).not.toContain('<table');
    expect(own).not.toContain('href="#connect"');
    expect(own).not.toContain('/playground?');
    expect(own).not.toContain('in Playground');
    expect(own).not.toMatch(/\b0 provider/);
  });

  it('leaves the links to other models once it is retired', async () => {
    const link = `href="/${IMAGE}"`;
    expect(await seriesPage('openai/gpt-image-2.6')).toContain(link);
    after();
    expect(await seriesPage('openai/gpt-image-2.6')).not.toContain(link);
    expect(await seriesPage('kling/kling-image-4')).not.toContain(link);
  });

  it('says retired in the preview image, without counting zero providers', async () => {
    const image = async () => {
      const { element } = await ui.SeriesImage({
        params: Promise.resolve({ provider: 'openai', series: 'gpt-image-2' }),
      });
      return renderToStaticMarkup(element);
    };
    expect(await image()).toContain('Serving providers');
    after();
    const html = await image();
    expect(html).toContain('Retired');
    expect(html).toContain('Shutdown date 2027-02-10');
    expect(html).not.toMatch(/Serving provider|Regional route|Exact variant/);
  });

  it('answers search with what to use instead of a price', () => {
    after();
    const series = getSeries(IMAGE)!;
    const summary = buildSeriesPricingSummary(series);
    expect(summary.proseSentences).toEqual([
      'GPT Image 2 is retired, and OpenGen takes no new jobs on it. Its shutdown date is 2027-02-10. Use GPT Image 2.6 Flare, GPT Image 2.6 Sunburst, or GPT Image 2.5 Flare instead.',
    ]);
    expect(buildSeriesSeoTitle(series, summary)).toBe('GPT Image 2 API & MCP: Retired | OpenGen');
    expect(buildSeriesSeoDescription(series, summary)).toBe(
      'GPT Image 2 is retired. Its shutdown date is 2027-02-10. Use GPT Image 2.6 Flare, GPT Image 2.6 Sunburst, or GPT Image 2.5 Flare instead.',
    );
    const mixed = getSeries('qwen/qwen3-tts')!;
    expect(buildSeriesPricingSummary(mixed)).toMatchObject({ variantCount: 1 });
    expect(buildSeriesPricingSummary(mixed)).not.toHaveProperty('retired');
  });
});

describe('the connect guide of a retired model', () => {
  const guide = () => buildModelConnectGuide({ modelId: IMAGE, origin: 'https://opengen.dev' });

  it('names the models to use instead and gives no code to submit', () => {
    expect(guide().codeTabs).toHaveLength(5);
    after();
    const { agentPrompt, codeTabs, steps, hasActiveRoutes } = guide();
    expect(hasActiveRoutes).toBe(false);
    expect(codeTabs).toEqual([]);
    for (const text of [agentPrompt, renderModelConnectMarkdown(guide(), 'https://opengen.dev')]) {
      expect(text).toContain('openai/gpt-image-2.6-flare');
      expect(text).toContain('2027-02-10');
      expect(text).not.toMatch(/sibling|0 active serving|\/v1\/generations|Template only|\bbash\b/);
    }
    expect(steps.map(({ endpoint }) => endpoint)).toEqual([
      'GET /v1/models/openai/gpt-image-2.6-flare',
    ]);
  });
});

describe('the Playground and a model that shuts down', () => {
  it('shows one notice with the date and opens a replacement in the Playground', async () => {
    const html = await playground(`model=${IMAGE}`);
    expect(count(html, 'Deprecated · Shuts down 2027-02-10')).toBe(1);
    for (const link of playgroundLinks) expect(html).toContain(link);
    expect(html).not.toContain('This model shuts down');
  });

  it('opens a model that stays when a link names only the task', async () => {
    for (const day of [before, after]) {
      day();
      expect(await playground('operation=text-to-image')).toContain(
        'data-value="openai/gpt-image-2.5-flare"',
      );
    }
  });

  it.each([
    `model=${IMAGE}`,
    `model=${IMAGE}&operation=text-to-image`,
    `route=openai-undisclosed/openai-gpt-image-2`,
    `model=${IMAGE}&route=fal-undisclosed/openai-gpt-image-2&operation=image-edit`,
    `model=${IMAGE}&operation=text-to-image&sample=1K`,
    `model=${IMAGE}&operation=text-to-image&example=any`,
  ])('says that the model is retired for an old link with %s', async (query) => {
    after();
    const html = await playground(query);
    expect(html).toMatch(/<h1[^>]*>GPT Image 2 is retired<\/h1>/);
    expect(html).toContain('Retired · Shut down 2027-02-10');
    for (const link of playgroundLinks) expect(html).toContain(link);
    // It never opens another model by itself.
    expect(html).not.toContain('Choose generation model');
  });

  it('says that one route is closed and opens the model on another provider', async () => {
    after();
    const html = await playground(`model=${PRO}&route=fal-undisclosed/tencent-hunyuan-3d-3.1-pro`);
    expect(html).toContain(
      'This route is closed. Its provider set 2027-02-08 as the removal date.',
    );
    expect(html).toContain(`href="/playground?model=${encodeURIComponent(PRO)}"`);
    expect(html).not.toContain('Choose generation model');
    expect(await playground(`model=${PRO}`)).toContain('Choose generation model');
  });

  it('still answers 404 for what never existed', async () => {
    after();
    for (const query of [
      'model=missing/model',
      'route=missing/route',
      `model=${IMAGE}&operation=unknown`,
      `model=${PRO}&route=openai-undisclosed/openai-gpt-image-2`,
      'model=kling/kling-image-4.0&operation=text-to-video',
    ])
      await expect(playground(query), query).rejects.toThrow(NOT_FOUND);
  });

  it('stops sending visitors to the ready-made page at the closing moment', () => {
    const own = new URLSearchParams({ model: IMAGE });
    const task = new URLSearchParams({ model: IMAGE, operation: 'image-edit' });
    const params = { provider: 'openai', model: 'gpt-image-2', operation: 'image-edit' };
    expect(playgroundDestination(own)).toBe(`/playground/selection/${IMAGE}/text-to-image`);
    expect(playgroundDestination(task)).toBe(`/playground/selection/${IMAGE}/image-edit`);
    vi.setSystemTime(new Date('2027-02-09T00:00:00Z'));
    expect(playgroundDestination(own)).toBe('/playground/selection');
    expect(playgroundDestination(task)).toBe('/playground/selection');
    // Its own address keeps answering, with the notice.
    expect(playgroundTargets()).toContainEqual(params);
  });
});

describe('an example made with a retired model', () => {
  const example = starterMedia.find(({ modelId }) => modelId === IMAGE)!;
  const slug = exampleSlug(example);
  const page = async () =>
    renderToStaticMarkup(await ui.ExamplePage({ params: Promise.resolve({ slug }) }));

  it('keeps its page with a note, and leaves the lists', async () => {
    const tryLink = `/playground?model=${encodeURIComponent(IMAGE)}`;
    const label = 'Deprecated · Shuts down 2027-02-10';
    const now = await page();
    expect(now).toContain(tryLink);
    expect(now).toContain(`<strong>${label}</strong>`);
    expect(now).toMatch(/href="\/openai\/gpt-image-2\.6[^"]*">GPT Image 2\.6 Flare</);
    const card = renderToStaticMarkup(await ui.ExamplesPage())
      .split('<article')
      .slice(1)
      .find((part) => part.includes(slug))!;
    expect(card).toContain(label);
    after();
    const html = await page();
    expect(html).toContain(example.title);
    expect(html).toContain('Made with GPT Image 2, which is now retired.');
    expect(html).not.toContain(tryLink);
    expect(html).toContain(`/examples/${slug}.md`);
    expect(renderToStaticMarkup(await ui.ExamplesPage())).not.toContain(slug);
    await expect(ui.ExamplePage({ params: Promise.resolve({ slug: 'missing' }) })).rejects.toThrow(
      NOT_FOUND,
    );
  });

  it.each([IMAGE, RAPID])(
    'stays findable from the page of %s, without a way to run it',
    async (id) => {
      const made = starterMedia.find(({ modelId }) => modelId === id)!;
      const path = `/examples/${exampleSlug(made)}`;
      const tryLink = `aria-label="Try in Playground · ${made.title}"`;
      const series = getSeriesForModel(id)!;
      expect(await seriesPage(series.id)).toContain(tryLink);
      after();
      const html = await seriesPage(series.id);
      expect(html).toContain(`href="${path}"`);
      expect(html).not.toContain(tryLink);
      expect(html).toContain(`${getModel(id)!.name} (retired)`);
      expect(renderSeriesMarkdown(series, 'https://opengen.dev')).toContain(`${path}.md`);
      expect(sitemapPaths()).toContain(path);
    },
  );
});
