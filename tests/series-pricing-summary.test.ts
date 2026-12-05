import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog, getSeries, getSeriesDetail, modelSeries } from '@media-router/catalog';
import { buildModelConnectGuide, getDocBySlug } from '@media-router/docs';
import { renderSeriesMarkdown } from '../apps/web/app/agentic-markdown';
import { summarizeSeriesCardPricing } from '../apps/web/app/route-pricing-comparison';
import { seriesMetadata, seriesPageTitle, seriesReviewDate } from '../apps/web/app/seo';
import {
  buildSeriesPricingSummary,
  buildSeriesSeoDescription,
  buildSeriesSeoTitle,
  formatCostPer1kMicros,
} from '../apps/web/app/series-pricing-summary';

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev'));
afterEach(() => vi.unstubAllEnvs());

describe('single-source series pricing leads and ChatGPT citation titles', () => {
  it('derives every series title, description, starting price, and Cost per 1,000 strictly from @media-router/catalog', () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const series of modelSeries) {
      const detail = getSeriesDetail(series.id)!;
      const summary = buildSeriesPricingSummary(series);
      const cardPricing = summarizeSeriesCardPricing(detail.models, catalog);
      const metadata = seriesMetadata(series);
      const title = String(metadata.title);
      const description = String(metadata.description);

      titles.add(title);
      descriptions.add(description);

      expect(title).toBe(seriesPageTitle(series));
      expect(title).toBe(buildSeriesSeoTitle(series, summary));
      expect(description).toBe(buildSeriesSeoDescription(series, summary));
      expect(title).toContain(series.name);
      expect(title).toContain('OpenGen');
      expect(title).not.toMatch(/\$0(?:\/|$|\s)|\bfree\b/i);

      expect(summary.providerCount).toBe(detail.providers.length);
      expect(summary.rows).toHaveLength(detail.providers.length);
      expect(summary.proseSentences.length).toBeGreaterThanOrEqual(2);
      expect(summary.proseSentences.length).toBeLessThanOrEqual(3);

      // Unified single-source review date across summary, seo.ts, JSON-LD, and Markdown twins.
      expect(summary.reviewDate).toBe(seriesReviewDate(series));

      // Single-source parity with summarizeSeriesCardPricing.
      expect(summary.lowest?.usdMicros ?? null).toBe(cardPricing.lowest?.usdMicros ?? null);
      expect(summary.lowest?.unit ?? null).toBe(cardPricing.lowest?.unit ?? null);
      expect(summary.lowest?.approximate ?? false).toBe(cardPricing.lowest?.approximate ?? false);

      if (summary.providerCount >= 2 && summary.lowest) {
        expect(title).toBe(
          `${series.name} API Pricing: ${summary.providerCount} Providers Compared (from ${summary.lowest.compactUnitPrice}) | OpenGen`,
        );
      } else if (summary.lowest) {
        expect(title).toBe(
          `${series.name} API Pricing (from ${summary.lowest.compactUnitPrice}) | OpenGen`,
        );
      }

      // Every comparable priced row (matching summary.commonUnit) has exact 1,000-unit pricing and ascending sort order.
      let prevMicros = -1;
      for (const row of summary.rows) {
        if (
          row.usdMicros !== null &&
          summary.commonUnit !== null &&
          row.unit === summary.commonUnit
        ) {
          expect(row.usdMicros).toBeGreaterThan(0);
          expect(row.costPer1kLabel).toBe(formatCostPer1kMicros(row.usdMicros, row.approximate));
          expect(row.usdMicros).toBeGreaterThanOrEqual(prevMicros);
          prevMicros = row.usdMicros;
        } else if (row.usdMicros !== null) {
          expect(row.costPer1kLabel).toBe('—');
        } else {
          expect(row.unitPriceLabel).toBe('Unknown');
          expect(row.costPer1kLabel).toBe('—');
        }
      }
    }

    expect(titles.size).toBe(modelSeries.length);
    expect(descriptions.size).toBe(modelSeries.length);
  });

  it('produces accurate representative titles, prose leads, Cost per 1,000 math, and regional notes', () => {
    // Multi-variant video with approximate lowest rate and regional BytePlus endpoint.
    const seedance = getSeries('bytedance/seedance-2.5')!;
    const seedanceSummary = buildSeriesPricingSummary(seedance);
    expect(seriesMetadata(seedance).title).toBe(
      'Seedance 2.5 API Pricing: 5 Providers Compared (from ≈$0.07/sec) | OpenGen',
    );
    expect(seedanceSummary.costPer1kColumnHeader).toBe('Cost per 1,000 sec');
    expect(seedanceSummary.rows[0]).toMatchObject({
      providerId: 'byteplus',
      official: true,
      unitPriceLabel: '≈$0.07 / sec',
      costPer1kLabel: '≈$70.00',
      regionLabel: 'SG',
      isLowestForVariant: true,
    });
    expect(seedanceSummary.proseSentences.join(' ')).toContain('up to 53%');
    expect(seedanceSummary.proseSentences.join(' ')).toContain('≈$70.00 per 1,000 sec');

    // Single-variant image with 3-way tie at lowest rate.
    const nano = getSeries('google/nano-banana-2.1')!;
    const nanoSummary = buildSeriesPricingSummary(nano);
    expect(seriesMetadata(nano).title).toBe(
      'Nano Banana 2.1 API Pricing: 5 Providers Compared (from $0.0336/image) | OpenGen',
    );
    expect(nanoSummary.costPer1kColumnHeader).toBe('Cost per 1,000 images');
    const nanoLowest = nanoSummary.rows.filter((r) => r.isLowestForVariant);
    expect(nanoLowest.map((r) => r.providerId).sort()).toEqual(['google', 'pika', 'replicate']);
    expect(nanoLowest[0]!.costPer1kLabel).toBe('$33.60');

    // Multi-region Alibaba Cloud with higher Singapore rate explicitly disclosed.
    const wan = getSeries('alibaba/wan-3.0')!;
    const wanSummary = buildSeriesPricingSummary(wan);
    const alibabaRow = wanSummary.rows.find((r) => r.providerId === 'alibaba')!;
    expect(alibabaRow.regionLabel).toBe('CN, JP, DE, US, HK (+SG higher)');
    expect(alibabaRow.costPer1kLabel).toBe('$41.256');
    expect(wanSummary.rows[0]!.providerId).toBe('pika');
    expect(wanSummary.rows[0]!.isLowestForVariant).toBe(true);

    // Multi-variant MiniMax H3 must NOT falsely mark Pika H3 Flex as cheapest across different variants.
    const h3 = getSeries('minimax/h3')!;
    const h3Summary = buildSeriesPricingSummary(h3);
    expect(h3Summary.rows.some((r) => r.isLowestForVariant)).toBe(false);

    // Tied cheapest variant on Kling 4.0 Flash must NOT mark lowest against Kling 4.0.
    const kling = getSeries('kling/kling-4.0')!;
    const klingSummary = buildSeriesPricingSummary(kling);
    expect(klingSummary.rows.some((r) => r.isLowestForVariant)).toBe(false);

    // Single-provider multi-region image series avoids duplicate provider wording in prose.
    const qwen21 = getSeries('qwen/image-2.1')!;
    const qwen21Summary = buildSeriesPricingSummary(qwen21);
    expect(seriesMetadata(qwen21).title).toBe(
      'Qwen Image 2.1 API Pricing (from $0.014133/image) | OpenGen',
    );
    expect(qwen21Summary.proseSentences[0]).not.toMatch(/via Alibaba Cloud.*on Alibaba Cloud/);

    // Non-standard units: megapixel, audio output-second, and character-1k (1M chars per 1,000 units).
    const clarity = buildSeries('clarity/clarity-upscaler');
    expect(clarity.costPer1kColumnHeader).toBe('Cost per 1,000 MP');
    expect(clarity.rows[0]!.costPer1kLabel).toBe('$30.00');

    const tts = buildSeries('openai/gpt-4o-mini-tts');
    expect(tts.costPer1kColumnHeader).toBe('Cost per 1,000 sec');
    expect(tts.rows[0]!.costPer1kLabel).toBe('≈$0.25');

    const speech = buildSeries('minimax/speech-02-hd');
    expect(speech.costPer1kColumnHeader).toBe('Cost per 1,000 (1M chars)');
    expect(speech.rows[0]!.costPer1kLabel).toBe('$100.00');
  });

  it('keeps unknown prices as Unknown/null and omits (from $X) when no verified rate exists', () => {
    const baseSeries = getSeries('google/nano-banana-2.1')!;
    const detail = getSeriesDetail(baseSeries.id)!;
    const unpricedCatalog = {
      providers: detail.providers,
      deployments: detail.deployments,
      models: detail.models,
      routes: detail.routes.map((route) => ({
        ...route,
        rates: [],
        publishedPricing: undefined,
        operationCapabilities: undefined,
      })),
    };

    const summary = buildSeriesPricingSummary(baseSeries, unpricedCatalog);
    expect(summary.lowest).toBeNull();
    expect(summary.commonUnit).toBeNull();
    expect(summary.costPer1kColumnHeader).toBe('Cost per 1,000');
    expect(
      summary.rows.every((r) => r.unitPriceLabel === 'Unknown' && r.costPer1kLabel === '—'),
    ).toBe(true);
    const title = buildSeriesSeoTitle(baseSeries, summary);
    expect(title).toBe('Nano Banana 2.1 API Pricing: 5 Providers Compared | OpenGen');
    expect(title).not.toMatch(/from|\$0|free/i);
  });

  it('omits Cost per 1,000 when provider units differ within a series (mixed image + megapixel)', () => {
    const baseSeries = getSeries('google/nano-banana-2.1')!;
    const detail = getSeriesDetail(baseSeries.id)!;
    const [imageRoute, mpRoute] = detail.routes;
    expect(imageRoute).toBeDefined();
    expect(mpRoute).toBeDefined();

    const mixedCatalog = {
      providers: detail.providers,
      deployments: detail.deployments,
      models: detail.models,
      routes: [
        imageRoute!,
        {
          ...mpRoute!,
          rates: [
            {
              resolution: '1K',
              unit: 'megapixel' as const,
              usdMicros: 10_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
      ],
    };

    const summary = buildSeriesPricingSummary(baseSeries, mixedCatalog);
    expect(summary.commonUnit).toBeNull();
    expect(summary.costPer1kColumnHeader).toBe('Cost per 1,000');
    expect(summary.rows).toHaveLength(2);
    expect(summary.rows.every((row) => row.costPer1kLabel === '—')).toBe(true);
    expect(summary.rows.map((row) => row.unitPriceLabel)).toEqual(
      expect.arrayContaining(['$0.01 / MP']),
    );
  });

  it('never labels unpriced or other-variant regions as higher-priced', () => {
    const wanSeries = getSeries('alibaba/wan-3.0')!;
    const detail = getSeriesDetail(wanSeries.id)!;
    const alibabaProvider = detail.providers.find((p) => p.id === 'alibaba')!;
    const sgDep = detail.deployments.find(
      (d) => d.providerId === 'alibaba' && d.endpointRegion === 'ap-southeast-1',
    )!;
    const usDep = detail.deployments.find(
      (d) => d.providerId === 'alibaba' && d.endpointRegion === 'us-east-1',
    )!;
    const stdModel = detail.models.find((m) => m.id === 'alibaba/wan-3.0')!;
    const primeModel = detail.models.find((m) => m.id === 'alibaba/wan-3.0-prime')!;
    const stdSgRoute = detail.routes.find(
      (r) => r.modelId === stdModel.id && r.deploymentId === sgDep.id,
    )!;
    const stdUsRoute = detail.routes.find(
      (r) => r.modelId === stdModel.id && r.deploymentId === usDep.id,
    )!;
    const primeUsRoute = detail.routes.find(
      (r) => r.modelId === primeModel.id && r.deploymentId === usDep.id,
    )!;

    // 1. Unpriced US route must read "(+US unpriced)", never "(+US higher)".
    const unpricedRegionSummary = buildSeriesPricingSummary(wanSeries, {
      providers: [alibabaProvider],
      deployments: [sgDep, usDep],
      models: [stdModel],
      routes: [
        stdSgRoute,
        {
          ...stdUsRoute,
          rates: [],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
      ],
    });
    expect(unpricedRegionSummary.rows[0]!.regionLabel).toBe('SG (+US unpriced)');

    // 2. Priced US route on a different variant must read "(+US other variants)", never "(+US higher)".
    const crossVariantRegionSummary = buildSeriesPricingSummary(wanSeries, {
      providers: [alibabaProvider],
      deployments: [sgDep, usDep],
      models: [stdModel, primeModel],
      routes: [stdSgRoute, primeUsRoute],
    });
    expect(crossVariantRegionSummary.rows[0]!.regionLabel).toBe('SG (+US other variants)');
  });

  it('emits matching Pricing at a Glance prose and 4-column table in .md twins', () => {
    for (const id of [
      'bytedance/seedance-2.5',
      'google/nano-banana-2.1',
      'alibaba/wan-3.0',
      'minimax/speech-02-hd',
    ]) {
      const series = getSeries(id)!;
      const summary = buildSeriesPricingSummary(series);
      const md = renderSeriesMarkdown(series, 'https://opengen.dev');
      expect(md).toContain('## Pricing at a Glance');
      expect(md).toContain(summary.proseSentences.join(' '));
      expect(md).toContain(`| Provider | Unit Price | ${summary.costPer1kColumnHeader} | Region |`);
      for (const row of summary.rows) {
        expect(md).toContain(
          `| ${row.unitPriceLabel} | ${row.costPer1kLabel} | ${row.regionLabel} |`,
        );
      }
      expect(md.indexOf('## Pricing at a Glance')).toBeLessThan(
        md.indexOf('## Exact Model Variants'),
      );
    }
  });

  it('keeps docs, model-connect guidance, and agent SKILL.md synchronized on Pricing at a Glance semantics', async () => {
    const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
    const pricingDoc = getDocBySlug('pricing-and-analytics');
    const modelsDoc = getDocBySlug('models-and-catalog');
    expect(pricingDoc?.bodyMarkdown).toContain('## Interpreting series-page Pricing at a Glance');
    expect(pricingDoc?.bodyMarkdown).toContain('Cost per 1,000 (1M chars)');
    expect(modelsDoc?.bodyMarkdown).toContain('Pricing at a Glance');

    const connectGuide = buildModelConnectGuide({
      modelId: 'bytedance/seedance-2.5',
      origin: 'https://opengen.dev',
      catalog,
    });
    expect(connectGuide.agentPrompt).toContain('Pricing at a Glance');
    expect(connectGuide.agentPrompt).toContain('/v1/pricing/estimate');

    const skillText = await readFile(resolve(repoRoot, 'docs/agent/SKILL.md'), 'utf8');
    expect(skillText).toContain('Pricing at a Glance');
    expect(skillText).toContain('/v1/pricing/estimate');
  });
});

function buildSeries(id: string) {
  return buildSeriesPricingSummary(getSeries(id)!);
}
