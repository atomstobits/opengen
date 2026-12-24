import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { DOC_PAGES } from '@media-router/docs';

// Same approach as first-request-ui.test.ts: compile the real component, then render it.
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.quickstart-page-'));
const entry = join(temporary, 'page.cjs');
await build({
  stdin: {
    contents: `export {DocPageView} from './apps/web/app/docs/doc-page-view';`,
    resolveDir: join(import.meta.dirname, '..'),
    loader: 'tsx',
  },
  alias: {
    '@opengen/web-edition/client': join(
      import.meta.dirname,
      '../apps/web/app/edition-client-oss.ts',
    ),
    '@opengen/web-edition': join(import.meta.dirname, '../apps/web/app/edition-oss.ts'),
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next', 'next/*'],
  loader: { '.css': 'empty' },
});
const { DocPageView } = requireFromTest(
  entry,
) as typeof import('../apps/web/app/docs/doc-page-view');
afterAll(() => rm(temporary, { recursive: true, force: true }));

describe('the quickstart page', () => {
  const page = DOC_PAGES.find(({ frontmatter }) => frontmatter.slug === 'quickstart')!;
  const html = renderToStaticMarkup(createElement(DocPageView, { page, breadcrumbs: [] }));
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));

  it('shows the way to a first image before the price table and its paid sample', () => {
    const at = (text: string) => {
      expect(main, text).toContain(text);
      return main.indexOf(text);
    };
    expect(at('id="make-your-first-image"')).toBeLessThan(at('Create key and copy the command'));
    expect(at('Create key and copy the command')).toBeLessThan(at('id="compare"'));
    expect(at('id="compare"')).toBeLessThan(at('id="set-your-key-once"'));
  });

  it('shows every section once, in the order of the page list', () => {
    const ids = page.headings.map(({ id }) => id);
    for (const id of ids) expect(main.split(`id="${id}"`), id).toHaveLength(2);
    const outline = [...html.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id!);
    const listed = [...new Set(outline)].filter((id) => id === 'compare' || ids.includes(id));
    expect(listed.slice(0, 3)).toEqual(['make-your-first-image', 'compare', 'set-your-key-once']);
  });
});
