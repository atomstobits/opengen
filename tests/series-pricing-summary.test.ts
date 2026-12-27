import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalog, getSeries, getSeriesDetail, listedSeries } from '@media-router/catalog';
import { buildModelConnectGuide, getDocBySlug } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { renderSeriesMarkdown } from '../apps/web/app/agentic-markdown';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { summarizeSeriesCardPricing } from '../apps/web/app/route-pricing-comparison';
import { seriesMetadata, seriesPageTitle, seriesReviewDate } from '../apps/web/app/seo';
import {
  buildSeriesPricingSummary,
  buildSeriesSeoDescription,
  buildSeriesSeoTitle,
  formatCostPer1kMicros,
} from '../apps/web/app/series-pricing-summary';

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('single-source series pricing leads and ChatGPT citation titles', () => {
  it('derives every series title, description, starting price, and Cost per 1,000 strictly from @media-router/catalog', () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const series of listedSeries()) {
      const detail = getSeriesDetail(series.id)!;
      const summary = buildSeriesPricingSummary(series);
      const cardPricing = summarizeSeriesCardPricing(detail.models, {
        ...catalog,
        routes: withExpectedCosts(detail.routes),
      });
      const metadata = seriesMetadata(series);
      const title = String(metadata.title);
      const description = String(metadata.description);

      titles.add(title);
      descriptions.add(description);

      expect(title).toBe(seriesPageTitle(series));
      expect(title).toBe(buildSeriesSeoTitle(series, summary));
      expect(description).toBe(buildSeriesSeoDescription(series, summary));
      expect(title).toContain(series.name);
      expect(title, `${series.id} must include API & MCP Pricing`).toContain('API & MCP Pricing');
      expect(title, `${series.id} must end with | OpenGen`).toMatch(/\| OpenGen$/);
      expect(title.length, `${series.id} title length`).toBeLessThanOrEqual(65);
      expect(title, `${series.id} must not embed provider count`).not.toMatch(
        /\b\d+\s+Providers?\b/i,
      );
      expect(title, `${series.id} must not use verbose units`).not.toMatch(/\/image\b|\/sec\b/i);
      expect(title).not.toMatch(/\$0(?:\/|$|\s)|\bfree\b/i);
      expect(description, `${series.id} description includes API & MCP`).toContain('API & MCP');
      expect(description.length, `${series.id} description <= 165c`).toBeLessThanOrEqual(165);
      expect(description).not.toMatch(/\$0(?:\/|$|\s)|\bfree\b/i);

      expect(summary.providerCount).toBe(detail.providers.length);
      expect(summary.rows).toHaveLength(detail.providers.length);
      expect(summary.proseSentences.join(' ')).not.toMatch(/undisclosed/i);
      for (const row of summary.rows) {
        expect(row.regionLabel).not.toMatch(/undisclosed/i);
        if (!row.disclosedRegions.length) expect(row.regionLabel).toBe('');
      }
      expect(summary.proseSentences.length).toBeGreaterThanOrEqual(2);
      expect(summary.proseSentences.length).toBeLessThanOrEqual(3);

      // Unified single-source review date across summary, seo.ts, JSON-LD, and Markdown twins.
      expect(summary.reviewDate).toBe(seriesReviewDate(series));

      // Single-source parity with summarizeSeriesCardPricing.
      expect(summary.lowest?.usdMicros ?? null).toBe(cardPricing.lowest?.usdMicros ?? null);
      expect(summary.lowest?.unit ?? null).toBe(cardPricing.lowest?.unit ?? null);
      expect(summary.lowest?.approximate ?? false).toBe(cardPricing.lowest?.approximate ?? false);

      // Strict unit clarity in compact headline prices.
      if (summary.lowest) {
        const modality = detail.models[0]?.modality;
        if (modality === 'image') {
          expect(summary.lowest.compactUnitPrice, series.id).toMatch(/\/img$/);
        } else if (modality === 'video') {
          expect(summary.lowest.compactUnitPrice, series.id).toMatch(/\/s$/);
        } else if (modality === 'audio') {
          expect(summary.lowest.compactUnitPrice, series.id).toMatch(/(?:\/s|\/1k chars)$/);
        }
        // Never emit noisy 5-6 decimal rates above $0.01 in titles or OG headlines.
        if (summary.lowest.usdMicros >= 10_000) {
          expect(summary.lowest.compactUnitPrice, series.id).not.toMatch(/\$\d+\.\d{4,}/);
        }
        const compactUnitPrice = summary.lowest.compactUnitPrice;
        const compactAudioPrice = compactUnitPrice.endsWith('/1k chars')
          ? `${compactUnitPrice.slice(0, -5)}ch`
          : compactUnitPrice;
        expect(
          title.includes(compactUnitPrice) || title.includes(compactAudioPrice),
          `${series.id} must include compact starting price (${compactUnitPrice})`,
        ).toBe(true);
      }

      // Single-provider series must never advertise cross-provider % off in titles or OG images.
      const pricedProviderCount = summary.rows.filter((row) => row.usdMicros !== null).length;
      if (pricedProviderCount < 2) {
        expect(summary.multiProviderSavings, series.id).toBeNull();
        expect(title, series.id).not.toMatch(/%\s*Off|Save\s+\d+%/i);
      }

      // Whenever a title includes a savings callout, non-exact ranged savings must preserve the
      // "Up to" upper-bound qualifier, while exact savings across all cohorts use "Save X%".
      if (/%\s*Off|Save\s+\d+%/i.test(title)) {
        expect(summary.multiProviderSavings, series.id).not.toBeNull();
        expect(summary.multiProviderSavings!.maxPercentOff, series.id).toBeGreaterThanOrEqual(10);
        if (!summary.multiProviderSavings!.isExact) {
          expect(title, `${series.id} must qualify ranged savings with Up to`).toContain(
            `Up to ${summary.multiProviderSavings!.maxPercentOff}% Off`,
          );
          expect(title, `${series.id} must not use unqualified Save`).not.toMatch(/\bSave \d+%/);
        } else {
          expect(title, `${series.id} exact savings`).toContain(
            `Save ${summary.multiProviderSavings!.maxPercentOff}%`,
          );
          expect(title, `${series.id} exact savings omits Up to`).not.toMatch(/Up to \d+% Off/i);
        }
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

    expect(titles.size).toBe(listedSeries().length);
    expect(descriptions.size).toBe(listedSeries().length);
  });

  it('produces accurate representative titles, prose leads, Cost per 1,000 math, and regional notes', () => {
    // Multi-variant video with approximate lowest rate and regional BytePlus endpoint.
    const seedance = getSeries('bytedance/seedance-2.5')!;
    const seedanceSummary = buildSeriesPricingSummary(seedance);
    expect(seriesMetadata(seedance).title).toBe(
      'Seedance 2.5 API & MCP Pricing: ≈$0.07/s, Up to 50% Off | OpenGen',
    );
    expect(seriesMetadata(seedance).description).toContain(
      'Compare ByteDance Seedance 2.5 video API & MCP pricing from ≈$0.07/s',
    );
    expect(seriesMetadata(seedance).description).toContain('up to 50% off');
    expect(seedanceSummary.multiProviderSavings).toMatchObject({
      maxPercentOff: 50,
      isExact: false,
      label: 'Up to 50% off',
    });
    expect(seedanceSummary.costPer1kColumnHeader).toBe('Cost per 1,000 sec');
    expect(seedanceSummary.rows[0]).toMatchObject({
      providerId: 'byteplus',
      official: true,
      unitPriceLabel: '≈$0.07 / sec',
      costPer1kLabel: '≈$67.20',
      regionLabel: 'SG',
      isLowestForVariant: true,
    });
    expect(seedanceSummary.rows[1]).toMatchObject({
      providerId: 'pika',
      official: false,
      unitPriceLabel: '≈$0.07 / sec',
      costPer1kLabel: '≈$67.20',
      isLowestForVariant: true,
    });
    expect(seedanceSummary.proseSentences.join(' ')).toContain('up to 50%');
    expect(seedanceSummary.proseSentences.join(' ')).toContain('≈$67.20 per 1,000 sec');

    // Single-variant image led by Atlas Cloud Developer ($0.0175/img -> $0.02/img, up to 66% off at 4K).
    const nano = getSeries('google/nano-banana-2.1')!;
    const nanoSummary = buildSeriesPricingSummary(nano);
    expect(seriesMetadata(nano).title).toBe(
      'Nano Banana 2.1 API & MCP Pricing: From $0.02/img | OpenGen',
    );
    expect(nanoSummary.multiProviderSavings).toMatchObject({
      maxPercentOff: 66,
      isExact: false,
      label: 'Up to 66% off',
    });
    expect(nanoSummary.costPer1kColumnHeader).toBe('Cost per 1,000 images');
    const nanoLowest = nanoSummary.rows.filter((r) => r.isLowestForVariant);
    expect(nanoLowest.map((r) => r.providerId).sort()).toEqual(['atlascloud']);
    expect(nanoLowest[0]!.costPer1kLabel).toBe('$17.50');

    // Multi-region Alibaba Cloud with higher Singapore rate explicitly disclosed.
    const wan = getSeries('alibaba/wan-3.0')!;
    const wanSummary = buildSeriesPricingSummary(wan);
    expect(seriesMetadata(wan).title).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.03/s, Up to 35% Off | OpenGen',
    );
    const alibabaRow = wanSummary.rows.find((r) => r.providerId === 'alibaba')!;
    expect(alibabaRow.regionLabel).toBe('CN, JP, DE, US, HK (+SG higher)');
    expect(alibabaRow.costPer1kLabel).toBe('$41.26');
    expect(wanSummary.rows[0]!.providerId).toBe('pika');
    expect(wanSummary.rows[0]!.isLowestForVariant).toBe(true);

    // Noisy 6-decimal video rates format cleanly to 2 decimals (sub-cent rates keep precision) and stay within 65 chars.
    expect(seriesMetadata(getSeries('alibaba/happy-horse-1.1')!).title).toBe(
      'HappyHorse 1.1 API & MCP Pricing: From $0.06/s | OpenGen',
    );
    expect(seriesMetadata(getSeries('alibaba/happy-wan')!).title).toBe(
      'HappyWan API & MCP Pricing: From $0.04/s, Up to 17% Off | OpenGen',
    );
    expect(seriesMetadata(getSeries('bfl/flux-3-image')!).title).toBe(
      'FLUX 3 Image API & MCP Pricing: From $0.008/img | OpenGen',
    );

    // Long series keep API & MCP Pricing + price cleanly within 65 chars (savings move to description & OG).
    expect(seriesMetadata(getSeries('google/gemini-omni-1.2-flash')!).title).toBe(
      'Gemini Omni 1.2 Flash API & MCP Pricing: From $0.02/s | OpenGen',
    );
    expect(seriesMetadata(getSeries('qwen/image-3.0-pro')!).title).toBe(
      'Qwen Image 3.0 Pro API & MCP Pricing: From $0.03/img | OpenGen',
    );

    // Multi-variant MiniMax H3 must NOT falsely mark Pika H3 Flex as cheapest across different variants.
    const h3 = getSeries('minimax/h3')!;
    const h3Summary = buildSeriesPricingSummary(h3);
    expect(h3Summary.rows.some((r) => r.isLowestForVariant)).toBe(false);
    expect(seriesMetadata(h3).title).toBe(
      'MiniMax H3 API & MCP Pricing: $0.01/s, Up to 76% Off | OpenGen',
    );

    // Atlas Cloud leads Kling 4.0 Flash at $0.06594/s ($0.07/s displayed) with up to 42% off on Kling 4.0.
    const kling = getSeries('kling/kling-4.0')!;
    const klingSummary = buildSeriesPricingSummary(kling);
    expect(klingSummary.rows.filter((r) => r.isLowestForVariant).map((r) => r.providerId)).toEqual([
      'atlascloud',
    ]);
    expect(seriesMetadata(kling).title).toBe(
      'Kling 4.0 API & MCP Pricing: $0.07/s, Up to 42% Off | OpenGen',
    );

    // Single-provider multi-region image series avoids duplicate provider wording and omits % off.
    const qwen21 = getSeries('qwen/image-2.1')!;
    const qwen21Summary = buildSeriesPricingSummary(qwen21);
    expect(qwen21Summary.multiProviderSavings).toBeNull();
    expect(seriesMetadata(qwen21).title).toBe(
      'Qwen Image 2.1 API & MCP Pricing: From $0.01/img | OpenGen',
    );
    expect(qwen21Summary.proseSentences[0]).not.toMatch(/via Alibaba Cloud.*on Alibaba Cloud/);

    // Long series title omits % off to stay under 65 chars while multiProviderSavings reflects Atlas Cloud Developer ($0.014 -> $0.01, 67% off).
    const grokImg = getSeries('xai/grok-imagine-image-2.0')!;
    const grokImgSummary = buildSeriesPricingSummary(grokImg);
    expect(grokImgSummary.multiProviderSavings).toMatchObject({
      maxPercentOff: 67,
      label: 'Up to 67% off',
    });
    expect(seriesMetadata(grokImg).title).toBe(
      'Grok Imagine Image 2.0 API & MCP Pricing: $0.01/img | OpenGen',
    );

    // Non-standard units: megapixel (1 MP image equivalent in headline, / MP in tables),
    // audio output-second, and character-1k (1M chars per 1,000 units).
    const claritySeries = getSeries('clarity/clarity-upscaler')!;
    const clarity = buildSeries('clarity/clarity-upscaler');
    expect(clarity.costPer1kColumnHeader).toBe('Cost per 1,000 MP');
    expect(clarity.rows[0]!.costPer1kLabel).toBe('$30.00');
    expect(clarity.lowest?.unitPriceLabel).toBe('$0.03 / MP');
    expect(clarity.lowest?.compactUnitPrice).toBe('≈$0.03/img');
    expect(seriesMetadata(claritySeries).title).toBe(
      'Clarity Upscaler API & MCP Pricing: From ≈$0.03/img | OpenGen',
    );

    // This model closes on 2027-01-05. Until then it is the one priced per second of audio.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T00:00:00Z'));
    const tts = buildSeries('openai/gpt-4o-mini-tts');
    expect(tts.costPer1kColumnHeader).toBe('Cost per 1,000 sec');
    expect(tts.rows[0]!.costPer1kLabel).toBe('≈$0.25');
    expect(seriesMetadata(getSeries('openai/gpt-4o-mini-tts')!).title).toBe(
      'GPT-4o mini TTS API & MCP Pricing: From ≈$0.00025/s | OpenGen',
    );
    vi.useRealTimers();

    const speech = buildSeries('minimax/speech-02-hd');
    expect(speech.costPer1kColumnHeader).toBe('Cost per 1,000 (1M chars)');
    expect(speech.rows[0]!.costPer1kLabel).toBe('$100.00');
    expect(seriesMetadata(getSeries('minimax/speech-02-hd')!).title).toBe(
      'MiniMax Speech-02 HD API & MCP Pricing: $0.10/1k chars | OpenGen',
    );

    // ElevenLabs Multilingual v2 carries Eleven brand in title & ElevenLabs in description.
    const multilingual = getSeries('elevenlabs/multilingual-v2')!;
    expect(multilingual.name).toBe('Eleven Multilingual v2');
    expect(seriesMetadata(multilingual).title).toBe(
      'Eleven Multilingual v2 API & MCP Pricing: $0.08/1k ch | OpenGen',
    );
    expect(seriesMetadata(multilingual).description).toContain('ElevenLabs');
    expect(seriesMetadata(multilingual).description).toContain('save 60%');

    // Eleven Turbo v2.5 now starts at official ElevenLabs $0.04/1k (save 25% vs Pika $0.053/1k).
    const turbo25 = getSeries('elevenlabs/turbo-v2.5')!;
    expect(seriesMetadata(turbo25).title).toBe(
      'Eleven Turbo v2.5 API & MCP Pricing: $0.04/1k chars | OpenGen',
    );
    expect(seriesMetadata(turbo25).description).toContain('save 25%');

    // Single-provider Eleven Flash v2.5 starts at $0.04/1k with no multi-provider savings claim.
    const flash25 = getSeries('elevenlabs/flash-v2.5')!;
    expect(seriesMetadata(flash25).title).toBe(
      'Eleven Flash v2.5 API & MCP Pricing: $0.04/1k chars | OpenGen',
    );
    expect(buildSeriesPricingSummary(flash25).multiProviderSavings).toBeNull();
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
    expect(title).toBe('Nano Banana 2.1 API & MCP Pricing | OpenGen');
    expect(title).not.toMatch(/from|\$0|free|Providers/i);
    const longUnpricedTitle = buildSeriesSeoTitle(
      { ...baseSeries, name: 'Ultra Long Multimodal Generation Model Pro' },
      summary,
    );
    expect(longUnpricedTitle).toBe(
      'Ultra Long Multimodal Generation Model Pro API & MCP | OpenGen',
    );
    expect(longUnpricedTitle.length).toBeLessThanOrEqual(65);
  });

  it('computes multiProviderSavings strictly apples-to-apples and ignores cross-resolution or single-provider spreads', () => {
    const wanSeries = getSeries('alibaba/wan-3.0')!;
    const detail = getSeriesDetail(wanSeries.id)!;
    const alibabaProvider = detail.providers.find((p) => p.id === 'alibaba')!;
    const falProvider = detail.providers.find((p) => p.id === 'fal')!;
    const sgDep = detail.deployments.find(
      (d) => d.providerId === 'alibaba' && d.endpointRegion === 'ap-southeast-1',
    )!;
    const usDep = detail.deployments.find(
      (d) => d.providerId === 'alibaba' && d.endpointRegion === 'us-east-1',
    )!;
    const falDep = detail.deployments.find((d) => d.providerId === 'fal')!;
    const model = detail.models.find((m) => m.id === 'alibaba/wan-3.0')!;
    const baseRoute = detail.routes.find(
      (r) => r.modelId === model.id && r.deploymentId === sgDep.id,
    )!;

    // 1. Cross-resolution mismatch (480p on Alibaba vs 1080p on fal) must yield null savings.
    const crossResolutionSummary = buildSeriesPricingSummary(wanSeries, {
      providers: [alibabaProvider, falProvider],
      deployments: [sgDep, falDep],
      models: [model],
      routes: [
        {
          ...baseRoute,
          id: 'r-480',
          deploymentId: sgDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 50_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
        {
          ...baseRoute,
          id: 'r-1080',
          deploymentId: falDep.id,
          operations: ['text-to-video'],
          resolutions: ['1080p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '1080p',
              unit: 'output-second',
              usdMicros: 200_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
      ],
    });
    expect(crossResolutionSummary.multiProviderSavings).toBeNull();
    expect(buildSeriesSeoTitle(wanSeries, crossResolutionSummary)).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.05/s | OpenGen',
    );

    // 2. Same provider across two regions (20% spread) must NOT count as multi-provider savings.
    const singleProviderRegionalSummary = buildSeriesPricingSummary(wanSeries, {
      providers: [alibabaProvider],
      deployments: [sgDep, usDep],
      models: [model],
      routes: [
        {
          ...baseRoute,
          id: 'r-us',
          deploymentId: usDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 40_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
        {
          ...baseRoute,
          id: 'r-sg',
          deploymentId: sgDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 50_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
      ],
    });
    expect(singleProviderRegionalSummary.multiProviderSavings).toBeNull();
    expect(buildSeriesSeoTitle(wanSeries, singleProviderRegionalSummary)).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.04/s | OpenGen',
    );

    // 3. Cross-provider spread under 5% (4.76%: $0.040 vs $0.042) must omit % off.
    const sub5PercentSummary = buildSeriesPricingSummary(wanSeries, {
      providers: [alibabaProvider, falProvider],
      deployments: [sgDep, falDep],
      models: [model],
      routes: [
        {
          ...baseRoute,
          id: 'r-cheap',
          deploymentId: sgDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 40_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
        {
          ...baseRoute,
          id: 'r-exp',
          deploymentId: falDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 42_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
      ],
    });
    expect(sub5PercentSummary.multiProviderSavings).toBeNull();
    expect(buildSeriesSeoTitle(wanSeries, sub5PercentSummary)).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.04/s | OpenGen',
    );

    // 4. A 0%-spread tied cohort alongside a 20%-spread cohort must stay ranged ("Up to 20% Off"), not exact.
    const mixedTieAndSavingsSummary = buildSeriesPricingSummary(wanSeries, {
      providers: [alibabaProvider, falProvider],
      deployments: [sgDep, falDep],
      models: [model],
      routes: [
        {
          ...baseRoute,
          id: 'r-tie-and-save-a',
          deploymentId: sgDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p', '720p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 50_000,
            },
            {
              operation: 'text-to-video',
              resolution: '720p',
              unit: 'output-second',
              usdMicros: 80_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
        {
          ...baseRoute,
          id: 'r-tie-and-save-b',
          deploymentId: falDep.id,
          operations: ['text-to-video'],
          resolutions: ['480p', '720p'],
          rates: [
            {
              operation: 'text-to-video',
              resolution: '480p',
              unit: 'output-second',
              usdMicros: 50_000,
            },
            {
              operation: 'text-to-video',
              resolution: '720p',
              unit: 'output-second',
              usdMicros: 100_000,
            },
          ],
          publishedPricing: undefined,
          operationCapabilities: undefined,
        },
      ],
    });
    expect(mixedTieAndSavingsSummary.multiProviderSavings).toMatchObject({
      maxPercentOff: 20,
      minPercentOff: 0,
      isExact: false,
      label: 'Up to 20% off',
    });
    expect(buildSeriesSeoTitle(wanSeries, mixedTieAndSavingsSummary)).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.05/s, Up to 20% Off | OpenGen',
    );

    // 5. Overflowing long series name drops savings cleanly instead of dropping API & MCP Pricing or misrepresenting ranged savings.
    const longFallbackTitle = buildSeriesSeoTitle(
      { ...wanSeries, name: 'Super Long Video Model 2.5' },
      mixedTieAndSavingsSummary,
    );
    expect(longFallbackTitle).toBe(
      'Super Long Video Model 2.5 API & MCP Pricing: $0.05/s | OpenGen',
    );
    expect(longFallbackTitle.length).toBeLessThanOrEqual(65);
    expect(longFallbackTitle).toContain('API & MCP Pricing');
    expect(longFallbackTitle).not.toMatch(/\bSave \d+%/);

    // 6. Real unrounded 10% title-headline threshold: 9.6% ($0.0904 vs $0.10) rounds to 10% for
    // OG/descriptions (>= 5% real spread) but is excluded from <title>, while exact 10% ($0.09 vs $0.10) is included.
    const buildSingleTierPair = (cheapMicros: number, expensiveMicros: number) =>
      buildSeriesPricingSummary(wanSeries, {
        providers: [alibabaProvider, falProvider],
        deployments: [sgDep, falDep],
        models: [model],
        routes: [
          {
            ...baseRoute,
            id: `r-cheap-${cheapMicros}`,
            deploymentId: sgDep.id,
            operations: ['text-to-video'],
            resolutions: ['480p'],
            rates: [
              {
                operation: 'text-to-video',
                resolution: '480p',
                unit: 'output-second',
                usdMicros: cheapMicros,
              },
            ],
            publishedPricing: undefined,
            operationCapabilities: undefined,
          },
          {
            ...baseRoute,
            id: `r-exp-${expensiveMicros}`,
            deploymentId: falDep.id,
            operations: ['text-to-video'],
            resolutions: ['480p'],
            rates: [
              {
                operation: 'text-to-video',
                resolution: '480p',
                unit: 'output-second',
                usdMicros: expensiveMicros,
              },
            ],
            publishedPricing: undefined,
            operationCapabilities: undefined,
          },
        ],
      });

    const spread96Summary = buildSingleTierPair(90_400, 100_000);
    expect(spread96Summary.multiProviderSavings).toMatchObject({
      maxPercentOff: 10,
      isExact: true,
      label: 'Save 10%',
    });
    expect(buildSeriesSeoTitle(wanSeries, spread96Summary)).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.09/s | OpenGen',
    );
    expect(buildSeriesSeoDescription(wanSeries, spread96Summary)).toContain('save 10%');

    const spread100Summary = buildSingleTierPair(90_000, 100_000);
    expect(spread100Summary.multiProviderSavings).toMatchObject({
      maxPercentOff: 10,
      isExact: true,
      label: 'Save 10%',
    });
    expect(buildSeriesSeoTitle(wanSeries, spread100Summary)).toBe(
      'Wan 3.0 API & MCP Pricing: From $0.09/s, Save 10% | OpenGen',
    );
    expect(buildSeriesSeoDescription(wanSeries, spread100Summary)).toContain('save 10%');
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
      const [answer, ...comparison] = summary.proseSentences;
      expect(md).toContain(`## How much does ${series.name} cost?\n\n${answer}\n`);
      expect(md).toContain(`## Pricing at a Glance\n\n${comparison.join(' ')}\n`);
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

  it('calls a starting price a list price only when it is one, and says offers can lower it where there are any', () => {
    const edition = webEdition as { features: typeof webEdition.features };
    const original = edition.features;
    const offer = ' A running offer can lower it.';
    try {
      for (const series of listedSeries()) {
        edition.features = { ...original, billing: false };
        const { lowest, proseSentences } = buildSeriesPricingSummary(series);
        const [selfHosted, ...comparison] = proseSentences;
        if (!lowest) {
          // Tokens and GPU time have no price per second of video. The answer is a usual video.
          expect(selfHosted, series.id).toMatch(
            new RegExp(
              `a 5-second video in 1080p with ${series.name} costs about \\$0\\.\\d\\d( to \\$0\\.\\d\\d)?\\. `,
            ),
          );
          expect(selfHosted, series.id).toContain('$4.00 per GPU hour');
          expect(selfHosted, series.id).not.toContain('offer');
          continue;
        }
        const kind = lowest.approximate ? 'an estimated' : 'a list price of';
        expect(selfHosted, series.id).toContain(
          `${series.name} API pricing starts at ${kind} ${lowest.unitPriceLabel} (`,
        );
        expect(lowest.unitPriceLabel.includes('≈'), series.id).toBe(lowest.approximate);
        expect(selfHosted, series.id).not.toContain('offer');

        edition.features = { ...original, billing: true };
        expect(buildSeriesPricingSummary(series).proseSentences, series.id).toEqual([
          selfHosted + offer,
          ...comparison,
        ]);
        expect(renderSeriesMarkdown(series, 'https://opengen.dev'), series.id).toContain(
          `## How much does ${series.name} cost?\n\n${selfHosted}${offer}\n`,
        );
      }
    } finally {
      edition.features = original;
    }
  });

  it('keeps docs, model-connect guidance, and agent SKILL.md synchronized on Pricing at a Glance semantics', async () => {
    const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
    const readme = await readFile(resolve(repoRoot, 'README.md'), 'utf8');
    expect(readme).toMatch(/\*\*Quick estimate\*\*[^\n]+sample/i);
    expect(readme).toMatch(/\*\*Pricing at a Glance\*\*[^\n]+Markdown[^\n]+list rates/i);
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

  it('renders valid PNG Open Graph images via Satori with compact unit prices and multi-provider savings badges', async () => {
    const compiled = await build({
      stdin: {
        contents: `export { default as SeriesOpenGraphImage } from './apps/web/app/[provider]/[series]/opengraph-image';`,
        resolveDir: process.cwd(),
        loader: 'tsx',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      jsx: 'automatic',
      external: ['react', 'react-dom', 'react/jsx-runtime', 'next/*'],
    });
    const mod = {
      exports: {} as {
        SeriesOpenGraphImage: (args: {
          params: Promise<{ provider: string; series: string }>;
        }) => Promise<Response>;
      },
    };
    new Function('require', 'module', 'exports', compiled.outputFiles[0]!.text)(
      createRequire(import.meta.url),
      mod,
      mod.exports,
    );

    for (const [provider, series] of [
      ['bytedance', 'seedance-2.5'],
      ['google', 'nano-banana-2.1'],
      ['clarity', 'clarity-upscaler'],
      ['qwen', 'image-2.1'],
    ] as const) {
      const response = await mod.exports.SeriesOpenGraphImage({
        params: Promise.resolve({ provider, series }),
      });
      expect(response.status, `${provider}/${series} OG status`).toBe(200);
      expect(response.headers.get('content-type')).toContain('image/png');
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(bytes.byteLength, `${provider}/${series} PNG bytes`).toBeGreaterThan(1000);
      // Verify PNG magic signature: 89 50 4E 47
      expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
  });
});

function buildSeries(id: string) {
  return buildSeriesPricingSummary(getSeries(id)!);
}
