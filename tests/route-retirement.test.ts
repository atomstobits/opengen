import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  getModelDetail,
  getSeriesDetail,
  getSeriesForModel,
  planGeneration,
  searchCatalog,
  validateCatalog,
} from '@media-router/catalog';
import { withExpectedCosts } from '@media-router/catalog/expected-costs';
import type { Route } from '@media-router/contracts';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { createEngine, SubmissionRejected, type ProviderAdapter } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { renderSeriesMarkdownShell } from '../apps/web/app/agentic-markdown';
import { buildCatalogModelEntries } from '../apps/web/app/model-groups';
import { buildSeriesPricingSummary } from '../apps/web/app/series-pricing-summary';
import { auditCatalogPricing } from '../packages/catalog/src/maintenance/pricing-audit';
import { privateStorageFixture } from './helpers/private-storage';

// fal's pages, read on 2026-12-27: "This model will be removed on February 8, 2027."
// fal names no time zone, and 8 February starts first at UTC+14.
const FIRST_REMOVAL_MOMENT = new Date('2027-02-07T10:00:00.000Z');
const LAST_OPEN_MOMENT = new Date('2027-02-06T23:59:59.999Z');
const CLOSED = new Date('2027-02-07T00:00:00.000Z');

const PRO = 'tencent/hunyuan-3d-3.1-pro';
const RAPID = 'tencent/hunyuan-3d-3.1-rapid';
const FAL_PRO = 'fal-undisclosed/tencent-hunyuan-3d-3.1-pro';
const FAL_RAPID = 'fal-undisclosed/tencent-hunyuan-3d-3.1-rapid';
const RUNWAY_PRO = 'runway-undisclosed/tencent-hunyuan-3d-3.1-pro';
const REPLICATE_PRO = 'replicate-undisclosed/tencent-hunyuan-3d-3.1-pro';

const at = (moment: Date) => vi.setSystemTime(moment);
const routeOf = (id: string) => catalog.routes.find((route) => route.id === id)!;
const request = (modelId: string, routeId?: string) =>
  parseGenerationRequest({
    modelId,
    operation: 'text-to-3d',
    billing: 'managed',
    ...(routeId ? { routeId } : {}),
    // fal is the cheapest for geometry only: $0.30 against $0.38 on Runway.
    input: { prompt: 'A carved stone lantern', texture: false },
  });
