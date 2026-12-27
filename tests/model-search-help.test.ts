import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  catalog,
  collectionNotFound,
  listCollections,
  listedModels,
  modelNotFound,
  searchCatalog,
} from '@media-router/catalog';
import { findCatalogModels } from '@media-router/catalog/model-search';
import { startingPrices } from '@media-router/catalog/starting-prices';
import { findUnsoldModel, unsoldModels } from '@media-router/catalog/unsold-models';
import { buildApp } from '../apps/server/src/app';
import type { ServerExtension } from '../apps/server/src/extensions';
import { openApiDocument } from '../apps/server/src/openapi';
import { localCatalog } from '../apps/web/app/native-gateway';

type App = Awaited<ReturnType<typeof buildApp>>;
type Row = {
  id: string;
  modality: string;
  startingPrices: Array<{ usdMicros: number; unit: string; operations?: string[] }>;
};
type Suggestion<T> = {
  kind: string;
  message: string;
  source?: { url: string; checkedAt: string };
  models: T[];
};
type Reply<T> = { note?: string; suggestion?: Suggestion<T>; offers?: unknown };

const start = (extensions: ServerExtension[] = []) =>
  buildApp({ publicUrl: 'https://gateway.example', env: { NODE_ENV: 'test' }, extensions });
const ids = (models: readonly { id: string }[] = []) => models.map((model) => model.id);

