import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { createEngine, SubmissionRejected, type ProviderAdapter } from '@media-router/engine';
import { privateStorageFixture } from './helpers/private-storage.js';
import { keepOpen } from './helpers/keep-open';

keepOpen();

function createSerializedPglitePool(pg: PGlite): Pool {
  let chain = Promise.resolve();
  const runSerialized = async <T>(fn: () => Promise<T>): Promise<T> => {
    const previous = chain;
    let release!: () => void;
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  const execute = async (text: string, values?: unknown[]) => {
    if ((!values || values.length === 0) && text.includes(';')) {
      const results = await pg.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const res = await pg.query(text, values);
    return {
      rows: res.rows,
      rowCount: res.rows.length || res.affectedRows || 0,
    };
  };
  return {
    query: (text: string, values?: unknown[]) => runSerialized(() => execute(text, values)),
    connect: async () => {
      let releaseLock: (() => void) | null = null;
      const previous = chain;
      chain = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      await previous;
      let released = false;
      return {
        query: (text: string, values?: unknown[]) => execute(text, values),
        release: () => {
          if (!released) {
            released = true;
            releaseLock?.();
          }
        },
      };
    },
    end: async () => {},
  } as unknown as Pool;
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

describe('Durable managed route/supply cooldowns & bounded pre-acceptance failover', () => {
  it('cools down the entire managed supply on insufficient_quota across models, preserves BYOK and pinned routes, backs off exponentially, and auto-heals on acceptance', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let replicateBehavior: 'quota' | 'succeed' | 'immediate_succeed' = 'quota';
    const replicateCalls: string[] = [];
    const runwayCalls: string[] = [];

    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async (ctx) => {
        replicateCalls.push(ctx.route.id);
        if (replicateBehavior === 'quota') {
          throw new SubmissionRejected('Insufficient credit.', {
            failureCategory: 'technical',
            providerCode: 'insufficient_quota',
            verifiedZeroBill: true,
          });
        }
        if (replicateBehavior === 'immediate_succeed') {
          return {
            immediateResult: {
              status: 'succeeded',
              billedCostMicros: 47_000,
              outputs: [
                {
                  url: 'https://replicate.example.com/immediate.png',
                  mediaType: 'image/png',
                  fidelity: 'unverified',
                },
              ],
            },
          };
        }
        return { upstreamId: `rep-${replicateCalls.length}` };
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 47_000,
        outputs: [
          {
            url: 'https://replicate.example.com/out.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };
    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async (ctx) => {
        runwayCalls.push(ctx.route.id);
        return { upstreamId: `runway-${runwayCalls.length}` };
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 50_000,
        outputs: [
          {
            url: 'https://runway.example.com/out.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '33'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
      managedCooldown: {
        quotaBaseMs: 60_000,
        quotaMaxMs: 240_000,
        rateLimitBaseMs: 10_000,
        rateLimitMaxMs: 40_000,
      },
    });

    try {
      await engine.initialize();
      const ws = `ws-supply-cd-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 2_000_000);

      const gpt2kInput = {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image' as const,
        input: { prompt: 'Warm studio mug.', resolution: '2K', quality: 'medium' },
      };
      const nano2kInput = {
        modelId: 'google/nano-banana-2.1',
        operation: 'text-to-image' as const,
        input: { prompt: 'Warm studio mug.', resolution: '2K' },
      };

      // Before any rejection, Replicate is cheapest on both openai/gpt-image-2 (47k vs 50k) and google/nano-banana-2.1 (50.4k vs 60k).
      const beforeEstimate = await engine.estimateGeneration(gpt2kInput);
      expect(beforeEstimate.selectedRouteId).toBe('replicate-undisclosed/openai-gpt-image-2');
      expect(beforeEstimate.recommendedMaxCostMicros).toBe(47_000);

      // Job 1 (no maxCostMicros): submits to Replicate (47k), rejects with insufficient_quota -> settles $0 + cools down supply.
      const job1 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-1',
        input: gpt2kInput,
      });
      expect(job1.routeId).toBe('replicate-undisclosed/openai-gpt-image-2');
      expect(job1.reservedMicros).toBe(47_000);
      await engine.workOnce();
      const job1Final = await engine.getJob(ws, job1.id);
      expect(job1Final).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: 0,
      });
      expect(job1Final.structuredError?.alternativeRoute?.routeId).toBe(
        'runway-undisclosed/openai-gpt-image-2',
      );

      // Cooldown row persisted at supply scope for REPLICATE_API_TOKEN.
      const cooldownRows = (
        await pool.query<{
          scope_key: string;
          scope_kind: string;
          provider_code: string;
          consecutive_rejections: number;
          cooldown_until: Date;
        }>(
          'SELECT scope_key, scope_kind, provider_code, consecutive_rejections, cooldown_until FROM mr_managed_route_cooldowns',
        )
      ).rows;
      expect(cooldownRows).toHaveLength(1);
      expect(cooldownRows[0]).toMatchObject({
        scope_key: 'supply:operator:REPLICATE_API_TOKEN',
        scope_kind: 'supply',
        provider_code: 'insufficient_quota',
        consecutive_rejections: 1,
      });
      const firstUntilMs = new Date(cooldownRows[0]!.cooldown_until).getTime();

      // Unauth & auth estimates now select healthy Runway (50k) while preserving honest catalog lowestEstimatedCostMicros (47k).
      const cooledEstimate = await engine.estimateGeneration(gpt2kInput);
      expect(cooledEstimate.selectedRouteId).toBe('runway-undisclosed/openai-gpt-image-2');
      expect(cooledEstimate.lowestEstimatedCostMicros).toBe(47_000);
      expect(cooledEstimate.recommendedMaxCostMicros).toBe(50_000);
      const repCandidate = cooledEstimate.candidates.find(
        (c) => c.routeId === 'replicate-undisclosed/openai-gpt-image-2',
      );
      expect(repCandidate?.notices.some((n) => n.includes('temporarily deprioritized'))).toBe(true);

      // Cross-model supply blast protection: google/nano-banana-2.1 shares REPLICATE_API_TOKEN, so it also routes to Runway!
      const siblingEstimate = await engine.estimateGeneration(nano2kInput);
      expect(siblingEstimate.selectedRouteId).toBe('runway-undisclosed/google-nano-banana-2.1');
      expect(siblingEstimate.recommendedMaxCostMicros).toBe(60_000);

      // BYOK is completely unaffected by OpenGen's managed supply cooldown!
      const byokEstimate = await engine.estimateGeneration({
        ...gpt2kInput,
        billing: 'byok',
      });
      expect(byokEstimate.candidates[0]?.routeId).toBe('replicate-undisclosed/openai-gpt-image-2');
      expect(
        byokEstimate.candidates[0]?.notices.some((n) => n.includes('temporarily deprioritized')),
      ).toBe(false);

      // Subsequent unpinned managed submission routes directly to healthy Runway and succeeds on Attempt 1!
      const job2 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-2',
        input: gpt2kInput,
      });
      expect(job2.routeId).toBe('runway-undisclosed/openai-gpt-image-2');
      expect(job2.reservedMicros).toBe(50_000);
      await engine.workOnce(); // submit Runway
      await engine.workOnce(); // poll succeeded
      await engine.workOnce(); // deliver
      const job2Final = await engine.getJob(ws, job2.id);
      expect(job2Final).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        attemptCount: 1,
        routeId: 'runway-undisclosed/openai-gpt-image-2',
        settledMicros: 50_000,
      });

      // Explicit routeId pin STILL honors Replicate even while cooled down, and a second rejection extends cooldown via exponential backoff!
      const pinnedFail = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-pinned-fail',
        input: {
          ...gpt2kInput,
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
        },
      });
      expect(pinnedFail.routeId).toBe('replicate-undisclosed/openai-gpt-image-2');
      await engine.workOnce();
      const afterSecondReject = (
        await pool.query<{ consecutive_rejections: number; cooldown_until: Date }>(
          "SELECT consecutive_rejections, cooldown_until FROM mr_managed_route_cooldowns WHERE scope_key='supply:operator:REPLICATE_API_TOKEN'",
        )
      ).rows[0]!;
      expect(afterSecondReject.consecutive_rejections).toBe(2);
      expect(new Date(afterSecondReject.cooldown_until).getTime()).toBeGreaterThan(firstUntilMs);

      // Graceful all-cooled-down fallback: restricting providerIds strictly to ['replicate'] still selects Replicate (no false 422).
      const onlyRepEstimate = await engine.estimateGeneration({
        ...gpt2kInput,
        routing: { providerIds: ['replicate'] },
      });
      expect(onlyRepEstimate.selectedRouteId).toBe('replicate-undisclosed/openai-gpt-image-2');

      // When every remaining alternative route is ALSO cooled down, structuredError.alternativeRoute is omitted rather than suggesting a known-rejected route.
      await pool.query(
        `INSERT INTO mr_managed_route_cooldowns(scope_key, scope_kind, provider_code, consecutive_rejections, cooldown_until)
         VALUES('route:runway-undisclosed/openai-gpt-image-2', 'route', 'provider_rate_limited', 1, now() + interval '5 minutes')
         ON CONFLICT(scope_key) DO UPDATE SET cooldown_until = now() + interval '5 minutes'`,
      );
      const allCooledJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-all-cooled-no-hint',
        input: {
          ...gpt2kInput,
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
        },
      });
      await engine.workOnce();
      const allCooledFinal = await engine.getJob(ws, allCooledJob.id);
      expect(allCooledFinal.status).toBe('failed');
      expect(allCooledFinal.structuredError?.alternativeRoute).toBeUndefined();
      await pool.query(
        "DELETE FROM mr_managed_route_cooldowns WHERE scope_key='route:runway-undisclosed/openai-gpt-image-2'",
      );

      // Auto-heal (async acceptance): once Replicate accepts a submission, the supply cooldown clears immediately!
      replicateBehavior = 'succeed';
      const healJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-heal-async',
        input: {
          ...gpt2kInput,
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
        },
      });
      await engine.workOnce(); // accepted -> running -> clears cooldown!
      const remainingAfterHeal = (
        await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')
      ).rows;
      expect(remainingAfterHeal).toHaveLength(0);
      const healedEstimate = await engine.estimateGeneration(gpt2kInput);
      expect(healedEstimate.selectedRouteId).toBe('replicate-undisclosed/openai-gpt-image-2');
      await engine.workOnce();
      await engine.workOnce();
      expect((await engine.getJob(ws, healJob.id)).status).toBe('succeeded');

      // Auto-heal (synchronous immediateResult): also clears cooldown cleanly!
      replicateBehavior = 'quota';
      await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-retrigger',
        input: gpt2kInput,
      });
      await engine.workOnce();
      expect(
        (await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows,
      ).toHaveLength(1);
      replicateBehavior = 'immediate_succeed';
      const syncHeal = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'supply-cd-heal-sync',
        input: {
          ...gpt2kInput,
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
        },
      });
      await engine.workOnce();
      expect((await engine.getJob(ws, syncHeal.id)).status).toBe('succeeded');
      expect(
        (await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows,
      ).toHaveLength(0);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('scopes 429/503 cooldowns to route-only without deprioritizing sibling models, and honors static OPENGEN_DEPRIORITIZED_* overrides', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => {
        throw new SubmissionRejected('Rate limited.', {
          failureCategory: 'technical',
          providerCode: 'provider_rate_limited',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async () => ({ upstreamId: 'runway-1' }),
      poll: async () => ({ status: 'succeeded', billedCostMicros: 50_000 }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '44'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-route-cd-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 1_000_000);

      await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'route-cd-429',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Studio glass.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce();

      const rows = (
        await pool.query<{ scope_key: string; scope_kind: string }>(
          'SELECT scope_key, scope_kind FROM mr_managed_route_cooldowns',
        )
      ).rows;
      expect(rows).toEqual([
        { scope_key: 'route:replicate-undisclosed/openai-gpt-image-2', scope_kind: 'route' },
      ]);

      // openai/gpt-image-2 moves to Runway, while sibling google/nano-banana-2.1 stays on Replicate!
      const gptEstimate = await engine.estimateGeneration({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Studio glass.', resolution: '2K', quality: 'medium' },
      });
      expect(gptEstimate.selectedRouteId).toBe('runway-undisclosed/openai-gpt-image-2');

      const siblingEstimate = await engine.estimateGeneration({
        modelId: 'google/nano-banana-2.1',
        operation: 'text-to-image',
        input: { prompt: 'Studio glass.', resolution: '2K' },
      });
      expect(siblingEstimate.selectedRouteId).toBe('replicate-undisclosed/google-nano-banana-2.1');
    } finally {
      await engine.close();
    }

    // Static operator env override OPENGEN_DEPRIORITIZED_DEPLOYMENTS deprioritizes managed routes immediately without touching BYOK or explicit pins.
    const staticEngine = createEngine({
      pool,
      vaultKey: '44'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      providerEnv: { OPENGEN_DEPRIORITIZED_DEPLOYMENTS: 'replicate-undisclosed' },
      managedCooldown: { enabled: false },
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });
    try {
      const est = await staticEngine.estimateGeneration({
        modelId: 'google/nano-banana-2.1',
        operation: 'text-to-image',
        input: { prompt: 'Static override.', resolution: '2K' },
      });
      expect(est.selectedRouteId).toBe('runway-undisclosed/google-nano-banana-2.1');

      const pinnedEst = await staticEngine.estimateGeneration({
        modelId: 'google/nano-banana-2.1',
        operation: 'text-to-image',
        routeId: 'replicate-undisclosed/google-nano-banana-2.1',
        input: { prompt: 'Static pin.', resolution: '2K' },
      });
      expect(pinnedEst.selectedRouteId).toBe('replicate-undisclosed/google-nano-banana-2.1');

      const byokEst = await staticEngine.estimateGeneration({
        modelId: 'google/nano-banana-2.1',
        operation: 'text-to-image',
        billing: 'byok',
        routing: { providerIds: ['replicate', 'runway'] },
        input: { prompt: 'Static BYOK.', resolution: '2K' },
      });
      expect(byokEst.candidates[0]?.routeId).toBe('replicate-undisclosed/google-nano-banana-2.1');
      expect(
        byokEst.candidates[0]?.notices.some((n) => n.includes('temporarily deprioritized')),
      ).toBe(false);
    } finally {
      await staticEngine.close();
      await pg.close();
    }
  }, 30_000);

  it('rescues cold-hit Replicate quota/503 rejection on Runway when caller authorizes bounded maxCostMicros headroom, enforces tight-balance/key-cap/jump guards, and preserves exact ledger parity', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let replicateOutcome: 'quota' | 'overloaded' | 'succeed' = 'quota';
    const attempts: string[] = [];

    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async (ctx) => {
        attempts.push(ctx.route.id);
        if (replicateOutcome === 'succeed') {
          return { upstreamId: `rep-ok-${attempts.length}` };
        }
        throw new SubmissionRejected('Replicate unavailable.', {
          failureCategory: 'technical',
          providerCode: replicateOutcome === 'quota' ? 'insufficient_quota' : 'provider_overloaded',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 47_000,
        outputs: [
          {
            url: 'https://replicate.example.com/ok.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };
    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async (ctx) => {
        attempts.push(ctx.route.id);
        return { upstreamId: `runway-ok-${attempts.length}` };
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 50_000,
        outputs: [
          {
            url: 'https://runway.example.com/ok.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '55'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-headroom-${randomUUID().slice(0, 8)}`;
      const openingMicros = 1_000_000;
      await engine.ensureWorkspace(ws, openingMicros);

      // 1. Caller explicitly authorizes maxCostMicros: 60_000 on 2K medium (Replicate 47k, Runway 50k = +6.4% / +$0.003).
      // Cold-hit Replicate insufficient_quota auto-fails over to Runway on Attempt 2 AND records Replicate supply cooldown!
      replicateOutcome = 'quota';
      attempts.length = 0;
      const rescuedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'headroom-rescue-quota',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 60_000,
          input: { prompt: 'Ceramic bowl.', resolution: '2K', quality: 'medium' },
        },
      });
      expect(rescuedJob.routeId).toBe('replicate-undisclosed/openai-gpt-image-2');
      expect(rescuedJob.reservedMicros).toBe(50_000);

      await engine.workOnce(); // Attempt 1 rejects -> cools down Replicate + queues Runway
      expect((await engine.getJob(ws, rescuedJob.id)).status).toBe('queued');
      expect(
        (await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows,
      ).toHaveLength(1);

      await engine.workOnce(); // Attempt 2 submits Runway
      await engine.workOnce(); // polls succeeded + settles 50,000
      await engine.workOnce(); // delivers output
      const rescuedFinal = await engine.getJob(ws, rescuedJob.id);
      expect(rescuedFinal).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        attemptCount: 2,
        routeId: 'runway-undisclosed/openai-gpt-image-2',
        reservedMicros: 50_000,
        settledMicros: 50_000,
      });
      expect(attempts).toEqual([
        'replicate-undisclosed/openai-gpt-image-2',
        'runway-undisclosed/openai-gpt-image-2',
      ]);
      // Verify single immutable reserve row + exact workspace balance parity.
      const ledgerKinds = (
        await pool.query<{ kind: string; amount_micros: string }>(
          'SELECT kind, amount_micros::text FROM mr_ledger WHERE job_id=$1 ORDER BY kind',
          [rescuedJob.id],
        )
      ).rows;
      expect(ledgerKinds).toEqual([
        { kind: 'release', amount_micros: '0' },
        { kind: 'reserve', amount_micros: '50000' },
        { kind: 'settle', amount_micros: '50000' },
      ]);
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: openingMicros - 50_000,
        reservedMicros: 0,
      });

      // 2. Same headroom also rescues provider_overloaded (503) pre-acceptance!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      replicateOutcome = 'overloaded';
      attempts.length = 0;
      const overloadJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'headroom-rescue-503',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 60_000,
          input: { prompt: 'Glass prism.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce();
      await engine.workOnce();
      await engine.workOnce();
      await engine.workOnce();
      expect(await engine.getJob(ws, overloadJob.id)).toMatchObject({
        status: 'succeeded',
        attemptCount: 2,
        routeId: 'runway-undisclosed/openai-gpt-image-2',
        settledMicros: 50_000,
      });

      // 3. When Attempt 1 (Replicate) succeeds, settles at 47,000 and immediately releases the $0.003 headroom!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      replicateOutcome = 'succeed';
      const balBeforeRepOk = await engine.getBalance(ws);
      const repOkJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'headroom-primary-succeeds',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 60_000,
          input: { prompt: 'Sunlit oak table.', resolution: '2K', quality: 'medium' },
        },
      });
      expect(repOkJob.reservedMicros).toBe(50_000);
      await engine.workOnce();
      await engine.workOnce();
      await engine.workOnce();
      expect(await engine.getJob(ws, repOkJob.id)).toMatchObject({
        status: 'succeeded',
        attemptCount: 1,
        routeId: 'replicate-undisclosed/openai-gpt-image-2',
        settledMicros: 47_000,
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: balBeforeRepOk.availableMicros - 47_000,
        reservedMicros: 0,
      });

      // 4. Large price jump guard: 2K high (Replicate 128k -> Runway 200k = +56% / +$0.072) MUST NOT silently attach 200k backup on omitted routing.fallback even when maxCostMicros: 250_000!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      replicateOutcome = 'quota';
      const bigJumpJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'headroom-big-jump-guard',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 250_000,
          input: { prompt: 'High-res editorial.', resolution: '2K', quality: 'high' },
        },
      });
      expect(bigJumpJob.reservedMicros).toBe(128_000);
      await engine.workOnce();
      const bigJumpFinal = await engine.getJob(ws, bigJumpJob.id);
      expect(bigJumpFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: 0,
      });
      expect(bigJumpFinal.structuredError?.alternativeRoute?.routeId).toBe(
        'runway-undisclosed/openai-gpt-image-2',
      );

      // 5. Tight workspace balance guard (48,000 covers 47k primary, not 50k backup): admits primary cleanly at 47k instead of throwing 402!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      const tightWs = `ws-tight-bal-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(tightWs, 48_000);
      replicateOutcome = 'succeed';
      const tightBalJob = await engine.submit({
        workspaceId: tightWs,
        idempotencyKey: 'headroom-tight-balance',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 60_000,
          input: { prompt: 'Exact budget.', resolution: '2K', quality: 'medium' },
        },
      });
      expect(tightBalJob.reservedMicros).toBe(47_000);

      // 6. Tight API key monthly cap guard (48,000 covers 47k primary, not 50k backup): admits primary cleanly at 47k instead of throwing 402!
      const cappedWs = `ws-tight-cap-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(cappedWs, 500_000);
      const createdKey = await engine.accounts.createKey(cappedWs, {
        name: 'tight-cap-key',
        scopes: ['read', 'generate'],
      });
      await pool.query('UPDATE mr_api_keys SET monthly_cap_micros = 48000 WHERE id = $1', [
        createdKey.id,
      ]);
      const keyPrincipal = await engine.accounts.authenticate(createdKey.token);
      expect(keyPrincipal).not.toBeNull();
      const tightCapJob = await engine.submit({
        workspaceId: cappedWs,
        idempotencyKey: 'headroom-tight-key-cap',
        principal: keyPrincipal!,
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 60_000,
          input: { prompt: 'Key cap fit.', resolution: '2K', quality: 'medium' },
        },
      });
      expect(tightCapJob.reservedMicros).toBe(47_000);

      // 7. Cancelling Attempt 2 while queued after headroom failover settles $0 and releases the full $0.050 hold.
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      replicateOutcome = 'quota';
      const balBeforeCancel = await engine.getBalance(ws);
      const cancelJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'headroom-cancel-queued-attempt2',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          maxCostMicros: 60_000,
          input: { prompt: 'Cancel queued backup.', resolution: '2K', quality: 'medium' },
        },
      });
      expect(cancelJob.reservedMicros).toBe(50_000);
      await engine.workOnce(); // Attempt 1 rejects verifiedZeroBill -> Attempt 2 queued on Runway
      expect((await engine.getJob(ws, cancelJob.id)).status).toBe('queued');
      const cancelled = await engine.cancel(ws, cancelJob.id);
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        settledMicros: 0,
      });
      expect(await engine.getBalance(ws)).toEqual(balBeforeCancel);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('cools down the entire managed supply and auto-fails over on pre-acceptance authentication_error while keeping BYOK and explicit route pins isolated', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    let googleBehavior:
      | 'auth_error'
      | 'immediate_auth_error'
      | 'immediate_unverified_auth_error'
      | 'post_accept_poll_auth_error'
      | 'succeed' = 'auth_error';
    const attempts: string[] = [];
    const byokFetchUrls: string[] = [];

    const byokFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      byokFetchUrls.push(url);
      return new Response(
        JSON.stringify({
          error: {
            code: 403,
            message: 'API key not valid. Please pass a valid API key.',
            status: 'PERMISSION_DENIED',
          },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const googleAdapter: ProviderAdapter = {
      id: 'google',
      isConfigured: (route) => route.adapter === 'google',
      submit: async (ctx) => {
        attempts.push(`google:${ctx.route.id}`);
        if (googleBehavior === 'auth_error') {
          throw new SubmissionRejected('The provider rejected authentication for this route.', {
            failureCategory: 'technical',
            providerCode: 'authentication_error',
            verifiedZeroBill: true,
          });
        }
        if (googleBehavior === 'immediate_auth_error') {
          return {
            immediateResult: {
              status: 'failed',
              failureCategory: 'technical',
              verifiedZeroBill: true,
              billedCostMicros: 0,
              error: 'Invalid API key.',
              structuredError: {
                code: 'provider_failed',
                category: 'technical',
                message: 'The provider rejected authentication for this route connection.',
                retryable: false,
                recovery: 'operator',
                providerCode: 'invalid_api_key',
              },
            },
          };
        }
        if (googleBehavior === 'immediate_unverified_auth_error') {
          return {
            immediateResult: {
              status: 'failed',
              failureCategory: 'technical',
              verifiedZeroBill: false,
              billedCostMicros: 50_400,
              error: 'Ambiguous auth rejection after billing.',
              structuredError: {
                code: 'provider_failed',
                category: 'technical',
                message: 'The provider rejected authentication for this route connection.',
                retryable: false,
                recovery: 'operator',
                providerCode: 'authentication_error',
              },
            },
          };
        }
        return { upstreamId: `google-ok-${attempts.length}` };
      },
      poll: async () => {
        if (googleBehavior === 'post_accept_poll_auth_error') {
          return {
            status: 'failed',
            failureCategory: 'technical',
            verifiedZeroBill: false,
            billedCostMicros: 0,
            error: 'Upstream poll reported authentication error after acceptance.',
            structuredError: {
              code: 'provider_failed',
              category: 'technical',
              message: 'The provider rejected authentication for this route connection.',
              retryable: false,
              recovery: 'operator',
              providerCode: 'authentication_error',
            },
          };
        }
        return {
          status: 'succeeded',
          billedCostMicros: 50_400,
          outputs: [
            {
              url: 'https://google.example.com/ok.png',
              mediaType: 'image/png',
              fidelity: 'unverified',
            },
          ],
        };
      },
    };

    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async (ctx) => {
        attempts.push(`replicate:${ctx.route.id}`);
        return { upstreamId: `rep-ok-${attempts.length}` };
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 50_400,
        outputs: [
          {
            url: 'https://replicate.example.com/ok.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };

    const falAdapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: (route) => route.adapter === 'fal',
      submit: async (ctx) => {
        attempts.push(`fal:${ctx.route.id}`);
        return { upstreamId: `fal-ok-${attempts.length}` };
      },
      poll: async (ctx) => ({
        status: 'succeeded',
        billedCostMicros: ctx.route.modelId === 'google/nano-banana-3' ? 66_072 : 300_000,
        outputs: [
          {
            url: 'https://fal.example.com/ok.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '66'.repeat(32),
      storage,
      adapters: [googleAdapter, replicateAdapter, falAdapter],
      providerFetch: byokFetch,
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
      managedCooldown: {
        quotaBaseMs: 60_000,
        quotaMaxMs: 240_000,
        rateLimitBaseMs: 10_000,
        rateLimitMaxMs: 40_000,
      },
    });

    try {
      await engine.initialize();
      const ws = `ws-auth-cd-${randomUUID().slice(0, 8)}`;
      const openingMicros = 2_000_000;
      await engine.ensureWorkspace(ws, openingMicros);

      const nano3Input = {
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image' as const,
        input: { prompt: 'Ceramic vase in morning light.', resolution: '2K' },
      };
      const nanoPro4kInput = {
        modelId: 'google/nano-banana-pro',
        operation: 'text-to-image' as const,
        routing: { providerIds: ['google', 'fal'] },
        input: { prompt: 'Architectural courtyard.', resolution: '4K' },
      };

      // Baseline before any cooldown: Google is cheapest on google/nano-banana-pro 4K (258k vs fal 300k).
      const beforeProEstimate = await engine.estimateGeneration(nanoPro4kInput);
      expect(beforeProEstimate.selectedRouteId).toBe('google-undisclosed/google-nano-banana-pro');

      // 1. Pinned managed route honors explicit routeId pin, fails with alternativeRoute hint,
      //    AND cools down the shared managed supply (supply:operator:GEMINI_API_KEY).
      const pinnedFail = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-pinned-fail',
        input: {
          ...nano3Input,
          routeId: 'google-undisclosed/google-nano-banana-3',
        },
      });
      await engine.workOnce();
      const pinnedFinal = await engine.getJob(ws, pinnedFail.id);
      expect(pinnedFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: 0,
      });
      expect(pinnedFinal.structuredError?.providerCode).toBe('authentication_error');
      expect(pinnedFinal.structuredError?.alternativeRoute?.routeId).toBe(
        'replicate-undisclosed/google-nano-banana-3',
      );

      const cooldownRows = (
        await pool.query<{
          scope_key: string;
          scope_kind: string;
          provider_code: string;
          consecutive_rejections: number;
        }>(
          'SELECT scope_key, scope_kind, provider_code, consecutive_rejections FROM mr_managed_route_cooldowns',
        )
      ).rows;
      expect(cooldownRows).toEqual([
        {
          scope_key: 'supply:operator:GEMINI_API_KEY',
          scope_kind: 'supply',
          provider_code: 'authentication_error',
          consecutive_rejections: 1,
        },
      ]);

      // 2. Supply-scope blast protection: sibling google/nano-banana-pro 4K shares GEMINI_API_KEY
      //    and automatically routes around cooled-down Google to healthy fal!
      const siblingEstimate = await engine.estimateGeneration(nanoPro4kInput);
      expect(siblingEstimate.selectedRouteId).toBe('fal-undisclosed/google-nano-banana-pro');
      const cooledGoogleCandidate = siblingEstimate.candidates.find(
        (c) => c.routeId === 'google-undisclosed/google-nano-banana-pro',
      );
      expect(
        cooledGoogleCandidate?.notices.some((n) => n.includes('authentication rejections')),
      ).toBe(true);

      // 3. Cold-hit unpinned managed submission auto-fails over on pre-acceptance authentication_error
      //    from Google (primary hold 111,981) to healthy fal within caller-authorized bounded headroom
      //    (maxCostMicros: 150,000) and succeeds on Attempt 2!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      attempts.length = 0;
      const coldAuthJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-cold-auto-failover',
        input: {
          ...nano3Input,
          maxCostMicros: 150_000,
          routing: { providerIds: ['google', 'fal'] },
        },
      });
      expect(coldAuthJob.routeId).toBe('google-undisclosed/google-nano-banana-3');
      await engine.workOnce(); // Attempt 1 (Google) rejects authentication_error -> cools down GEMINI_API_KEY + queues fal
      expect((await engine.getJob(ws, coldAuthJob.id)).status).toBe('queued');
      await engine.workOnce(); // Attempt 2 submits fal
      await engine.workOnce(); // Attempt 2 polls succeeded
      await engine.workOnce(); // delivers output
      const coldAuthFinal = await engine.getJob(ws, coldAuthJob.id);
      expect(coldAuthFinal).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        attemptCount: 2,
        routeId: 'fal-undisclosed/google-nano-banana-3',
        settledMicros: 66_072,
      });
      expect(attempts).toEqual([
        'google:google-undisclosed/google-nano-banana-3',
        'fal:fal-undisclosed/google-nano-banana-3',
      ]);

      // 4. Synchronous immediateResult with invalid_api_key + verifiedZeroBill also cools down supply & fails over!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      googleBehavior = 'immediate_auth_error';
      attempts.length = 0;
      const immediateAuthJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-immediate-failover',
        input: {
          ...nano3Input,
          maxCostMicros: 150_000,
          routing: { providerIds: ['google', 'fal'] },
        },
      });
      expect(immediateAuthJob.routeId).toBe('google-undisclosed/google-nano-banana-3');
      await engine.workOnce();
      await engine.workOnce();
      await engine.workOnce();
      await engine.workOnce();
      expect(await engine.getJob(ws, immediateAuthJob.id)).toMatchObject({
        status: 'succeeded',
        attemptCount: 2,
        routeId: 'fal-undisclosed/google-nano-banana-3',
      });
      const immediateCd = (
        await pool.query<{ scope_key: string; provider_code: string }>(
          'SELECT scope_key, provider_code FROM mr_managed_route_cooldowns',
        )
      ).rows;
      expect(immediateCd).toEqual([
        { scope_key: 'supply:operator:GEMINI_API_KEY', provider_code: 'invalid_api_key' },
      ]);

      // 5. BYOK isolation: a BYOK authentication_error NEVER records a managed cooldown and NEVER implicitly fails over!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      await engine.accounts.putConnection(ws, 'google-undisclosed', {
        apiKey: 'byok-bad-google-key',
      });
      await engine.accounts.putConnection(ws, 'fal-undisclosed', {
        apiKey: 'byok-valid-fal-key',
      });
      byokFetchUrls.length = 0;
      const byokJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-byok-isolated',
        input: {
          ...nano3Input,
          billing: 'byok',
          routing: { providerIds: ['google', 'fal'] },
        },
      });
      expect(byokJob.routeId).toBe('google-undisclosed/google-nano-banana-3');
      await engine.workOnce();
      const byokFinal = await engine.getJob(ws, byokJob.id);
      expect(byokFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        routeId: 'google-undisclosed/google-nano-banana-3',
      });
      expect(byokFinal.structuredError?.providerCode).toBe('authentication_error');
      expect(byokFetchUrls).toHaveLength(1);
      expect(byokFetchUrls[0]).toContain('generativelanguage.googleapis.com');
      expect((await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows).toEqual(
        [],
      );

      // 6. Post-acceptance poll auth failures & unverified non-zero-bill immediate auth failures MUST NOT cool down supply or fail over!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      googleBehavior = 'post_accept_poll_auth_error';
      attempts.length = 0;
      const postAcceptAuthJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-post-accept-no-cooldown',
        input: {
          ...nano3Input,
          maxCostMicros: 150_000,
          routing: { providerIds: ['google', 'fal'] },
        },
      });
      await engine.workOnce(); // accepted with upstreamId -> running
      await engine.workOnce(); // poll reports authentication_error -> terminal failed, no cooldown
      const postAcceptFinal = await engine.getJob(ws, postAcceptAuthJob.id);
      expect(postAcceptFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        routeId: 'google-undisclosed/google-nano-banana-3',
      });
      expect(attempts).toEqual(['google:google-undisclosed/google-nano-banana-3']);
      expect((await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows).toEqual(
        [],
      );
      expect((await engine.estimateGeneration(nanoPro4kInput)).selectedRouteId).toBe(
        'google-undisclosed/google-nano-banana-pro',
      );

      googleBehavior = 'immediate_unverified_auth_error';
      attempts.length = 0;
      const unverifiedImmediateAuthJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-unverified-immediate-no-cooldown',
        input: {
          ...nano3Input,
          maxCostMicros: 150_000,
          routing: { providerIds: ['google', 'fal'] },
        },
      });
      await engine.workOnce();
      const unverifiedFinal = await engine.getJob(ws, unverifiedImmediateAuthJob.id);
      expect(unverifiedFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        routeId: 'google-undisclosed/google-nano-banana-3',
        settledMicros: 50_400,
      });
      expect(attempts).toEqual(['google:google-undisclosed/google-nano-banana-3']);
      expect((await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows).toEqual(
        [],
      );

      // 7. Auto-heal: once Google accepts a managed submission, supply:operator:GEMINI_API_KEY clears immediately!
      await pool.query(
        `INSERT INTO mr_managed_route_cooldowns(scope_key, scope_kind, provider_code, consecutive_rejections, cooldown_until)
         VALUES('supply:operator:GEMINI_API_KEY', 'supply', 'authentication_error', 1, now() + interval '15 minutes')`,
      );
      googleBehavior = 'succeed';
      const healJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'auth-cd-heal',
        input: {
          ...nano3Input,
          routeId: 'google-undisclosed/google-nano-banana-3',
        },
      });
      await engine.workOnce(); // accepted -> clears cooldown
      expect((await pool.query('SELECT scope_key FROM mr_managed_route_cooldowns')).rows).toEqual(
        [],
      );
      expect((await engine.estimateGeneration(nanoPro4kInput)).selectedRouteId).toBe(
        'google-undisclosed/google-nano-banana-pro',
      );
      await engine.workOnce();
      await engine.workOnce();
      expect((await engine.getJob(ws, healJob.id)).status).toBe('succeeded');
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});
