import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Operation } from '@media-router/contracts';
import {
  catalog,
  estimateGenerationPricing,
  generationProfiles,
  listRoutePricing,
} from '@media-router/catalog';
import { buildApp } from '../apps/server/src/app';
import type { ServerExtension } from '../apps/server/src/extensions';

type Price = {
  usdMicros: number;
  unit: string;
  operations?: string[];
  resolution?: string;
  approximate?: true;
  discountPercent?: number;
  routeId: string;
};
type Body = {
  models: Array<{ id: string; startingPrices: Price[] }>;
  offers?: Array<{ modelIds: string[]; note: string }>;
};

async function call(app: Awaited<ReturnType<typeof buildApp>>, name: string, args: object) {
  const response = await app.inject({
    url: '/mcp/readonly',
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
  });
  const { result } = response.json();
  return { body: result.structuredContent as Body, text: result.content[0].text as string };
}
const search = (app: Awaited<ReturnType<typeof buildApp>>, args: object) =>
  call(app, 'find_models', args);
const start = (extensions: ServerExtension[] = []) =>
  buildApp({ publicUrl: 'https://gateway.example', env: { NODE_ENV: 'test' }, extensions });

/** The cheapest estimate for one small request, over every resolution and quality on sale. */
function cheapestEstimate(modelId: string, operation: Operation) {
  const example = generationProfiles(modelId).find((entry) => entry.operation === operation)!
    .examples.request;
  const routes = listRoutePricing({ modelId, operation });
  const resolutions = new Set(routes.flatMap((route) => route.resolutions));
  const qualities = new Set(
    routes.flatMap((route) =>
      (route.publishedPricing?.outputRates ?? []).map((rate) => rate.quality),
    ),
  );
  let lowest: { usdMicros: number; perUnit: number } | undefined;
  for (const resolution of resolutions.size ? resolutions : [undefined])
    for (const quality of qualities.size ? qualities : [undefined]) {
      const input = {
        prompt: 'A quiet shore',
        ...example.input,
        ...(resolution ? { resolution } : {}),
        ...(quality ? { quality } : {}),
      };
      let estimate;
      try {
        estimate = estimateGenerationPricing({
          modelId,
          operation,
          input,
          billing: 'managed',
        } as Parameters<typeof estimateGenerationPricing>[0]);
      } catch {
        continue; // The model does not sell this combination.
      }
      const usdMicros = estimate.lowestEstimatedCostMicros;
      if (usdMicros === null) continue;
      const seconds = typeof example.input.duration === 'number' ? example.input.duration : 1;
      if (!lowest || usdMicros < lowest.usdMicros)
        lowest = { usdMicros, perUnit: Math.round(usdMicros / seconds) };
    }
  return lowest;
}

describe('model search prices', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    app = await start();
  });
  afterAll(async () => app.close());

  it.each(['text-to-image', 'image-edit', 'text-to-video'] as const)(
    'shows the lowest price an estimate gives for %s',
    async (operation) => {
      const { body } = await search(app, { operation });
      const unit = operation === 'text-to-video' ? 'output-second' : 'image';
      const wrong: string[] = [];
      let compared = 0;
      for (const model of body.models) {
        const shown = model.startingPrices.find((price) => price.unit === unit);
        const cheapest = cheapestEstimate(model.id, operation);
        if (!shown || !cheapest) continue;
        compared += 1;
        if (shown.usdMicros !== cheapest.perUnit)
          wrong.push(`${model.id}: shows ${shown.usdMicros}, estimate ${cheapest.perUnit}`);
      }
      expect(wrong).toEqual([]);
      expect(compared).toBeGreaterThan(body.models.length * 0.8);
    },
  );

  // A clip can add a fixed fee for the image it starts from. That fee is not a price per second.
  it.each(['image-to-video', 'reference-to-video'] as const)(
    'never shows more per second than an estimate gives for %s',
    async (operation) => {
      const { body } = await search(app, { operation });
      for (const model of body.models) {
        const shown = model.startingPrices.find((price) => price.unit === 'output-second');
        const cheapest = cheapestEstimate(model.id, operation);
        if (!shown || !cheapest) continue;
        if (shown.approximate) expect(shown.usdMicros, model.id).toBe(cheapest.perUnit);
        else expect(shown.usdMicros, model.id).toBeLessThanOrEqual(cheapest.perUnit);
      }
    },
  );

  describe('with an operator’s offers', () => {
    const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
    const id = 'kling/kling-image-4.0';
    const note = 'New accounts get 2 free images. Check that the estimate is $0.';
    const offers: ServerExtension = {
      id: 'test-offers',
      getRouteOffers: () => [
        { routeIds: [routeId], discountBps: 5_000 },
        { routeIds: [routeId], freeNote: note },
      ],
    };
    let offering: Awaited<ReturnType<typeof buildApp>>;
    beforeAll(async () => {
      offering = await start([offers]);
    });
    afterAll(async () => offering.close());

    it('takes a discount everyone gets off the price, and says so', async () => {
      const { body, text } = await search(offering, { query: id, operation: 'text-to-image' });
      expect(body.models[0]!.startingPrices).toEqual([
        expect.objectContaining({ usdMicros: 31_500, discountPercent: 50, routeId }),
      ]);
      expect(text).toContain('From $0.0315 per image at 2K, 50% off list');
      // Without the offer another route is the cheapest.
      const plain = await search(app, { query: id, operation: 'text-to-image' });
      expect(plain.body.models[0]!.startingPrices[0]!.routeId).not.toBe(routeId);
      expect(plain.text).not.toContain('off list');
    });

    it('never puts a free offer in a price, but names it beside the model it covers', async () => {
      const { body, text } = await search(offering, { query: id });
      expect(body.models[0]!.startingPrices.every((price) => price.usdMicros > 0)).toBe(true);
      expect(body.offers).toEqual([{ modelIds: [id], note }]);
      expect(text).toContain(note);
      const model = await call(offering, 'get_model', { id });
      expect(model.body.offers).toEqual([{ modelIds: [id], note }]);
      expect(model.text).toContain(note);
      const other = await search(offering, { query: 'seedance' });
      expect(other.body.offers).toBeUndefined();
      expect(other.text).not.toContain(note);
    });

    it.each(['free', 'Free image', 'free image generation'])(
      'answers a search for "%s" with the model the free offer covers',
      async (query) => {
        const { body, text } = await search(offering, { query });
        expect(body.models.map((model) => model.id)).toEqual([id]);
        expect(body.offers).toEqual([{ modelIds: [id], note }]);
        expect(text).toContain(note);
      },
    );

    it('keeps the other filters in a search for a free model', async () => {
      const { body, text } = await search(offering, { query: 'free', modality: 'video' });
      expect(body.models).toEqual([]);
      // It still says what is free, because the search asked.
      expect(text).toContain(note);
    });

    it('finds nothing free where nothing is offered', async () => {
      const { body, text } = await search(app, { query: 'free' });
      expect(body.models).toEqual([]);
      expect(body.offers).toBeUndefined();
      expect(text).toMatch(/No models match/);
    });
  });
});
