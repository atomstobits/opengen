import { describe, expect, it, vi } from 'vitest';
import {
  estimateGenerationPricing,
  getSeries,
  modelSeries,
  planGeneration,
} from '@media-router/catalog';
import { generationRequests } from '@media-router/docs/generation-request';
import { seriesPriceModels } from '../apps/web/app/home-price-data';
import { priceSampleId } from '../apps/web/app/home-price-input';
import { percentOff } from '../apps/web/app/price-discount';
import {
  cheapest,
  generationLimit,
  playgroundRoute,
  requestFor,
  resolveSampleQuote,
  seriesEstimates,
  savings,
  unitLabel,
} from '../apps/web/app/series-estimates';
import type {
  WebRoutePromotionPreview,
  WebRoutePromotionTarget,
} from '../apps/web/app/edition-contract';
import {
  writePlaygroundPrefill,
  consumePlaygroundPrefill,
  prefillInput,
} from '../apps/web/app/playground-prefill';
import { keepOpen } from './helpers/keep-open';

keepOpen();

describe('series quick estimates', () => {
  const h3 = seriesPriceModels(getSeries('minimax/h3')!.modelIds);
  const { starts, discounts, lowest } = seriesEstimates(h3);

  it('keeps the minimum for all six H3 variants, independent of the best list spread', () => {
    expect(starts.size).toBe(6);
    expect(lowest).toMatchObject({
      model: { id: 'minimax/h3-max' },
      preset: { duration: 0.92, resolution: '480p' },
      rate: { provider: 'fal' },
      cost: 46000,
    });
    expect(starts.get('minimax/h3')).toMatchObject({
      preset: { duration: 4, resolution: '480p' },
      cost: 60000,
    });
    expect(discounts.get('minimax/h3')).toMatchObject({
      percent: 76,
      preset: { resolution: '768p' },
      low: { provider: 'atlascloud' },
      high: { provider: 'runway' },
    });
    expect(discounts.get('minimax/h3-max')).toMatchObject({
      percent: 5,
      low: { provider: 'atlascloud' },
      high: { provider: 'minimax' },
    });
    expect(starts.get('fal/h3-max-turbo')?.rate.id).not.toBe(lowest?.rate.id);
  });
  it('moves H3 Lite from the offer price to the list price when the offer ends', () => {
    const lite = () =>
      seriesEstimates(seriesPriceModels(getSeries('minimax/h3')!.modelIds)).starts.get(
        'minimax/h3-lite',
      );
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-31T23:59:59Z'));
      expect(lite()).toMatchObject({ rate: { provider: 'replicate' }, cost: 50000 });
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
      expect(lite()).toMatchObject({ cost: 100000 });
    } finally {
      vi.useRealTimers();
    }
  });
  it('produces matching authenticated generation requests without underfunding the selected route', () => {
    const sample = cheapest(seriesPriceModels(['bytedance/seedance-2.5-flash'])[0]!)!;
    const request = { ...requestFor(sample), maxCostMicros: generationLimit(sample)! };
    expect(request.maxCostMicros).toBeGreaterThan(sample.cost);
    const id = 'review-only-id';
    const { prompt, curl } = generationRequests('https://gateway.example', request, id);
    expect(JSON.parse(prompt.slice(prompt.indexOf('{')))).toEqual({
      tool: 'generate',
      arguments: { ...request, idempotencyKey: id },
    });
    expect(prompt).toContain('https://gateway.example/mcp ');
    expect(curl).toContain("POST 'https://gateway.example/v1/generations'");
    expect(curl).toContain('Authorization: Bearer ${OPENGEN_API_KEY:');
    expect(curl).toContain('Idempotency-Key: ' + id);
    expect(JSON.parse(curl.split("<<'JSON'\n")[1]!.split('\nJSON')[0]!)).toEqual(request);
    const template = generationRequests('https://gateway.example', requestFor(sample), id);
    expect(template.curl).toContain('"maxCostMicros": 0');
    expect(template.prompt).toContain('get my approval');
  });
  it('keeps a pinned list estimate but recommends a cap only for a selected executable route', () => {
    const request = requestFor(lowest!);
    const unavailable = estimateGenerationPricing(request, { executableRouteIds: [] });
    expect(unavailable.lowestEstimatedCostMicros).toBe(lowest!.cost);
    expect(unavailable.selectedRouteId).toBeNull();
    expect(unavailable.recommendedMaxCostMicros).toBeNull();
    const enabled = estimateGenerationPricing(request, { executableRouteIds: [request.routeId] });
    expect(enabled.selectedRouteId).toBe(request.routeId);
    expect(enabled.recommendedMaxCostMicros).toBe(generationLimit(lowest!));
  });
  it('retains fractional duration and image quality in the one-time exact-route handoff', () => {
    const image = cheapest(seriesPriceModels(['openai/gpt-image-2'])[0]!)!;
    expect(image.preset.quality).toBe('low');
    for (const q of [lowest!, image]) {
      const { modelId, routeId, operation, input } = requestFor(q);
      const values = new Map<string, string>();
      const storage = {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      } as Storage;
      writePlaygroundPrefill(
        {
          modelId,
          operation,
          prompt: input.prompt,
          settings: {
            routeId,
            resolution: q.preset.resolution,
            duration: q.preset.duration,
            quality: q.preset.quality,
          },
        },
        storage,
      );
      expect(consumePlaygroundPrefill(modelId, operation, storage, 'other')).toBeNull();
      const restored = consumePlaygroundPrefill(modelId, operation, storage, routeId)!;
      expect({ ...q.model.sample, ...prefillInput(restored) }).toEqual(input);
      expect(consumePlaygroundPrefill(modelId, operation, storage, routeId)).toBeNull();
    }
  });
  it('does not invent savings from missing prices, the same provider, or a single route', () => {
    const model = h3[0]!,
      preset = discounts.get(model.id)!.preset;
    expect(
      savings({ ...model, rates: model.rates.map((r) => ({ ...r, provider: 'same' })) }),
    ).toBeUndefined();
    expect(
      savings({ ...model, rates: model.rates.map((r) => ({ ...r, list: null })) }),
    ).toBeUndefined();
    expect(cheapest(model, [])).toBeUndefined();
    const listOnly = {
      ...model,
      presets: [{ ...preset, quotes: preset.quotes.map(([id]): [number, null] => [id, null]) }],
    };
    expect(savings(listOnly)?.listOnly).toBe(true);
    expect(seriesEstimates([listOnly]).lowest).toBeUndefined();
    expect(seriesEstimates([listOnly]).biggest).toBeUndefined();
  });
  it('claims a saving only on a sample whose own estimates show as much', () => {
    // At 100 characters Runway bills its minimum and costs more than Pika, whatever the list rates.
    const [eleven] = seriesPriceModels(['elevenlabs/eleven-v4']);
    expect(savings(eleven!)).toMatchObject({
      low: { provider: 'runway' },
      percent: 40,
      preset: { characters: 1_000 },
    });
  });
  it('compares real managed samples across the catalog and preserves per-second speech units', () => {
    for (const series of modelSeries) {
      const models = seriesPriceModels(series.modelIds);
      for (const model of models) {
        const min = cheapest(model)!;
        const request = requestFor(min);
        const cap = generationLimit(min);
        expect(cap, model.id).toBeGreaterThanOrEqual(min.cost);
        const candidate = planGeneration(
          { ...request, maxCostMicros: cap! },
          { executableRouteIds: [request.routeId] },
        ).candidates[0]!;
        expect(candidate.executable, model.id).toBe(true);
        if (unitLabel(model) === 'output second') expect(min.cost).toBe(min.rate.list);
        else expect(min.cost).toBe(candidate.estimatedCostMicros);
        expect(min.cost).toBe(
          Math.min(...model.presets.flatMap((p) => p.quotes.map(([, c]) => c ?? Infinity))),
        );
        const diff = savings(model);
        if (diff) {
          const cost = (rate: typeof diff.low) =>
            diff.preset.quotes.find(([i]) => model.rates[i] === rate)![1];
          if (cost(diff.low) !== null && cost(diff.high) !== null)
            expect(diff.percent, `${model.id}: saving`).toBeLessThanOrEqual(
              percentOff(cost(diff.low), cost(diff.high)),
            );
          expect(diff.high.provider).not.toBe(diff.low.provider);
          expect(diff.high.list!).toBeGreaterThan(diff.low.list!);
          expect(diff.preset.quotes.map(([i]) => model.rates[i])).toEqual(
            expect.arrayContaining([diff.high, diff.low]),
          );
        }
      }
    }
    expect(
      seriesPriceModels(['qwen/image-2.1', 'bria/remove-background', 'clarity/clarity-upscaler']),
    ).toEqual([]);
  }, 20000);

  it('restores non-default pinned samples on single-model series without ?variant= while keeping multi-model callers strict', () => {
    const [gpt] = seriesPriceModels(['openai/gpt-image-2']);
    const highPreset = gpt!.presets.find((p) => p.resolution === '1K' && p.quality === 'high')!;
    const replicateQuote = highPreset.quotes.find(
      ([i]) => gpt!.rates[i]?.id === 'replicate-undisclosed/openai-gpt-image-2',
    )!;
    const params = new URLSearchParams({
      operation: gpt!.operation,
      route: 'replicate-undisclosed/openai-gpt-image-2',
      sample: priceSampleId(highPreset),
    });

    // Multi-model callers (PriceLab) still require an explicit ?variant= match.
    expect(resolveSampleQuote(gpt, params)).toBeUndefined();

    // Single-model series pages infer their sole model when ?variant= is omitted.
    expect(resolveSampleQuote(gpt, params, { allowImplicitVariant: true })).toMatchObject({
      model: { id: 'openai/gpt-image-2' },
      preset: { resolution: '1K', quality: 'high' },
      rate: { id: 'replicate-undisclosed/openai-gpt-image-2' },
      cost: replicateQuote[1],
    });

    // Explicit mismatched ?variant= is rejected even with allowImplicitVariant.
    const mismatched = new URLSearchParams(params);
    mismatched.set('variant', 'bytedance/seedance-2.5');
    expect(resolveSampleQuote(gpt, mismatched, { allowImplicitVariant: true })).toBeUndefined();
  });
});