const plan = (modelId: string, routeId?: string) =>
  planGeneration(request(modelId, routeId), {
    executableRouteIds: [FAL_PRO, FAL_RAPID, RUNWAY_PRO, REPLICATE_PRO],
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(LAST_OPEN_MOMENT);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a route that its provider removes on a date', () => {
  it.each([FAL_PRO, FAL_RAPID])('closes %s before fal removes it', (id) => {
    const { retirement } = routeOf(id);
    expect(retirement).toMatchObject({ removedOn: '2027-02-08', closesAt: CLOSED.toISOString() });
    expect(retirement!.source.url).toMatch(
      /^https:\/\/fal\.ai\/models\/fal-ai\/hunyuan-3d\/v3\.1\//,
    );
    expect(CLOSED.getTime()).toBeLessThan(FIRST_REMOVAL_MOMENT.getTime());
    expect(routeOf(id).status).toBe('live-verified');
    at(CLOSED);
    expect(routeOf(id).status).toBe('retired');
  });

  it('leaves every other route open, and the catalog valid', () => {
    const others = () =>
      catalog.routes.filter(({ id }) => id !== FAL_PRO && id !== FAL_RAPID).map((r) => r.status);
    const before = others();
    expect(validateCatalog()).toEqual([]);
    at(CLOSED);
    expect(others()).toEqual(before);
    expect(validateCatalog()).toEqual([]);
  });

  it('moves 3.1 Pro to its next provider by itself', () => {
    expect(plan(PRO)).toMatchObject({ selectedRouteId: FAL_PRO, reservationMicros: 300_000 });
    at(CLOSED);
    expect(plan(PRO)).toMatchObject({ selectedRouteId: RUNWAY_PRO, reservationMicros: 380_000 });
    expect(plan(PRO).candidates.map(({ routeId }) => routeId)).not.toContain(FAL_PRO);
  });

  it('tells a customer who names the route what will happen, and then what happened', () => {
    const notice = plan(PRO, FAL_PRO).candidates[0]!.notices.join(' ');
    expect(notice).toContain('2027-02-08');
    expect(notice).toContain('2027-02-07 00:00 UTC');
    expect(notice).toContain('Runway and Replicate');
    expect(plan(PRO, RUNWAY_PRO).candidates[0]!.notices.join(' ')).not.toContain('2027-02-08');
    at(CLOSED);
    expect(() => plan(PRO, FAL_PRO)).toThrow(/2027-02-08.*Runway and Replicate/);
    expect(() => plan(RAPID, FAL_RAPID)).toThrow(/2027-02-08.*Hunyuan 3D 3\.6/);
    expect(() => plan(RAPID)).toThrow(/2027-02-08.*Hunyuan 3D 3\.6/);
  });

  it('marks 3.1 Rapid as deprecated, because only fal serves it, and not 3.1 Pro', () => {
    expect(catalog.routes.filter(({ modelId }) => modelId === RAPID)).toHaveLength(1);
    expect(getModelDetail(RAPID)!.model.lifecycle).toMatchObject({
      status: 'deprecated',
      shutdownOn: '2027-02-08',
      recommendation: expect.stringContaining('Hunyuan 3D 3.6'),
    });
    expect(getModelDetail(PRO)!.model.lifecycle).toBeUndefined();
  });

  it('offers no closed route for a search on fal', () => {
    const onFal = () => searchCatalog('', { providerId: 'fal', modality: '3d' }).map((m) => m.id);
    expect(onFal()).toEqual(expect.arrayContaining([PRO, RAPID]));
    at(CLOSED);
    expect(onFal()).not.toContain(PRO);
    expect(onFal()).not.toContain(RAPID);
  });

  it('gives the date in the Markdown page', () => {
    const { variantsSection } = renderSeriesMarkdownShell(getSeriesForModel(PRO)!);
    const row = (id: string) =>
      variantsSection.split('\n').find((line) => line.startsWith(`| \`${id}\``))!;
    expect(row(FAL_PRO)).toContain('removed 2027-02-08');
    expect(row(FAL_RAPID)).toContain('removed 2027-02-08');
    expect(row(RUNWAY_PRO)).not.toContain('removed');
  });

  it('leaves a closed route out of the lists on the model pages', () => {
    const series = getSeriesForModel(PRO)!;
    const listed = () => [
      getSeriesDetail(series.id)!.routes.map(({ id }) => id),
      buildCatalogModelEntries(catalog, {})
        .filter(({ model }) => series.modelIds.includes(model.id))
        .flatMap(({ routes }) => routes.map(({ id }) => id)),
    ];
    for (const ids of listed()) expect(ids).toHaveLength(4);
    at(CLOSED);
    for (const ids of listed()) expect(ids.sort()).toEqual([REPLICATE_PRO, RUNWAY_PRO]);
  });

  it('drops the price of a closed route that a page has already shown', () => {
    const providers = () =>
      buildSeriesPricingSummary(getSeriesForModel(PRO)!).rows.map(({ providerId }) => providerId);
    const status = () => withExpectedCosts([routeOf(FAL_PRO)])[0]!.status;
    expect(status()).toBe('live-verified');
    expect(providers()).toContain('fal');
    at(CLOSED);
    expect(status()).toBe('retired');
    expect(providers()).not.toContain('fal');
  });

  it('does not check the price of a closed route', async () => {
    const audited = async () =>
      (await auditCatalogPricing({ providers: ['fal'], fetchImpl: async () => new Response('') }))
        .summary.totalRoutes;
    const before = await audited();
    at(CLOSED);
    expect(await audited()).toBe(before - 2);
  });
});

