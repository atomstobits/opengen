import { createHash, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { buildModelConnectGuide } from '@media-router/docs';
import {
  createEngine,
  SubmissionRejected,
  SubmissionUnknown,
  type EngineCommercialHooks,
  type ProviderAdapter,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { localCatalog } from '../apps/web/app/native-gateway.js';
import { keepOpen } from './helpers/keep-open.js';
import { privateStorageFixture } from './helpers/private-storage.js';

// The failover cases need its routes, which cost the same or a little more than each other.
keepOpen('openai/gpt-image-2');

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

const RAW_PROVIDER_SENTINEL = 'raw-upstream-provider-detail-9876';

describe('Workstream 1 — Safe automatic pre-acceptance failover & alternativeRoute hints', () => {
  it('automatically fails over on verifiedZeroBill rate_limited / quota_exceeded when an equal-or-cheaper backup exists without raising reserved_micros', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const attempts: string[] = [];

    // For openai/gpt-image-2 2K medium:
    // atlascloud-undisclosed/openai-gpt-image-2 = 107045 micros, openai-undisclosed/openai-gpt-image-2 = 107045 micros.
    // Both have equal hold (107045), so an unpinned request with omitted routing.fallback attaches the second route as an implicit backup!
    let rejectCode: 'provider_rate_limited' | 'insufficient_quota' = 'provider_rate_limited';
    let rejectCategory: 'technical' | 'policy' = 'technical';
    const atlasAdapter: ProviderAdapter = {
      id: 'atlascloud',
      isConfigured: (route) => route.id === 'atlascloud-undisclosed/openai-gpt-image-2',
      submit: async (ctx) => {
        attempts.push(ctx.route.id);
        throw new SubmissionRejected(`Upstream rejected (${RAW_PROVIDER_SENTINEL})`, {
          failureCategory: rejectCategory,
          providerCode: rejectCode,
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const openaiAdapter: ProviderAdapter = {
      id: 'openai',
      isConfigured: (route) => route.adapter === 'openai',
      submit: async (ctx) => {
        attempts.push(ctx.route.id);
        return { upstreamId: `openai-${attempts.length}` };
      },
      poll: async () => ({
        status: 'succeeded',
        billedCostMicros: 107_045,
        outputs: [
          {
            url: 'https://openai.example.com/out.png',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ],
      }),
    };

    const engine = createEngine({
      pool,
      vaultKey: '11'.repeat(32),
      storage,
      adapters: [openaiAdapter, atlasAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-implicit-fb-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 1_000_000);

      for (const code of ['provider_rate_limited', 'insufficient_quota'] as const) {
        await pool.query('DELETE FROM mr_managed_route_cooldowns');
        rejectCode = code;
        attempts.length = 0;
        const job = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `implicit-${code}`,
          input: {
            modelId: 'openai/gpt-image-2',
            operation: 'text-to-image',
            input: { prompt: 'Ceramic mug on warm linen.', resolution: '2K', quality: 'medium' },
            // Explicitly omit routing.fallback (default production MCP/REST request shape).
            routing: { providerIds: ['openai', 'atlascloud'] },
          },
        });
        const initialReserved = job.reservedMicros;
        expect(job.routeId).toBe('atlascloud-undisclosed/openai-gpt-image-2');

        // Tick 1: primary rejects with verifiedZeroBill -> safeFallback queues equal-cost backup.
        await engine.workOnce();
        const mid = await engine.getJob(ws, job.id);
        expect(mid.status).toBe('queued');
        expect(mid.routeId).toBe('openai-undisclosed/openai-gpt-image-2');
        expect(mid.reservedMicros).toBe(initialReserved);

        // Tick 2: submit backup; Tick 3: poll succeeded + settle; Tick 4: deliver receipt.
        await engine.workOnce();
        await engine.workOnce();
        await engine.workOnce();
        const final = await engine.getJob(ws, job.id);
        expect(final).toMatchObject({
          status: 'succeeded',
          deliveryStatus: 'available',
          attemptCount: 2,
          routeId: 'openai-undisclosed/openai-gpt-image-2',
        });
        expect(final.reservedMicros).toBe(initialReserved);
        expect(final.settledMicros).toBeLessThanOrEqual(initialReserved);
        expect(attempts).toEqual([
          'atlascloud-undisclosed/openai-gpt-image-2',
          'openai-undisclosed/openai-gpt-image-2',
        ]);
      }

      // Even when an equal-cost backup route IS attached, a policy rejection MUST NOT fail over or suggest an alternative route!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      rejectCategory = 'policy';
      rejectCode = 'provider_rate_limited';
      attempts.length = 0;
      const policyJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'implicit-policy-no-failover',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Policy guarded.', resolution: '2K', quality: 'medium' },
          routing: { providerIds: ['openai', 'atlascloud'] },
        },
      });
      await engine.workOnce();
      const policyFinal = await engine.getJob(ws, policyJob.id);
      expect(policyFinal.status).toBe('failed');
      expect(policyFinal.attemptCount).toBe(1);
      expect(policyFinal.structuredError?.alternativeRoute).toBeUndefined();
      expect(attempts).toEqual(['atlascloud-undisclosed/openai-gpt-image-2']);

      // Non-fee cancellation while queued on backup after verified-zero-bill implicit failover MUST settle at $0 and release hold!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      rejectCategory = 'technical';
      rejectCode = 'provider_rate_limited';
      const balanceBeforeCancel = await engine.getBalance(ws);
      const cancelAfterFailoverJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'implicit-cancel-after-failover',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Cancel after failover.', resolution: '2K', quality: 'medium' },
          routing: { providerIds: ['openai', 'atlascloud'] },
        },
      });
      await engine.workOnce(); // attempt 1 rejected verifiedZeroBill=true -> backup queued
      const queuedForCancel = await engine.getJob(ws, cancelAfterFailoverJob.id);
      expect(queuedForCancel.status).toBe('queued');
      expect(queuedForCancel.attemptCount).toBe(1);
      const cancelled = await engine.cancel(ws, cancelAfterFailoverJob.id);
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        settledMicros: 0,
      });
      expect(await engine.getBalance(ws)).toEqual(balanceBeforeCancel);

      // Non-fee queue_start_deadline_at expiry while queued on backup after verified-zero-bill implicit failover MUST settle at $0!
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      const deadlineJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'implicit-deadline-after-failover',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Deadline after failover.', resolution: '2K', quality: 'medium' },
          routing: { providerIds: ['openai', 'atlascloud'] },
          queueStartDeadlineAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      await engine.workOnce(); // attempt 1 rejected verifiedZeroBill=true -> backup queued
      await pool.query(
        `UPDATE mr_jobs SET queue_start_deadline_at = now() - interval '5 seconds' WHERE id = $1`,
        [deadlineJob.id],
      );
      await pool.query(
        `UPDATE mr_dispatch_slots SET start_deadline_at = now() - interval '5 seconds' WHERE job_id = $1 AND attempt_number = 2`,
        [deadlineJob.id],
      );
      await engine.workOnce(); // backup expires before dispatch -> settles $0
      const expired = await engine.getJob(ws, deadlineJob.id);
      expect(expired).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: { code: 'start_deadline_exceeded' },
      });
      expect(await engine.getBalance(ws)).toEqual(balanceBeforeCancel);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('keeps legacy unverified explicit fallback held on cancel and never attaches discounted promotional backups on implicit failover', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    // 1. Legacy unverified SubmissionRejected on explicit routing.fallback:true MUST NOT become refundable on cancel.
    const legacyAtlas: ProviderAdapter = {
      id: 'atlascloud',
      isConfigured: (route) => route.id === 'atlascloud-undisclosed/openai-gpt-image-2',
      submit: async () => {
        throw new SubmissionRejected('Legacy rejection without verifiedZeroBill.');
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const openaiAdapter: ProviderAdapter = {
      id: 'openai',
      isConfigured: (route) => route.adapter === 'openai',
      submit: async () => ({ upstreamId: 'openai-unused' }),
      poll: async () => ({ status: 'succeeded', billedCostMicros: 107_045 }),
    };
    const legacyEngine = createEngine({
      pool,
      vaultKey: '44'.repeat(32),
      storage,
      adapters: [legacyAtlas, openaiAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });

    try {
      await legacyEngine.initialize();
      const ws = `ws-legacy-unverified-${randomUUID().slice(0, 8)}`;
      await legacyEngine.ensureWorkspace(ws, 1_000_000);

      const job = await legacyEngine.submit({
        workspaceId: ws,
        idempotencyKey: 'legacy-unverified-cancel-hold',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Legacy unverified check.', resolution: '2K', quality: 'medium' },
          routing: { providerIds: ['openai', 'atlascloud'], fallback: true },
        },
      });
      await legacyEngine.workOnce(); // attempt 1 rejected WITHOUT verifiedZeroBill -> backup queued
      const queued = await legacyEngine.getJob(ws, job.id);
      expect(queued.status).toBe('queued');
      const cancelled = await legacyEngine.cancel(ws, job.id);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.settledMicros).toBeNull();
      const bal = await legacyEngine.getBalance(ws);
      expect(bal.reservedMicros).toBe(job.reservedMicros);
    } finally {
      await legacyEngine.close();
    }

    // 2. Discounted backup whose listCostMicros exceeds primary hold MUST NOT be attached on implicit failover.
    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => {
        throw new SubmissionRejected('Replicate rate limited.', {
          failureCategory: 'technical',
          providerCode: 'provider_rate_limited',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const runwaySubmits: string[] = [];
    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async (ctx) => {
        runwaySubmits.push(ctx.route.id);
        return { upstreamId: 'runway-promo-unused' };
      },
      poll: async () => ({ status: 'succeeded', billedCostMicros: 50_000 }),
    };
    const applyDiscountedRunwayBackup = <
      T extends {
        candidates: Array<{
          routeId: string;
          promotion?: unknown;
          [key: string]: unknown;
        }>;
        candidateReservationMicros?: Record<string, number>;
        [key: string]: unknown;
      },
    >(
      plan: T,
    ): T => ({
      ...plan,
      candidates: plan.candidates.map((candidate) =>
        candidate.routeId === 'runway-undisclosed/openai-gpt-image-2'
          ? {
              ...candidate,
              promotion: {
                id: 'promo-runway-test',
                label: 'Test promo',
                listCostMicros: 50_000,
                effectiveCostMicros: 40_000,
                discountMicros: 10_000,
                scope: 'route',
              },
            }
          : candidate,
      ),
      candidateReservationMicros: {
        ...plan.candidateReservationMicros,
        'runway-undisclosed/openai-gpt-image-2': 40_000,
      },
    });
    const promoHooks: EngineCommercialHooks = {
      hasActiveBillingHold: async () => false,
      promotions: {
        applyEstimatePromotions: async (_db, ctx) => applyDiscountedRunwayBackup(ctx.plan),
        prepareAdmissionInTransaction: async (_client, ctx) => ({
          plan: applyDiscountedRunwayBackup(ctx.plan),
        }),
        settleInTransaction: async (_client, ctx) => ({
          chargedMicros: ctx.baseChargedMicros,
        }),
      },
    };
    const promoEngine = createEngine({
      pool,
      vaultKey: '55'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      commercialHooks: promoHooks,
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });

    try {
      await promoEngine.initialize();
      const ws = `ws-promo-backup-${randomUUID().slice(0, 8)}`;
      await promoEngine.ensureWorkspace(ws, 1_000_000);
      const promoJob = await promoEngine.submit({
        workspaceId: ws,
        idempotencyKey: 'promo-discounted-backup-guard',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Promo backup guard.', resolution: '2K', quality: 'medium' },
        },
      });
      // Primary is Replicate (47,000); Runway is discounted to 40,000 (< 47k) from list 50,000 (> 47k).
      // Discounted backup MUST NOT be attached on implicit failover!
      expect(promoJob.routeId).toBe('replicate-undisclosed/openai-gpt-image-2');
      await promoEngine.workOnce();
      const final = await promoEngine.getJob(ws, promoJob.id);
      expect(final.status).toBe('failed');
      expect(final.attemptCount).toBe(1);
      expect(runwaySubmits).toHaveLength(0);
    } finally {
      await promoEngine.close();
      await pg.close();
    }
  }, 30_000);

  it('enforces money-safety guards (never fails over on submission-unknown, unverified, policy, fallback:false, pinned, or costlier backups) and returns alternativeRoute hint', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();

    type ReplicateMode = 'rate_limit' | 'quota' | 'unknown' | 'unverified' | 'policy';
    let replicateMode: ReplicateMode = 'rate_limit';
    const runwaySubmits: string[] = [];

    // Replicate 2K medium = 47,000 micros; Runway 2K medium = 50,000 micros (higher than 47,000!).
    const replicateAdapter: ProviderAdapter = {
      id: 'replicate',
      isConfigured: (route) => route.adapter === 'replicate',
      submit: async () => {
        if (replicateMode === 'unknown') {
          throw new SubmissionUnknown(`Network timeout ${RAW_PROVIDER_SENTINEL}`);
        }
        if (replicateMode === 'unverified') {
          throw new SubmissionRejected(`Unverified rejection ${RAW_PROVIDER_SENTINEL}`, {
            failureCategory: 'technical',
            providerCode: 'provider_rate_limited',
            verifiedZeroBill: false,
          });
        }
        if (replicateMode === 'policy') {
          throw new SubmissionRejected(`Policy blocked ${RAW_PROVIDER_SENTINEL}`, {
            failureCategory: 'policy',
            providerCode: 'provider_rate_limited',
            verifiedZeroBill: true,
          });
        }
        throw new SubmissionRejected(`Replicate rejected ${RAW_PROVIDER_SENTINEL}`, {
          failureCategory: 'technical',
          providerCode: replicateMode === 'quota' ? 'insufficient_quota' : 'provider_rate_limited',
          verifiedZeroBill: true,
        });
      },
      poll: async () => ({ status: 'failed', billedCostMicros: null }),
    };
    const runwayAdapter: ProviderAdapter = {
      id: 'runway',
      isConfigured: (route) => route.adapter === 'runway',
      submit: async (ctx) => {
        runwaySubmits.push(ctx.route.id);
        return { upstreamId: `runway-${runwaySubmits.length}` };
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
      vaultKey: '22'.repeat(32),
      storage,
      adapters: [replicateAdapter, runwayAdapter],
      delivery: { download: async () => PNG_1X1 },
      pollIntervalMs: 0,
    });

    try {
      await engine.initialize();
      const ws = `ws-guards-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 1_000_000);

      // 1. Real user-d516b8a8 scenario: Replicate (47k) rejects with quota, Runway (50k) exceeds reserved hold.
      // Must NOT silently raise hold / retry Runway; MUST release hold and attach alternativeRoute hint!
      replicateMode = 'quota';
      const costlierBackupJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'guard-costlier-backup',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: {
            prompt: 'Editorial portrait.',
            resolution: '2K',
            aspectRatio: '1:1',
            quality: 'medium',
          },
          maxCostMicros: 47_000,
        },
      });
      await engine.workOnce();
      const costlierFinal = await engine.getJob(ws, costlierBackupJob.id);
      expect(costlierFinal).toMatchObject({
        status: 'failed',
        attemptCount: 1,
        settledMicros: 0,
      });
      expect(runwaySubmits).toHaveLength(0);
      expect(costlierFinal.structuredError).toMatchObject({
        code: 'provider_failed',
        category: 'technical',
        providerCode: 'insufficient_quota',
        alternativeRoute: {
          routeId: 'runway-undisclosed/openai-gpt-image-2',
          estimatedCostMicros: 50_000,
          recommendedMaxCostMicros: 50_000,
        },
      });
      expect(costlierFinal.structuredError?.message).toContain(
        'runway-undisclosed/openai-gpt-image-2',
      );
      expect(JSON.stringify(costlierFinal)).not.toContain(RAW_PROVIDER_SENTINEL);

      // 2. Pinned routeId MUST NOT fail over, and MUST include alternativeRoute hint.
      replicateMode = 'rate_limit';
      const pinnedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'guard-pinned',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routeId: 'replicate-undisclosed/openai-gpt-image-2',
          input: { prompt: 'Pinned check.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce();
      const pinnedFinal = await engine.getJob(ws, pinnedJob.id);
      expect(pinnedFinal.status).toBe('failed');
      expect(pinnedFinal.attemptCount).toBe(1);
      expect(pinnedFinal.structuredError?.alternativeRoute?.routeId).toBe(
        'runway-undisclosed/openai-gpt-image-2',
      );

      // 3. Explicit routing.fallback: false + effective_policy restricting providerIds to ['replicate'].
      const governedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'guard-policy-restricted',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          routing: { providerIds: ['replicate'], fallback: false },
          input: { prompt: 'Policy check.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce();
      const governedFinal = await engine.getJob(ws, governedJob.id);
      expect(governedFinal.status).toBe('failed');
      expect(governedFinal.attemptCount).toBe(1);
      // Policy forbids Runway, so alternativeRoute must NOT suggest a disallowed provider!
      expect(governedFinal.structuredError?.alternativeRoute).toBeUndefined();

      // 4. SubmissionUnknown MUST NEVER trigger failover and keeps reservation held.
      await pool.query('DELETE FROM mr_managed_route_cooldowns');
      replicateMode = 'unknown';
      const unknownJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'guard-unknown',
        input: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'Timeout check.', resolution: '2K', quality: 'medium' },
        },
      });
      await engine.workOnce();
      const unknownFinal = await engine.getJob(ws, unknownJob.id);
      expect(unknownFinal.status).toBe('submission-unknown');
      expect(unknownFinal.attemptCount).toBe(1);
      expect(unknownFinal.settledMicros).toBeNull();

      // 5. Unverified rejection & policy rejection MUST NEVER fail over.
      for (const guardMode of ['unverified', 'policy'] as const) {
        await pool.query('DELETE FROM mr_managed_route_cooldowns');
        replicateMode = guardMode;
        const job = await engine.submit({
          workspaceId: ws,
          idempotencyKey: `guard-${guardMode}`,
          input: {
            modelId: 'openai/gpt-image-2',
            operation: 'text-to-image',
            input: { prompt: 'Guard check.', resolution: '2K', quality: 'medium' },
          },
        });
        await engine.workOnce();
        const final = await engine.getJob(ws, job.id);
        expect(final.status).toBe('failed');
        expect(final.attemptCount).toBe(1);
      }
      expect(runwaySubmits).toHaveLength(0);
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});

describe('Workstreams 2, 3 & 4 — MCP payload compaction, modelId alias, validation hints, monetization, and API/protocol hygiene', () => {
  it('compacts get_model and search_docs below 20 KB wire, supports get_model modelId alias, and enriches validation errors', async () => {
    const app = await buildApp({ publicUrl: 'https://opengen.example' });
    try {
      const mcpCall = async (
        name: string,
        args: Record<string, unknown>,
        path = '/mcp/readonly',
      ) => {
        const res = await app.inject({
          method: 'POST',
          url: path,
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
        expect(res.statusCode).toBe(200);
        return { wireBytes: Buffer.byteLength(res.body, 'utf8'), body: res.json() };
      };

      // 1. get_model default compact mode is <20 KB wire (down from ~218 KB) and deduplicates model/models.
      const compactById = await mcpCall('get_model', { id: 'openai/gpt-image-2' });
      expect(compactById.body.result.isError).not.toBe(true);
      expect(compactById.wireBytes).toBeLessThan(20_000);
      expect(compactById.body.result.content[0].text.length).toBeLessThan(4_000);
      expect(compactById.body.result.structuredContent.detail).toBe('compact');
      expect(compactById.body.result.structuredContent.model.id).toBe('openai/gpt-image-2');
      expect(compactById.body.result.structuredContent.models).toBeUndefined();

      // 2. get_model accepts modelId as an alias for id, and rejects missing or conflicting id + modelId.
      const compactByAlias = await mcpCall('get_model', { modelId: 'openai/gpt-image-2' });
      expect(compactByAlias.body.result).toEqual(compactById.body.result);

      const conflict = await mcpCall('get_model', {
        id: 'openai/gpt-image-2',
        modelId: 'minimax/h3-max',
      });
      expect(conflict.body.result.isError).toBe(true);
      expect(conflict.body.result.structuredContent.error.code).toBe('invalid_request');

      const missing = await mcpCall('get_model', {});
      expect(missing.body.result.isError).toBe(true);
      expect(missing.body.result.structuredContent.error.code).toBe('invalid_request');

      // 3. get_model detail="full" returns complete raw canonical JSON, and model-connect recipes advertise detail="full" for exact schema inspection.
      const full = await mcpCall('get_model', { id: 'openai/gpt-image-2', detail: 'full' });
      expect(full.body.result.structuredContent.detail).toBe('full');
      expect(full.body.result.structuredContent.routes[0].publishedPricing).toBeDefined();
      expect(
        full.body.result.structuredContent.model.generationProfiles[0].inputSchema,
      ).toBeDefined();

      const guide = buildModelConnectGuide({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        origin: 'https://opengen.example',
      });
      expect(guide.agentPrompt).toContain('detail: "full"');
      const mcpTab = guide.codeTabs.find((tab) => tab.label === 'MCP');
      expect(mcpTab).toBeDefined();
      const parsedMcpWorkflow = JSON.parse(mcpTab!.code) as {
        discover: { tool: string; arguments: Record<string, unknown> };
      };
      expect(parsedMcpWorkflow.discover).toEqual({
        tool: 'get_model',
        arguments: {
          id: 'openai/gpt-image-2',
          operation: 'text-to-image',
          detail: 'full',
        },
      });
      const fromRecipe = await mcpCall(
        parsedMcpWorkflow.discover.tool,
        parsedMcpWorkflow.discover.arguments,
      );
      expect(fromRecipe.body.result.isError).not.toBe(true);
      expect(
        fromRecipe.body.result.structuredContent.model.generationProfiles[0].inputSchema,
      ).toBeDefined();

      // 4. search_docs default compact mode is <20 KB wire (down from ~216 KB), max 3 results, with markdownUrl.
      const docsCompact = await mcpCall('search_docs', { query: 'oauth mcp' });
      expect(docsCompact.body.result.isError).not.toBe(true);
      expect(docsCompact.wireBytes).toBeLessThan(20_000);
      expect(docsCompact.body.result.structuredContent.docs.length).toBeLessThanOrEqual(3);
      for (const hit of docsCompact.body.result.structuredContent.docs) {
        expect(hit.markdownUrl).toMatch(/\.md$/);
        expect(hit.content).not.toContain('## Supported Models');
      }

      // 5. search_docs fullContent:true opts into full pages.
      const docsFull = await mcpCall('search_docs', { query: 'oauth mcp', fullContent: true });
      expect(docsFull.wireBytes).toBeGreaterThan(docsCompact.wireBytes);

      // 6. estimate_cost validation errors include actionable hint, acceptedInputFields/supportedOperations, and example.
      const badOp = await mcpCall('estimate_cost', {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-video',
        input: { prompt: 'Test' },
      });
      expect(badOp.body.result.isError).toBe(true);
      expect(badOp.body.result.structuredContent.error).toMatchObject({
        code: 'invalid_generation',
        supportedOperations: expect.arrayContaining(['text-to-image']),
      });
      expect(badOp.body.result.structuredContent.error.hint).toContain('openai/gpt-image-2');
      expect(badOp.body.result.structuredContent.error.example).toBeDefined();

      const badShape = await mcpCall('estimate_cost', {
        modelId: 'openai/gpt-image-2',
      });
      expect(badShape.body.result.isError).toBe(true);
      expect(badShape.body.result.structuredContent.error.hint).toContain('openai/gpt-image-2');

      // 7. MCP initialize instructions advertise $0 balance / funding and alternativeRoute recovery.
      const initRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'test-client', version: '1.0' },
          },
        },
      });
      expect(initRes.statusCode).toBe(200);
      const instructions = initRes.json().result.instructions as string;
      expect(instructions).toContain('balance is $0 or low');
      expect(instructions).toContain('topUpTool');
      // A new workspace has $0 and may still have a free image, so try that before payment.
      // Someone who only asks for a price has not asked for the image.
      expect(instructions).toMatch(
        /If the user asked to generate and estimate_cost returns [^.]*recommendedMaxCostMicros 0,[^.]* no credit needed\. Otherwise/,
      );
      expect(instructions).toContain('insufficient_balance');
      expect(instructions).toContain('budget_exceeded');
      expect(instructions).toContain('alternativeRoute');
    } finally {
      await app.close();
    }
  });

  it('fixes API & MCP protocol hygiene: GET /v1/models?query=, /v1/models/schema 400, /v1/pricing/estimate/batch per-item errors, and 2026-07-28 protocol list', async () => {
    const app = await buildApp({ publicUrl: 'https://opengen.example' });
    try {
      // 1. GET /v1/models?query=happywan matches ?q=happywan identically on REST and localCatalog fallback.
      const byQ = await app.inject({ url: '/v1/models?q=happywan' });
      const byQuery = await app.inject({ url: '/v1/models?query=happywan' });
      expect(byQ.statusCode).toBe(200);
      expect(byQuery.statusCode).toBe(200);
      expect(byQuery.json()).toEqual(byQ.json());

      const localByQ = localCatalog(new Request('https://opengen.example/v1/models?q=happywan'))!;
      const localByQuery = localCatalog(
        new Request('https://opengen.example/v1/models?query=happywan'),
      )!;
      expect(localByQuery.status).toBe(200);
      const localQueryBody = await localByQuery.json();
      expect(localQueryBody).toEqual(await localByQ.json());
      expect(localQueryBody).toEqual(byQ.json());

      // Conflicting q and query must reject 400 identically on REST and localCatalog.
      const conflictRest = await app.inject({ url: '/v1/models?q=happywan&query=seedance' });
      const conflictLocal = localCatalog(
        new Request('https://opengen.example/v1/models?q=happywan&query=seedance'),
      )!;
      expect(conflictRest.statusCode).toBe(400);
      expect(conflictLocal.status).toBe(400);
      expect(await conflictLocal.json()).toEqual(conflictRest.json());

      // 2. Bare GET /v1/models/schema returns actionable 400 naming modelId & operation on REST and localCatalog,
      // and lowercase/alias query params (?modelid=, ?model_id=, ?id=, ?MODELID=&OPERATION=) match canonical ?modelId= identically.
      const bareSchemaRest = await app.inject({ url: '/v1/models/schema' });
      const bareSchemaLocal = localCatalog(
        new Request('https://opengen.example/v1/models/schema'),
      )!;
      expect(bareSchemaRest.statusCode).toBe(400);
      expect(bareSchemaLocal.status).toBe(400);
      expect(bareSchemaRest.json().error.message).toContain('"modelId"');
      expect(bareSchemaRest.json().error.message).toContain('"operation"');
      expect(await bareSchemaLocal.json()).toEqual(bareSchemaRest.json());

      const canonicalSchemaRest = await app.inject({
        url: '/v1/models/schema?modelId=bytedance%2Fseedream-4.0&operation=text-to-image',
      });
      expect(canonicalSchemaRest.statusCode).toBe(200);
      const canonicalSchemaBody = canonicalSchemaRest.json();
      for (const aliasQuery of [
        'modelid=bytedance%2Fseedream-4.0&operation=text-to-image',
        'model_id=bytedance%2Fseedream-4.0&operation=text-to-image',
        'id=bytedance%2Fseedream-4.0&operation=text-to-image',
        'MODELID=bytedance%2Fseedream-4.0&OPERATION=text-to-image',
        'modelId=bytedance%2Fseedream-4.0&modelid=bytedance%2Fseedream-4.0&operation=text-to-image',
      ]) {
        const aliasRest = await app.inject({ url: `/v1/models/schema?${aliasQuery}` });
        const aliasLocal = localCatalog(
          new Request(`https://opengen.example/v1/models/schema?${aliasQuery}`),
        )!;
        expect(aliasRest.statusCode, aliasQuery).toBe(200);
        expect(aliasLocal.status, aliasQuery).toBe(200);
        expect(aliasRest.json(), aliasQuery).toEqual(canonicalSchemaBody);
        expect(await aliasLocal.json(), aliasQuery).toEqual(canonicalSchemaBody);
      }

      // Conflicting aliases or unknown query parameters must reject 400 identically on REST and localCatalog.
      for (const badQuery of [
        'modelId=openai%2Fgpt-image-2&modelid=google%2Fnano-banana-3&operation=text-to-image',
        'modelId=openai%2Fgpt-image-2&id=google%2Fnano-banana-3&operation=text-to-image',
        'modelId=openai%2Fgpt-image-2&operation=text-to-image&operation=image-edit',
        'modelId=openai%2Fgpt-image-2&operation=text-to-image&bogus=1',
      ]) {
        const badRest = await app.inject({ url: `/v1/models/schema?${badQuery}` });
        const badLocal = localCatalog(
          new Request(`https://opengen.example/v1/models/schema?${badQuery}`),
        )!;
        expect(badRest.statusCode, badQuery).toBe(400);
        expect(badLocal.status, badQuery).toBe(400);
        expect(await badLocal.json(), badQuery).toEqual(badRest.json());
      }

      // 3. POST /v1/pricing/estimate/batch runs per-item GenerationValidationError (requests[1].<field>) + hint!
      const badBatchItem = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: {
          requests: [
            {
              modelId: 'openai/gpt-image-2',
              operation: 'text-to-image',
              input: { prompt: 'Valid item', resolution: '1K' },
            },
            {
              modelId: 'bytedance/seedream-5.5',
              operation: 'text-to-image',
              input: { prompt: 'Invalid resolution', resolution: '4K' },
            },
          ],
        },
      });
      expect(badBatchItem.statusCode).toBe(400);
      expect(badBatchItem.json().error).toMatchObject({
        code: 'invalid_generation',
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: 'unsupported_resolution',
            field: 'requests[1].input.resolution',
          }),
        ]),
      });
      expect(badBatchItem.json().error.hint).toContain('bytedance/seedream-5.5');

      const badBatchEnvelope = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: {},
      });
      expect(badBatchEnvelope.statusCode).toBe(400);
      expect(badBatchEnvelope.json().error.message).toContain('"requests"');

      // 4. Unsupported legacy MCP-Protocol-Version lists 2026-07-28 alongside supported versions.
      const legacyBadVersion = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'mcp-protocol-version': '1999-01-01',
        },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      });
      expect(legacyBadVersion.statusCode).toBe(400);
      expect(legacyBadVersion.json().error.message).toContain('2026-07-28');
      expect(legacyBadVersion.json().error.message).toContain('2025-06-18');
    } finally {
      await app.close();
    }
  });

  it('normalizes blank OAuth client_name, returns RFC 7591 invalid_client_metadata on bad registration, and exposes availableMicros in consentView', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const engine = createEngine({
      pool,
      vaultKey: '33'.repeat(32),
      storage,
      publicUrl: 'https://opengen.example',
    });
    await engine.initialize();
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.example',
    });

    try {
      // 1. Blank client_name is accepted and normalized to "MCP client".
      const blankNameRes = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: '   ',
          redirect_uris: ['http://127.0.0.1:4321/callback'],
        },
      });
      expect(blankNameRes.statusCode).toBe(201);
      expect(blankNameRes.json().client_name).toBe('MCP client');

      // 2. Invalid metadata returns RFC 7591 invalid_client_metadata with field-level description.
      const badRegRes = await app.inject({
        method: 'POST',
        url: '/oauth/register',
        payload: {
          client_name: 'Bad Client',
          redirect_uris: [],
        },
      });
      expect(badRegRes.statusCode).toBe(400);
      expect(badRegRes.json().error).toBe('invalid_client_metadata');
      expect(badRegRes.json().error_description).toContain('redirect_uris');

      // 3. OAuth consentView exposes availableMicros on each workspace.
      const principal = await engine.accounts.identity(
        'https://accounts.google.com',
        `sub-${randomUUID()}`,
      );
      const client = await engine.mcpOAuth.registerClient(
        {
          clientName: 'Claude',
          redirectUris: ['http://127.0.0.1:4321/callback'],
        },
        '127.0.0.1',
      );
      const challenge = createHash('sha256').update('v'.repeat(43)).digest('base64url');
      const auth = await engine.mcpOAuth.beginAuthorization(
        {
          clientId: client.client_id,
          redirectUri: 'http://127.0.0.1:4321/callback',
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          scope: 'read generate',
          resource: 'https://opengen.example/mcp',
        },
        '127.0.0.1',
      );
      const view = await engine.mcpOAuth.consentView(auth.requestId, principal);
      expect(view.workspaces.length).toBeGreaterThan(0);
      expect(view.workspaces[0]?.availableMicros).toBe(0);

      // 4. MCP balance omits fundingRequired when workspace has positive balance.
      await engine.creditWorkspace(principal.workspaceId, 5_000_000, 'test-credit-1');
      const fundedView = await engine.mcpOAuth.consentView(auth.requestId, principal);
      expect(fundedView.workspaces[0]?.availableMicros).toBe(5_000_000);
      const apiKey = await engine.accounts.createKey(principal.workspaceId, {
        name: 'Funded key',
        scopes: ['read'],
      });
      const fundedBalanceRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${apiKey.token}`,
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'balance', arguments: {} },
        },
      });
      expect(fundedBalanceRes.statusCode).toBe(200);
      expect(fundedBalanceRes.json().result.structuredContent).toMatchObject({
        availableMicros: 5_000_000,
        reservedMicros: 0,
      });
      expect(fundedBalanceRes.json().result.structuredContent.fundingRequired).toBeUndefined();
    } finally {
      await app.close();
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('enriches MCP 402 funded_workspace_required with topUpTool guidance (without free image promos) while leaving REST 402 unchanged', async () => {
    const publicUrl = 'https://opengen.example';
    const workspaceId = 'ws-unfunded-media-1';
    const principal = {
      workspaceId,
      scopes: ['read', 'generate'],
      keyId: 'key-1',
    };
    const fundedErr = Object.assign(
      new Error('Video clip preparation requires a funded workspace. Add credit at /billing.'),
      {
        statusCode: 402,
        code: 'funded_workspace_required',
      },
    );
    const freeWayMessage =
      'Free inspect_video previews support maxFrames up to 12. Lower maxFrames or add credit at /billing (or call create_topup_link in MCP).';
    const freeWayErr = Object.assign(new Error(freeWayMessage), {
      statusCode: 402,
      code: 'funded_workspace_required',
      freeAlternative: true,
    });
    const stubEngine = {
      accounts: {
        authenticate: async () => principal,
        authenticateApiKey: async () => principal,
      },
      authenticate: async () => principal,
      mediaTasks: {
        submitTask: async ({ kind }: { kind: string }) => {
          throw kind === 'inspect' ? freeWayErr : fundedErr;
        },
      },
      getExecutableRouteIds: () => [],
    } as unknown as Parameters<typeof buildApp>[0]['engine'];
    const extension = {
      name: 'test-topup-ext',
      getInsufficientBalanceExtras: async () => ({
        billingUrl: `${publicUrl}/billing?workspace=${workspaceId}&source=mcp`,
        minTopUpUsd: 10,
        topUpTool: 'create_topup_link',
        hint: 'Do NOT link /billing in embedded apps — call create_topup_link({ amountUsd: 10 }).',
        messageSuffix: 'Call MCP tool create_topup_link({ amountUsd: 10 }).',
        freeNote: 'Or try Kling Image 4.0 free.',
        freeOffer: {
          modelId: 'kling/kling-image-4.0',
          arguments: { modelId: 'kling/kling-image-4.0' },
        },
      }),
    };
    const app = await buildApp({
      engine: stubEngine,
      publicUrl,
      paymentsAvailable: true,
      minTopUpUsd: 10,
      extensions: [extension],
      env: { NODE_ENV: 'test' },
    });
    try {
      const mcpRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: 'Bearer test-key',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'prepare_video_clip',
            arguments: {
              idempotencyKey: 'prep-unfunded-1',
              operation: 'trim',
              asset: { assetKey: 'ws/ws-unfunded-media-1/sample.mp4' },
              startSeconds: 0,
              endSeconds: 5,
            },
          },
        },
      });
      expect(mcpRes.statusCode).toBe(200);
      const mcpResult = mcpRes.json().result;
      expect(mcpResult.isError).toBe(true);
      expect(mcpResult.structuredContent.error).toMatchObject({
        code: 'funded_workspace_required',
        fundingRequired: true,
        topUpTool: 'create_topup_link',
        minTopUpUsd: 10,
        billingUrl: `${publicUrl}/billing?workspace=${workspaceId}&source=mcp`,
      });
      expect(mcpResult.structuredContent.error.message).toContain('create_topup_link');
      // Free image offers do not unlock funded-workspace media tasks and must be omitted.
      expect(mcpResult.structuredContent.error.message).not.toContain('Kling Image');
      expect(mcpResult.structuredContent.error.freeOffer).toBeUndefined();
      // Plain-text summary avoids duplicating the structured error JSON on the wire.
      const fundedText = String(mcpResult.content?.[0]?.text ?? '');
      expect(fundedText).not.toMatch(/^\s*\{/);
      expect(fundedText).not.toMatch(/"code"\s*:|"billingUrl"\s*:|"topUpTool"\s*:/);
      expect(fundedText).toContain('create_topup_link');
      expect(fundedText).not.toContain('Kling Image');
      expect(Buffer.byteLength(mcpRes.body)).toBeLessThan(4 * 1024);

      // A smaller request works for free, so credit is one of two ways and not the last word.
      const freeWay = (
        await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: { accept: 'application/json', authorization: 'Bearer test-key' },
          payload: {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'inspect_video',
              arguments: {
                idempotencyKey: 'inspect-many-frames-1',
                asset: { assetKey: 'ws/ws-unfunded-media-1/sample.mp4' },
                maxFrames: 20,
              },
            },
          },
        })
      ).json().result;
      expect(freeWay.isError).toBe(true);
      expect(freeWay.structuredContent.error).toMatchObject({
        code: 'funded_workspace_required',
        freeAlternative: true,
        message: freeWayMessage,
        topUpTool: 'create_topup_link',
      });
      expect(freeWay.structuredContent.error).not.toHaveProperty('fundingRequired');
      // Some clients read only these fields, and the hint is an order to open a payment link.
      expect(freeWay.structuredContent.error).not.toHaveProperty('hint');
      expect(mcpResult.structuredContent.error.hint).toContain('create_topup_link');
      expect(freeWay.content[0].text).toBe(freeWayMessage);

      const restRes = await app.inject({
        method: 'POST',
        url: '/v1/media/prepare-clip',
        headers: {
          authorization: 'Bearer test-key',
          'idempotency-key': 'prep-unfunded-rest-1',
        },
        payload: {
          operation: 'trim',
          asset: { assetKey: 'ws/ws-unfunded-media-1/sample.mp4' },
          startSeconds: 0,
          endSeconds: 5,
        },
      });
      expect(restRes.statusCode).toBe(402);
      expect(restRes.json().error.code).toBe('funded_workspace_required');
      expect(restRes.json().error.topUpTool).toBeUndefined();
      expect(restRes.json().error.fundingRequired).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