describe('playground links', () => {
  const [model] = seriesPriceModels(['kling/kling-image-4.0']);
  const start = cheapest(model!)!;
  const halfOffOfficial = ({ official }: WebRoutePromotionTarget) =>
    official
      ? ({
          promotionId: 'half-off',
          kind: 'percent-discount',
          badgeLabel: '50% OFF',
          detailLabel: '',
          discountPercent: 50,
          discountBps: 5_000,
          coversFullCost: false,
        } satisfies WebRoutePromotionPreview)
      : null;

  it('open the cheapest route, and follow a running offer to another one', () => {
    expect(start.rate.provider).toBe('atlascloud');
    // A gateway without offers, or one whose offer changes nothing, keeps the cheapest list price.
    expect(playgroundRoute(start)).toBe(start.rate);
    expect(playgroundRoute(start, () => null)).toBe(start.rate);
    expect(playgroundRoute(start, halfOffOfficial).id).toBe(
      'kling-ap-southeast-1/kling-kling-image-4.0',
    );
  });

  it('keep a route the visitor chose over a cheaper one', () => {
    const [index, cost] = start.preset.quotes.find(([, price]) => price && price > start.cost)!;
    const chosen = { ...start, rate: model!.rates[index]!, cost: cost! };
    expect(
      playgroundRoute(chosen, ({ providerId }) =>
        providerId === 'atlascloud' ? halfOffOfficial({ official: true } as never) : null,
      ),
    ).toBe(chosen.rate);
  });

  it('passes exact 3d and world modalities to promotion matchers instead of audio', () => {
    const [threeDModel] = seriesPriceModels(['tencent/hunyuan-3d-3.6']);
    const [worldModel] = seriesPriceModels(['google/genie-4']);
    const seenModalities: Record<string, Set<string>> = {
      '3d': new Set(),
      world: new Set(),
    };
    playgroundRoute(cheapest(threeDModel!)!, (target) => {
      seenModalities['3d']!.add(target.modality);
      return null;
    });
    playgroundRoute(cheapest(worldModel!)!, (target) => {
      seenModalities.world!.add(target.modality);
      return null;
    });
    expect([...seenModalities['3d']!]).toEqual(['3d']);
    expect([...seenModalities.world!]).toEqual(['world']);
  });
});
