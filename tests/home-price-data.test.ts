import { expect, it } from 'vitest';
import { catalog, planGeneration } from '@media-router/catalog';
import { homePriceModels } from '../apps/web/app/home-price-data';
import { resolveDisplayedRouteRate } from '../apps/web/app/route-pricing-comparison';

it('compares only compatible exact routes, preserving pricing evidence, nulls and managed holds', () => {
  const models = homePriceModels();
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
    for (const { resolution, duration, quotes } of model.presets) {
      const request = {
        modelId: model.id,
        operation: model.operation,
        input: { ...model.sample, resolution, duration },
        billing: 'managed' as const,
      };
      const candidates = planGeneration(request).candidates;
      const holds = quotes.map(([, hold]) => hold ?? Infinity);
      expect(holds[0]).toBeLessThan(Infinity);
      expect(holds).toEqual([...holds].sort((a, b) => a - b));
      for (const [index, hold] of quotes) {
        const row = model.rates[index]!;
        const route = catalog.routes.find((r) => r.id === row.id)!;
        const candidate = candidates.find((c) => c.routeId === route.id)!;
        expect(route.modelId).toBe(model.id);
        expect(route.operations).toContain(model.operation);
        expect(candidate.issues ?? []).toHaveLength(0);
        expect(candidate.providerId).toBe(row.provider);
        expect(hold).toBe(route.adapter === null ? null : candidate.estimatedCostMicros);
        const rate = resolveDisplayedRouteRate(
          route,
          resolution,
          model.operation === 'text-to-video' ? 'video' : 'image',
          model.operation,
        );
        expect(row.list).toBe(rate?.rate.usdMicros ?? null);
        expect(row.source).toMatch(/^https:\/\//);
        expect(row.checked).toMatch(/^\d{4}-\d{2}-\d{2}/);
      }
    }
  }
});
