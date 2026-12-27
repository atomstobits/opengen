import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  closestModelIds,
  estimateGenerationPricingBatch,
  modelNotFound,
  validateCatalog,
} from '@media-router/catalog';
import { sortByStartingPrice, startingPrices } from '@media-router/catalog/starting-prices';
import { isRetired, modelLifecycles, type Route } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import {
  createDefaultWorldSessionAdapters,
  createEngine,
  type ProviderAdapter,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import type { ServerExtension } from '../apps/server/src/extensions';
import { openApiDocument } from '../apps/server/src/openapi';
import { privateStorageFixture } from './helpers/private-storage';

const TODAY = '2026-12-28T00:00:00Z';
const ALL_CLOSED = '2027-02-28T00:00:00Z';
const dated = [
  ['openai/gpt-4o-mini-tts', '2027-01-06', '2027-01-05'],
  ['tencent/hunyuan-3d-3.1-rapid', '2027-02-08', '2027-02-07'],
  ['openai/gpt-image-2', '2027-02-10', '2027-02-09'],
  ['alibaba/cosyvoice-v3-plus', '2027-03-01', '2027-02-28'],
  ['qwen/qwen3-tts-flash', '2027-03-01', '2027-02-28'],
] as const;
const IMAGE = 'openai/gpt-image-2';
const SPEECH = 'openai/gpt-4o-mini-tts';
const SPEECH_ROUTE = 'openai-undisclosed/openai-gpt-4o-mini-tts';

const at = (moment: string) => vi.setSystemTime(new Date(moment));
const modelOf = (id: string) => catalog.models.find((model) => model.id === id)!;
const routesOf = (id: string) => catalog.routes.filter(({ modelId }) => modelId === id);
const ids = (models: readonly { id: string }[] = []) => models.map(({ id }) => id);

type App = Awaited<ReturnType<typeof buildApp>>;
const start = (extensions: ServerExtension[] = []) =>
  buildApp({ publicUrl: 'https://gateway.example', env: { NODE_ENV: 'test' }, extensions });

let app: App;
beforeAll(async () => {
  app = await start();
});
afterAll(async () => app.close());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(TODAY);
});
afterEach(() => {
  vi.useRealTimers();
});

async function rpc(method: string, params: object, target = app) {
  const response = await target.inject({
    url: '/mcp/readonly',
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    payload: { jsonrpc: '2.0', id: 1, method, params },
  });
  return response.json().result;
}
async function call(name: string, args: object, target = app) {
  const result = await rpc('tools/call', { name, arguments: args }, target);
  return {
    text: result.content[0].text as string,
    body: result.structuredContent,
    isError: result.isError as boolean | undefined,
  };
}
const rowFor = (text: string, id: string) =>
  text.split('\n').find((line) => line.startsWith(`- \`${id}\``));

