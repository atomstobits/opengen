import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { catalog, getModelDetail, getSeriesForModel } from '@media-router/catalog';
import { modelLifecycles } from '@media-router/contracts';
import { renderSeriesMarkdownShell } from '../apps/web/app/agentic-markdown';

let AudioCapabilities: typeof import('../apps/web/app/audio-capabilities').AudioCapabilities;
beforeAll(async () => {
  const result = await build({
    entryPoints: ['apps/web/app/audio-capabilities.tsx'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    outdir: 'unused',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'],
    loader: { '.css': 'empty' },
  });
  const mod = { exports: {} as { AudioCapabilities: typeof AudioCapabilities } };
  new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
    createRequire(import.meta.url),
    mod,
    mod.exports,
  );
  ({ AudioCapabilities } = mod.exports);
});

const lifecycle = (id: string) => getModelDetail(id)!.model.lifecycle;
const notice = (id: string) =>
  renderToStaticMarkup(createElement(AudioCapabilities, { model: getModelDetail(id)!.model }));

describe('models that their maker is withdrawing', () => {
  it.each([
    ['openai/gpt-4o-mini-tts', '2027-01-06'],
    ['openai/gpt-image-2', '2027-02-10'],
    ['alibaba/cosyvoice-v3-plus', '2027-03-01'],
    ['qwen/qwen3-tts-flash', '2027-03-01'],
  ])('gives the day %s stops', (id, day) => {
    expect(lifecycle(id)).toMatchObject({ status: 'deprecated', shutdownOn: day });
    expect(notice(id)).toContain(`Shuts down ${day}`);
  });

  it.each(['google/nano-banana-2', 'google/gemini-omni-1.1-flash', 'elevenlabs/turbo-v2.5'])(
    'marks %s without inventing a date',
    (id) => {
      expect(lifecycle(id)).toMatchObject({ status: 'deprecated' });
      expect(lifecycle(id)).not.toHaveProperty('shutdownOn');
      expect(notice(id)).toContain('Deprecated</strong>');
    },
  );

  it.each(Object.entries(modelLifecycles))(
    'says the same about %s in the Markdown model page',
    (id, { shutdownOn, recommendation, source }) => {
      const { variantsSection } = renderSeriesMarkdownShell(getSeriesForModel(id)!);
      const own = variantsSection.split('\n### ').find((block) => block.includes(`(\`${id}\`)`))!;
      expect(own).toContain(
        `> **Deprecated${shutdownOn ? `. Shuts down ${shutdownOn}` : ''}.** ${recommendation}`,
      );
      expect(own).toContain(source.url);
    },
  );

  it('shows no notice for a model that stays', () => {
    expect(lifecycle('google/nano-banana-3')).toBeUndefined();
    expect(notice('google/nano-banana-3')).toBe('');
  });

  it('marks only models in the catalog, each with the maker’s page', () => {
    const ids = catalog.models.map(({ id }) => id);
    for (const [id, { source, recommendation }] of Object.entries(modelLifecycles)) {
      expect(ids).toContain(id);
      expect(source.url).toMatch(/^https:/);
      expect(recommendation).not.toBe('');
    }
  });
});
