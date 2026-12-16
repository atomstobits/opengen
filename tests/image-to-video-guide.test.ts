import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { catalog, getModelRoutes, getSeries } from '@media-router/catalog';
import {
  getGenerationDefinition,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import { getGuideBySlug, renderDocPageMarkdown } from '@media-router/docs';

const origin = 'https://opengen.dev';
// Match the existing operations UI fixtures. Next preserves JSX in its local tsconfig.
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.guide-ui-'));
const entry = join(temporary, 'guide.cjs');
await build({
  stdin: {
    contents: [
      `export { default as GuideDetailPage, generateMetadata } from './apps/web/app/docs/guides/[slug]/page';`,
      `export { renderInlineMarkdown } from './apps/web/app/docs/markdown-article';`,
      `export { default as ModelSeriesPage } from './apps/web/app/[provider]/[series]/page';`,
      `export { SeriesWalkthroughCallout } from './apps/web/app/series-query-sync';`,
    ].join(' '),
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/link', 'next/navigation'],
  loader: { '.css': 'empty' },
});
vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
const {
  GuideDetailPage,
  generateMetadata,
  renderInlineMarkdown,
  ModelSeriesPage,
  SeriesWalkthroughCallout,
} = createRequire(import.meta.url)(entry) as {
  GuideDetailPage: typeof import('../apps/web/app/docs/guides/[slug]/page').default;
  generateMetadata: typeof import('../apps/web/app/docs/guides/[slug]/page').generateMetadata;
  renderInlineMarkdown: typeof import('../apps/web/app/docs/markdown-article').renderInlineMarkdown;
  ModelSeriesPage: typeof import('../apps/web/app/[provider]/[series]/page').default;
  SeriesWalkthroughCallout: typeof import('../apps/web/app/series-query-sync').SeriesWalkthroughCallout;
};
vi.unstubAllEnvs();
afterAll(() => rm(temporary, { recursive: true, force: true }));
beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', origin));
afterEach(() => vi.unstubAllEnvs());

describe('canonical image-to-video walkthrough', () => {
  it('renders the single-source Markdown guide, AgentPromptBox, Supported Models, and canonical JSON examples', async () => {
    const page = getGuideBySlug('image-to-video');
    expect(page).toBeDefined();
    const markdown = renderDocPageMarkdown(page!, origin);
    expect(markdown).toContain('## Agent Prompt');
    expect(markdown).toContain('## Supported Models');

    const jsonBlocks = page!.blocks.flatMap((block) =>
      block.type === 'code' && block.language === 'json'
        ? [block.code]
        : block.type === 'code-tabs'
          ? block.tabs.filter((tab) => tab.language === 'json').map((tab) => tab.code)
          : [],
    );
    expect(jsonBlocks.length).toBeGreaterThanOrEqual(3);
    for (const raw of jsonBlocks) {
      const parsed = JSON.parse(raw.replaceAll('{{ORIGIN}}', origin)) as Record<string, unknown>;
      if (parsed.modelId && parsed.operation && parsed.input) {
        const { idempotencyKey: _key, waitMs: _wait, ...canonical } = parsed;
        expect(() => parseGenerationRequest(canonical)).not.toThrow();
      }
      if (parsed.tool === 'generate' && parsed.arguments && typeof parsed.arguments === 'object') {
        const {
          idempotencyKey: _key,
          waitMs: _wait,
          ...canonical
        } = parsed.arguments as Record<string, unknown>;
        expect(() => parseGenerationRequest(canonical)).not.toThrow();
      }
    }

    const rendered = await GuideDetailPage({
      params: Promise.resolve({ slug: 'image-to-video' }),
    });
    const html = renderToStaticMarkup(rendered);
    expect(html).toContain(`<h1>${page!.frontmatter.h1}</h1>`);
    expect(html).toContain('data-testid="agent-prompt-box"');
    expect(html).toContain('href="/docs/guides/image-to-video.md"');
    expect(html).toContain('data-testid="supported-models-section"');
    expect(html).toContain(
      'href="/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5&amp;operation=image-to-video#variant-bytedance-seedance-2.5"',
    );
    expect(html).toContain('opengen job recover --idempotency-key');
    expect(html).not.toContain('docs/AGENT-QUALIFICATION');

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: 'image-to-video' }),
    });
    expect(metadata.alternates?.canonical).toBe(`${origin}/docs/guides/image-to-video`);
  });

  it('escapes HTML tags and strips unsafe URL protocols in inline Markdown rendering', () => {
    const html = renderToStaticMarkup(
      createElement(
        'p',
        null,
        renderInlineMarkdown(
          '<script>bad()</script> [clients](/docs/clients) [local](https://opengen.dev/docs/mcp#tools) [foreign](https://other.example/) [unsafe](javascript:bad)',
          origin,
        ),
      ),
    );
    expect(html).toContain('&lt;script&gt;bad()&lt;/script&gt;');
    expect(html).toContain('href="/docs/clients"');
    expect(html).toContain('href="/docs/mcp#tools"');
    expect(html).toContain('href="https://other.example/" target="_blank" rel="noreferrer"');
    expect(html).not.toContain('href="javascript:');
  });

  it.each([
    ['bytedance', 'seedance-2.5', undefined, true],
    ['openai', 'gpt-image-2', undefined, false],
    ['xai', 'grok-imagine-video', 'xai/grok-imagine-video', false],
    ['xai', 'grok-imagine-video', 'xai/grok-imagine-video-1.5', true],
    ['minimax', 'h3', 'fal/h3-max-turbo', true],
    ['qwen', 'image-2.1', undefined, false],
  ])(
    'shows the first-frame walkthrough callout only when the selected variant supports a first frame',
    async (provider, seriesSlug, variant, expected) => {
      if (!variant) {
        const page = await ModelSeriesPage({
          params: Promise.resolve({ provider, series: seriesSlug }),
        });
        const html = renderToStaticMarkup(page);
        expect(html.includes('Follow the image-to-video walkthrough')).toBe(expected);
        if (expected) {
          expect(html).toContain('href="/docs/guides/image-to-video"');
        }
        return;
      }

      const series = getSeries(`${provider}/${seriesSlug}`)!;
      const routes = series.modelIds.flatMap((modelId) => getModelRoutes(modelId, catalog));
      const firstFrameModelIds = [
        ...new Set(
          routes
            .filter(
              (route) =>
                route.operations.includes('image-to-video') &&
                getGenerationDefinition(route.modelId, 'image-to-video')?.capabilities.frames.first,
            )
            .map((route) => route.modelId),
        ),
      ];
      const html = renderToStaticMarkup(
        createElement(SeriesWalkthroughCallout, {
          firstFrameModelIds,
          selectedVariant: variant,
        }),
      );
      expect(html.includes('Follow the image-to-video walkthrough')).toBe(expected);
      if (expected) {
        expect(html).toContain('href="/docs/guides/image-to-video"');
      }
    },
  );
});
