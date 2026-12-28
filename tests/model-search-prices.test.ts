import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Operation } from '@media-router/contracts';
import {
  catalog,
  estimateGenerationPricing,
  generationProfiles,
  listRoutePricing,
  modelSeries,
} from '@media-router/catalog';
import { buildApp } from '../apps/server/src/app';
import type { ServerExtension } from '../apps/server/src/extensions';

type Price = {
  usdMicros: number;
  unit: string;
  operations?: string[];
  resolution?: string;
  quality?: string;
  approximate?: true;
  discountPercent?: number;
  routeId: string;
};
/** One route in a get_model reply. */
type RoutePrice = {
  routeId: string;
  modelId: string;
  startingRateMicros: number | null;
  startingRateUnit: string | null;
  startingRateDiscountPercent?: number;
};
type Body = {
  models: Array<{ id: string; startingPrices: Price[] }>;
  offers?: Array<{ modelIds: string[]; note: string }>;
  pricing: RoutePrice[];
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

/** What the row says, sent back as a request: its route, resolution and quality. */
function estimateOfRow(modelId: string, operation: Operation, row: Price) {
  const example = generationProfiles(modelId).find((entry) => entry.operation === operation)!
    .examples.request.input;
  // Some routes need an aspect ratio, and others refuse one.
  for (const extra of [{}, { aspectRatio: '16:9' }]) {
    const input = {
      prompt: 'A quiet shore',
      ...example,
      ...(row.resolution ? { resolution: row.resolution } : {}),
      ...(row.quality ? { quality: row.quality } : {}),
      ...extra,
    };
    try {
      const { candidates } = estimateGenerationPricing({
        modelId,
        operation,
        input,
        billing: 'managed',
        routeId: row.routeId,
      } as Parameters<typeof estimateGenerationPricing>[0]);
      const candidate = candidates.find((entry) => entry.routeId === row.routeId);
      if (!candidate || candidate.issues?.length || candidate.estimatedCostMicros === null)
        continue;
      const seconds = typeof example.duration === 'number' ? example.duration : 1;
      return Math.round(candidate.estimatedCostMicros / seconds);
    } catch {
      continue; // The route does not sell this combination.
    }
  }
  return undefined;
}

const estimatedOperations: Operation[] = [
  'text-to-image',
  'image-edit',
  'text-to-video',
  'image-to-video',
  'reference-to-video',
];
/** Priced by the length or size of a file or text that a search has not seen. */
const listedOperations = [...new Set(catalog.routes.flatMap((route) => route.operations))].filter(
  (operation) => !estimatedOperations.includes(operation),
);

/** The lowest rate per unit straight from the catalog, at a resolution the route offers. */
function lowestPublished(modelId: string, operation: Operation) {
  const lowest: Record<string, number> = {};
  for (const route of listRoutePricing({ modelId, operation })) {
    const offered = route.resolutions.map((resolution) => resolution.toLowerCase());
    for (const rate of [...route.rates, ...(route.publishedPricing?.outputRates ?? [])]) {
      if (rate.resolution && offered.length && !offered.includes(rate.resolution.toLowerCase()))
        continue;
      lowest[rate.unit] = Math.min(lowest[rate.unit] ?? Infinity, rate.usdMicros);
    }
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

  it.each(['text-to-image', 'image-edit', 'text-to-video'] as const)(
    'says which resolution and quality a price is for in %s',
    async (operation) => {
      const { body, text } = await search(app, { operation });
      const unit = operation === 'text-to-video' ? 'output-second' : 'image';
      const wrong: string[] = [];
      let compared = 0;
      for (const model of body.models) {
        const shown = model.startingPrices.find((price) => price.unit === unit);
        const estimate = shown && estimateOfRow(model.id, operation, shown);
        if (!shown || estimate === undefined) continue;
        compared += 1;
        if (shown.usdMicros !== estimate)
          wrong.push(`${model.id}: shows ${shown.usdMicros}, that request costs ${estimate}`);
        const line = text.split('\n').find((row) => row.includes('`' + model.id + '`'))!;
        if (shown.quality) expect(line, model.id).toContain(`, ${shown.quality} quality`);
      }
      expect(wrong).toEqual([]);
      expect(compared).toBeGreaterThan(body.models.length * 0.8);
    },
  );

  it('does not pass off a low-quality price as the ordinary one', async () => {
    const { text } = await search(app, {
      query: 'openai/gpt-image-2.5-flare',
      operation: 'text-to-image',
    });
    expect(text).toMatch(
      /`openai\/gpt-image-2\.5-flare` .*From about \$[\d.]+ per image at 1K, low quality/,
    );
  });

  it.each(listedOperations)('shows the lowest published rate for %s', async (operation) => {
    const { body } = await search(app, { operation });
    expect(body.models.length).toBeGreaterThan(0);
    for (const model of body.models)
      expect(
        Object.fromEntries(model.startingPrices.map((price) => [price.unit, price.usdMicros])),
        model.id,
      ).toEqual(lowestPublished(model.id, operation));
  });

  it('shows speech prices that an estimate for 1,000 characters gives', async () => {
    let compared = 0;
    for (const operation of listedOperations) {
      const { body } = await search(app, { operation });
      for (const model of body.models) {
        const shown = model.startingPrices.find((price) => price.unit === 'character-1k');
        if (!shown) continue;
        const { input } = generationProfiles(model.id).find(
          (entry) => entry.operation === operation,
        )!.examples.request;
        let estimate;
        try {
          estimate = estimateGenerationPricing({
            modelId: model.id,
            operation,
            input: { ...input, prompt: 'a'.repeat(1_000) },
            billing: 'managed',
            routeId: shown.routeId,
          } as Parameters<typeof estimateGenerationPricing>[0]);
        } catch {
          continue; // The model takes a shorter text, or a script instead of a prompt.
        }
        if (estimate.lowestEstimatedCostMicros === null) continue;
        compared += 1;
        expect(estimate.lowestEstimatedCostMicros, `${model.id} ${operation}`).toBe(
          shown.usdMicros,
        );
      }
    }
    expect(compared).toBeGreaterThan(5);
  });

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

    it.each([
      'text-to-image',
      'image-edit',
      'image-upscale',
      'text-to-video',
      'video-edit',
    ] as const)(
      'gives the same lowest price in get_model as in a search for %s',
      async (operation) => {
        const { body } = await search(offering, { operation });
        for (const model of body.models) {
          const { pricing } = (await call(offering, 'get_model', { id: model.id, operation })).body;
          for (const price of model.startingPrices) {
            const route = pricing.find((entry) => entry.routeId === price.routeId)!;
            expect(route, model.id).toMatchObject({
              startingRateMicros: price.usdMicros,
              startingRateUnit: price.unit,
              ...(price.discountPercent
                ? { startingRateDiscountPercent: price.discountPercent }
                : {}),
            });
            for (const other of pricing)
              if (other.modelId === model.id && other.startingRateUnit === price.unit)
                expect(
                  other.startingRateMicros,
                  `${model.id} ${other.routeId}`,
                ).toBeGreaterThanOrEqual(price.usdMicros);
          }
        }
      },
    );

    it('says in get_model that the discount is already taken off', async () => {
      const { body, text } = await call(offering, 'get_model', { id });
      expect(text).toMatch(
        /kling-kling-image-4\.0` .*from \$0\.0315 per image at 2K, 50% off list/,
      );
      const others = body.pricing.filter((entry) => entry.routeId !== routeId);
      expect(others.length).toBeGreaterThan(0);
      for (const entry of others) expect(entry.startingRateDiscountPercent).toBeUndefined();
      const plain = await call(app, 'get_model', { id });
      expect(plain.text).toMatch(/kling-kling-image-4\.0` .*from \$0\.063 per image at 2K/);
      expect(plain.text).not.toContain('off list');
    });

    it('names the operation in get_model when a price covers only some of them', async () => {
      const { text } = await call(app, 'get_model', { id: 'bfl/flux-3-video' });
      expect(text).toMatch(/bfl-flux-3-video` .*from \$0\.03 per output-second \(video-edit\)/);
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

    it('takes the most a discount can be as 100%', async () => {
      const generous = await start([
        {
          id: 'too-generous',
          getRouteOffers: () => [{ routeIds: [routeId], discountBps: 12_000 }],
        },
      ]);
      try {
        const { body } = await search(generous, { query: id, operation: 'text-to-image' });
        expect(body.models[0]!.startingPrices).toEqual([
          expect.objectContaining({ usdMicros: 0, discountPercent: 100, routeId }),
        ]);
      } finally {
        await generous.close();
      }
    });

    it.each(['free kling', 'kling image free'])(
      'keeps the other words in a search for "%s"',
      async (query) => {
        const { body } = await search(offering, { query });
        expect(body.models.map((model) => model.id)).toEqual([id]);
      },
    );

    it.each(['free gpt-image-2', 'free video', 'Seedance free'])(
      'lists no other model as the answer to "%s"',
      async (query) => {
        const { body, text } = await search(offering, { query });
        expect(body.models).toEqual([]);
        expect(body.offers).toBeUndefined();
        expect(text).toContain(`Outside this search: ${note}`);
      },
    );

    it('keeps the other filters in a search for a free model', async () => {
      const { body, text } = await search(offering, { query: 'free', modality: 'video' });
      expect(body.models).toEqual([]);
      // It still says what is free, because the search asked.
      expect(text).toContain(`Outside this search: ${note}`);
    });

    describe('that cover one operation on one route', () => {
      let scoped: Awaited<ReturnType<typeof buildApp>>;
      beforeAll(async () => {
        scoped = await start([
          {
            id: 'scoped-offer',
            getRouteOffers: () => [
              { routeIds: [routeId], operations: ['text-to-image'], freeNote: note },
            ],
          },
        ]);
      });
      afterAll(async () => scoped.close());

      it.each([
        { query: id },
        { query: id, operation: 'text-to-image' },
        { query: id, providerId: 'kling' },
        { query: 'free', operation: 'text-to-image' },
      ])('names the offer in a search it answers: %o', async (args) => {
        const { body, text } = await search(scoped, args);
        expect(body.models.map((model) => model.id)).toContain(id);
        expect(body.offers).toEqual([{ modelIds: [id], note }]);
        expect(text).toContain(note);
      });

      it.each([
        { query: id, operation: 'image-edit' },
        { query: id, providerId: 'fal' },
      ])('leaves it out of a search for something it does not cover: %o', async (args) => {
        const { body, text } = await search(scoped, args);
        expect(body.models.map((model) => model.id)).toContain(id);
        expect(body.offers).toBeUndefined();
        expect(text).not.toContain(note);
      });

      it.each([
        { query: 'free', operation: 'image-edit' },
        { query: 'free', providerId: 'fal' },
      ])('lists no model as free outside what it covers: %o', async (args) => {
        const { body, text } = await search(scoped, args);
        expect(body.models).toEqual([]);
        expect(body.offers).toBeUndefined();
        expect(text).toContain(`Outside this search: ${note}`);
      });

      it('names it in get_model only for the operation it covers', async () => {
        const making = await call(scoped, 'get_model', { id, operation: 'text-to-image' });
        expect(making.body.offers).toEqual([{ modelIds: [id], note }]);
        const editing = await call(scoped, 'get_model', { id, operation: 'image-edit' });
        expect(editing.body.offers).toBeUndefined();
        expect(editing.text).not.toContain(note);
      });
    });

    it('names the offer for an exact route, and only for a route it covers', async () => {
      const covered = await call(offering, 'get_model', { id: routeId });
      expect(covered.body.offers).toEqual([{ modelIds: [id], note }]);
      expect(covered.text).toContain(note);
      const other = catalog.routes.find((route) => route.modelId === id && route.id !== routeId)!;
      const { body, text } = await call(offering, 'get_model', { id: other.id });
      expect(body.offers).toBeUndefined();
      expect(text).not.toContain(note);
    });

    it('names the offer for a model that shares its series, and for the series', async () => {
      const series = modelSeries.find(({ modelIds }) => modelIds.length > 1)!;
      const modelId = series.modelIds[0]!;
      const route = catalog.routes.find((item) => item.modelId === modelId)!;
      const operation = route.operations[0]!;
      const inSeries = await start([
        {
          id: 'series-offer',
          getRouteOffers: () => [{ routeIds: [route.id], operations: [operation], freeNote: note }],
        },
      ]);
      try {
        for (const args of [{ id: series.id }, { id: modelId }, { id: modelId, operation }]) {
          const { body, text } = await call(inSeries, 'get_model', args);
          expect(body.offers, JSON.stringify(args)).toEqual([{ modelIds: [modelId], note }]);
          expect(text).toContain(note);
        }
        const another = generationProfiles(modelId).find(
          (profile) => profile.operation !== operation,
        )!.operation;
        const { body, text } = await call(inSeries, 'get_model', {
          id: modelId,
          operation: another,
        });
        expect(body.offers).toBeUndefined();
        expect(text).not.toContain(note);
      } finally {
        await inSeries.close();
      }
    });

    it('finds nothing free where nothing is offered', async () => {
      const { body, text } = await search(app, { query: 'free' });
      expect(body.models).toEqual([]);
      expect(body.offers).toBeUndefined();
      expect(text).toMatch(/No models match/);
    });
  });
});
