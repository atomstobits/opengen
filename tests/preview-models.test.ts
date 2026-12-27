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
  listedSeries,
  modelProviders,
  modelSeries,
  previewModelSeries,
  resolvePreviewMediaUrl,
  searchCatalog,
  validateCatalog,
  validatePreviewModels,
} from '@media-router/catalog';
import { previewModelSeries as subpathPreviewSeries } from '@media-router/catalog/preview-models';
import type { PreviewModelSeries } from '@media-router/contracts';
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

const syntheticPreviewSeries: PreviewModelSeries = {
  id: 'kling/kling-5.0-preview',
  providerId: 'kling',
  companyId: 'kling',
  name: 'Kling 5.0 Preview',
  badgeLabel: 'Preview · API Coming Soon',
  status: 'preview',
  apiAvailability: 'coming-soon',
  modality: 'video',
  tagline: 'Synthetic pre-launch showcase entry for verifying preview rendering contracts.',
  description:
    'Synthetic pre-launch preview fixture used to verify Markdown twin, agent prompt, SEO metadata, and JSON-LD rendering while no preview-only series are queued.',
  availabilityNote: 'Official public API endpoints and tariffs have not been published yet.',
  observedOperations: ['text-to-video', 'image-to-video'],
  observedCapabilities: [
    { label: 'Resolutions', value: '480p draft / 1080p final' },
    { label: 'Duration', value: '3–45 s' },
  ],
  featuredCaseSlug: 'draft-upgrade-showcase',
  categories: [
    {
      id: 'draft-workflow',
      label: 'Draft workflow',
      description: '480p draft preview to 1080p finalized render.',
    },
  ],
  showcase: [
    {
      slug: 'draft-upgrade-showcase',
      title: 'Draft to 1080p showcase',
      categoryId: 'draft-workflow',
      summary: 'Synthetic 480p draft upgraded to 1080p final output.',
      operation: 'text-to-video',
      prompt: 'A quiet lantern gliding down a misty canal at twilight.',
      promptLanguage: 'en',
      highlights: ['480p draft upgrade', 'Synchronized audio'],
      durationSec: 10,
      width: 1440,
      height: 614,
      aspectRatioLabel: '21:9',
      resolutionLabel: '1440×614 (21:9, 1080p source)',
      fps: 24,
      hasAudio: true,
      audioNote: 'Native synchronized ambient audio',
      shotCountLabel: 'Multi-shot',
      videoPath: 'previews/kling-5.0/v1/draft-upgrade/video.mp4',
      posterWebpPath: 'previews/kling-5.0/v1/draft-upgrade/poster.webp',
      draftVariant: {
        label: '480p draft',
        resolutionLabel: '480p',
        videoPath: 'previews/kling-5.0/v1/draft-upgrade/draft.mp4',
        posterWebpPath: 'previews/kling-5.0/v1/draft-upgrade/draft.webp',
        width: 854,
        height: 480,
      },
      creator: {
        name: '@synthetic-creator',
        external: true,
      },
    },
  ],
  relatedSeriesIds: ['kling/kling-4.5', 'kling/kling-4.0'],
  source: {
    url: 'https://kling.ai/document-api',
    checkedAt: '2026-12-15',
  },
};

describe('preview model system and Kling 4.5 Preview graduation', () => {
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

  it('graduates kling/kling-4.5 out of previewModelSeries into the live executable catalog', () => {
    expect(previewModelSeries).toHaveLength(0);
    expect(getPreviewModelSeries('kling/kling-4.5')).toBeUndefined();
    expect(getModelProviderPreviewSeries('kling')).toEqual([]);

    const liveSeries = getSeries('kling/kling-4.5');
    expect(liveSeries).toBeDefined();
    expect(liveSeries?.modelIds).toEqual(['kling/kling-4.5-preview']);
    expect(getModel('kling/kling-4.5-preview')?.name).toBe('Kling 4.5 Preview');
    expect(searchCatalog('kling-4.5').map((model) => model.id)).toContain(
      'kling/kling-4.5-preview',
    );

    // /kling/kling-4.5 remains a known live series route across Markdown twins and sitemap
    expect(isKnownWebRoute('/kling/kling-4.5')).toBe(true);
    expect(isKnownWebRoute('/kling/kling-4.5.md')).toBe(true);
    const resolved = resolveMarkdownRoute('/kling/kling-4.5.md');
    expect(resolved?.explicitMd).toBe(true);
    expect(resolved?.canonicalPath).toBe('/kling/kling-4.5');
    expect(sitemapPaths()).toContain('/kling/kling-4.5');

    expect(
      resolvePreviewMediaUrl(
        'previews/kling-4.5/v1/volcano-duel/video.mp4',
        'https://media.opengen.dev/',
      ),
    ).toBe('https://media.opengen.dev/previews/kling-4.5/v1/volcano-duel/video.mp4');
  });

  it('keeps any queued preview models excluded from executable catalog models, series, and search', () => {
    for (const preview of previewModelSeries) {
      expect(getModel(preview.id)).toBeUndefined();
      expect(getSeries(preview.id)).toBeUndefined();
      expect(catalog.models.some((model) => model.id === preview.id)).toBe(false);
      expect(catalog.routes.some((route) => route.modelId === preview.id)).toBe(false);
    }
  });

  it('omits empty Preview Models sections from live indices while preserving preview Markdown/SEO helpers', async () => {
    const klingProvider = getModelProvider('kling')!;

    const modelsMd = renderModelsCatalogMarkdown('https://opengen.dev');
    expect(modelsMd).toContain(`## Model Series (${listedSeries().length})`);
    expect(modelsMd).not.toContain('## Preview Models (');
    expect(modelsMd).toContain('/kling/kling-4.5.md');

    const klingMd = renderProviderMarkdown(klingProvider, 'https://opengen.dev');
    expect(klingMd).not.toContain('## Preview Models (');
    expect(klingMd).toContain('/kling/kling-4.5.md');

    const llmsTxt = await (await getLlmsTxt()).text();
    expect(llmsTxt).not.toContain('## Preview models (API coming soon)');
    expect(llmsTxt).toContain('/kling/kling-4.5.md');

    // Preview rendering, agent prompt, SEO metadata, and JSON-LD remain covered via synthetic fixture
    const md = renderPreviewSeriesMarkdown(syntheticPreviewSeries, 'https://opengen.dev');
    const agentPrompt = buildPreviewModelAgentPrompt(syntheticPreviewSeries, 'https://opengen.dev');
    expect(agentPrompt).toContain('POST /v1/generations');
    expect(agentPrompt).not.toContain('POST /v1/generate`');
    expect(md).toContain(agentPrompt);
    expect(md).toContain('Preview only — API coming soon');
    expect(md).toContain('TBA (not announced)');
    expect(md).toContain('1440×614 (21:9, 1080p source)');
    expect(md).toContain('@synthetic-creator');
    expect(md).toContain('kling/kling-4.5');

    const meta = previewSeriesMetadata(syntheticPreviewSeries, klingProvider);
    expect(String(meta.title)).toContain('Kling 5.0 Preview');
    const jsonLd = previewSeriesStructuredData(syntheticPreviewSeries, klingProvider);
    expect(JSON.stringify(jsonLd)).not.toContain('"Offer"');
  });
});