describe('find_models', () => {
  it.each(dated)(
    'gives the date of %s and what to use instead while it is open',
    async (id, day) => {
      const row = rowFor((await call('find_models', { query: id })).text, id)!;
      expect(row).toContain(`Deprecated · Shuts down ${day}`);
      for (const next of modelLifecycles[id]!.replacements!) expect(row).toContain(next);
    },
  );

  it('says that a model without a date is deprecated, and what to use instead', async () => {
    const id = 'google/nano-banana-2';
    const row = rowFor((await call('find_models', { query: id })).text, id)!;
    expect(row).toMatch(
      /Deprecated, use google\/nano-banana-2\.1 or google\/nano-banana-3 instead$/,
    );
  });

  it.each(
    dated.flatMap(([id, day, closed]) =>
      [id, id.split('/')[1]!, modelOf(id).name, ...modelOf(id).aliases].map(
        (query) => [query, id, day, closed] as const,
      ),
    ),
  )('answers "%s" with what replaced %s', async (query, id, day, closed) => {
    at(`${closed}T00:00:00Z`);
    const { body, text } = await call('find_models', { query });
    expect(body.models).toEqual([]);
    expect(body.suggestion.kind).toBe('replacement');
    expect(body.suggestion.message).toContain(`${modelOf(id).name} (${id})`);
    expect(body.suggestion.message).toContain(`Retired · Shut down ${day}`);
    expect(body.suggestion.message).toContain(`${closed} 00:00 UTC`);
    expect(ids(body.suggestion.models)).toEqual(modelLifecycles[id]!.replacements);
    expect(body.suggestion.source).toEqual(modelLifecycles[id]!.source);
    expect(text).toContain(body.suggestion.message);
    const rest = (
      await app.inject({ url: `/v1/models?${new URLSearchParams({ q: query })}` })
    ).json();
    expect(rest.data).toEqual([]);
    expect(rest.suggestion.message).toBe(body.suggestion.message);
    expect(ids(rest.suggestion.models)).toEqual(ids(body.suggestion.models));
  });

  it.each([
    ['openai gpt image 2 price', IMAGE],
    ['cheap gpt-image-2', IMAGE],
    ['free gpt image 2', IMAGE],
    ['gpt 4o mini', SPEECH],
    ['openai text to speech', SPEECH],
    ['cosyvoice plus', 'alibaba/cosyvoice-v3-plus'],
    ['qwen 3 tts flash', 'qwen/qwen3-tts-flash'],
    ['hunyuan rapid', 'tencent/hunyuan-3d-3.1-rapid'],
  ])('reads "%s" as %s', async (query, id) => {
    at(ALL_CLOSED);
    const { body } = await call('find_models', { query });
    expect(body.models).toEqual([]);
    expect(body.suggestion.message).toContain(`(${id})`);
    expect(ids(body.suggestion.models)).toEqual(modelLifecycles[id]!.replacements);
  });

  it.each(['free openai', 'free gpt image', 'free qwen', 'free tencent'])(
    'still answers "%s" with models that take jobs',
    async (query) => {
      at(ALL_CLOSED);
      const { suggestion } = (await call('find_models', { query })).body;
      expect(suggestion.message).toContain('No free offer covers this search');
      expect(suggestion.models.length).toBeGreaterThan(0);
    },
  );

  it('does not answer a question about sound with an image model', async () => {
    at(ALL_CLOSED);
    const { body, text } = await call('find_models', { query: 'openai audio' });
    expect(text).not.toContain(IMAGE);
    expect(body.suggestion.message).toContain(`(${SPEECH})`);
  });

  it('does not take a newer model or a whole family for the retired one', async () => {
    const before = async (query: string) => ids((await call('find_models', { query })).body.models);
    const queries = ['gpt-image-2.6', 'gpt image 2.5 flare', 'gpt-image', 'cosyvoice', 'qwen3-tts'];
    const open = await Promise.all(queries.map(before));
    at(ALL_CLOSED);
    for (const [index, query] of queries.entries()) {
      const { body } = await call('find_models', { query });
      expect(body.suggestion, query).toBeUndefined();
      expect(ids(body.models), query).toEqual(open[index]!.filter((id) => !isRetired(modelOf(id))));
      expect(body.models.length, query).toBeGreaterThan(0);
    }
  });

  it('keeps the filters, and says when nothing that replaced the model fits them', async () => {
    at(ALL_CLOSED);
    const fits = (await call('find_models', { query: IMAGE, operation: 'image-edit' })).body;
    expect(ids(fits.suggestion.models)).toEqual(modelLifecycles[IMAGE]!.replacements);
    for (const { startingPrices: prices } of fits.suggestion.models)
      for (const { operations } of prices) expect(operations).toEqual(['image-edit']);
    const outside = (await call('find_models', { query: IMAGE, providerId: 'elevenlabs' })).body;
    expect(outside.suggestion.message).toContain('not fit these filters');
    expect(ids(outside.suggestion.models)).toEqual(modelLifecycles[IMAGE]!.replacements);
  });
});

