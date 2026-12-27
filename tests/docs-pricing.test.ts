import { describe, it, expect } from 'vitest';
import { catalog, estimateGenerationPricing } from '@media-router/catalog';
import { docsPriceModels, seriesPriceModels } from '../apps/web/app/home-price-data';
import { estimateExample, quoteAt, languages } from '../apps/web/app/docs/estimate-example';
import { resolveSampleQuote, cheapest, unitLabel } from '../apps/web/app/series-estimates';
import { getDocBySlug } from '@media-router/docs';
import type { GenerateInput } from '@media-router/contracts';

const origin = 'https://gateway.example.test';
describe('docs estimates', () => {
  it('shares exact public inputs between MCP and REST and restores only catalog-owned presets', () => {
    const models = docsPriceModels();
    expect(new Set(models.map((m) => m.operation))).toEqual(
      new Set([
        'text-to-image',
        'text-to-video',
        'text-to-audio',
        'text-to-speech',
        'text-to-3d',
        'world-session',
      ]),
    );
    for (const m of models) {
      const [series] = seriesPriceModels([m.id]);
      const executableRouteIds = catalog.routes
        .filter(
          (r) =>
            r.modelId === m.id &&
            r.status !== 'retired' &&
            r.adapter !== null &&
            r.operations.includes(m.operation),
        )
        .map((r) => r.id);
      for (const p of m.presets) {
        const q = quoteAt(m, p, 0)!;
        const example = estimateExample(origin, q, !!p.pinFirst, 'cURL');
        const request = JSON.parse(example.prompt.split('\n\n')[1]!) as GenerateInput;
        expect(example.code.split("<<'JSON'\n")[1]).toBe(
          example.prompt.split('\n\n')[1] + '\nJSON',
        );
        expect(example.code).toContain(origin + '/v1/pricing/estimate');
        const actual = estimateGenerationPricing(request, { executableRouteIds });
        expect(actual.selectedRouteId, m.id).toBe(q.rate.id);
        expect(actual.recommendedMaxCostMicros, m.id).toBe(example.limit);
        if (unitLabel(m) !== 'output second')
          expect(actual.candidates.find((r) => r.routeId === q.rate.id)?.estimatedCostMicros).toBe(
            q.cost,
          );
        const params = new URLSearchParams(example.query);
        expect(params.has('prompt')).toBe(false);
        expect(resolveSampleQuote(series, params)?.cost).toBe(q.cost);
        params.set('sample', 'invalid');
        expect(resolveSampleQuote(series, params)).toBeUndefined();
      }
    }
  });
  it('never requests credentials for free examples and pins explicitly chosen routes', () => {
    const model = docsPriceModels().find((m) => m.id === 'openai/gpt-image-2.5-flare')!;
    const q = cheapest(model)!;
    for (const lang of languages) {
      const { code, prompt } = estimateExample(origin, q, true, lang);
      expect(code).toContain(q.rate.id);
      expect(prompt).toContain(q.rate.id);
      expect(code).not.toMatch(/Authorization|OPENGEN_API_KEY|balance|generations/);
    }
    for (const slug of ['quickstart', 'pricing-and-analytics']) {
      const tabs = getDocBySlug(slug)!.blocks.find(
        (b) =>
          b.type === 'code-tabs' && b.tabs.some((t) => t.code.includes('/v1/pricing/estimate')),
      );
      expect(tabs?.type).toBe('code-tabs');
      if (tabs?.type === 'code-tabs')
        for (const t of tabs.tabs)
          expect(t.code).not.toMatch(/Authorization|OPENGEN_API_KEY|\/v1\/balance/);
    }
  });
});
