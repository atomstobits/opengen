import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountStore } from '@media-router/engine';
import {
  catalog,
  generationProfiles,
  listCollections,
  listRoutePricing,
  searchCatalog,
  type CatalogSearchFilters,
} from '../packages/catalog/src/index';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { startingRates } from '../packages/catalog/src/starting-prices';

// An assistant has to read every reply. These limits are bytes on the wire, including the text
// copy. If a change needs more room, shorten the reply or add a filter before raising a limit.
const KB = 1024;
const SEARCH_LIMIT = 40 * KB;
const TEXT_ROW_LIMIT = 400;
// Every public tool needs an entry here. A new tool without one fails the test below.
const toolLimits: Record<string, number> = {
  find_models: SEARCH_LIMIT,
  // Whole series are the largest: 61 KB for alibaba/wan-3.0 in December 2026.
  get_model: 64 * KB,
  estimate_cost: 32 * KB,
  search_docs: 56 * KB,
};

type Row = {
  id: string;
  name: string;
  creator: string;
  modality: string;
  operations: string[];
  lifecycle?: { status: string; shutdownOn?: string };
  startingPrices: Array<{
    usdMicros: number;
    unit: string;
    operations?: string[];
    resolution?: string;
    routeId: string;
    status: string;
  }>;
  unlistedPrices?: string[];
  noMatchingRoute?: true;
};
type Reply = {
  bytes: number;
  text: string;
  body: { models: Row[]; collection?: { slug: string }; collections?: unknown[]; next: string };
};