describe('lists', () => {
  const resources = async () =>
    ((await rpc('resources/list', {})).resources as Array<{ uri: string }>).map(({ uri }) => uri);
  const models = async (query = '') =>
    ids((await app.inject({ url: `/v1/models${query}` })).json().data);

  it('leave out a retired model, which can still be read by its ID', async () => {
    const uri = `opengen://models/${IMAGE}`;
    for (const query of ['', '?limit=999', '?expand=schemas', '?sort=price'])
      expect(await models(query), query).toContain(IMAGE);
    expect(await resources()).toContain(uri);

    at(ALL_CLOSED);
    const open = catalog.models.filter((model) => !isRetired(model));
    expect(open.length).toBe(catalog.models.length - dated.length);
    for (const query of ['', '?limit=999', '?expand=schemas', '?sort=price'])
      expect((await models(query)).sort(), query).toEqual(ids(open).sort());
    const listed = (await resources()).filter((entry) => entry.startsWith('opengen://models/'));
    expect(listed).toEqual(open.map(({ id }) => `opengen://models/${id}`));

    const read = JSON.parse((await rpc('resources/read', { uri })).contents[0].text);
    expect(read.model.lifecycle).toMatchObject({ status: 'retired', shutdownOn: '2027-02-10' });
    expect(new Set(read.routes.map(({ status }: Route) => status))).toEqual(new Set(['retired']));
    const one = await app.inject({ url: `/v1/models/${IMAGE}` });
    expect(one.statusCode).toBe(200);
    expect(one.json().model.lifecycle.status).toBe('retired');
  });

  it('never offer a retired model as the closest one', async () => {
    expect(closestModelIds('openai/gpt-image')).toContain(IMAGE);
    expect(closestModelIds('OpenAI/GPT-Image-2')).toEqual([IMAGE]);
    at(ALL_CLOSED);
    for (const id of ['openai/gpt-image', 'OpenAI/GPT-Image-2', 'alibaba/cosyvoice-v3', IMAGE])
      for (const closest of closestModelIds(id))
        expect(isRetired(modelOf(closest)), `${id} → ${closest}`).toBe(false);
    expect(closestModelIds('alibaba/cosyvoice-v3')).toEqual(['alibaba/cosyvoice-v3-flash']);
    expect(modelNotFound('OpenAI/GPT-Image-2')).toMatch(
      /was not found\. GPT Image 2 \(openai\/gpt-image-2\): Retired · Shut down 2027-02-10\./,
    );
  });

  it('price no closed route, also when the price was read before', () => {
    const image = modelOf(IMAGE);
    const pro = modelOf('tencent/hunyuan-3d-3.1-pro');
    const priced = () => startingPrices([image, pro]);
    const onFal = () => startingPrices([pro], { providerId: 'fal' }).get(pro.id)!;
    expect(priced().get(IMAGE)).toMatchObject({ routed: true });
    expect(onFal().prices.length).toBeGreaterThan(0);
    at(ALL_CLOSED);
    const nothing = { prices: [], operations: [], routed: false, unlisted: [] };
    expect(priced().get(IMAGE)).toEqual(nothing);
    expect(onFal()).toEqual(nothing);
    const { prices } = priced().get(pro.id)!;
    expect(prices.length).toBeGreaterThan(0);
    for (const { status } of prices) expect(status).not.toBe('retired');
    // A model without a price comes last.
    expect(ids(sortByStartingPrice([image, modelOf('openai/gpt-image-2.6-sunburst')]))).toEqual([
      'openai/gpt-image-2.6-sunburst',
      IMAGE,
    ]);
  });

  it('name no free offer on a closed route', async () => {
    const offered = await start([
      {
        id: 'test-offer',
        getRouteOffers: () => [
          { routeIds: routesOf(IMAGE).map(({ id }) => id), freeNote: 'One free image.' },
        ],
      },
    ]);
    try {
      expect((await call('get_model', { id: IMAGE }, offered)).text).toContain('One free image.');
      at(ALL_CLOSED);
      expect((await call('get_model', { id: IMAGE }, offered)).text).not.toContain('One free');
      const search = await call('find_models', { query: 'free image' }, offered);
      expect(search.text).not.toContain('One free');
    } finally {
      await offered.close();
    }
  });
});