describe('a model search that finds no name', () => {
  let app: App;
  beforeAll(async () => {
    app = await start();
  });
  afterAll(async () => app.close());

  async function mcp(args: object, target = app) {
    const response = await target.inject({
      url: '/mcp/readonly',
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'find_models', arguments: args },
      },
    });
    const { result } = response.json();
    return {
      bytes: Buffer.byteLength(response.body),
      isError: result.isError as boolean | undefined,
      text: result.content[0].text as string,
      body: result.structuredContent as Reply<Row> & { models: Row[]; error?: object },
    };
  }
  /** The same search on the server and on the web app's own copy, which must agree. */
  async function rest(args: Record<string, string>, target = app) {
    const path = '/v1/models?' + new URLSearchParams(args);
    const response = await target.inject({ url: path });
    if (target === app) {
      const web = localCatalog(new Request('https://opengen.example' + path))!;
      expect(web.status, path).toBe(response.statusCode);
      expect(await web.json(), path).toEqual(response.json());
    }
    return {
      status: response.statusCode,
      body: response.json() as Reply<{ id: string }> & { data: { id: string }[]; error?: object },
    };
  }
  /** One question asked both ways. MCP takes `query` where REST takes `q`. */
  async function ask(query: string, filters: Record<string, string> = {}) {
    const [tool, http] = [await mcp({ query, ...filters }), await rest({ q: query, ...filters })];
    expect(ids(http.body.data), query).toEqual(ids(tool.body.models));
    expect(http.body.note, query).toBe(tool.body.note);
    expect(http.body.suggestion?.message, query).toBe(tool.body.suggestion?.message);
    expect(http.body.suggestion?.kind, query).toBe(tool.body.suggestion?.kind);
    expect(http.body.suggestion?.source, query).toEqual(tool.body.suggestion?.source);
    expect(ids(http.body.suggestion?.models), query).toEqual(ids(tool.body.suggestion?.models));
    return tool;
  }

  describe('for a name that OpenGen does not sell', () => {
    it.each([
      ['Veo 3', ['google/gemini-omni-1.2-flash']],
      ['veo3', ['google/gemini-omni-1.2-flash']],
      ['google/veo-3.1-fast', ['google/gemini-omni-1.2-flash']],
      ['cheap veo 3 video', ['google/gemini-omni-1.2-flash']],
      ['Imagen 4', ['google/nano-banana-3']],
      ['gemini-2.5-flash-image', ['google/nano-banana-2-lite']],
      ['gpt-image-1', ['openai/gpt-image-2.5-sunburst', 'openai/gpt-image-2.5-flare']],
      ['gpt-image-1.5', ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare']],
      ['gpt-image-1-mini', ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare']],
      ['Seedance 1.5 Pro', ['bytedance/seedance-2.0-mini']],
      ['seedance 1.0 lite', ['bytedance/seedance-1.0-pro-fast']],
      ['seedream 3.0', ['bytedance/seedream-5.0-lite']],
    ])('names the replacement its maker gives for "%s"', async (query, expected) => {
      const { body, text } = await ask(query);
      // It is another model, so it is never listed as a match.
      expect(body.models).toEqual([]);
      expect(body.suggestion).toMatchObject({ kind: 'replacement' });
      expect(ids(body.suggestion!.models)).toEqual(expected);
      expect(body.suggestion!.message).toMatch(/^OpenGen does not sell .+ names .+ replacement/);
      expect(body.suggestion!.message).toContain('a different model');
      for (const id of expected) {
        expect(text).toContain('`' + id + '`');
        expect(body.suggestion!.message).toContain(id);
      }
      expect(text).toContain(body.suggestion!.source!.url);
    });

    it.each([
      ['sora', 'text-to-video'],
      ['OpenAI Sora 2 Pro', 'text-to-video'],
      ['DALL-E 3', 'text-to-image'],
      ['dalle', 'text-to-image'],
      ['Midjourney', 'text-to-image'],
      ['hailuo 02', 'text-to-video'],
      ['runway gen-4', 'text-to-video'],
      ['Stable Diffusion', 'text-to-image'],
      ['suno', 'text-to-audio'],
    ] as const)('gives "%s" other models for %s and says they differ', async (query, operation) => {
      const { body, text } = await ask(query);
      expect(body.models).toEqual([]);
      expect(body.suggestion).toMatchObject({ kind: 'alternatives' });
      expect(body.suggestion!.message).toContain('OpenGen does not sell');
      expect(body.suggestion!.message).toContain(`other models for ${operation}, not the same`);
      expect(body.suggestion!.message).not.toMatch(/ names .+ as the replacement/);
      const models = body.suggestion!.models;
      expect(models.length).toBeGreaterThan(0);
      expect(models.length).toBeLessThanOrEqual(5);
      const offered = new Set(
        catalog.routes
          .filter((route) => route.operations.includes(operation))
          .map((route) => route.modelId),
      );
      for (const model of models) {
        expect(offered.has(model.id), model.id).toBe(true);
        expect(text).toContain('`' + model.id + '`');
      }
    });

    it('puts the models of the same maker first', async () => {
      expect((await ask('hailuo')).body.suggestion!.models[0]!.id).toBe('minimax/h3');
      expect((await ask('dall-e')).body.suggestion!.models[0]!.id).toMatch(/^openai\/gpt-image-/);
    });

    it('keeps the filters, and says when the replacement does not fit them', async () => {
      const fits = await ask('veo 3', { operation: 'image-to-video' });
      expect(ids(fits.body.suggestion!.models)).toEqual(['google/gemini-omni-1.2-flash']);
      const outside = await ask('veo 3', { providerId: 'elevenlabs' });
      expect(outside.body.suggestion!.message).toContain('not fit these filters');
      expect(outside.text).not.toContain('no route for this search');
    });

    it('says it where an exact ID is not found', async () => {
      const response = await app.inject({ url: '/v1/models/google/veo-3' });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.message).toMatch(
        /^Model "google\/veo-3" was not found\. OpenGen does not sell Veo\. .*google\/gemini-omni-1\.2-flash/,
      );
      expect(modelNotFound('nobody/nothing')).toBe('Model "nobody/nothing" was not found.');
    });

    it('keeps each entry dated, sourced and true of the catalog', () => {
      const known = new Set(ids(catalog.models));
      const seen = new Set<string>();
      for (const entry of unsoldModels) {
        const url = new URL(entry.source.url);
        expect(url.protocol, entry.label).toBe('https:');
        expect(entry.source.checkedAt, entry.label).toMatch(/^20\d{2}-\d{2}-\d{2}$/);
        for (const id of entry.replacedBy ?? []) expect(known.has(id), id).toBe(true);
        for (const name of entry.names) {
          expect(seen.has(name), name).toBe(false);
          seen.add(name);
          // Once OpenGen sells it, the search finds it and the entry must go.
          expect(searchCatalog(name), name).toEqual([]);
          expect(findUnsoldModel(name), name).toBe(entry);
        }
      }
    });

    it('does not take part of another word for a name', () => {
      for (const query of ['opengen 4', 'visora', 'x-ray', 'nano banana 9'])
        expect(findUnsoldModel(query), query).toBeUndefined();
    });
  });

  describe('for plain words', () => {
    it.each([
      ['video generation', { operation: 'text-to-video' }],
      ['AI image generator', { operation: 'text-to-image' }],
      ['best video model', { operation: 'text-to-video' }],
      ['best text to speech', { operation: 'text-to-speech' }],
      ['image to video api', { operation: 'image-to-video' }],
      ['text2video', { operation: 'text-to-video' }],
      ['photo to video', { operation: 'image-to-video' }],
      ['img2img', { operation: 'image-edit' }],
      ['list all models', {}],
      ['background remover', { operation: 'background-remove' }],
      ['image editing model', { operation: 'image-edit' }],
      ['audio models', { modality: 'audio' }],
    ] as const)('reads "%s" as %o', async (query, filters) => {
      const { body, text } = await ask(query);
      expect(ids(body.models)).toEqual(ids(searchCatalog('', filters)));
      expect(body.suggestion).toBeUndefined();
      expect(body.note).toContain(Object.values(filters)[0] ?? 'every model');
      expect(text).toContain(body.note);
    });

    it.each([
      ['cheap video', { operation: 'text-to-video' }],
      ['cheapest image', { operation: 'text-to-image' }],
      ['cheap text to speech', { operation: 'text-to-speech' }],
      ['cheap', {}],
    ] as const)('orders "%s" by price, one unit at a time', async (query, filters) => {
      const { body, bytes } = await ask(query);
      expect(ids(body.models).sort()).toEqual(ids(searchCatalog('', filters)).sort());
      expect(body.note).toContain('lowest starting price first');
      // Measured in December 2026: 46.2 KB for `cheap` across all 99 models (including 23 3D & world models).
      expect(bytes).toBeLessThan(56 * 1024);
      expectPriceOrder(body.models);
    });

    it('keeps a name among the plain words', async () => {
      const kling = await ask('cheap kling video');
      expect(ids(kling.body.models).sort()).toEqual([
        'kling/kling-4.0',
        'kling/kling-4.0-flash',
        'kling/kling-4.5-preview',
      ]);
      expectPriceOrder(kling.body.models);
      expect(ids((await ask('Google Nano Banana Pro')).body.models)).toEqual([
        'google/nano-banana-pro',
      ]);
      expect(ids((await ask('ByteDance Seedance 2.5 API')).body.models)).toEqual([
        'bytedance/seedance-2.5',
        'bytedance/seedance-2.5-flash',
      ]);
      // A version is not a piece of another number.
      expect(ids((await ask('openai gpt image 2 price')).body.models)).not.toContain(
        'openai/gpt-4o-mini-tts',
      );
      expect((await ask('gemini omni 2 api')).body.models).toEqual([]);
      expect(ids((await ask('nanobanana')).body.models)).toContain('google/nano-banana-3');
      expect(ids((await ask('how much is seedance 2.5')).body.models)).toEqual([
        'bytedance/seedance-2.5',
        'bytedance/seedance-2.5-flash',
      ]);
    });

    it('does not read half of a request as the whole', async () => {
      for (const query of [
        'speech to video',
        'image or video',
        'make a video of a cat',
        '可灵 video',
      ])
        expect((await ask(query)).body.models, query).toEqual([]);
      // Low latency is not a low price.
      expect((await ask('low latency speech')).body.note).not.toContain('price');
    });

    it('lists the models called fast, and claims no measured speed or rank', async () => {
      const fast = await ask('fast video');
      expect(ids(fast.body.models)).toContain('bytedance/seedance-2.0-fast');
      expect(ids(fast.body.models)).toContain('kling/kling-4.0-flash');
      expect(ids(fast.body.models)).not.toContain('kling/kling-4.0');
      expect(fast.body.note).toContain('does not compare speed');
      const best = await ask('best image model');
      expect(best.body.note).toContain('does not rank models');
    });

    it('lets explicit filters win over the words', async () => {
      const { body } = await ask('cheap video', { operation: 'image-to-video' });
      expect(ids(body.models).sort()).toEqual(
        ids(searchCatalog('', { operation: 'image-to-video' })).sort(),
      );
      const provider = await ask('cheap video', { providerId: 'fal' });
      expect(ids(provider.body.models).sort()).toEqual(
        ids(searchCatalog('', { operation: 'text-to-video', providerId: 'fal' })).sort(),
      );
    });

    it('shows the cheapest models when nothing is free, and does not call them free', async () => {
      const { body, text } = await ask('free video');
      expect(body.models).toEqual([]);
      expect(text).toMatch(/No models match/);
      expect(body.suggestion!.message).toMatch(/^No free offer covers this search/);
      const cheapest = (await ask('cheap video')).body.models.slice(0, 5);
      expect(ids(body.suggestion!.models)).toEqual(ids(cheapest));
    });
  });

  describe('when it can only come close', () => {
    it.each([
      ['kling 2.6', 'kling/'],
      ['wan 2.5', 'alibaba/'],
      ['kling v3', 'kling/'],
      ['flux.1', 'bfl/'],
      ['flux kontext', 'bfl/'],
      ['h3 ultra', 'minimax/'],
    ])('offers "%s" the models that share its name, as different models', async (query, maker) => {
      const { body } = await ask(query);
      expect(body.models).toEqual([]);
      expect(body.suggestion).toMatchObject({ kind: 'alternatives' });
      expect(body.suggestion!.message).toContain('different models');
      expect(body.suggestion!.models.length).toBeLessThanOrEqual(5);
      expect(body.suggestion!.models[0]!.id.startsWith(maker)).toBe(true);
    });

    it('says when the filters are what leaves nothing', async () => {
      const { body } = await ask('kling', { modality: 'audio' });
      expect(body.models).toEqual([]);
      expect(body.suggestion).toMatchObject({ kind: 'outside-filters' });
      expect(ids(body.suggestion!.models)).toEqual(ids(searchCatalog('kling')).slice(0, 5));
    });

    it('does not answer "speech to text" with models that speak', async () => {
      for (const query of ['speech to text', 'transcribe audio']) {
        const { body } = await ask(query);
        expect(body.models, query).toEqual([]);
        expect(body.suggestion!.models, query).toEqual([]);
        expect(body.suggestion!.message, query).toContain('no models that turn media into text');
      }
    });

    it.each(['no such model anywhere', '   ???   ', '可灵', '$5'])(
      'says how to search when it knows nothing about "%s"',
      async (query) => {
        const { body, text } = await ask(query);
        expect(body.models).toEqual([]);
        expect(body.suggestion!.models).toEqual([]);
        expect(body.suggestion!.message).toMatch(/Search for a model or maker name/);
        expect(text).toMatch(/No models match/);
      },
    );
  });

  describe('sort=price', () => {
    it('orders an ordinary search the same way on REST and MCP', async () => {
      for (const filters of [{ operation: 'text-to-image' }, { modality: 'audio' }] as const) {
        const tool = await mcp({ ...filters, sort: 'price' });
        const http = await rest({ ...filters, sort: 'price' });
        expect(ids(http.body.data)).toEqual(ids(tool.body.models));
        expect(ids(http.body.data).sort()).toEqual(ids(searchCatalog('', filters)).sort());
        expectPriceOrder(tool.body.models);
      }
      const { data } = (await rest({ operation: 'text-to-video', sort: 'price', limit: '3' })).body;
      expect(ids(data)).toEqual(
        ids((await mcp({ query: 'cheap video' })).body.models.slice(0, 3) as Row[]),
      );
      expect((await rest({ sort: 'price' })).body.data).toHaveLength(listedModels().length);
      expect((await rest({ sort: 'name' })).status).toBe(400);
    });

    it('never puts one unit’s price against another’s', async () => {
      // Speech is sold per 1,000 characters and per second, and the numbers do not compare.
      const { body } = await mcp({ modality: 'audio', sort: 'price' });
      const units = new Set(body.models.flatMap((model) => model.startingPrices[0]?.unit ?? []));
      expect(units.size).toBeGreaterThan(1);
    });

    it('counts a discount that everyone gets', async () => {
      const last = (await mcp({ operation: 'text-to-image', sort: 'price' })).body.models
        .filter((model) => model.startingPrices.some((price) => price.unit === 'image'))
        .at(-1)!;
      const discounted = await start([
        {
          id: 'test-discount',
          getRouteOffers: () => [
            {
              routeIds: catalog.routes
                .filter((route) => route.modelId === last.id)
                .map((route) => route.id),
              discountBps: 9_999,
            },
          ],
        },
      ]);
      try {
        const args = { operation: 'text-to-image', sort: 'price' };
        expect((await mcp(args, discounted)).body.models[0]!.id).toBe(last.id);
        expect((await rest(args, discounted)).body.data[0]!.id).toBe(last.id);
      } finally {
        await discounted.close();
      }
    });

    it('also orders the models with a free offer', async () => {
      const everything = await start([
        {
          id: 'test-offer',
          getRouteOffers: () => [
            { routeIds: catalog.routes.map((route) => route.id), freeNote: 'One free generation.' },
          ],
        },
      ]);
      try {
        const args = { query: 'free text to speech', sort: 'price' };
        const { models } = (await mcp(args, everything)).body;
        expect(models.length).toBeGreaterThan(5);
        expectPriceOrder(models);
      } finally {
        await everything.close();
      }
    });

    it('is documented', () => {
      const { parameters } = openApiDocument().paths['/v1/models']!.get as {
        parameters: Array<{ name: string; description?: string }>;
      };
      expect(parameters.find(({ name }) => name === 'sort')?.description).toMatch(/unit/);
    });
  });

  it('answers "free" on REST with the offer and its conditions, as MCP does', async () => {
    const note = 'New accounts get 2 free images. Check that the estimate is $0.';
    const routeId = 'kling-ap-southeast-1/kling-kling-image-4.0';
    const offering = await start([
      { id: 'test-offer', getRouteOffers: () => [{ routeIds: [routeId], freeNote: note }] },
    ]);
    try {
      const { body } = await rest({ q: 'free image' }, offering);
      expect(ids(body.data)).toEqual(['kling/kling-image-4.0']);
      expect(body.offers).toEqual([{ modelIds: ['kling/kling-image-4.0'], note }]);
      expect(body.suggestion).toBeUndefined();
      expect((await mcp({ query: 'free image' }, offering)).body).toMatchObject({
        offers: body.offers,
      });
      // The free model is not Veo and makes no videos, so it is no match for either.
      for (const query of ['free veo 3', 'best free video']) {
        const reply = await mcp({ query }, offering);
        expect(reply.body.models, query).toEqual([]);
        expect(reply.body.suggestion, query).toBeDefined();
        expect(reply.text, query).toContain(`Outside this search: ${note}`);
        expect((await rest({ q: query }, offering)).body, query).toMatchObject({
          data: [],
          suggestion: { message: reply.body.suggestion!.message },
        });
      }
      // A search that did not ask keeps its plain list.
      expect((await rest({ q: 'kling' }, offering)).body.offers).toBeUndefined();
    } finally {
      await offering.close();
    }
  });

  it('does not show an offer on one operation for a search about another', async () => {
    const note = 'One free image from text.';
    const offering = await start([
      {
        id: 'test-offer',
        getRouteOffers: () => [
          {
            routeIds: ['kling-ap-southeast-1/kling-kling-image-4.0'],
            operations: ['text-to-image'],
            freeNote: note,
          },
        ],
      },
    ]);
    const model = 'kling/kling-image-4.0';
    try {
      expect(ids((await rest({ q: 'free text to image' }, offering)).body.data)).toEqual([model]);
      const free = await mcp({ query: 'free image editing' }, offering);
      expect(free.body).toMatchObject({ models: [] });
      expect(free.body).not.toHaveProperty('offers');
      expect(free.text).toContain(`Outside this search: ${note}`);
      const { body } = await rest({ q: 'free image editing' }, offering);
      expect(body.data).toEqual([]);
      expect(body.offers).toBeUndefined();
      // The model is a match here, but the offer does not cover this work.
      const cheap = await mcp({ query: 'cheap image editing' }, offering);
      expect(ids(cheap.body.models)).toContain(model);
      expect(cheap.text).not.toContain(note);
    } finally {
      await offering.close();
    }
  });

  it('changes nothing about a search that finds a name', async () => {
    const queries = listedModels().flatMap((model) => [model.id, model.name, ...model.aliases]);
    expect(queries.length).toBeGreaterThan(150);
    for (const query of queries) {
      const expected = searchCatalog(query);
      expect(expected.length, query).toBeGreaterThan(0);
      expect(findCatalogModels(query), query).toEqual({ models: expected, filters: {} });
    }
    // Words that already found something keep their results, in catalog order.
    for (const query of ['video', 'image', 'speech', 'text to video', 'fast', 'music', 'pro'])
      expect(findCatalogModels(query)).toEqual({ models: searchCatalog(query), filters: {} });
    expect((await rest({ q: 'kling' })).body).toEqual({ data: searchCatalog('kling') });
  });

  describe('for a collection that does not exist', () => {
    const slugs = listCollections().map((item) => item.slug);
    it.each([
      ['text-to-image', 'image-editing'],
      ['video-edit', 'reference-consistent-video'],
      ['text-to-vidoe', 'text-to-video'],
      ['image-edit', 'image-editing'],
      ['open-weight', 'open-weights'],
      ['speech', 'text-to-speech'],
    ])('lists every valid slug for "%s", with %s first', async (collection, closest) => {
      const { error } = collectionNotFound(collection);
      expect(error.code).toBe('collection_not_found');
      expect(error.collections[0]).toBe(closest);
      expect([...error.collections].sort()).toEqual([...slugs].sort());
      for (const slug of slugs) expect(error.message).toContain(slug);

      const tool = await mcp({ collection });
      expect(tool.isError).toBe(true);
      expect(tool.body).toEqual({ error });
      expect(tool.text).toBe(error.message);
      expect(await rest({ collection })).toEqual({ status: 404, body: { error } });
      const path = `/v1/collections/${collection}`;
      const response = await app.inject({ url: path });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error });
      const web = localCatalog(new Request('https://opengen.example' + path))!;
      expect(web.status).toBe(404);
      expect(await web.json()).toEqual({ error });
    });

    it('says so when the slug is an operation', () => {
      expect(collectionNotFound('text-to-image').error.message).toContain(
        'operation="text-to-image"',
      );
      expect(collectionNotFound('nothing-like-it').error.message).not.toContain('operation');
    });

    it('does not repeat text that is not a slug', () => {
      expect(collectionNotFound('<b>x</b>').error.message).not.toContain('<b>');
    });
  });

  /** One group per media type and unit, lowest price first in each, and unknown prices last. */
  function expectPriceOrder(models: Row[]) {
    const groups = [
      ['image', 'image'],
      ['image', 'megapixel'],
      ['video', 'output-second'],
      ['audio', 'character-1k'],
      ['audio', 'output-second'],
    ];
    const places = models.map(({ modality, startingPrices: prices }) => {
      const usdMicros = groups.map(([media, unit]) =>
        media === modality ? prices.find((price) => price.unit === unit)?.usdMicros : undefined,
      );
      const group = usdMicros.findIndex((price) => price !== undefined);
      return group < 0 ? [groups.length, 0] : [group, usdMicros[group]!];
    });
    expect(places).toEqual(places.toSorted((a, b) => a[0]! - b[0]! || a[1]! - b[1]!));
  }

  it('works out the same prices as the rows show', async () => {
    const { body } = await mcp({ operation: 'text-to-video' });
    const found = startingPrices(searchCatalog('', { operation: 'text-to-video' }), {
      operation: 'text-to-video',
    });
    for (const model of body.models)
      expect(found.get(model.id)!.prices.map((price) => price.usdMicros)).toEqual(
        model.startingPrices.map((price) => price.usdMicros),
      );
  });
});