describe('MCP reply size', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    app = await buildApp({ publicUrl: 'https://opengen.example', env: { NODE_ENV: 'test' } });
  });
  afterAll(async () => app.close());

  async function rpc(method: string, params: object, target = app) {
    const response = await target.inject({
      url: '/mcp/readonly',
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      payload: { jsonrpc: '2.0', id: 1, method, params },
    });
    return { bytes: Buffer.byteLength(response.body), result: response.json().result };
  }
  async function find(args: object, target = app): Promise<Reply> {
    const { bytes, result } = await rpc(
      'tools/call',
      { name: 'find_models', arguments: args },
      target,
    );
    expect(result.isError, JSON.stringify(args)).not.toBe(true);
    return { bytes, text: result.content[0].text, body: result.structuredContent };
  }

  const providers = catalog.providers.map((provider) => provider.id);
  const operations = [...new Set(catalog.routes.flatMap((route) => route.operations))];
  const filters: CatalogSearchFilters[] = [
    {},
    ...(['image', 'video', 'audio'] as const).map((modality) => ({ modality })),
    ...providers.map((providerId) => ({ providerId })),
    ...operations.map((operation) => ({ operation })),
    ...listCollections(catalog).flatMap(({ slug }) => [
      { collection: slug },
      ...providers.map((providerId) => ({ collection: slug, providerId })),
    ]),
  ];

  it('keeps every model search short, with one plain line of text for each data row', async () => {
    for (const filter of filters) {
      const label = JSON.stringify(filter);
      const { bytes, text, body } = await find(filter);
      expect(bytes, label).toBeLessThan(SEARCH_LIMIT);
      // Some clients show only the text, so it names every match. It must stay a short summary:
      // one plain line each, without the data's own fields.
      const lines = text.split('\n').filter((line) => line.startsWith('- '));
      expect(lines.length, label).toBe(body.models.length);
      for (const line of lines) expect(Buffer.byteLength(line), line).toBeLessThan(TEXT_ROW_LIMIT);
      expect(text, label).not.toMatch(/[{}]|routeId|usdMicros/);
      expect(body.models.map((model) => model.id).sort(), label).toEqual(
        searchCatalog('', filter)
          .map((model) => model.id)
          .sort(),
      );
      for (const model of body.models) expect(text, label).toContain('`' + model.id + '`');
      expect(body.next, label).toContain('get_model');
      if (body.models.length) expect(text, label).toContain('get_model');
      expect(JSON.stringify(body), label).not.toMatch(/generationProfiles|inputSchema/);
    }
  });

  type Priced = ReturnType<typeof listRoutePricing>[number];
  type PricedOperation = (typeof operations)[number];
  /** The lowest price per unit for one operation. model-search-prices.test.ts checks the amounts. */
  function lowestRates(modelId: string, operation: PricedOperation) {
    const lowest: Record<string, number> = {};
    for (const route of listRoutePricing({ modelId, operation }))
      for (const rate of startingRates(route, operation))
        lowest[rate.unit] = Math.min(lowest[rate.unit] ?? Infinity, rate.usdMicros);
    return lowest;
  }
  const shownRates = (model: Row) =>
    Object.fromEntries(model.startingPrices.map((rate) => [rate.unit, rate.usdMicros]));
  const lineFor = (reply: Reply, id: string) =>
    reply.text.split('\n').find((row) => row.includes('`' + id + '`'))!;

  it('gives each match a name and its operations', async () => {
    const { body } = await find({ collection: 'text-to-video' });
    expect(body.collection?.slug).toBe('text-to-video');
    const seedance = body.models.find((model) => model.id === 'bytedance/seedance-2.5')!;
    expect(seedance).toMatchObject({ name: 'Seedance 2.5', modality: 'video' });
    expect(seedance.operations).toContain('text-to-video');
  });

  it('prices the operation the search is about, not a cheaper one the model also has', async () => {
    const searches: Array<[object, PricedOperation]> = [
      ...operations.map((operation): [object, PricedOperation] => [{ operation }, operation]),
      [{ collection: 'image-editing' }, 'image-edit'],
      [{ collection: 'text-to-video' }, 'text-to-video'],
      [{ collection: 'image-to-video' }, 'image-to-video'],
      [{ collection: 'reference-consistent-video' }, 'reference-to-video'],
      [{ collection: 'text-to-audio' }, 'text-to-audio'],
      [{ collection: 'text-to-speech' }, 'text-to-speech'],
      [{ capability: 'audio-separation' }, 'audio-separation'],
    ];
    for (const [args, operation] of searches) {
      const { body } = await find(args);
      expect(body.models.length, JSON.stringify(args)).toBeGreaterThan(0);
      for (const model of body.models)
        expect(shownRates(model), `${JSON.stringify(args)} ${model.id}`).toEqual(
          lowestRates(model.id, operation),
        );
    }
  });

  it('names the operation when a price covers only some of those listed', async () => {
    const id = 'bfl/flux-3-video';
    const editing = lowestRates(id, 'video-edit')['output-second']!;
    const making = lowestRates(id, 'text-to-video')['output-second']!;
    expect(editing).toBeLessThan(making);
    const any = await find({ query: id });
    expect(any.body.models[0]!.startingPrices[0]).toMatchObject({
      usdMicros: editing,
      operations: ['video-edit'],
    });
    expect(lineFor(any, id)).toMatch(/per output-second .*\(video-edit\)/);
    const collection = await find({ collection: 'text-to-video' });
    expect(lineFor(collection, id)).toMatch(/per output-second .*\(text-to-video\)/);
  });

  /** What each search is about. Everything else in a row is checked against the catalog. */
  const aboutOperations: Record<string, string[]> = {
    'image-editing': ['image-edit'],
    'image-utilities': ['image-upscale', 'background-remove'],
    'text-to-video': ['text-to-video'],
    'image-to-video': ['image-to-video'],
    'reference-consistent-video': ['reference-to-video'],
    'text-to-audio': ['text-to-audio'],
    'text-to-speech': ['text-to-speech'],
  };

  it('never shows a price or route for other work, whatever the filters', async () => {
    let unrouted = 0;
    let unlisted = 0;
    for (const filter of filters) {
      const about = filter.operation
        ? [filter.operation]
        : (aboutOperations[filter.collection ?? ''] ?? null);
      const scope = filter.providerId ? { providerId: filter.providerId } : {};
      const reply = await find(filter);
      for (const model of reply.body.models) {
        const label = `${JSON.stringify(filter)} ${model.id}`;
        const line = lineFor(reply, model.id);
        const routes = (operation: string) =>
          listRoutePricing({
            modelId: model.id,
            operation: operation as PricedOperation,
            ...scope,
          });
        const listed = (route: Priced, operation: string) =>
          startingRates(route, operation as PricedOperation);
        for (const price of model.startingPrices) {
          const covered = price.operations ?? model.operations;
          if (about) for (const operation of covered) expect(about, label).toContain(operation);
          // The named route offers every operation the price is said to cover, at that price.
          for (const operation of covered) {
            const route = routes(operation).find((entry) => entry.routeId === price.routeId);
            expect(route, `${label} ${operation}`).toBeDefined();
            expect(listed(route!, operation), `${label} ${operation}`).toContainEqual(
              expect.objectContaining({
                usdMicros: price.usdMicros,
                unit: price.unit,
                ...(price.resolution ? { resolution: price.resolution } : {}),
              }),
            );
          }
        }
        const searched = about ?? model.operations;
        const offered = searched.flatMap(routes);
        expect(Boolean(model.noMatchingRoute), label).toBe(offered.length === 0);
        if (model.noMatchingRoute) {
          unrouted += 1;
          expect(model.startingPrices, label).toEqual([]);
          expect(line, label).toContain(
            model.operations.length ? 'no route for this search' : 'no route available',
          );
        }
        const missing = searched.filter((operation) =>
          routes(operation).some((route) => !listed(route, operation).length),
        );
        expect((model.unlistedPrices ?? []).toSorted(), label).toEqual(missing.toSorted());
        if (missing.length) {
          unlisted += 1;
          expect(line, label).toContain('has unlisted prices');
        }
      }
    }
    expect(unrouted).toBeGreaterThan(0);
    expect(unlisted).toBeGreaterThan(0);
  });

  it('prices only what a route sells for that operation, at the lowest rate it publishes', async () => {
    // Pika sells this model from 360p, but an edit has the resolution of its source.
    const edit = await find({ providerId: 'pika', operation: 'video-edit' });
    expect(lineFor(edit, 'google/gemini-omni-1.1-flash')).toContain(
      'From about $0.0695 per output-second (video-edit)',
    );
    const all = (await find({ providerId: 'pika' })).body.models.find(
      (model) => model.id === 'google/gemini-omni-1.1-flash',
    )!;
    expect(all.startingPrices[0]!.resolution).toBe('360p');
    expect(all.startingPrices[0]!.operations).not.toContain('video-edit');
    // fal has a fixed 1K rate for this model and also publishes a cheaper 0.5K one.
    const image = await find({ providerId: 'fal', operation: 'text-to-image' });
    expect(lineFor(image, 'google/nano-banana-2')).toContain('at 0.5K');
  });

  it('still lists what a model can do when no route offers the operation searched for', async () => {
    const id = 'xai/grok-imagine-video';
    for (const args of [{ collection: 'text-to-video' }, { operation: 'text-to-video' }]) {
      const row = (await find(args)).body.models.find((model) => model.id === id)!;
      expect(row.operations).toEqual(['video-edit', 'video-extend']);
      expect(row.noMatchingRoute).toBe(true);
    }
    // The price covers both operations it does have, so it needs no operation after it.
    expect(lineFor(await find({ query: id }), id)).toMatch(/video-extend\. From \$[^()]+$/);
  });

  it('puts retirement and the priced resolution in the text, not only in the data', async () => {
    const reply = await find({});
    const retiring = reply.body.models.filter((model) => model.lifecycle);
    expect(retiring.length).toBeGreaterThan(0);
    for (const model of retiring) {
      expect(lineFor(reply, model.id)).toContain(model.lifecycle!.status);
      if (model.lifecycle!.shutdownOn)
        expect(lineFor(reply, model.id)).toContain(model.lifecycle!.shutdownOn);
    }
    const priced = reply.body.models.filter((model) => model.startingPrices[0]?.resolution);
    expect(priced.length).toBeGreaterThan(0);
    for (const model of priced)
      expect(lineFor(reply, model.id)).toContain(`at ${model.startingPrices[0]!.resolution}`);
  });

  it('prices only the routes that match the search', async () => {
    const all = await find({ query: 'seedance 2.5' });
    const fal = await find({ query: 'seedance 2.5', providerId: 'fal' });
    const price = (reply: Reply) =>
      reply.body.models.find((model) => model.id === 'bytedance/seedance-2.5')!.startingPrices[0]!;
    expect(price(fal).routeId).toMatch(/^fal-/);
    expect(price(fal).usdMicros).toBeGreaterThanOrEqual(price(all).usdMicros);
  });

  it.each([
    { kind: 'too long', terms: 'Long terms. '.repeat(100) },
    { kind: 'as long as allowed', terms: 'Terms. '.repeat(69) },
  ])('stays under the limits with 50 offers whose notes are $kind', async ({ kind, terms }) => {
    const noteOf = (index: number) => `Offer ${index}. ${terms}`;
    const offering = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      extensions: [
        {
          id: 'many-offers',
          getRouteOffers: () =>
            Array.from({ length: 50 }, (_, index) => ({
              routeIds: catalog.routes.map((route) => route.id),
              freeNote: noteOf(index),
            })),
        },
      ],
    });
    try {
      for (const args of [{}, { query: 'free' }, { modality: 'image' }]) {
        const { bytes, text } = await find(args, offering);
        expect(bytes, JSON.stringify(args)).toBeLessThan(SEARCH_LIMIT);
        // A note that is too long is replaced as a whole. Half of it could hide a condition.
        expect(text).not.toContain('Long terms.');
        expect(text).toContain(kind === 'too long' ? 'maxCostMicros 0' : noteOf(1));
        expect(text).not.toContain('Offer 2.');
      }
      for (const { id } of catalog.models) {
        const { bytes } = await rpc(
          'tools/call',
          { name: 'get_model', arguments: { id } },
          offering,
        );
        expect(bytes, id).toBeLessThan(toolLimits.get_model!);
      }
    } finally {
      await offering.close();
    }
  });

  it('gives every public tool a size limit and keeps ordinary calls under it', async () => {
    const { result } = await rpc('tools/list', {});
    const names = result.tools.map((tool: { name: string }) => tool.name).sort();
    expect(Object.keys(toolLimits).sort()).toEqual(names);
    const calls: Array<[string, object]> = [
      ...catalog.models.flatMap(({ id }): Array<[string, object]> => [
        ['get_model', { id }],
        ...generationProfiles(id).map((profile): [string, object] => {
          const { modelId, operation, input } = profile.examples.request;
          return ['estimate_cost', { modelId, operation, input }];
        }),
      ]),
      ...['pricing', 'webhook signature', 'seedance'].map((query): [string, object] => [
        'search_docs',
        { query, limit: 10 },
      ]),
    ];
    for (const [name, args] of calls) {
      const { bytes } = await rpc('tools/call', { name, arguments: args });
      expect(bytes, `${name} ${JSON.stringify(args)}`).toBeLessThan(toolLimits[name]!);
    }
  });

  it('says so when nothing matches or a price is unknown', async () => {
    const none = await find({ query: 'no such model anywhere' });
    expect(none.body.models).toEqual([]);
    expect(none.text).toMatch(/No models match/);
    const { body, text } = await find({});
    for (const model of body.models.filter((row) => !row.startingPrices.length)) {
      const line = text.split('\n').find((row) => row.includes('`' + model.id + '`'))!;
      expect(line).toMatch(model.operations.length ? /price unknown/ : /no route available/);
    }
  });
});