describe('get_model', () => {
  const topLines = (text: string) => {
    const lines = text.split('\n');
    return lines.slice(1, lines.indexOf(''));
  };
  const nextLine = (text: string) => text.split('\n').find((line) => line.startsWith('Next:'))!;

  it.each(dated)('says once what happens to %s', async (id, day, closed) => {
    const moment = `${closed} 00:00 UTC`;
    const next = modelLifecycles[id]!.replacements!;
    const before = (await call('get_model', { id })).text;
    expect(topLines(before)).toEqual([
      expect.stringMatching(new RegExp(`^Deprecated · Shuts down ${day}\\. .*from ${moment}`)),
    ]);
    for (const replacement of next) expect(topLines(before)[0]).toContain(replacement);
    expect(before.split(moment)).toHaveLength(2);
    expect(nextLine(before)).toContain('estimate_cost');

    at(`${closed}T00:00:00Z`);
    const { text, body } = await call('get_model', { id });
    expect(topLines(text)).toEqual([
      expect.stringMatching(new RegExp(`^Retired · Shut down ${day}\\. .*since ${moment}`)),
    ]);
    expect(text.split(moment)).toHaveLength(2);
    expect(nextLine(text)).toContain(next[0]);
    expect(nextLine(text)).not.toContain('estimate_cost');
    expect(body.model.lifecycle).toMatchObject({ status: 'retired', replacements: next });
  });

  it('says it for a model without a date, and says nothing for a model that stays', async () => {
    expect(topLines((await call('get_model', { id: 'google/nano-banana-2' })).text)).toEqual([
      'Deprecated. Google has announced no shutdown date. It recommends Nano Banana 2.1 or Nano Banana 3. On OpenGen, use google/nano-banana-2.1 or google/nano-banana-3.',
    ]);
    expect(topLines((await call('get_model', { id: 'google/nano-banana-3' })).text)).toEqual([]);
  });

  it('says it for a route of the model', async () => {
    const before = (await call('get_model', { id: SPEECH_ROUTE })).text;
    expect(topLines(before)).toEqual([
      expect.stringMatching(/^Deprecated · Shuts down 2027-01-06/),
    ]);
    expect(before.split('2027-01-05 00:00 UTC')).toHaveLength(2);
    at('2027-01-05T00:00:00Z');
    const after = (await call('get_model', { id: SPEECH_ROUTE })).text;
    expect(topLines(after)).toEqual([expect.stringMatching(/^Retired · Shut down 2027-01-06/)]);
    expect(nextLine(after)).toContain('elevenlabs/flash-v2.5');
  });

  it('names the model in a series, and leaves it out of the variants once it is retired', async () => {
    const id = 'alibaba/cosyvoice-v3';
    const plus = 'alibaba/cosyvoice-v3-plus';
    const before = await call('get_model', { id });
    expect(topLines(before.text)[0]).toMatch(
      /^Alibaba CosyVoice v3 Plus \(alibaba\/cosyvoice-v3-plus\): Deprecated · Shuts down 2027-03-01/,
    );
    expect(ids(before.body.models)).toContain(plus);
    at(ALL_CLOSED);
    for (const detail of ['compact', 'full']) {
      const { body } = await call('get_model', { id, detail });
      expect(ids(body.models), detail).toEqual(['alibaba/cosyvoice-v3-flash']);
    }
    const after = (await call('get_model', { id })).text;
    expect(topLines(after)).toEqual([
      expect.stringMatching(/^Alibaba CosyVoice v3 Plus \(.*\): Retired · Shut down 2027-03-01/),
    ]);
    expect(nextLine(after)).toContain('estimate_cost');
  });

  it('points to what replaced a retired model when its ID is written in another way', async () => {
    at(ALL_CLOSED);
    const { isError, body } = await call('get_model', { id: 'GPT-Image-2.0' });
    expect(isError).toBe(true);
    expect(body.error.message).toContain('openai/gpt-image-2.6-flare');
  });
});

