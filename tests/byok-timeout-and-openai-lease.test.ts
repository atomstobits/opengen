import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, GenerateInput, GenerationPlan } from '@media-router/contracts';
import {
  createEngine,
  jobError,
  openAIImageMaxBytes,
  openAIImageTimeoutMs,
  SubmissionLeaseLost,
  SubmissionUnknown,
  withSubmissionLeaseHeartbeat,
  type ProviderAdapter,
} from '@media-router/engine';
import { privateOutputFixture, privateStorageFixture } from './helpers/private-storage';
import { workUntilJob } from './helpers/isolated-engine';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

const source = { url: 'https://example.com/provider-docs', checkedAt: '2026-12-24' };

async function createPGlitePool(): Promise<{ pg: PGlite; pool: Pool }> {
  const pg = new PGlite();
  let chain = Promise.resolve();
  const runSerialized = async <T>(fn: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const previous = chain;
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
  const pool = {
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
  return { pg, pool };
}

function makeFixture(routeId = 'openai-undisclosed/openai-gpt-image-2') {
  const deploymentId = 'openai-undisclosed';
  const modelId = 'openai/gpt-image-2';
  const catalog: Catalog = {
    providers: [{ id: 'openai', name: 'OpenAI', website: source.url }],
    deployments: [
      {
        id: deploymentId,
        providerId: 'openai',
        name: 'OpenAI Global',
        endpointRegion: 'undisclosed',
        scope: 'global',
        processingRegions: null,
        storageRegions: null,
        endpointTemplate: null,
        credentialEnv: 'OPENAI_API_KEY',
        source,
      },
    ],
    models: [
      {
        id: modelId,
        name: 'GPT Image 2',
        creator: 'OpenAI',
        authorProviderIds: ['openai'],
        familyId: 'gpt-image',
        modality: 'image',
        aliases: [],
        openness: 'closed',
        license: 'Proprietary',
        source,
        description: 'Fixture model.',
      },
    ],
    routes: [
      {
        id: routeId,
        modelId,
        deploymentId,
        upstreamModelId: 'gpt-image-2',
        operations: ['text-to-image', 'image-edit'],
        resolutions: ['1K', '2K'],
        aspectRatios: ['1:1', '16:9'],
        fidelity: 'exact',
        adapter: 'openai',
        status: 'documented',
        rates: [{ resolution: '1K', unit: 'image', usdMicros: 40_000 }],
        pricingSource: source,
        source,
      },
    ],
  };
  const planGeneration = (
    req: GenerateInput,
    options: { executableRouteIds: string[] },
  ): GenerationPlan => ({
    modelId: req.modelId,
    operation: req.operation,
    selectedRouteId: options.executableRouteIds.includes(routeId) ? routeId : null,
    estimateOnly: true,
    notices: [],
    candidates: [
      {
        routeId,
        deploymentId,
        providerId: 'openai',
        endpointRegion: 'undisclosed',
        scope: 'global',
        estimatedCostMicros: req.billing === 'byok' ? 0 : 40_000,
        currency: 'USD',
        executable: options.executableRouteIds.includes(routeId),
        reason: options.executableRouteIds.includes(routeId) ? null : 'Not configured.',
        source,
        notices: [],
      },
    ],
  });
  return { catalog, planGeneration, routeId, deploymentId, modelId };
}

describe('OpenAI synchronous image timeout, response ceiling, and submission lease heartbeat', () => {
  it('scales OpenAI image timeout and response byte ceiling by operation, quality, resolution, and count', () => {
    const baseInput: GenerateInput = {
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      input: { prompt: 'Studio ceramic vase', resolution: '1K', quality: 'medium', count: 1 },
    };
    expect(openAIImageTimeoutMs(baseInput)).toBe(180_000);
    expect(openAIImageMaxBytes(baseInput)).toBe(32_000_000);

    const highSingle: GenerateInput = {
      ...baseInput,
      input: { ...baseInput.input, quality: 'high', count: 1 },
    };
    expect(openAIImageTimeoutMs(highSingle)).toBe(240_000);
    expect(openAIImageMaxBytes(highSingle)).toBe(32_000_000);

    const editBatch3: GenerateInput = {
      modelId: 'openai/gpt-image-2',
      operation: 'image-edit',
      input: {
        prompt: 'Blend six product refs into studio hero shots',
        resolution: '1K',
        quality: 'high',
        count: 3,
      },
    };
    expect(openAIImageTimeoutMs(editBatch3)).toBe(330_000);
    expect(openAIImageMaxBytes(editBatch3)).toBe(60_000_000);

    const fourKSingle: GenerateInput = {
      modelId: 'openai/gpt-image-2.6-sunburst',
      operation: 'text-to-image',
      input: { prompt: '4K landscape', resolution: '4K', aspectRatio: '16:9', count: 1 },
    };
    expect(openAIImageTimeoutMs(fourKSingle)).toBe(240_000);
    expect(openAIImageMaxBytes(fourKSingle)).toBe(48_000_000);

    const maxBatch: GenerateInput = {
      modelId: 'openai/gpt-image-2.6-sunburst',
      operation: 'image-edit',
      input: { prompt: 'Max batch', resolution: '4K', quality: 'max', count: 10 },
    };
    expect(openAIImageTimeoutMs(maxBatch)).toBe(600_000);
    expect(openAIImageMaxBytes(maxBatch)).toBe(128_000_000);

    const customHighRes: GenerateInput = {
      modelId: 'openai/gpt-image-2.6-sunburst',
      operation: 'text-to-image',
      input: { prompt: 'Custom 2K', size: { width: 2048, height: 2048 }, count: 2 },
    };
    expect(openAIImageTimeoutMs(customHighRes)).toBe(285_000);
    expect(openAIImageMaxBytes(customHighRes)).toBe(40_000_000);
  });

  it('renews submission lease periodically without overlap and stops cleanly on completion or SubmissionLeaseLost', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;
    let calls = 0;
    const renew = vi.fn(async () => {
      activeCalls += 1;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      activeCalls -= 1;
    });

    const result = await withSubmissionLeaseHeartbeat(
      renew,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 90));
        return 'ok';
      },
      { intervalMs: 15 },
    );
    expect(result).toBe('ok');
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(maxConcurrent).toBe(1);
    const afterCompletion = calls;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toBe(afterCompletion);

    let lostCalls = 0;
    const lostRenew = vi.fn(async () => {
      lostCalls += 1;
      throw new SubmissionLeaseLost();
    });
    const completedDespiteLeaseLoss = await withSubmissionLeaseHeartbeat(
      lostRenew,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 70));
        return 'still-finished';
      },
      { intervalMs: 15 },
    );
    expect(completedDespiteLeaseLoss).toBe('still-finished');
    expect(lostCalls).toBe(1);

    let flakyCalls = 0;
    const flakyRenew = vi.fn(async () => {
      flakyCalls += 1;
      if (flakyCalls === 1) throw new Error('transient DB timeout');
    });
    await withSubmissionLeaseHeartbeat(
      flakyRenew,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 70));
      },
      { intervalMs: 15 },
    );
    expect(flakyCalls).toBeGreaterThanOrEqual(2);
  });
});

