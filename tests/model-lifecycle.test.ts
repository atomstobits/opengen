import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog, getModelDetail, getSeriesForModel } from '@media-router/catalog';
import { modelLifecycles } from '@media-router/contracts';
import { renderSeriesMarkdownShell } from '../apps/web/app/agentic-markdown';

let ui: typeof import('../apps/web/app/audio-capabilities');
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
  const mod = { exports: {} as typeof ui };
  new Function('require', 'module', 'exports', result.outputFiles[0]!.text)(
    createRequire(import.meta.url),
    mod,
    mod.exports,
  );
  ui = mod.exports;
});

// The words change on the closing day. These cases are about the time before it.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-28T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

const lifecycle = (id: string) => getModelDetail(id)!.model.lifecycle;
const notice = (id: string) =>
  renderToStaticMarkup(
    createElement(ui.LifecycleNotice, {
      model: getModelDetail(id)!.model,
      replacements: [
        { id: 'a/one', name: 'One', href: '/a/one' },
        { id: 'a/two', name: 'Two', href: '/a/two' },
        { id: 'a/three', name: 'Three', href: '/a/three' },
      ],
    }),
  );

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

  it('says from when it takes no new jobs, then since when, and links what to use', () => {
    const html = () => notice('openai/gpt-image-2');
    const links =
      'On OpenGen, use <a href="/a/one">One</a>, <a href="/a/two">Two</a> or <a href="/a/three">Three</a>.';
    expect(html()).toContain('OpenGen takes no new jobs on it from 2027-02-09 00:00 UTC.');
    expect(html()).toContain(links);
    vi.setSystemTime(new Date('2027-02-09T00:00:00Z'));
    expect(html()).toContain('<strong>Retired · Shut down 2027-02-10</strong>');
    expect(html()).toContain('OpenGen has taken no new jobs on it since 2027-02-09 00:00 UTC.');
    expect(html()).toContain(links);
  });

  it('shows no empty Playground list for an audio model without routes', () => {
    const { model } = getModelDetail('openai/gpt-4o-mini-tts')!;
    const html = (operations: ['text-to-speech'] | []) =>
      renderToStaticMarkup(createElement(ui.AudioCapabilities, { model, operations }));
    expect(html(['text-to-speech'])).toContain('in Playground');
    expect(html([])).toContain('GPT-4o mini TTS capabilities');
    expect(html([])).not.toContain('<nav');
  });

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
