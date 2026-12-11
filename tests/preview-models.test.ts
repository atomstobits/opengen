import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  catalog,
  getModel,
  getModelProvider,
  getModelProviderPreviewSeries,
  getPreviewModelSeries,
  getSeries,
  modelProviders,
  modelSeries,
  previewModelSeries,
  resolvePreviewMediaUrl,
  searchCatalog,
  validateCatalog,
  validatePreviewModels,
} from '@media-router/catalog';
import { previewModelSeries as subpathPreviewSeries } from '@media-router/catalog/preview-models';
import { buildPreviewModelAgentPrompt } from '@media-router/docs';
import {
  isKnownWebRoute,
  renderModelsCatalogMarkdown,
  renderPreviewSeriesMarkdown,
  renderProviderMarkdown,
  resolveMarkdownRoute,
} from '../apps/web/app/agentic-markdown';
import { GET as getLlmsTxt } from '../apps/web/app/llms.txt/route';
import {
  previewSeriesMetadata,
  previewSeriesStructuredData,
  sitemapPaths,
} from '../apps/web/app/seo';

const rootDir = resolve(import.meta.dirname, '..');

describe('preview model system and Kling 4.5 Preview', () => {
  it('validates cleanly and keeps @media-router/catalog/preview-models free of runtime imports', async () => {
    expect(subpathPreviewSeries).toBe(previewModelSeries);
    expect(validatePreviewModels(modelProviders, modelSeries, catalog.models)).toEqual([]);
    expect(validateCatalog()).toEqual([]);

    const source = await readFile(
      resolve(rootDir, 'packages/catalog/src/preview-models.ts'),
      'utf8',
    );
    const importLines = source
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('import '));
    expect(importLines.length).toBeGreaterThan(0);
    for (const line of importLines) {
      expect(line.startsWith('import type ')).toBe(true);
    }
  });

  it('registers kling/kling-4.5 with 12 showcase clips, draft comparison, and mandatory creator attributions', () => {
    const preview = getPreviewModelSeries('kling/kling-4.5');
    expect(preview).toBeDefined();
    expect(preview!.status).toBe('preview');
    expect(preview!.apiAvailability).toBe('coming-soon');
    expect(preview!.showcase).toHaveLength(12);
    expect(preview!.categories).toHaveLength(6);
    expect(getModelProviderPreviewSeries('kling').map((item) => item.id)).toContain(
      'kling/kling-4.5',
    );

    const draftCase = preview!.showcase.find((clip) => clip.slug === 'draft-upgrade-showcase');
    expect(draftCase?.draftVariant?.resolutionLabel).toBe('480p');
    expect(draftCase?.creator.name).toBe('@ironstrawinc');
    expect(draftCase?.creator.external).toBe(true);

    const externalCreators = preview!.showcase
      .filter((clip) => clip.creator.external)
      .map((clip) => clip.creator.name);
    expect(externalCreators).toEqual(
      expect.arrayContaining(['@ironstrawinc', '清 / Aria', 'Stevie Mac', '希希叔叔 / xixisusu']),
    );

    expect(
      resolvePreviewMediaUrl(
        'previews/kling-4.5/v1/volcano-duel/video.mp4',
        'https://media.opengen.dev/',
      ),
    ).toBe('https://media.opengen.dev/previews/kling-4.5/v1/volcano-duel/video.mp4');
  });

  it('keeps preview models strictly excluded from executable catalog models, series, and search', () => {
    for (const preview of previewModelSeries) {
      expect(getModel(preview.id)).toBeUndefined();
      expect(getSeries(preview.id)).toBeUndefined();
      expect(catalog.models.some((model) => model.id === preview.id)).toBe(false);
      expect(catalog.routes.some((route) => route.modelId === preview.id)).toBe(false);
    }
    expect(searchCatalog('kling-4.5')).toEqual([]);
  });

  it('exposes /kling/kling-4.5 across Markdown twins, SEO metadata, sitemap, and llms.txt', async () => {
    const preview = getPreviewModelSeries('kling/kling-4.5')!;
    const klingProvider = getModelProvider('kling')!;

    expect(isKnownWebRoute('/kling/kling-4.5')).toBe(true);
    expect(isKnownWebRoute('/kling/kling-4.5.md')).toBe(true);

    const resolved = resolveMarkdownRoute('/kling/kling-4.5.md');
    expect(resolved?.explicitMd).toBe(true);
    expect(resolved?.canonicalPath).toBe('/kling/kling-4.5');

    const md = renderPreviewSeriesMarkdown(preview, 'https://opengen.dev');
    const agentPrompt = buildPreviewModelAgentPrompt(preview, 'https://opengen.dev');
    expect(agentPrompt).toContain('POST /v1/generations');
    expect(agentPrompt).not.toContain('POST /v1/generate`');
    expect(md).toContain(agentPrompt);
    expect(md).toContain('Preview only — API coming soon');
    expect(md).toContain('TBA (not announced)');
    expect(md).toContain('1440×614 (21:9, 1080p source)');
    expect(md).toContain('Stevie Mac');
    expect(md).toContain('@ironstrawinc');
    expect(md).toContain('kling/kling-4.0');

    const modelsMd = renderModelsCatalogMarkdown('https://opengen.dev');
    expect(modelsMd).toContain(`## Model Series (${modelSeries.length})`);
    expect(modelsMd).toContain(`## Preview Models (${previewModelSeries.length})`);
    expect(modelsMd).toContain('/kling/kling-4.5.md');

    const klingMd = renderProviderMarkdown(klingProvider, 'https://opengen.dev');
    expect(klingMd).toContain('## Preview Models (1)');
    expect(klingMd).toContain('/kling/kling-4.5.md');

    const llmsTxt = await (await getLlmsTxt()).text();
    expect(llmsTxt).toContain('## Preview models (API coming soon)');
    expect(llmsTxt).toContain('/kling/kling-4.5.md');

    expect(sitemapPaths()).toContain('/kling/kling-4.5');

    const meta = previewSeriesMetadata(preview, klingProvider);
    expect(String(meta.title)).toContain('Kling 4.5 Preview');
    const jsonLd = previewSeriesStructuredData(preview, klingProvider);
    expect(JSON.stringify(jsonLd)).not.toContain('"Offer"');
  });
});