// These two take the place of the job, so they are the only thing the assistant has to go on.
describe('the size of a generate reply without a job', () => {
  const PENDING_LIMIT = 1 * KB;
  const REFUSAL_LIMIT = 3.5 * KB;
  const modelId = 'kling/kling-image-4.0';
  const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
  // The longest note and key that are allowed, and every field that a refusal can have.
  const note = 'Terms. '.repeat(71);
  const idempotencyKey = 'k'.repeat(200);

  async function generate(submit: () => Promise<unknown>) {
    const app = await buildApp({
      engine: {
        accounts: {
          authenticate: async () => ({ workspaceId: 'owner', scopes: ['read', 'generate'] }),
        } as unknown as AccountStore,
        getExecutableRouteIds: () => [routeId],
        submit,
        estimateGeneration: async () => ({
          modelId,
          operation: 'text-to-image',
          selectedRouteId: routeId,
          candidates: [{ routeId, estimatedCostMicros: 31_500, executable: true, reason: null }],
          notices: [],
          recommendedMaxCostMicros: 31_500,
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: true,
            sufficientBalance: false,
            hasActiveBillingHold: false,
            executableCandidateCount: 1,
            blockers: ['Workspace available balance is below the estimated reservation.'],
          },
        }),
        getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
      } as unknown as EngineLike,
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      extensions: [
        {
          id: 'free-offer',
          getWorkspaceFreeOffer: () => ({
            note,
            routeId,
            freeOffer: {
              modelId,
              operation: 'text-to-image',
              routeId,
              remainingFreeUnits: 2,
              arguments: {
                modelId,
                operation: 'text-to-image',
                billing: 'managed',
                maxCostMicros: 0,
                waitMs: 40_000,
              },
            },
          }),
          getInsufficientBalanceExtras: () => ({ topUpTool: 'create_topup_link', minTopUpUsd: 10 }),
        },
      ],
    });
    try {
      const response = await app.inject({
        url: '/mcp',
        method: 'POST',
        headers: { accept: 'application/json', authorization: 'Bearer fixture' },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'generate',
            arguments: {
              modelId,
              operation: 'text-to-image',
              billing: 'managed',
              maxCostMicros: 0,
              input: { prompt: 'A quiet shore' },
              idempotencyKey,
            },
          },
        },
      });
      const { result } = response.json();
      return {
        bytes: Buffer.byteLength(response.body),
        text: result.content[0].text as string,
        body: result.structuredContent,
        isError: result.isError as boolean | undefined,
      };
    } finally {
      await app.close();
    }
  }
  const plain = (text: string) => expect(text).not.toMatch(/[{}]|"\w+":/);

  it('is short, and plain in the text, when the request is still being taken', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const submit = vi.fn(() => new Promise(() => {}));
      const reply = generate(submit);
      await vi.waitFor(() => expect(submit).toHaveBeenCalled());
      vi.advanceTimersByTime(45_000);
      const { bytes, text, body, isError } = await reply;
      expect(isError).toBeUndefined();
      expect(body).toMatchObject({ submissionPending: true, idempotencyKey });
      expect(text).toBe(body.nextAction);
      plain(text);
      expect(bytes).toBeLessThan(PENDING_LIMIT);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is short, and plain in the text, when a request with a $0 cap is refused', async () => {
    const { bytes, text, body, isError } = await generate(async () => {
      throw Object.assign(new Error('Above the cap.'), {
        statusCode: 402,
        code: 'budget_exceeded',
      });
    });
    expect(isError).toBe(true);
    const { error } = body;
    expect(error).toMatchObject({
      code: 'budget_exceeded',
      recommendedMaxCostMicros: 31_500,
      topUpTool: 'create_topup_link',
      freeOffer: { remainingFreeUnits: 2, arguments: { billing: 'managed' } },
    });
    expect(error.nextAction).toContain(note.trim());
    // Some clients show only the text, so it has the price and what to do.
    expect(text).toBe(`${error.message} ${error.nextAction}`);
    expect(text).toContain('$0.0315');
    plain(text);
    expect(bytes).toBeLessThan(REFUSAL_LIMIT);
  });
});
