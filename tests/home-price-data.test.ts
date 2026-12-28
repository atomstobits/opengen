import { expect, it, vi } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import {
  comparisonDirectory,
  homePriceModels,
  resolvePriceSample,
} from '../apps/web/app/home-price-data';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import { searchModels } from '../apps/web/app/comparison-search';
import { homePriceInput, priceSampleId } from '../apps/web/app/home-price-input';
import { resolveDisplayedRouteRate } from '../apps/web/app/route-pricing-comparison';

// Some models priced here close in 2027. tests/model-shutdown-lists.test.ts has the days after.
vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T00:00:00Z') });

const models = homePriceModels();

it('compares only compatible exact routes, preserving pricing evidence, nulls and normal estimates', () => {
  expect(models[0]?.id).toBe('bytedance/seedance-2.5');
  expect(models.find((m) => m.operation === 'text-to-image')?.id).toBe('google/nano-banana-3');
  expect(models.map((m) => m.id)).toEqual(
    expect.arrayContaining([
      'bytedance/seedance-2.5-flash',
      'minimax/h3-max',
      'fal/h3-max-turbo',
      'pika/h3-flex',
    ]),
  );
  for (const model of models) {
    const exact = catalog.models.find((m) => m.id === model.id)!;
    expect(model.name).toBe(exact.name);
    const modality = exact.modality;
    for (const preset of model.presets) {
      const input = homePriceInput(model.sample, preset);
      const request = {
        modelId: model.id,
        operation: model.operation,
        input,
        billing: 'managed' as const,
      };
      const candidates = planGeneration(request).candidates;
      const costs = preset.quotes.map(([, cost]) => cost ?? Infinity);
      expect(costs.length).toBeGreaterThan(0);
      expect(costs[0]).toBeLessThan(Infinity);
      expect(costs).toEqual([...costs].sort((a, b) => a - b));
      if (modality === 'audio') {
        expect(input).not.toHaveProperty('resolution');
        expect(input).not.toHaveProperty('duration');
        if (model.unit === 'character-1k') {
          expect(input.prompt.length).toBe(preset.characters);
          expect(input.prompt.endsWith('.')).toBe(true);
        }
      }
      for (const [index, estimate] of preset.quotes) {
        const row = model.rates[index]!;
        const route = catalog.routes.find((r) => r.id === row.id)!;
        const candidate = candidates.find((c) => c.routeId === route.id)!;
        expect(route.modelId).toBe(model.id);
        expect(route.operations).toContain(model.operation);
        expect(candidate.issues ?? []).toHaveLength(0);
        expect(candidate.providerId).toBe(row.provider);
        const rate = resolveDisplayedRouteRate(
          withExpectedCosts([route])[0]!,
          preset.resolution ?? '',
          modality,
          model.operation,
        );
        // Some providers publish a price for a different quality than the sample.
        if (preset.quality && preset.quality !== rate?.quality) expect(row.list).toBeNull();
        else expect(row.list).toBe(rate?.rate.usdMicros ?? null);
        if (route.adapter === null) expect(estimate).toBeNull();
        else if (modality === 'audio' && model.unit === 'output-second')
          expect(estimate).toBe(row.list);
        else expect(estimate).toBe(candidate.estimatedCostMicros);
        expect(row.source).toMatch(/^https:\/\//);
        expect(row.checked).toMatch(/^\d{4}-\d{2}-\d{2}/);
      }
    }
  }
});

it('includes all speech variants, honors input limits, and applies provider-specific rounding', () => {
  const audio = models.filter((m) => m.operation === 'text-to-speech');
  expect(audio.map((m) => m.id).sort()).toEqual(
    catalog.models
      .filter((m) => m.modality === 'audio')
      .map((m) => m.id)
      .sort(),
  );
  expect(
    audio.find((m) => m.id === 'qwen/qwen3-tts-flash')?.presets.map((p) => p.characters),
  ).toEqual([500, 100]);
  const eleven = audio.find((m) => m.id === 'elevenlabs/eleven-v4')!;
  const quote = (chars: number) =>
    eleven.presets
      .find((p) => p.characters === chars)!
      .quotes.map(([i, price]) => [eleven.rates[i]!.provider, price]);
  expect(quote(1000)[0]).toEqual(['runway', 50000]);
  expect(quote(100)).toContainEqual(['runway', 10000]);
  expect(quote(100)[0]).toEqual(['elevenlabs', 8000]);
  expect(quote(100)).toContainEqual(['fal', 8000]);
  const gpt = audio.find((m) => m.id === 'openai/gpt-4o-mini-tts')!;
  expect(gpt.presets[0]?.quotes).toEqual([[0, 250]]);
  expect(gpt.rates[0]).toMatchObject({ list: 250, approximate: true });
});

const directory = comparisonDirectory();

it('searches the exact catalog across modalities, ranking exact variants and aliases first', () => {
  expect(directory.map((m) => m.id).sort()).toEqual(catalog.models.map((m) => m.id).sort());
  const first = (query: string) => searchModels(directory, query)[0]?.id;
  expect(first('  gPt image 2 ')).toBe('openai/gpt-image-2');
  expect(first('seedance25')).toBe('bytedance/seedance-2.5');
  expect(first('flash bytedance 2.5 seedance')).toBe('bytedance/seedance-2.5-flash');
  expect(first('gemini-nano-banana-3')).toBe('google/nano-banana-3');
  expect(first('h3')).toBe('minimax/h3');
  expect(first('fal/h3-max')).toBe('minimax/h3-max');
  expect(searchModels(directory, 'h3 max').map((item) => item.id)).toEqual([
    'minimax/h3-max',
    'fal/h3-max-turbo',
    'minimax/h3-max-director',
    'minimax/h3-max-reference-director',
  ]);
  expect(first('fal/h3-max-turbo')).toBe('fal/h3-max-turbo');
  expect(first('gpt4o mini tts')).toBe('openai/gpt-4o-mini-tts');
  expect(first('模型')).toBeUndefined();
  expect(first('nothing matches this')).toBeUndefined();
  const edit = searchModels(directory, 'clarity')[0]!;
  expect(edit.href).toBe('/clarity/clarity-upscaler');
  expect(edit).not.toHaveProperty('presets');
});

it('preserves per-route sources, unambiguous labels and exact Playground samples when switching models', () => {
  for (const model of directory) {
    if (!('presets' in model)) continue;
    expect(model.rates.map(({ route, ...price }) => ({ ...route, ...price }))).toEqual(
      models.find((m) => m.id === model.id)!.rates,
    );
    for (const preset of model.presets) {
      const labels = preset.quotes.map(([i]) => model.rates[i]!.route.label);
      expect(new Set(labels).size).toBe(labels.length);
      expect(labels.join(' ')).not.toMatch(/undisclosed/i);
      const [i, cost] = preset.quotes[0]!;
      if (cost === null) continue;
      const route = model.rates[i]!.route;
      const sample = resolvePriceSample(model.id, model.operation, route.id, priceSampleId(preset));
      expect(sample?.settings.routeId).toBe(route.id);
      expect(sample?.settings.quality).toBe(homePriceInput(model.sample, preset).quality);
    }
  }
});

it('does not mislabel Runway high-quality pricing as medium quality', () => {
  const model = models.find((m) => m.id === 'openai/gpt-image-2.5-sunburst')!;
  const preset = model.presets[0]!;
  expect(preset.quality).toBe('medium');
  const [i, cost] = preset.quotes.find(([i]) => model.rates[i]!.provider === 'runway')!;
  expect(model.rates[i]!.list).toBeNull();
  expect(cost).toBeGreaterThan(0);
});