describe('a request for a retired model', () => {
  const request = (extra: object = {}) => ({
    modelId: IMAGE,
    operation: 'text-to-image',
    input: { prompt: 'A mug', resolution: '1K' },
    ...extra,
  });
  const said = /2027-02-10.*2027-02-09 00:00 UTC.*openai\/gpt-image-2\.6-flare/;
  const estimate = (payload: object) =>
    app.inject({ url: '/v1/pricing/estimate', method: 'POST', payload });

  it.each([
    ['managed', {}],
    ['BYOK', { billing: 'byok' }],
    ['a pinned route', { routeId: 'fal-undisclosed/openai-gpt-image-2' }],
    [
      'a pinned route and BYOK',
      { routeId: 'openai-undisclosed/openai-gpt-image-2', billing: 'byok' },
    ],
  ])('gets the reason from an estimate with %s', async (_label, extra) => {
    expect((await estimate(request(extra))).statusCode).toBe(200);
    at('2027-02-09T00:00:00Z');
    const refused = await estimate(request(extra));
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toMatchObject({
      code: 'no_matching_route',
      message: expect.stringMatching(said),
    });
    const tool = await call('estimate_cost', request(extra));
    expect(tool.isError).toBe(true);
    expect(tool.text).toMatch(said);
  });

  it('gets the reason with a route alias', async () => {
    const alias = catalog.routeAliases!.find(
      ({ routeId, operation }) =>
        routeId === 'fal-undisclosed/openai-gpt-image-2' && operation === 'text-to-image',
    )!;
    expect((await estimate(request({ routeId: alias.id }))).statusCode).toBe(200);
    at('2027-02-09T00:00:00Z');
    expect((await estimate(request({ routeId: alias.id }))).json().error.message).toMatch(said);
  });

  it('names the model in a batch, where the other requests are for other models', async () => {
    at('2027-02-09T00:00:00Z');
    const requests = [request({ modelId: 'openai/gpt-image-2.6-flare' }), request()];
    const refused = await app.inject({
      url: '/v1/pricing/estimate/batch',
      method: 'POST',
      payload: { requests },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toMatch(/^openai\/gpt-image-2: /);
    expect(refused.json().error.message).toMatch(said);
    expect(() =>
      estimateGenerationPricingBatch(requests.map((entry) => parseGenerationRequest(entry))),
    ).toThrow(said);
  });

  it('gets the reason in the hint when the request is also wrong', async () => {
    at('2027-02-09T00:00:00Z');
    for (const modelId of [IMAGE, 'OpenAI/GPT-Image-2']) {
      const { hint, example } = (
        await estimate(request({ modelId, operation: 'text-to-video' }))
      ).json().error;
      expect(hint, modelId).toMatch(/^GPT Image 2 \(openai\/gpt-image-2\): Retired · Shut down/);
      expect(example.modelId, modelId).toBe('openai/gpt-image-2.6-flare');
    }
  });
});

describe('the engine', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
  });

  const mp3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(1024)]);
  const speech = (extra: object = {}) =>
    parseGenerationRequest({
      modelId: SPEECH,
      operation: 'text-to-speech',
      billing: 'managed',
      input: { prompt: 'The light fades at five.', voice: 'alloy' },
      ...extra,
    });

  async function engineWith(options: object = {}) {
    const pg = new PGlite();
    const query = async (text: string, values?: unknown[]) => {
      if (!values?.length && text.includes(';')) {
        const last = (await pg.exec(text)).at(-1);
        return { rows: last?.rows ?? [], rowCount: last?.rows.length || last?.affectedRows || 0 };
      }
      const result = await pg.query(text, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    const sent: string[] = [];
    const provider = { done: false };
    const engine = createEngine({
      pool: {
        query,
        connect: async () => ({ query, release: () => undefined }),
        end: async () => undefined,
      } as unknown as Pool,
      vaultKey: '33'.repeat(32),
      storage: privateStorageFixture(),
      adapters: ['openai', 'xai'].map(
        (id) =>
          ({
            id,
            isConfigured: (route: Route) => route.adapter === id,
            submit: async ({ route }: { route: Route }) => {
              sent.push(route.id);
              return { upstreamId: randomUUID() };
            },
            poll: async () =>
              provider.done
                ? {
                    status: 'succeeded',
                    billedCostMicros: 400,
                    outputs: [
                      {
                        url: 'https://openai.example.com/speech.mp3',
                        mediaType: 'audio/mpeg',
                        fidelity: 'unverified',
                      },
                    ],
                  }
                : { status: 'processing' },
          }) as unknown as ProviderAdapter,
      ),
      delivery: { download: async () => mp3 },
      pollIntervalMs: 0,
      ...options,
    });
    closers.push(() => pg.close());
    await engine.initialize();
    await engine.ensureWorkspace('w', 10_000_000);
    const one = async (sql: string) => (await pg.query<Record<string, unknown>>(sql)).rows[0]!;
    /** Nothing was admitted, held or charged. */
    const untouched = async () => {
      expect(await one('SELECT count(*)::int AS n FROM mr_jobs')).toEqual({ n: 0 });
      expect(await one("SELECT count(*)::int AS n FROM mr_ledger WHERE kind='reserve'")).toEqual({
        n: 0,
      });
      const balance = await one(
        `SELECT available_micros::int AS available, reserved_micros::int AS reserved
           FROM mr_workspaces WHERE id='w'`,
      );
      expect(balance).toEqual({ available: 10_000_000, reserved: 0 });
      expect(sent).toEqual([]);
    };
    const work = async () => {
      for (let turn = 0; turn < 6; turn += 1) {
        await engine.workOnce();
        vi.setSystemTime(Date.now() + 60_000);
      }
    };
    return { engine, sent, provider, one, untouched, work };
  }

  it('finishes, delivers and settles the jobs from before the closing, and takes no new one', async () => {
    at('2027-01-04T23:00:00Z');
    const run = await engineWith();
    const submit = (input = speech(), idempotencyKey: string = randomUUID()) =>
      run.engine.submit({ workspaceId: 'w', idempotencyKey, input });
    const running = await submit(speech(), 'running');
    await run.work();
    expect(run.sent).toEqual([SPEECH_ROUTE]);
    const waiting = await submit();

    at('2027-01-05T00:00:00Z');
    const said = /2027-01-06.*2027-01-05 00:00 UTC.*elevenlabs\/flash-v2\.5/;
    for (const extra of [{}, { routeId: SPEECH_ROUTE }, { billing: 'byok' }])
      await expect(submit(speech(extra))).rejects.toMatchObject({
        code: 'no_executable_route',
        message: expect.stringMatching(said),
      });
    await expect(run.engine.estimateGeneration(speech())).rejects.toThrow(said);
    await expect(run.engine.estimateGenerationBatch([speech()])).rejects.toThrow(said);
    // The same request again is the same job, not a new one.
    expect((await submit(speech(), 'running')).id).toBe(running.id);
    expect(await run.one('SELECT count(*)::int AS n FROM mr_jobs')).toEqual({ n: 2 });

    run.provider.done = true;
    await run.work();
    let settled = 0;
    for (const { id } of [running, waiting]) {
      const job = await run.engine.getJob('w', id);
      expect(job).toMatchObject({ status: 'succeeded', deliveryStatus: 'available' });
      expect(job.settledMicros).toBeGreaterThan(0);
      settled += job.settledMicros!;
    }
    const { available, reserved } = await run.one(
      `SELECT available_micros::int AS available, reserved_micros::int AS reserved
         FROM mr_workspaces WHERE id='w'`,
    );
    expect(reserved).toBe(0);
    expect(available).toBe(10_000_000 - settled);
  }, 30_000);

  it('holds nothing for a request that comes after the closing', async () => {
    const run = await engineWith();
    at('2027-01-05T00:00:00Z');
    await expect(
      run.engine.submit({ workspaceId: 'w', idempotencyKey: randomUUID(), input: speech() }),
    ).rejects.toMatchObject({ code: 'no_executable_route' });
    await run.untouched();
  }, 30_000);

  it('gives the reason when one side of a comparison is closed', async () => {
    const run = await engineWith();
    at('2027-02-09T00:00:00Z');
    const compare = (routeIds: [string, string]) =>
      run.engine.submitComparison(
        { workspaceId: 'w', scopes: ['read', 'generate'], bootstrap: true },
        { prompt: 'A mug', routeIds, idempotencyKey: randomUUID() },
      );
    const open = 'xai-undisclosed/xai-grok-imagine-image-2.0';
    const closed = 'openai-undisclosed/openai-gpt-image-2';
    for (const pair of [
      [open, closed],
      [closed, open],
    ] as Array<[string, string]>)
      await expect(compare(pair)).rejects.toMatchObject({
        code: 'incompatible_comparison',
        message: expect.stringMatching(
          /^openai-undisclosed\/openai-gpt-image-2: .*2027-02-10.*openai\/gpt-image-2\.6-flare/,
        ),
      });
    await expect(compare([open, open])).rejects.toMatchObject({
      code: 'incompatible_comparison',
      message: 'Choose two different exact text-to-image routes.',
    });
    await run.untouched();
  }, 30_000);

  it('gives the reason when a world model is closed', async () => {
    const routes = routesOf('google/genie-4');
    expect(routes.length).toBeGreaterThan(0);
    const status = routes.map((route) => Object.getOwnPropertyDescriptor(route, 'status')!);
    const providerEnv = { GEMINI_API_KEY: 'test-gemini-secret' };
    const run = await engineWith({
      databaseUrl: 'postgres://pglite/test',
      publicUrl: 'https://opengen.example',
      providerEnv,
      worldSessionAdapters: createDefaultWorldSessionAdapters({ env: providerEnv }),
    });
    try {
      for (const route of routes) {
        Object.defineProperty(route, 'status', { value: 'retired', configurable: true });
        route.retirement = {
          scope: 'model',
          removedOn: '2027-02-10',
          closesAt: '2027-02-09T00:00:00.000Z',
          recommendation: 'Google recommends another model.',
          source: { url: 'https://example.com', checkedAt: '2026-12-27' },
        };
      }
      await expect(
        run.engine.createWorldSession({
          workspaceId: 'w',
          idempotencyKey: 'closed-world',
          input: {
            modelId: 'google/genie-4',
            input: { prompt: 'Misty castle', maxDurationSeconds: 10 },
          },
        }),
      ).rejects.toMatchObject({
        code: 'no_executable_route',
        message: expect.stringMatching(/2027-02-10.*Google recommends another model/),
      });
      await run.untouched();
    } finally {
      for (const [index, route] of routes.entries()) {
        Object.defineProperty(route, 'status', status[index]!);
        delete route.retirement;
      }
    }
  }, 30_000);
});

