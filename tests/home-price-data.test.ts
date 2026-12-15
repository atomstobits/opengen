import { expect, it } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import { homePriceModels } from '../apps/web/app/home-price-data';
import { homePriceInput } from '../apps/web/app/home-price-input';
import { resolveDisplayedRouteRate } from '../apps/web/app/route-pricing-comparison';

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
          route,
          preset.resolution ?? '',
          modality,
          model.operation,
        );
        expect(row.list).toBe(rate?.rate.usdMicros ?? null);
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
