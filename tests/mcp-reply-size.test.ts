import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { lifecycleLabel, type ModelLifecycle } from '@media-router/contracts';
import { createMediaCapabilitySigner, type AccountStore } from '@media-router/engine';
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
// Measured in December 2026: 46.7 KB for all 99 catalog models (including 23 3D & world models).
const KB = 1024;
const SEARCH_LIMIT = 56 * KB;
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
  lifecycle?: ModelLifecycle;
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
    ...(['image', 'video', 'audio', '3d', 'world'] as const).map((modality) => ({ modality })),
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
  }, 30_000);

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
  }, 30_000);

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
      expect(lineFor(reply, model.id)).toContain(lifecycleLabel(model.lifecycle!));
      for (const id of model.lifecycle!.replacements!)
        expect(lineFor(reply, model.id)).toContain(id);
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
  }, 30_000);

  it('says so when nothing matches or a price is unknown', async () => {
    const none = await find({ query: 'no such model anywhere' });
    expect(none.body.models).toEqual([]);
    expect(none.text).toMatch(/No models match/);
    const { body, text } = await find({});
    for (const model of body.models.filter((row) => !row.startingPrices.length)) {
      const line = text.split('\n').find((row) => row.includes('`' + model.id + '`'))!;
      expect(line).toMatch(model.operations.length ? /price unknown/ : /no route available/);
    }
  }, 30_000);

  it('returns compact plain-text summaries for estimate_cost alias validation errors', async () => {
    const cases: Array<[string, object]> = [
      ['blank top-level id', { id: '   ', operation: 'text-to-image', input: { prompt: 'x' } }],
      [
        'conflicting top-level id and modelId',
        {
          id: 'minimax/h3',
          modelId: 'google/nano-banana-3',
          operation: 'text-to-image',
          input: { prompt: 'x' },
        },
      ],
      [
        'mixed id and requests[]',
        {
          id: 'minimax/h3',
          requests: [
            {
              modelId: 'minimax/h3',
              operation: 'text-to-video',
              input: { prompt: 'x', resolution: '768p', duration: 5 },
            },
          ],
        },
      ],
      [
        'blank batch item id',
        { requests: [{ id: '   ', operation: 'text-to-image', input: { prompt: 'x' } }] },
      ],
      [
        'conflicting batch item id and modelId',
        {
          requests: [
            {
              id: 'minimax/h3',
              modelId: 'google/nano-banana-3',
              operation: 'text-to-image',
              input: { prompt: 'x' },
            },
          ],
        },
      ],
      ['partial single request by id', { id: 'minimax/h3' }],
    ];
    for (const [label, args] of cases) {
      const { bytes, result } = await rpc('tools/call', { name: 'estimate_cost', arguments: args });
      expect(result.isError, label).toBe(true);
      expect(bytes, label).toBeLessThan(toolLimits.estimate_cost!);
      const text = result.content[0]?.text as string;
      expect(text, label).toContain(result.structuredContent.error.message);
      expect(text, label).not.toMatch(/^\s*\{/);
      expect(text, label).not.toContain('"code":"invalid_request"');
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

describe('world session MCP reply sizes and plain text', () => {
  const WORLD_SINGLE_LIMIT = 8 * KB;
  const WORLD_LIST_LIMIT = 32 * KB;
  const plain = (text: string) => expect(text).not.toMatch(/[{}]|"\w+":/);

  it('keeps world_session_create, get, list, and end bounded even on maximum-size Unicode inputs and max page size', async () => {
    // Exercise maximum supported contract payload: 50,000-char 3-byte UTF-8 Unicode prompt (~150 KB),
    // firstFrame, 12 references, 16 max-length metadata tags, and long error strings.
    const maxUnicodePrompt = '界'.repeat(50_000);
    const maxTags = Object.fromEntries(
      Array.from({ length: 16 }, (_, idx) => [
        `tag_key_${String(idx).padStart(2, '0')}`,
        'v'.repeat(160),
      ]),
    );
    const maxReferences = Array.from({ length: 12 }, (_, idx) => ({
      type: idx < 9 ? 'image' : 'audio',
      asset: { url: `https://assets.opengen.example/reference-${idx}-${'a'.repeat(180)}.png` },
    }));
    const makeSession = (index: number) => ({
      id: `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
      workspaceId: 'ws_world',
      modelId: 'minimax/h3-max-reference-director',
      operation: 'world-session' as const,
      routeId: 'fal-undisclosed/minimax-h3-max-reference-director',
      deploymentId: 'fal-undisclosed',
      providerId: 'fal',
      protocol: 'fal-wma-webrtc-proxy' as const,
      status: 'creating' as const,
      maxDurationSeconds: 900,
      minBillableSeconds: 60,
      heartbeatTimeoutSeconds: 30,
      creatingExpiresAt: new Date(Date.now() + 300_000).toISOString(),
      activatedAt: null,
      deadlineAt: null,
      lastHeartbeatAt: null,
      endedAt: null,
      closedAt: null,
      settledAt: null,
      endReason: null,
      reservedMicros: 54_000_000,
      settledMicros: null,
      playgroundUrl: `https://opengen.example/playground?model=minimax%2Fh3-max-reference-director&worldSession=33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
      input: {
        prompt: maxUnicodePrompt,
        maxDurationSeconds: 900,
        resolution: '1440p',
        aspectRatio: '16:9',
        seed: 123456,
        firstFrame: { url: `https://assets.opengen.example/seed-${'b'.repeat(200)}.png` },
        references: maxReferences,
      },
      capabilities: {
        fps: 24,
        resolution: '1440p',
        controls: ['prompt-steering'],
        audioOutput: true,
        supportsReferenceImages: true,
        supportsReferenceAudio: true,
      },
      error: 'Upstream diagnostic detail: ' + 'e'.repeat(2_000),
      structuredError: {
        code: 'provider_error',
        category: 'upstream',
        retryable: false,
        message: 'Sample structured error detail: ' + 'm'.repeat(2_000),
      },
      attribution: { keyId: 'key_123', keyName: 'agent-key' },
      metadata: { project: 'p'.repeat(80), tags: maxTags },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const sampleSession = makeSession(1);
    const fullPage = Array.from({ length: 100 }, (_, i) => makeSession(i + 1));
    const accounts = {
      authenticate: async () => ({
        workspaceId: 'ws_world',
        keyKind: 'api' as const,
        scopes: ['read', 'generate'],
      }),
    } as unknown as AccountStore;
    const engine = {
      accounts,
      createWorldSession: vi.fn(async () => sampleSession),
      signalWorldSession: vi.fn(async () => ({ status: 'active' as const })),
      heartbeatWorldSession: vi.fn(async () => ({
        alive: true,
        status: 'active' as const,
        remainingSeconds: 50,
      })),
      getWorldSession: vi.fn(async () => sampleSession),
      lookupWorldSession: vi.fn(async () => sampleSession),
      listWorldSessions: vi.fn(async (_ws: string, query?: { limit?: number }) => ({
        items: fullPage.slice(0, query?.limit ?? 20),
        nextCursor: 'cursor-page-2',
      })),
      endWorldSession: vi.fn(async () => ({
        id: sampleSession.id,
        status: 'failed' as const,
        endReason: 'client_ended' as const,
        endedAt: new Date().toISOString(),
        settledMicros: 0,
        reservedMicros: 54_000_000,
      })),
    } as unknown as EngineLike;
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      engine,
    });
    try {
      const call = async (name: string, args: object) => {
        const response = await app.inject({
          url: '/mcp',
          method: 'POST',
          headers: {
            authorization: 'Bearer test-key',
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
        const parsed = response.json();
        const result = parsed.result;
        return {
          bytes: Buffer.byteLength(response.body),
          text: result?.content?.[0]?.text as string | undefined,
          body: result?.structuredContent,
          isError: result?.isError,
          rpcError: parsed.error,
        };
      };

      const created = await call('world_session_create', {
        modelId: 'minimax/h3-max-reference-director',
        idempotencyKey: 'ws-size-key-1',
        input: { prompt: maxUnicodePrompt, maxDurationSeconds: 900 },
      });
      expect(created.isError).not.toBe(true);
      expect(created.bytes).toBeLessThan(WORLD_SINGLE_LIMIT);
      plain(created.text!);
      expect(created.text).toContain(sampleSession.id);
      expect(created.text).toContain(sampleSession.playgroundUrl);
      const createdInput = (created.body as { input?: Record<string, unknown> }).input;
      expect(createdInput?.promptTruncated).toBe(true);
      expect(createdInput?.promptLength).toBe(50_000);
      expect(createdInput?.hasFirstFrame).toBe(true);
      expect(createdInput?.referenceCount).toBe(12);
      expect(Buffer.byteLength(String(createdInput?.prompt ?? ''), 'utf8')).toBeLessThanOrEqual(
        256,
      );

      const fetched = await call('world_session_get', { id: sampleSession.id });
      expect(fetched.isError).not.toBe(true);
      expect(fetched.bytes).toBeLessThan(WORLD_SINGLE_LIMIT);
      plain(fetched.text!);

      // Maximum supported page size (limit=25) stays strictly under 32 KB with short text rows.
      const listed = await call('world_session_list', { limit: 25 });
      expect(listed.isError).not.toBe(true);
      expect(listed.bytes).toBeLessThan(WORLD_LIST_LIMIT);
      plain(listed.text!);
      const listLines = listed.text!.split('\n').filter((l) => l.startsWith('- '));
      expect(listLines).toHaveLength(25);
      for (const line of listLines) expect(Buffer.byteLength(line)).toBeLessThan(TEXT_ROW_LIMIT);
      expect(listed.text).toContain('world_session_get');
      expect((listed.body as { next?: string }).next).toContain('world_session_get');
      for (const row of (listed.body as { items: Array<Record<string, unknown>> }).items) {
        expect(row).not.toHaveProperty('input');
        expect(row).not.toHaveProperty('capabilities');
        expect(row).not.toHaveProperty('structuredError');
        expect(row).not.toHaveProperty('attribution');
        expect(row).not.toHaveProperty('metadata');
      }

      // Page sizes above the bounded MCP cap (25) are rejected by schema validation.
      const oversized = await call('world_session_list', { limit: 100 });
      expect(oversized.isError || Boolean(oversized.rpcError)).toBe(true);

      const ended = await call('world_session_end', { id: sampleSession.id });
      expect(ended.isError).not.toBe(true);
      expect(ended.bytes).toBeLessThan(WORLD_SINGLE_LIMIT);
      plain(ended.text!);
    } finally {
      await app.close();
    }
  });
});

describe('the size of a job reply with a long script', () => {
  const id = '6f4c2f39-6a52-4c5b-9d0b-0b7c3f7f7a11';
  const script = `import bpy\n${'# note\n'.repeat(28_000)}`;
  const job = {
    id,
    status: 'running',
    input: {
      modelId: 'opengen/blender-render',
      operation: 'code-to-video',
      input: { script, duration: 5 },
    },
  };

  it('leaves the script out for assistants and returns it over REST', async () => {
    const app = await buildApp({
      engine: {
        accounts: {
          authenticate: async () => ({ workspaceId: 'owner', scopes: ['read'] }),
        } as unknown as AccountStore,
        getExecutableRouteIds: () => [],
        getJob: async () => job as never,
        listJobs: async () => [job as never],
      } as unknown as EngineLike,
      env: { NODE_ENV: 'test' },
    });
    const headers = { accept: 'application/json', authorization: 'Bearer fixture' };
    const call = async (name: string, args: Record<string, unknown>) =>
      app.inject({
        url: '/mcp',
        method: 'POST',
        headers,
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        },
      });
    try {
      for (const reply of [
        await call('job_get', { id }),
        await call('job_preview', { id }),
        await call('jobs_list', {}),
      ]) {
        expect(reply.json().result.isError).not.toBe(true);
        expect(reply.body).toContain(id);
        expect(reply.body).toContain(`The script has ${script.length} characters.`);
        expect(Buffer.byteLength(reply.body)).toBeLessThan(4 * KB);
      }
      const rest = await app.inject({ url: `/v1/generations/${id}`, headers });
      expect(rest.body).toContain('# note');
    } finally {
      await app.close();
    }
  });
});

describe('the size of an enriched free-generation success reply', () => {
  // Measured wire size with longest allowed free-offer note (~500 B), signed capability URLs,
  // plain-text summary (without repeating structured JSON), and top-up bridge across
  // generate / job_get / job_preview stays well below 6 KB.
  const ENRICHED_SUCCESS_LIMIT = 6 * KB;
  const id = '9c4e2f39-6a52-4c5b-9d0b-0b7c3f7f7a22';
  const fileId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const modelId = 'kling/kling-image-4.0';
  const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
  const mediaSecret = 's'.repeat(48);
  const note = 'Terms. '.repeat(71);

  it.each([
    {
      variant: 'topUpTool',
      exhausted: false,
      expectField: 'topUpTool' as const,
      expectedText: 'create_topup_link',
    },
    {
      variant: 'billingUrl',
      exhausted: false,
      expectField: 'billingUrl' as const,
      expectedText: '/billing',
    },
    {
      variant: 'topUpTool-exhausted',
      exhausted: true,
      expectField: 'topUpTool' as const,
      expectedText: 'create_topup_link',
    },
    {
      variant: 'billingUrl-exhausted',
      exhausted: true,
      expectField: 'billingUrl' as const,
      expectedText: '/billing',
    },
  ])(
    'keeps generate, job_get, and job_preview replies bounded and plain-text for the $variant bridge',
    async ({ variant, exhausted, expectField, expectedText }) => {
      const signer = createMediaCapabilitySigner({
        publicOrigin: 'https://opengen.example',
        secret: mediaSecret,
        storage: {
          assertOutputAvailable: async () => {},
          sign: async () => {
            throw new Error('unused');
          },
        },
      });
      const signed = await signer.sign(`outputs/${id}/${fileId}.png`, 'image/png', 900);
      const succeededJob = {
        id,
        workspaceId: 'owner',
        status: 'succeeded' as const,
        deliveryStatus: 'available' as const,
        routeId,
        providerId: 'kling',
        settledMicros: 0,
        reservedMicros: 0,
        input: {
          modelId,
          operation: 'text-to-image' as const,
          billing: 'managed' as const,
          maxCostMicros: 0,
          input: { prompt: 'A sunlit stone courtyard' },
        },
        outputs: [
          {
            kind: 'image' as const,
            mediaType: 'image/png',
            url: signed.url,
            expiresAt: signed.expiresAt,
            width: 1024,
            height: 1024,
          },
          {
            kind: 'image' as const,
            mediaType: 'image/png',
            url: 'https://raw-provider.example/unverified.png',
            expiresAt: signed.expiresAt,
          },
        ],
        createdAt: '2026-12-28T00:00:00.000Z',
        updatedAt: '2026-12-28T00:00:05.000Z',
      };
      const app = await buildApp({
        engine: {
          accounts: {
            authenticate: async () => ({ workspaceId: 'owner', scopes: ['read', 'generate'] }),
          } as unknown as AccountStore,
          getExecutableRouteIds: () => [routeId],
          submit: async () => succeededJob as never,
          getJob: async () => succeededJob as never,
          getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
        } as unknown as EngineLike,
        publicUrl: 'https://opengen.example',
        env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
        extensions: [
          {
            id: 'free-offer-size-test',
            getWorkspaceFreeOffer: () =>
              exhausted
                ? { note, routeId }
                : {
                    note,
                    routeId,
                    freeOffer: {
                      modelId,
                      operation: 'text-to-image',
                      routeId,
                      remainingFreeUnits: 1,
                      arguments: {
                        modelId,
                        operation: 'text-to-image',
                        billing: 'managed',
                        maxCostMicros: 0,
                        waitMs: 40_000,
                      },
                    },
                  },
            getInsufficientBalanceExtras: () =>
              variant.startsWith('topUpTool')
                ? { topUpTool: 'create_topup_link', minTopUpUsd: 10 }
                : {
                    billingUrl: 'https://opengen.example/billing?workspace=owner&source=mcp',
                    minTopUpUsd: 10,
                  },
          },
        ],
      });
      const headers = { accept: 'application/json', authorization: 'Bearer fixture' };
      const call = async (name: string, args: Record<string, unknown>) =>
        app.inject({
          url: '/mcp',
          method: 'POST',
          headers,
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
      try {
        for (const [tool, args] of [
          [
            'generate',
            {
              modelId,
              operation: 'text-to-image',
              billing: 'managed',
              maxCostMicros: 0,
              input: { prompt: 'A sunlit stone courtyard' },
              idempotencyKey: `free-size-${variant}`,
            },
          ],
          ['job_get', { id }],
          ['job_preview', { id }],
        ] as const) {
          const reply = await call(tool, args as Record<string, unknown>);
          const parsed = reply.json().result;
          const text = parsed.content[0].text as string;
          expect(parsed.isError, `${variant} ${tool}`).not.toBe(true);
          expect(parsed.structuredContent[expectField], `${variant} ${tool}`).toBeTruthy();
          expect(parsed.structuredContent.minTopUpUsd, `${variant} ${tool}`).toBe(10);
          if (exhausted) {
            expect(parsed.structuredContent.freeOfferExhausted, `${variant} ${tool}`).toBe(true);
            expect(parsed.structuredContent.upgradeBridge, `${variant} ${tool}`).toBeTruthy();
          }
          expect(parsed.structuredContent.nextAction, `${variant} ${tool}`).toContain(note.trim());
          expect(parsed.structuredContent.nextAction, `${variant} ${tool}`).toContain(expectedText);
          // Plain-text summary carries outcome, verified output link, free-offer note, and next step without repeating JSON.
          expect(text, `${variant} ${tool}`).not.toMatch(/[{}]|"\w+":/);
          expect(text, `${variant} ${tool}`).toContain(id);
          expect(text, `${variant} ${tool}`).toContain(signed.url);
          expect(text, `${variant} ${tool}`).not.toContain('raw-provider.example');
          expect(text, `${variant} ${tool}`).toContain(note.trim());
          expect(text, `${variant} ${tool}`).toContain(expectedText);
          expect(Buffer.byteLength(reply.body), `${variant} ${tool}`).toBeLessThan(
            ENRICHED_SUCCESS_LIMIT,
          );
        }
      } finally {
        await app.close();
      }
    },
  );

  it('keeps enriched $0 image upload_asset replies bounded and plain-text without duplicating JSON', async () => {
    const UPLOAD_FREE_EDIT_LIMIT = 3 * KB;
    const modelId = 'kling/kling-image-4.0';
    const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
    const note = 'Terms. '.repeat(71);
    const app = await buildApp({
      engine: {
        accounts: {
          authenticate: async () => ({ workspaceId: 'user-owner', scopes: ['read', 'generate'] }),
        } as unknown as AccountStore,
        getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
        ownedAssets: {
          uploadDirect: async () => ({
            assetKey: 'inputs/user-owner/11111111-2222-3333-4444-555555555555.png',
            mediaType: 'image/png',
            state: 'ready',
          }),
        },
      } as unknown as EngineLike,
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
      extensions: [
        {
          id: 'free-upload-tip-size',
          getWorkspaceFreeOffer: () => ({
            note,
            routeId,
            freeOffer: {
              modelId,
              operation: 'text-to-image',
              routeId,
              coveredOperations: ['text-to-image', 'image-edit'],
              remainingFreeUnits: 2,
              arguments: {
                modelId,
                operation: 'text-to-image',
                billing: 'managed',
                maxCostMicros: 0,
                waitMs: 40_000,
              },
              editArguments: {
                modelId,
                operation: 'image-edit',
                billing: 'managed',
                maxCostMicros: 0,
                waitMs: 40_000,
              },
            },
          }),
        },
      ],
    });
    try {
      const reply = await app.inject({
        url: '/mcp',
        method: 'POST',
        headers: { accept: 'application/json', authorization: 'Bearer fixture' },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'upload_asset',
            arguments: {
              source: 'base64',
              mediaType: 'image/png',
              dataBase64: Buffer.from('fake-png-bytes').toString('base64'),
              idempotencyKey: 'upload-size-check',
            },
          },
        },
      });
      const parsed = reply.json().result;
      const text = parsed.content[0].text as string;
      expect(parsed.isError).not.toBe(true);
      expect(parsed.structuredContent.nextAction).toContain(note.trim());
      expect(text).not.toMatch(/[{}]|"\w+":/);
      expect(text).toContain('inputs/user-owner/11111111-2222-3333-4444-555555555555.png');
      expect(text).toContain(note.trim());
      expect(Buffer.byteLength(reply.body)).toBeLessThan(UPLOAD_FREE_EDIT_LIMIT);
    } finally {
      await app.close();
    }
  });

  it('omits oversized suggestedRequest on estimate_cost invalid_generation errors with large Unicode prompts so replies stay bounded', async () => {
    const ESTIMATE_ERROR_LIMIT = 8 * KB;
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });
    try {
      const reply = await app.inject({
        url: '/mcp/readonly',
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'estimate_cost',
            arguments: {
              modelId: 'openai/gpt-image-2',
              operation: 'text-to-image',
              input: {
                prompt: '界'.repeat(20_000),
                size: { width: 512, height: 512 },
              },
            },
          },
        },
      });
      expect(reply.statusCode).toBe(200);
      const parsed = reply.json().result;
      expect(parsed.isError).toBe(true);
      expect(parsed.structuredContent.error.code).toBe('invalid_generation');
      expect(parsed.structuredContent.error.suggestedFix).toContain('"width": 1024');
      expect(parsed.structuredContent.error.suggestedRequest).toBeUndefined();
      expect(Buffer.byteLength(reply.body, 'utf8')).toBeLessThan(ESTIMATE_ERROR_LIMIT);
    } finally {
      await app.close();
    }
  });

  it('keeps pre-upload estimate_cost replies and sanitized validation errors concise plain text without placeholder leaks', async () => {
    const ESTIMATE_ERROR_LIMIT = 8 * KB;
    const app = await buildApp({
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });
    const callReadonly = async (args: Record<string, unknown>) => {
      const reply = await app.inject({
        url: '/mcp/readonly',
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'estimate_cost', arguments: args },
        },
      });
      expect(reply.statusCode).toBe(200);
      return {
        bytes: Buffer.byteLength(reply.body, 'utf8'),
        result: reply.json().result,
      };
    };
    try {
      // Pre-upload dry-run success stays under toolLimits.estimate_cost with plain-text summary + disclosure.
      const preUploadOk = await callReadonly({
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: { duration: 5, resolution: '720p' },
      });
      expect(preUploadOk.result.isError).not.toBe(true);
      expect(preUploadOk.bytes).toBeLessThan(toolLimits.estimate_cost!);
      expect(preUploadOk.result.content[0].text).not.toMatch(/^\s*\{/);
      expect(preUploadOk.result.content[0].text).toContain('assumes 1 input frame');
      expect(preUploadOk.result.content[0].text).not.toContain('opengen.invalid');

      // Sanitized validation error summarizes the failure in plain text (never duplicated JSON) and strips placeholder media.
      const preUploadErr = await callReadonly({
        modelId: 'bytedance/seedance-2.5',
        operation: 'image-to-video',
        input: { prompt: 'Slow pan', duration: 2, resolution: '720p' },
      });
      expect(preUploadErr.result.isError).toBe(true);
      expect(preUploadErr.bytes).toBeLessThan(ESTIMATE_ERROR_LIMIT);
      const errText = preUploadErr.result.content[0].text as string;
      expect(errText).not.toMatch(/^\s*\{/);
      expect(errText).toContain('Set input.duration to');
      expect(errText).not.toContain('opengen.invalid');
      expect(preUploadErr.result.structuredContent.error.suggestedRequest?.input?.firstFrame).toBe(
        undefined,
      );
      expect(JSON.stringify(preUploadErr.result.structuredContent)).not.toContain(
        'opengen.invalid',
      );
    } finally {
      await app.close();
    }
  });
});