describe('what the API and the catalog check promise', () => {
  type Schema = { properties: Record<string, Schema>; required?: string[]; enum?: string[] };
  const schemas = () => openApiDocument().components.schemas as unknown as Record<string, Schema>;

  it('describes the lifecycle of a model and the retirement of a route', () => {
    for (const name of ['ModelSummary', 'CatalogModel']) {
      const { lifecycle } = schemas()[name]!.properties;
      expect(Object.keys(lifecycle!.properties).sort(), name).toEqual([
        'closesAt',
        'recommendation',
        'replacements',
        'shutdownOn',
        'source',
        'status',
      ]);
      expect(lifecycle!.properties.status!.enum).toEqual(['deprecated', 'retired']);
      expect(lifecycle!.required!.sort()).toEqual(['recommendation', 'source', 'status']);
      expect(schemas()[name]!.required).not.toContain('lifecycle');
    }
    const { retirement } = schemas().CatalogRoute!.properties;
    expect(retirement!.properties.scope!.enum).toEqual(['route', 'model']);
    expect(retirement!.properties).toHaveProperty('replacements');
    expect(retirement!.required).toContain('scope');
    expect(retirement!.required).not.toContain('replacements');
  });

  it.each([
    ['shutdownOn', '2027-02-30', /shutdown day/],
    ['shutdownOn', '10 February 2027', /shutdown day/],
    ['replacements', ['openai/gpt-image-9'], /openai\/gpt-image-9/],
    ['replacements', [SPEECH], /openai\/gpt-4o-mini-tts/],
  ] as const)('refuses %s %j', (field, value, message) => {
    expect(validateCatalog()).toEqual([]);
    const lifecycle = modelLifecycles[IMAGE]! as unknown as Record<string, unknown>;
    const saved = lifecycle[field];
    try {
      lifecycle[field] = value;
      const errors = validateCatalog();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(IMAGE);
      expect(errors[0]).toMatch(message);
    } finally {
      lifecycle[field] = saved;
    }
  });
});