describe('Bounded BYOK unconfirmed submission handling and live lease heartbeat integration', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it('renews submitting lease during slow synchronous OpenAI submit so concurrent worker recovery does not mark it submission-unknown', async () => {
    const { pg, pool } = await createPGlitePool();
    cleanups.push(() => pg.close());
    const storage = privateStorageFixture();
    const { catalog, planGeneration } = makeFixture();
    let releaseOpenAi!: () => void;
    const openAiStarted = new Promise<void>((resolve) => {
      // resolved inside fetch
      releaseOpenAi = resolve;
    });
    let resolveFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      resolveFetch = resolve;
    });

    const slowFetch: typeof fetch = (async () => {
      releaseOpenAi();
      await fetchGate;
      return new Response(
        JSON.stringify({
          data: [{ b64_json: PNG_1X1.toString('base64') }],
          usage: {
            input_tokens: 100,
            output_tokens: 1000,
            total_tokens: 1100,
            input_tokens_details: { text_tokens: 100, image_tokens: 0 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const engine = createEngine({
      databaseUrl: 'postgresql://fixture',
      pool,
      vaultKey: 'ab'.repeat(32),
      storage,
      providerFetch: slowFetch,
      catalog,
      planGeneration,
      pollIntervalMs: 0,
      leaseMs: 240,
      providerEnv: { OPENAI_API_KEY: 'sk-fixture-test' },
    });
    await engine.initialize();

    const ws = `ws-lease-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 1_000_000);
    const created = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `lease-slow-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Slow high-quality render', resolution: '1K', quality: 'high', count: 1 },
      },
    });

    const workerPromise = engine.workOnce();
    await openAiStarted;
    const initialLease = (
      await pool.query<{ lease_until: Date }>('SELECT lease_until FROM mr_jobs WHERE id=$1', [
        created.id,
      ])
    ).rows[0]!.lease_until;

    // Wait longer than leaseMs (240ms); heartbeat (every 60ms) must keep the lease renewed.
    await new Promise((resolve) => setTimeout(resolve, 360));
    // Run a concurrent worker pass that invokes recoverAbandonedSubmission().
    await engine.workOnce();

    const midRow = (
      await pool.query<{ status: string; lease_until: Date | null }>(
        'SELECT status, lease_until FROM mr_jobs WHERE id=$1',
        [created.id],
      )
    ).rows[0]!;
    expect(midRow.status).toBe('submitting');
    expect(midRow.lease_until).not.toBeNull();
    expect(midRow.lease_until!.getTime()).toBeGreaterThan(initialLease.getTime());

    resolveFetch();
    expect(await workerPromise).toBe(true);

    const done = await workUntilJob(
      engine,
      ws,
      created.id,
      (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
    );
    expect(done.status).toBe('succeeded');
    expect(done.deliveryStatus).toBe('available');
    expect(done.outputs).toHaveLength(1);
  });

  it('terminates $0-hold BYOK SubmissionUnknown cleanly without retry, preserves upstream_cost_micros=NULL, and releases BYOK slot', async () => {
    const { pg, pool } = await createPGlitePool();
    cleanups.push(() => pg.close());
    const storage = privateStorageFixture();
    const { catalog, planGeneration, routeId } = makeFixture();
    let submitCalls = 0;
    let shouldFailUnknown = true;

    const byokFetch: typeof fetch = (async () => {
      submitCalls += 1;
      if (shouldFailUnknown) {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      return new Response(
        JSON.stringify({
          data: [{ b64_json: PNG_1X1.toString('base64') }],
          usage: {
            input_tokens: 100,
            output_tokens: 1000,
            total_tokens: 1100,
            input_tokens_details: { text_tokens: 100, image_tokens: 0 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const engine = createEngine({
      databaseUrl: 'postgresql://fixture',
      pool,
      vaultKey: 'cd'.repeat(32),
      storage,
      providerFetch: byokFetch,
      catalog,
      planGeneration,
      pollIntervalMs: 0,
      execution: { workspaceMaxActive: 1, providerMaxActive: 1 },
    });
    await engine.initialize();

    const ws = `ws-byok-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 0);
    await engine.accounts.putConnection(ws, 'openai-undisclosed', {
      apiKey: 'sk-byok-fixture-secret',
    });

    const first = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `byok-timeout-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'byok',
        routeId,
        routing: { fallback: true },
        input: { prompt: 'BYOK timeout test', resolution: '1K', quality: 'high', count: 1 },
      },
    });
    expect(first.reservedMicros).toBe(0);

    expect(await engine.workOnce()).toBe(true);
    expect(submitCalls).toBe(1); // Zero automatic retries!

    const failedJob = await engine.getJob(ws, first.id);
    expect(failedJob?.status).toBe('failed');
    expect(failedJob?.settledMicros).toBe(0);
    expect(failedJob?.deliveryStatus).toBe('failed');
    expect(failedJob?.structuredError).toMatchObject({
      code: 'byok_submission_unknown',
      category: 'unknown',
      retryable: false,
      recovery: 'none',
    });

    const jobRow = (
      await pool.query<{
        upstream_cost_micros: string | null;
        attempt_count: number;
        completed_at: Date | null;
      }>('SELECT upstream_cost_micros, attempt_count, completed_at FROM mr_jobs WHERE id=$1', [
        first.id,
      ])
    ).rows[0]!;
    expect(jobRow.upstream_cost_micros).toBeNull();
    expect(jobRow.attempt_count).toBe(1);
    expect(jobRow.completed_at).not.toBeNull();

    const slotRow = (
      await pool.query<{ state: string; release_evidence: string | null }>(
        'SELECT state, release_evidence FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number=1',
        [first.id],
      )
    ).rows[0]!;
    expect(slotRow).toEqual({
      state: 'released',
      release_evidence: 'byok_unconfirmed_timeout',
    });

    const attemptRow = (
      await pool.query<{
        state: string;
        completed_at: Date | null;
        failure_category: string | null;
      }>(
        'SELECT state, completed_at, failure_category FROM mr_attempts WHERE job_id=$1 AND number=1',
        [first.id],
      )
    ).rows[0]!;
    expect(attemptRow.state).toBe('failed');
    expect(attemptRow.completed_at).not.toBeNull();
    expect(attemptRow.failure_category).toBe('unknown');

    const ledgerRow = (
      await pool.query<{ amount_micros: string; details: Record<string, unknown> }>(
        "SELECT amount_micros::text, details FROM mr_ledger WHERE job_id=$1 AND kind='settle'",
        [first.id],
      )
    ).rows[0]!;
    expect(ledgerRow.amount_micros).toBe('0');
    expect(ledgerRow.details).toMatchObject({
      billing: 'byok',
      upstreamCostMicros: null,
      reason: 'byok_unconfirmed_timeout',
    });

    // Verify the single concurrency slot was freed and a new BYOK job succeeds immediately.
    shouldFailUnknown = false;
    const second = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `byok-next-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'byok',
        routeId,
        input: { prompt: 'Next BYOK job', resolution: '1K', count: 1 },
      },
    });
    const secondDone = await workUntilJob(
      engine,
      ws,
      second.id,
      (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
    );
    expect(secondDone.status).toBe('succeeded');
    expect(secondDone.settledMicros).toBe(0);
    expect(secondDone.outputs).toHaveLength(1);
  });

  it('reaps abandoned worker-crash $0-hold BYOK submission-unknown after timeout while keeping managed jobs fail-closed', async () => {
    const { pg, pool } = await createPGlitePool();
    cleanups.push(() => pg.close());
    const storage = privateStorageFixture();
    const { catalog, planGeneration, routeId } = makeFixture();
    let mode: 'byok-hang' | 'managed-unknown' | 'succeed' = 'managed-unknown';

    const adapter: ProviderAdapter = {
      id: 'openai',
      supportedOperations: ['text-to-image'],
      isConfigured: () => true,
      submit: async (context) => {
        if (mode === 'managed-unknown') {
          throw new SubmissionUnknown('Managed upstream timeout.');
        }
        return {
          immediateResult: {
            status: 'succeeded',
            billedCostMicros: 40_000,
            outputs: [await privateOutputFixture(storage, context.jobId)],
          },
        };
      },
      poll: async () => {
        throw new Error('sync');
      },
    };

    const engine = createEngine({
      databaseUrl: 'postgresql://fixture',
      pool,
      vaultKey: 'ef'.repeat(32),
      storage,
      adapters: [adapter],
      catalog,
      planGeneration,
      pollIntervalMs: 0,
      byokUnknownSubmissionTimeoutMs: 60_000,
      execution: { workspaceMaxActive: 2, providerMaxActive: 2 },
    });
    await engine.initialize();

    const ws = `ws-reap-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 1_000_000);
    await engine.accounts.putConnection(ws, 'openai-undisclosed', {
      apiKey: 'sk-byok-reap-secret',
    });

    // 1. Managed job hits SubmissionUnknown -> MUST stay submission-unknown even when aged past timeout.
    const managedJob = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `managed-unknown-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'managed',
        routeId,
        input: { prompt: 'Managed timeout', resolution: '1K', count: 1 },
      },
    });
    expect(await engine.workOnce()).toBe(true);
    expect((await engine.getJob(ws, managedJob.id))?.status).toBe('submission-unknown');

    // Also create a $0-reserved managed job (simulating a $0 promo hold) in submission-unknown -> MUST stay fail-closed!
    const promoManagedJob = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `managed-zero-hold-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'managed',
        routeId,
        input: { prompt: 'Zero-hold managed promo', resolution: '1K', count: 1 },
      },
    });
    expect(await engine.workOnce()).toBe(true);
    await pool.query(
      `UPDATE mr_jobs SET reserved_micros = 0, updated_at = now() - interval '10 minutes' WHERE id IN ($1, $2)`,
      [promoManagedJob.id, managedJob.id],
    );

    // 2. Simulate an abandoned worker-crash BYOK job (claimed submitting, lease expired, worker never returned).
    const byokWs = `ws-byok-crash-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(byokWs, 0);
    await engine.accounts.putConnection(byokWs, 'openai-undisclosed', {
      apiKey: 'sk-byok-crash-secret',
    });
    const byokCrash = await engine.submit({
      workspaceId: byokWs,
      idempotencyKey: `byok-crash-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'byok',
        routeId,
        input: { prompt: 'Worker crashed mid-submit', resolution: '1K', count: 1 },
      },
    });
    // Transition BYOK job to submitting with expired lease (simulating SIGKILL after dispatch slot acquired).
    await pool.query(
      `UPDATE mr_jobs SET status = 'submitting', attempt_count = 1, lease_until = now() - interval '5 seconds' WHERE id = $1`,
      [byokCrash.id],
    );
    await pool.query(
      `UPDATE mr_dispatch_slots SET state = 'occupied', submission_intent_at = now() - interval '3 minutes' WHERE job_id = $1 AND attempt_number = 1`,
      [byokCrash.id],
    );
    await pool.query(
      `INSERT INTO mr_attempts(id, job_id, number, route_id, deployment_id, state) VALUES($1, $2, 1, $3, 'openai-undisclosed', 'submitting')`,
      [randomUUID(), byokCrash.id, routeId],
    );

    // Step A: recoverAbandonedSubmission transitions it to submission-unknown; grace window keeps it alive briefly.
    expect(await engine.workOnce()).toBe(true);
    expect((await engine.getJob(byokWs, byokCrash.id))?.status).toBe('submission-unknown');
    expect(
      (
        await pool.query<{ state: string }>(
          'SELECT state FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number=1',
          [byokCrash.id],
        )
      ).rows[0]!.state,
    ).toBe('unknown');

    // Before the 60s grace window elapses, reaper does NOT touch it.
    await engine.workOnce();
    expect((await engine.getJob(byokWs, byokCrash.id))?.status).toBe('submission-unknown');

    // Step B: Age past byokUnknownSubmissionTimeoutMs (60s) -> reaper closes BYOK job & releases BYOK slot!
    await pool.query(`UPDATE mr_jobs SET updated_at = now() - interval '2 minutes' WHERE id = $1`, [
      byokCrash.id,
    ]);
    expect(await engine.workOnce()).toBe(true);

    const reaped = await engine.getJob(byokWs, byokCrash.id);
    expect(reaped?.status).toBe('failed');
    expect(reaped?.settledMicros).toBe(0);
    expect(reaped?.structuredError).toMatchObject({
      code: 'byok_submission_unknown',
      category: 'unknown',
      retryable: false,
      recovery: 'none',
    });
    expect(
      (
        await pool.query<{ state: string; release_evidence: string | null }>(
          'SELECT state, release_evidence FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number=1',
          [byokCrash.id],
        )
      ).rows[0],
    ).toEqual({
      state: 'released',
      release_evidence: 'byok_unconfirmed_timeout',
    });

    // Step C: Verify BOTH managed jobs (funded AND $0-hold promo) remained strictly submission-unknown!
    for (const id of [managedJob.id, promoManagedJob.id]) {
      const mJob = await engine.getJob(ws, id);
      expect(mJob?.status).toBe('submission-unknown');
      expect(mJob?.settledMicros).toBeNull();
      expect(mJob?.structuredError).toMatchObject({
        code: 'submission_unknown',
        recovery: 'operator',
      });
      expect(
        (
          await pool.query<{ state: string }>(
            'SELECT state FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number=1',
            [id],
          )
        ).rows[0]!.state,
      ).toBe('unknown');
    }

    // Step D: Verify an aged BYOK submission-unknown with already-captured output receipts is NOT reaped as failed.
    mode = 'succeed';
    const byokCaptured = await engine.submit({
      workspaceId: byokWs,
      idempotencyKey: `byok-captured-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'byok',
        routeId,
        input: { prompt: 'Already captured output before crash', resolution: '1K', count: 1 },
      },
    });
    await pool.query(
      `UPDATE mr_jobs SET status = 'submission-unknown', attempt_count = 1, updated_at = now() - interval '30 minutes' WHERE id = $1`,
      [byokCaptured.id],
    );
    await pool.query(
      `UPDATE mr_dispatch_slots SET state = 'unknown', submission_intent_at = now() - interval '31 minutes' WHERE job_id = $1 AND attempt_number = 1`,
      [byokCaptured.id],
    );
    await pool.query(
      `INSERT INTO mr_output_receipts(id, workspace_id, job_id, attempt, route_id, deployment_id, slot, kind, media_type, inline_bytes, object_key, source_hash, state)
       VALUES($1, $2, $3, 1, $4, 'openai-undisclosed', 0, 'inline', 'image/png', $5, $6, 'fixture-hash', 'pending')`,
      [
        randomUUID(),
        byokWs,
        byokCaptured.id,
        routeId,
        PNG_1X1,
        `outputs/${byokCaptured.id}/captured-0.png`,
      ],
    );
    await engine.workOnce();
    expect((await engine.getJob(byokWs, byokCaptured.id))?.status).not.toBe('failed');
  });

  it('preserves durably captured BYOK outputs when post-submit persistence fails or byokUnconfirmedTimeout races with receipts', async () => {
    const { pg, pool } = await createPGlitePool();
    cleanups.push(() => pg.close());
    const storage = privateStorageFixture();
    const { catalog, planGeneration, routeId } = makeFixture();

    const okOpenAiFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [{ b64_json: PNG_1X1.toString('base64') }],
          usage: {
            input_tokens: 100,
            output_tokens: 1000,
            total_tokens: 1100,
            input_tokens_details: { text_tokens: 100, image_tokens: 0 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const engine = createEngine({
      databaseUrl: 'postgresql://fixture',
      pool,
      vaultKey: 'ab'.repeat(32),
      storage,
      providerFetch: okOpenAiFetch,
      catalog,
      planGeneration,
      pollIntervalMs: 0,
    });
    await engine.initialize();

    const ws = `ws-byok-preserve-${randomUUID().slice(0, 8)}`;
    await engine.ensureWorkspace(ws, 0);
    await engine.accounts.putConnection(ws, 'openai-undisclosed', {
      apiKey: 'sk-byok-preserve-secret',
    });

    // Case 1: Transient DB error in applyProviderResult right after adapter.submit() durably staged receipts.
    const job1 = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `byok-post-submit-blip-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'byok',
        routeId,
        input: { prompt: 'Must not lose captured image on transient DB blip', resolution: '1K' },
      },
    });

    const originalApply = engine.applyProviderResult.bind(engine);
    let failedOnce = false;
    const applySpy = vi.spyOn(engine, 'applyProviderResult').mockImplementation(async (...args) => {
      if (!failedOnce && args[1] === job1.id && args[2].status === 'succeeded') {
        failedOnce = true;
        throw new Error('transient connection reset during persistence');
      }
      return originalApply(...args);
    });

    expect(await engine.workOnce()).toBe(true);
    applySpy.mockRestore();

    // Must remain submission-unknown (NOT failed!) so reconcileCapturedCompletion recovers the paid render.
    const mid = await engine.getJob(ws, job1.id);
    expect(mid?.status).toBe('submission-unknown');
    expect(mid?.settledMicros).toBeNull();

    // Next worker steps recover the captured receipt and deliver the image cleanly.
    const recovered1 = await workUntilJob(
      engine,
      ws,
      job1.id,
      (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
    );
    expect(recovered1.status).toBe('succeeded');
    expect(recovered1.settledMicros).toBe(0);
    expect(recovered1.outputs).toHaveLength(1);

    // Case 2: Transactional guard inside applyProviderResult refuses to fail a BYOK job that already has captured receipts.
    const job2 = await engine.submit({
      workspaceId: ws,
      idempotencyKey: `byok-tx-receipt-guard-${randomUUID()}`,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        billing: 'byok',
        routeId,
        input: { prompt: 'Transactional guard preserves captured receipt', resolution: '1K' },
      },
    });
    let guardedResult: Awaited<ReturnType<typeof originalApply>> | null = null;
    const guardSpy = vi.spyOn(engine, 'applyProviderResult').mockImplementation(async (...args) => {
      if (!guardedResult && args[1] === job2.id && args[2].status === 'succeeded') {
        guardedResult = await originalApply(
          ws,
          job2.id,
          {
            status: 'failed',
            failureCategory: 'unknown',
            structuredError: jobError('byok_submission_unknown'),
            error: jobError('byok_submission_unknown').message,
            billedCostMicros: null,
            supplierCostMicros: null,
          },
          undefined,
          {
            attemptCount: 1,
            routeId,
            deploymentId: 'openai-undisclosed',
            upstreamId: null,
            byokUnconfirmedTimeout: true,
          },
        );
        return guardedResult;
      }
      return originalApply(...args);
    });
    expect(await engine.workOnce()).toBe(true);
    guardSpy.mockRestore();

    expect(guardedResult).not.toBeNull();
    expect(guardedResult!.status).toBe('submission-unknown');
    expect(guardedResult!.settledMicros).toBeNull();
    expect(guardedResult!.structuredError?.code).toBe('submission_unknown');
    expect(
      (
        await pool.query<{ state: string }>(
          'SELECT state FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number=1',
          [job2.id],
        )
      ).rows[0]!.state,
    ).toBe('unknown');

    const recovered2 = await workUntilJob(
      engine,
      ws,
      job2.id,
      (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
    );
    expect(recovered2.status).toBe('succeeded');
    expect(recovered2.settledMicros).toBe(0);
    expect(recovered2.outputs).toHaveLength(1);
  });
});
