import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  CORE_LEGACY_MIGRATION_NAMES,
  createEngine,
  type Principal,
  type ProviderAdapter,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine';
import { privateOutputFixture, privateStorageFixture } from './helpers/private-storage';

const databaseUrl = process.env.TEST_DATABASE_URL;
const routeIds: [string, string] = [
  'xai-undisclosed/xai-grok-imagine-image-2.0',
  'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-pro',
];
const privatePrompt = 'A small stone sculpture, lit by the morning sun.';
const principal: Principal = {
  workspaceId: 'comparison-owner',
  scopes: ['read', 'generate'],
  bootstrap: true,
};
let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

describe.skipIf(!databaseUrl)('Private comparison admission and recovery', () => {
  async function setup(balance: number) {
    const database = await isolatedEngineDatabase(databaseUrl!, 'comparison');
    const storage = privateStorageFixture();
    const submit = vi.fn(async ({ jobId }) => ({ upstreamId: `provider-${jobId}` }));
    const adapters: ProviderAdapter[] = [
      {
        id: 'xai',
        isConfigured: () => true,
        submit,
        poll: async ({ jobId }) => ({
          status: 'succeeded',
          billedCostMicros: 33_000,
          outputs: [await privateOutputFixture(storage, jobId, 'image/png')],
        }),
      },
      {
        id: 'byteplus',
        isConfigured: () => true,
        submit,
        poll: async () => ({
          status: 'failed',
          failureCategory: 'technical',
          billedCostMicros: 0,
          error: 'Synthetic provider failure.',
        }),
      },
      {
        id: 'fal',
        isConfigured: () => true,
        submit,
        poll: async ({ jobId }) => ({
          status: 'succeeded',
          billedCostMicros: 20_000,
          outputs: [await privateOutputFixture(storage, jobId, 'image/png')],
        }),
      },
    ];
    const options = {
      databaseUrl: database.databaseUrl,
      storage,
      adapters,
      pollIntervalMs: 0,
    };
    const engine = database.bind(createEngine(options));
    const app = await buildApp({
      engine,
      apiToken: 'comparison-fixture-token',
      workspaceId: principal.workspaceId,
    });
    close = async () => {
      await app.close();
      await engine.close();
      await database.close();
    };
    await engine.initialize();
    await engine.ensureWorkspace(principal.workspaceId, balance);
    return { engine, app, submit, database, options };
  }

  it('adds comparisons and idempotency support after the immutable core migration prefix', async () => {
    const { engine } = await setup(100_000);
    const originalComparisonMigrations = (
      await engine.pool.query(
        "SELECT name,checksum FROM mr_migrations WHERE name IN ('026.sql','039.sql') ORDER BY name",
      )
    ).rows;
    await engine.pool.query('DROP TABLE mr_comparison_runs');
    await engine.pool.query("DELETE FROM mr_migrations WHERE name IN ('026.sql','039.sql')");
    const before = (
      await engine.pool.query('SELECT name,checksum FROM mr_migrations ORDER BY name')
    ).rows;
    const corePrefixBefore026: readonly string[] = CORE_LEGACY_MIGRATION_NAMES.filter(
      (name) => name < '026.sql',
    );
    expect(
      before.filter((row) => corePrefixBefore026.includes(row.name)).map((row) => row.name),
    ).toEqual(corePrefixBefore026);
    expect(before.map((row) => row.name)).toEqual([
      ...CORE_LEGACY_MIGRATION_NAMES.filter((name) => !['026.sql', '039.sql'].includes(name)),
      '050.sql',
      '051.sql',
      '052.sql',
      '053.sql',
      '054.sql',
      '055.sql',
      '056.sql',
      '057.sql',
      '058.sql',
      '059.sql',
      '060.sql',
      '061.sql',
    ]);
    const core034Migration = before.find((row) => row.name === '034-core.sql');
    expect(core034Migration).toBeDefined();
    await engine.initialize();
    const after = (await engine.pool.query('SELECT name,checksum FROM mr_migrations ORDER BY name'))
      .rows;
    expect(after.filter((row) => !['026.sql', '039.sql'].includes(row.name))).toEqual(before);
    expect(after.filter((row) => ['026.sql', '039.sql'].includes(row.name))).toEqual(
      originalComparisonMigrations,
    );
    expect(after.find((row) => row.name === '034-core.sql')).toEqual(core034Migration);
    expect(await engine.listComparisons(principal.workspaceId)).toEqual([]);
    expect((await engine.getBalance(principal.workspaceId)).availableMicros).toBe(100_000);
  });

  it('refuses an unaffordable pair atomically, even when the first child alone is affordable', async () => {
    const { engine, submit } = await setup(60_000);
    const idempotencyKey = randomUUID();
    await expect(
      engine.submitComparison(principal, { prompt: privatePrompt, routeIds, idempotencyKey }),
    ).rejects.toMatchObject({
      code: 'insufficient_balance',
      statusCode: 402,
      message: expect.stringContaining('have $0.06.'),
    });
    expect(await engine.getBalance(principal.workspaceId)).toMatchObject({
      availableMicros: 60_000,
      reservedMicros: 0,
    });
    expect(await engine.listJobs(principal.workspaceId)).toEqual([]);
    expect(await engine.ledger(principal.workspaceId)).toHaveLength(1);
    expect(await engine.lookupComparison(principal.workspaceId, idempotencyKey)).toBeNull();
    expect(await engine.listComparisons(principal.workspaceId)).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
  });

  it.skipIf(process.env.TEST_NATIVE_POSTGRES !== '1')(
    'admits reversed route pairs concurrently across workspaces without a supply-lock deadlock',
    async () => {
      const { engine, database, options, submit } = await setup(150_000);
      const other = { ...principal, workspaceId: 'comparison-other-owner' };
      await engine.ensureWorkspace(other.workspaceId, 150_000);
      const replica = database.bind(createEngine({ ...options, poolSize: 1 }));
      try {
        // Widen the native lock overlap. Without union ordering, the opposite
        // first-child pools are both retained before either takes its second.
        await engine.pool.query(`
          CREATE FUNCTION slow_provider_pool_configuration() RETURNS trigger
          LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.1); RETURN NEW; END $$;
          CREATE TRIGGER slow_provider_pool_configuration
          AFTER INSERT OR UPDATE ON mr_execution_pools
          FOR EACH ROW WHEN (NEW.kind='provider')
          EXECUTE FUNCTION slow_provider_pool_configuration();
        `);
        const accepted = await Promise.all([
          engine.submitComparison(principal, {
            prompt: privatePrompt,
            routeIds,
            idempotencyKey: randomUUID(),
          }),
          replica.submitComparison(other, {
            prompt: privatePrompt,
            routeIds: [routeIds[1], routeIds[0]],
            idempotencyKey: randomUUID(),
          }),
        ]);
        expect(accepted.map((value) => value.children.map((child) => child.input.routeId))).toEqual(
          [routeIds, [routeIds[1], routeIds[0]]],
        );
        for (const [index, owner] of [principal, other].entries()) {
          expect(accepted[index]!.jobs).toHaveLength(2);
          expect(accepted[index]!.admittedAt).toBeTruthy();
          expect(await engine.getBalance(owner.workspaceId)).toMatchObject({
            availableMicros: 65_000,
            reservedMicros: 85_000,
          });
          expect(await engine.listJobs(owner.workspaceId)).toHaveLength(2);
        }
        expect(submit).not.toHaveBeenCalled();
      } finally {
        await replica.close();
      }
    },
  );

  it('submits once with idempotency recovery, keeps original child IDs across restart, and settles and delivers each independently', async () => {
    const { app, engine, submit, database, options } = await setup(150_000);
    const idempotencyKey = randomUUID();
    const headers = {
      authorization: 'Bearer comparison-fixture-token',
      'idempotency-key': idempotencyKey,
    };
    const submitRequest = () =>
      app.inject({
        method: 'POST',
        url: '/v1/comparisons',
        headers,
        payload: { prompt: privatePrompt, routeIds },
      });

    const accepted = await submitRequest();
    expect(accepted.statusCode).toBe(202);
    expect(accepted.headers['cache-control']).toBe('no-store');
    const run = accepted.json();
    const ids = run.jobs.map((job: { id: string }) => job.id);
    expect(ids).toHaveLength(2);
    expect(run.estimatedMicros).toBe(85_000);
    expect(run.ceilingMicros).toBe(85_000);

    // Identical replay returns the exact same comparison and child job IDs without double reservation.
    const replay = await submitRequest();
    expect(replay.statusCode).toBe(202);
    expect(replay.json().id).toBe(run.id);
    expect(replay.json().jobs.map((job: { id: string }) => job.id)).toEqual(ids);

    // Changed request under the same idempotency key conflicts.
    const conflict = await app.inject({
      method: 'POST',
      url: '/v1/comparisons',
      headers,
      payload: { prompt: 'A completely different prompt.', routeIds },
    });
    expect(conflict.statusCode).toBe(409);

    // Lookup recovers the admitted run; foreign workspace cannot read it.
    const lookup = await app.inject({
      method: 'GET',
      url: `/v1/comparisons/lookup?idempotencyKey=${encodeURIComponent(idempotencyKey)}`,
      headers: { authorization: 'Bearer comparison-fixture-token' },
    });
    expect(lookup.statusCode).toBe(200);
    expect(lookup.json().id).toBe(run.id);
    expect(await engine.getComparison('other-workspace', run.id)).toBeNull();
    expect(await engine.lookupComparison('other-workspace', idempotencyKey)).toBeNull();

    expect(await engine.getBalance(principal.workspaceId)).toMatchObject({
      availableMicros: 65_000,
      reservedMicros: 85_000,
    });
    expect(submit).not.toHaveBeenCalled();

    const restarted = database.bind(createEngine(options));
    try {
      await workUntilJob(
        restarted,
        principal.workspaceId,
        ids[0],
        (job) => job.status === 'succeeded',
      );
      await workUntilJob(
        restarted,
        principal.workspaceId,
        ids[1],
        (job) => job.status === 'failed',
      );
      await workUntilJob(
        restarted,
        principal.workspaceId,
        ids[0],
        (job) => job.deliveryStatus === 'available',
      );
      const read = await restarted.getComparison(principal.workspaceId, run.id);
      expect(read?.jobs).toMatchObject([
        {
          id: ids[0],
          status: 'succeeded',
          settledMicros: 33_000,
          upstreamId: null,
          deliveryStatus: 'available',
          outputs: [
            { mediaType: 'image/png', url: expect.stringContaining('private-storage.example') },
          ],
        },
        {
          id: ids[1],
          status: 'failed',
          settledMicros: 0,
          upstreamId: null,
          outputs: [],
        },
      ]);
      expect(JSON.stringify(read)).not.toContain('storageKey');
      expect(await restarted.listComparisons(principal.workspaceId)).toMatchObject([
        { id: run.id, routeIds },
      ]);
      expect(submit).toHaveBeenCalledTimes(2);
    } finally {
      await restarted.close();
    }
  });

  it('requires two distinct routes with known pricing and rejects removed quote/approve endpoints', async () => {
    const { app, engine } = await setup(150_000);
    await expect(
      engine.submitComparison(principal, {
        prompt: privatePrompt,
        routeIds: [routeIds[0], routeIds[0]],
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'incompatible_comparison' });
    const unknownPrice = catalog.routes.find(
      (route) => route.modelId === 'openai/gpt-image-2.5-flare',
    )!;
    await expect(
      engine.submitComparison(principal, {
        prompt: privatePrompt,
        routeIds: [routeIds[0], unknownPrice.id],
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'comparison_route_unavailable' });

    const headers = { authorization: 'Bearer comparison-fixture-token' };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/comparisons/quote',
          headers,
          payload: { prompt: privatePrompt, routeIds },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/comparisons/${randomUUID()}/approve`,
          headers,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('canonicalizes legacy RouteAlias routeIds during direct comparison admission and replay', async () => {
    const legacyAlias = 'fal-undisclosed/bytedance/seedream/v5.5/text-to-image';
    const canonicalRoute = 'fal-undisclosed/bytedance-seedream-5.5';
    const { engine } = await setup(200_000);
    const idempotencyKey = randomUUID();

    const admitted = await engine.submitComparison(principal, {
      prompt: privatePrompt,
      routeIds: [routeIds[0], legacyAlias],
      idempotencyKey,
    });
    expect(admitted.children[1].input.routeId).toBe(canonicalRoute);
    expect(admitted.admittedAt).toBeTruthy();
    expect(admitted.jobs).toHaveLength(2);
    expect(admitted.jobs[0]!.routeId).toBe(routeIds[0]);
    expect(admitted.jobs[1]!.routeId).toBe(canonicalRoute);

    // Idempotent replay with either the canonical route or original alias preserves the same comparison without double reservation.
    const replay = await engine.submitComparison(principal, {
      prompt: privatePrompt,
      routeIds: [routeIds[0], canonicalRoute],
      idempotencyKey,
    });
    expect(replay.id).toBe(admitted.id);
    expect(replay.jobs.map((job) => job.id)).toEqual(admitted.jobs.map((job) => job.id));
    expect(await engine.getBalance(principal.workspaceId)).toEqual({
      availableMicros: 200_000 - admitted.ceilingMicros,
      reservedMicros: admitted.ceilingMicros,
      currency: 'USD',
    });
  });
});
