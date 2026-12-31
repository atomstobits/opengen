import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { Model } from '@media-router/contracts';
import type { GalleryExample } from '../apps/web/app/example-slug.js';
import { mobilePane } from '../apps/web/app/mobile-pane.js';

const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.playground-narrow-layout-'));
const bundle = join(temporary, 'ui.cjs');
await build({
  stdin: {
    contents: `
      export * from './apps/web/app/example-row';
      export { ExampleGallery } from './apps/web/app/playground-gallery';
    `,
    resolveDir: resolve(import.meta.dirname, '..'),
    loader: 'tsx',
  },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
  loader: { '.css': 'empty' },
});
const { ExampleGallery, ExampleRow, exampleBadge } = requireFromTest(
  bundle,
) as typeof import('../apps/web/app/example-row.js') &
  typeof import('../apps/web/app/playground-gallery.js');
afterAll(() => rm(temporary, { recursive: true, force: true }));

const model = (id: string): Model => catalog.models.find((entry) => entry.id === id)!;
const seedance = model('bytedance/seedance-2.6');
const other = model('minimax/h3-max');

function example(id: string, overrides: Partial<GalleryExample> = {}): GalleryExample {
  return {
    id,
    modelId: seedance.id,
    operation: 'text-to-video',
    title: `Example ${id}`,
    kind: 'video',
    src: `/media/${id}.mp4`,
    thumbnail: `/media/${id}.webp`,
    settings: '720p · 16:9 · 25s',
    prompt: `Prompt ${id}`,
    ...overrides,
  };
}
const idea = (id: string) => {
  const entry = example(id, { modelId: other.id });
  return { model: other, text: entry.prompt!, example: entry };
};
const row = (examples: GalleryExample[], ideas: ReturnType<typeof idea>[]) =>
  renderToStaticMarkup(
    createElement(ExampleRow, {
      model: seedance,
      examples,
      ideas,
      preview: () => undefined,
      seeAll: () => undefined,
    }),
  );

describe('example row on narrow screens', () => {
  it("lists the model's own examples before ideas from other models", () => {
    const html = row([example('own')], [idea('borrowed')]);
    expect(html.indexOf('Made with Seedance 2.6')).toBeGreaterThan(-1);
    expect(html.indexOf('Ideas from other models')).toBeGreaterThan(html.indexOf('Example own'));
    expect(html.indexOf(other.name)).toBeGreaterThan(html.indexOf('Ideas from other models'));
  });

  it('shows only ideas for a model without an example of its own', () => {
    const html = row([], [idea('borrowed')]);
    expect(html).not.toContain('Made with');
    expect(html).toContain('Ideas from other models');
  });

  it('takes no space when there is nothing to show', () => {
    expect(row([], [])).toBe('');
  });

  it('offers the whole list only when some ideas are left out', () => {
    const ideas = Array.from({ length: 9 }, (_, index) => idea(`idea-${index}`));
    const long = row([], ideas);
    expect(long.match(/Preview example from/g)).toHaveLength(6);
    expect(long).toContain('See all 9');
    expect(row([], ideas.slice(0, 6))).not.toContain('See all');
  });

  it('names the example, its model and its length for a screen reader', () => {
    const html = row([example('own')], [idea('borrowed')]);
    expect(html).toContain('aria-label="Preview example: Example own, 25s"');
    expect(html).toContain(
      `aria-label="Preview example from ${other.name} · Example borrowed, 25s"`,
    );
  });

  it('loads small pictures only, and never a video that has a poster', () => {
    const html = row([example('own')], [idea('borrowed')]);
    expect(html).not.toContain('<video');
    expect(html).not.toContain('.mp4');
    const pictures = html.match(/<img[^>]*src="\/media\/[^>]*>/g) ?? [];
    expect(pictures).toHaveLength(2);
    // First mobile thumbnail is eager + high priority (guarded by a desktop empty <source>),
    // avoiding conflicting loading="lazy" + fetchPriority="high" without downloading on desktop.
    expect(pictures[0]).toContain('loading="eager"');
    expect(pictures[0]).toContain('fetchPriority="high"');
    expect(html).toContain('<source media="(min-width: 961px)" srcSet="data:image/gif;base64,');
    expect(pictures[1]).toContain('loading="lazy"');
  });

  it.each([
    ['video', '720p · 4 seconds · 16:9 · Audio on', '4s'],
    ['video', '720p · 16:9 · 25s', '25s'],
    ['audio', 'George · 37s', '37s'],
    ['video', 'source duration · 720p', null],
    ['3d', 'GLB · Textured', '3D'],
    ['image', '2K · 16:9', null],
  ] as const)('labels a %s example with "%s" as %s', (kind, settings, badge) => {
    expect(exampleBadge(example('badge', { kind, settings }))).toBe(badge);
  });
});

describe('the gallery that a narrow screen hides', () => {
  const gallery = (entry: GalleryExample) =>
    renderToStaticMarkup(
      createElement(ExampleGallery, {
        example: entry,
        examples: [entry],
        model: seedance,
        items: [],
        preview: () => undefined,
        apply: () => undefined,
        disabled: false,
        suspended: false,
      }),
    );

  it('offers a narrow screen the small picture that its row already shows', () => {
    const html = gallery(
      example('photo', {
        kind: 'image',
        operation: 'text-to-image',
        src: '/media/photo-full.webp',
      }),
    );
    expect(html).toMatch(
      /<picture><source media="\(max-width: 960px\)" srcSet="\/media\/photo\.webp"\/><img[^>]*src="\/media\/photo-full\.webp"/,
    );
  });

  it('asks only wide screens to fetch the large picture early', () => {
    const html = gallery(
      example('photo', {
        kind: 'image',
        operation: 'text-to-image',
        src: '/media/photo-full.webp',
      }),
    );
    const early = html.match(/<link[^>]*rel="preload"[^>]*photo-full[^>]*>/g) ?? [];
    expect(early).toHaveLength(1);
    expect(early[0]).toContain('media="(min-width: 961px)"');
  });

  it('does not start a sound before it knows that the screen is wide', () => {
    const html = gallery(
      example('voice', { kind: 'audio', operation: 'text-to-speech', src: '/media/voice.mp3' }),
    );
    expect(html).toMatch(/<audio[^>]*preload="none"/);
  });
});

describe('the pane a narrow screen shows', () => {
  it.each(['input', 'result', 'history'] as const)(
    'keeps the form and hides the tabs when there is nothing to switch to (%s)',
    (chosen) => {
      expect(mobilePane({ chosen, hasOutput: false, hasHistory: false })).toEqual({
        tabs: false,
        pane: 'input',
      });
    },
  );

  it('shows the result that the visitor chose', () => {
    expect(mobilePane({ chosen: 'result', hasOutput: true, hasHistory: false })).toEqual({
      tabs: true,
      pane: 'result',
    });
  });

  it('returns to the form when the result is gone but the history is open', () => {
    expect(mobilePane({ chosen: 'result', hasOutput: false, hasHistory: true })).toEqual({
      tabs: true,
      pane: 'input',
    });
  });

  it('shows the history while it is open', () => {
    expect(mobilePane({ chosen: 'history', hasOutput: false, hasHistory: true })).toEqual({
      tabs: true,
      pane: 'history',
    });
  });

  it('shows the result when a job was opened from the history', () => {
    expect(mobilePane({ chosen: 'history', hasOutput: true, hasHistory: false })).toEqual({
      tabs: true,
      pane: 'result',
    });
  });
});
