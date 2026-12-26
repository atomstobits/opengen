import { afterAll, describe, expect, it, vi } from 'vitest';

// Read when the lists are built, so it has to be set before anything is imported.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_OPENGEN_UNRELEASED = '1';
});

import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const ossDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.code-video-ui-'));
const entry = join(temporary, 'ui.cjs');

await build({
  stdin: {
    contents: `
      export { catalog, getSeries } from '@media-router/catalog';
      export { matchingExamples, starterMedia } from './apps/web/app/example-library-core';
      export { ExampleGallery } from './apps/web/app/playground-gallery';
      export { prefillInput } from './apps/web/app/playground-prefill';
      export { computePlaygroundCostSummary } from './apps/web/app/playground-pricing';
      export { PlaygroundScreen } from './apps/web/app/playground/screen';
      export { buildSeriesPricingSummary } from './apps/web/app/series-pricing-summary';
    `,
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
  loader: { '.css': 'empty' },
  alias: {
    '@opengen/web-edition/client': resolve(ossDir, 'apps/web/app/edition-client-oss.ts'),
    '@opengen/web-edition': resolve(ossDir, 'apps/web/app/edition-oss.ts'),
  },
});

const ui = requireFromTest(entry) as typeof import('../apps/web/app/example-library-core') &
  typeof import('../apps/web/app/playground-gallery') &
  typeof import('../apps/web/app/playground-prefill') &
  typeof import('../apps/web/app/playground-pricing') &
  typeof import('../apps/web/app/playground/screen') &
  typeof import('../apps/web/app/series-pricing-summary') &
  typeof import('@media-router/catalog');

afterAll(() => rm(temporary, { recursive: true, force: true }));

const ownScript = 'opengen/blender-render';
const models = [
  'anthropic/claude-opus-5.6',
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-astra',
  ownScript,
];

describe('code to video on the website', () => {
  it.each(models)('lets a visitor load the example of %s', (modelId) => {
    const examples = ui.matchingExamples(ui.starterMedia, modelId, 'code-to-video');
    const html = renderToStaticMarkup(
      createElement(ui.ExampleGallery, {
        example: examples[0]!,
        examples,
        model: ui.catalog.models.find(({ id }) => id === modelId)!,
        items: [],
        preview: () => {},
        apply: () => {},
        disabled: false,
        suspended: false,
      }),
    );
    expect(html).toContain(modelId === ownScript ? 'Use script' : 'Use prompt');
  });

  it.each(models)('opens the Playground of %s with the text of its example', async (modelId) => {
    const operation = 'code-to-video';
    const [example] = ui.matchingExamples(ui.starterMedia, modelId, operation);
    const page = await ui.PlaygroundScreen({
      query: { model: modelId, operation, example: example!.id },
    });
    const { initialSample } = page.props.children[1].props.children.props;
    expect(initialSample).toMatchObject({ modelId, operation });
    const field = modelId === ownScript ? 'script' : 'prompt';
    expect(example![field]).toBeTruthy();
    expect(ui.prefillInput(initialSample)).toEqual({ [field]: example![field] });
  });

  it.each(models)('shows a price for %s before anything is typed', (modelId) => {
    const { estimatedCostMicros } = ui.computePlaygroundCostSummary({
      modelId,
      operation: 'code-to-video',
      input: {},
      catalog: ui.catalog,
    });
    expect(estimatedCostMicros).toBeGreaterThan(0);
  });

  it.each(['anthropic/claude-opus', 'openai/gpt-astra', ownScript])(
    'answers what %s costs',
    (seriesId) => {
      const [answer] = ui.buildSeriesPricingSummary(ui.getSeries(seriesId)!).proseSentences;
      expect(answer).toContain('$4.00 per GPU hour');
      expect(answer).not.toContain('unavailable');
    },
  );
});