describe('the API and assistants', () => {
  it('give the date before the route closes and the reason after', async () => {
    const app = await buildApp({ publicUrl: 'https://opengen.example', env: { NODE_ENV: 'test' } });
    const getModel = async (id: string) => {
      const response = await app.inject({
        url: '/mcp/readonly',
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_model', arguments: { id } },
        },
      });
      const { content, structuredContent } = response.json().result;
      const lines = (content[0].text as string).split('\n');
      const index = lines.findIndex((entry) => entry.startsWith(`- \`${FAL_PRO}\``));
      return {
        line: lines[index],
        notice: lines[index + 1],
        routes: structuredContent.routes as Route[],
      };
    };
    const estimate = (routeId: string) =>
      app.inject({ url: '/v1/pricing/estimate', method: 'POST', payload: request(PRO, routeId) });
    try {
      const listed = async () =>
        ((await app.inject('/v1/catalog')).json().routes as Route[]).find(
          ({ id }) => id === FAL_PRO,
        )!;
      expect(await listed()).toMatchObject({
        status: 'live-verified',
        retirement: { removedOn: '2027-02-08' },
      });
      const before = await getModel(PRO);
      expect(before.notice).toMatch(/2027-02-08.*2027-02-07 00:00 UTC.*Runway and Replicate/);
      expect(before.routes.find(({ id }) => id === FAL_PRO)).toMatchObject({
        retirement: { removedOn: '2027-02-08' },
      });
      expect((await estimate(FAL_PRO)).statusCode).toBe(200);

      // The same process, after the moment has passed.
      at(CLOSED);
      expect(await listed()).toMatchObject({ status: 'retired' });
      const after = await getModel(PRO);
      expect(after.line).toContain('retired');
      expect(after.notice).toMatch(/route is closed.*2027-02-08.*since 2027-02-07 00:00 UTC/);
      const refused = await estimate(FAL_PRO);
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error.message).toContain('2027-02-08');
      expect((await estimate(RUNWAY_PRO)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

describe('jobs around the moment a route closes', () => {
  const glb = (() => {
    const json = Buffer.from('{"asset":{"version":"2.0"}} ');
    const bytes = Buffer.alloc(20 + json.length);
    bytes.write('glTF', 0);
    bytes.writeUInt32LE(2, 4);
    bytes.writeUInt32LE(bytes.length, 8);
    bytes.writeUInt32LE(json.length, 12);
    bytes.write('JSON', 16);
    json.copy(bytes, 20);
    return bytes;
  })();

  async function start() {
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
    const fal = { removed: false, done: false };
    const adapter = (id: string) =>
      ({
        id,
        isConfigured: (route: Route) => route.adapter === id,
        submit: async ({ route }: { route: Route }) => {
          sent.push(route.id);
          if (id === 'fal' && fal.removed)
            throw new SubmissionRejected('fal does not know this model.', {
              failureCategory: 'invalid',
              verifiedZeroBill: true,
            });
          return { upstreamId: randomUUID() };
        },
        poll: async () =>
          fal.done
            ? {
                status: 'succeeded',
                billedCostMicros: 300_000,
                outputs: [
                  {
                    url: 'https://fal.example.com/lantern.glb',
                    mediaType: 'model/gltf-binary',
                    fidelity: 'unverified',
                  },
                ],
              }
            : { status: 'processing' },
      }) as unknown as ProviderAdapter;
    const engine = createEngine({
      pool: {
        query,
        connect: async () => ({ query, release: () => undefined }),
        end: async () => undefined,
      } as unknown as Pool,
      vaultKey: '33'.repeat(32),
      storage: privateStorageFixture(),
      adapters: [adapter('fal'), adapter('runway')],
      delivery: { download: async () => glb },
      pollIntervalMs: 0,
    });
    await engine.initialize();
    await engine.ensureWorkspace('w', 10_000_000);
    const submit = (modelId: string, routeId?: string) =>
      engine.submit({
        workspaceId: 'w',
        idempotencyKey: randomUUID(),
        input: request(modelId, routeId),
      });
    const job = async (id: string) =>
      (
        await pg.query<{ status: string; delivery: string; settled: string; route: string }>(
          `SELECT status, delivery_status AS delivery, settled_micros AS settled,
             route_snapshot->>'id' AS route FROM mr_jobs WHERE id=$1`,
          [id],
        )
      ).rows[0]!;
    const count = async () =>
      (await pg.query<{ n: number }>('SELECT count(*)::int AS n FROM mr_jobs')).rows[0]!.n;
    const work = async () => {
      for (let turn = 0; turn < 6; turn += 1) {
        await engine.workOnce();
        // The next look at a job is a little later, so the time has to pass.
        at(new Date(Date.now() + 60_000));
      }
    };
    return { engine, sent, fal, submit, job, count, work, close: () => pg.close() };
  }

  it('finishes, delivers and settles a job that fal took before', async () => {
    at(new Date(CLOSED.getTime() - 3_600_000));
    const run = await start();
    const { id } = await run.submit(PRO);
    await run.work();
    expect(run.sent).toEqual([FAL_PRO]);
    expect(routeOf(FAL_PRO).status).toBe('live-verified');
    at(CLOSED);
    run.fal.done = true;
    await run.work();
    const done = await run.job(id);
    expect(done).toMatchObject({ status: 'succeeded', delivery: 'available', route: FAL_PRO });
    expect(Number(done.settled)).toBe(300_000);
    await run.close();
  }, 30_000);

  it('starts no new job on the closed route, and none by accident', async () => {
    const run = await start();
    at(CLOSED);
    await expect(run.submit(PRO, FAL_PRO)).rejects.toThrow(/2027-02-08.*Runway and Replicate/);
    await expect(run.submit(RAPID, FAL_RAPID)).rejects.toThrow(/2027-02-08.*Hunyuan 3D 3\.6/);
    await expect(run.submit(RAPID)).rejects.toThrow(/2027-02-08.*Hunyuan 3D 3\.6/);
    expect(await run.count()).toBe(0);
    const { id } = await run.submit(PRO);
    await run.work();
    expect((await run.job(id)).route).toBe(RUNWAY_PRO);
    expect(run.sent).toEqual([RUNWAY_PRO]);
    await run.close();
  }, 30_000);

  it('charges nothing for a job that waited until fal had removed the model', async () => {
    const run = await start();
    const { id } = await run.submit(PRO, FAL_PRO);
    at(new Date('2027-02-09T00:00:00Z'));
    run.fal.removed = true;
    await run.work();
    const failed = await run.job(id);
    expect(failed.status).toBe('failed');
    expect(Number(failed.settled)).toBe(0);
    await run.close();
  }, 30_000);
});
