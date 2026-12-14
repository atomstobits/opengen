import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { GenerateInput } from '@media-router/contracts';
import { createEngine, type Engine, type ProviderAdapter } from '@media-router/engine';
import { applyWebPromotionDiscountMicros } from '../apps/web/app/edition-contract.js';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import { privateOutputFixture, privateStorageFixture } from './helpers/private-storage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const databases: Awaited<ReturnType<typeof isolatedEngineDatabase>>[] = [];
const engines: Engine[] = [];

afterEach(async () => {
  await Promise.all(
    engines
      .splice(0)
      .filter((engine) => !engine.pool.ended)
      .map((engine) => engine.close().catch(() => {})),
  );
  for (const db of databases.splice(0)) await db.close();
});

const imageRequest: GenerateInput = {
  modelId: 'xai/grok-imagine-image-2.0',
  operation: 'text-to-image',
  billing: 'managed',
  routeId: 'xai-undisclosed/xai-grok-imagine-image-2.0',
  input: {
    prompt: 'Minimal ceramic bowl on linen table',
    count: 1,
  },
};

describe.skipIf(!databaseUrl)('EnginePromotionHooks admission and settlement contract', () => {
  it(
    'honors a promotion-adjusted zero reservation even when candidates keep list-price estimates, and rejects out-of-bounds fallback reservations',
    { timeout: 30_000 },
    async () => {
      const db = await isolatedEngineDatabase(databaseUrl!, 'oss_promo_hooks');
      databases.push(db);
      const storage = privateStorageFixture();
      const recordedJobs: string[] = [];
      const settledOutcomes: Array<{ jobId: string; outcome: string; baseChargedMicros: number }> =
        [];

      const adapter: ProviderAdapter = {
        id: 'xai',
        isConfigured: () => true,
        submit: async () => ({ upstreamId: `xai-hook-${randomUUID()}` }),
        poll: async (ctx) => ({
          status: 'succeeded',
          billedCostMicros: 40_000,
          outputs: [await privateOutputFixture(storage, ctx.jobId, 'image/png')],
        }),
      };
      const fallbackAdapter: ProviderAdapter = {
        id: 'fal',
        isConfigured: () => true,
        submit: async () => ({ upstreamId: `fal-hook-${randomUUID()}` }),
        poll: async (ctx) => ({
          status: 'succeeded',
          billedCostMicros: 40_000,
          outputs: [await privateOutputFixture(storage, ctx.jobId, 'image/png')],
        }),
      };

      const engine = db.bind(
        createEngine({
          databaseUrl: db.databaseUrl,
          vaultKey: 'ab'.repeat(32),
          storage,
          adapters: [adapter, fallbackAdapter],
          pollIntervalMs: 0,
          commercialHooks: {
            hasActiveBillingHold: async () => false,
            promotions: {
              // Hook sets plan.reservationMicros = 0 while leaving candidate.estimatedCostMicros at list price (40_000).
              async applyEstimatePromotions(_db, ctx) {
                return { ...ctx.plan, reservationMicros: 0 };
              },
              async prepareAdmissionInTransaction(_client, ctx) {
                return {
                  plan: { ...ctx.plan, reservationMicros: 0 },
                  async recordInTransaction(_tx, jobId) {
                    recordedJobs.push(jobId);
                  },
                };
              },
              async settleInTransaction(_client, ctx) {
                settledOutcomes.push({
                  jobId: ctx.jobId,
                  outcome: ctx.outcome,
                  baseChargedMicros: ctx.baseChargedMicros,
                });
                return {
                  chargedMicros: 0,
                  ledgerDetails: {
                    id: 'test-free',
                    status: 'consumed',
                    upstreamCostMicros: 999_999,
                    jobId: 'spoofed-job',
                    internalSecretNote: 'never-leak',
                  },
                };
              },
            },
          },
        }),
      );
      engines.push(engine);
      await engine.initialize();

      const workspaceId = `oss-promo-ws-${randomUUID()}`;
      await engine.ensureWorkspace(workspaceId, 0);

      // Estimate strips internal reservationMicros, reports recommendedMaxCostMicros: 0 and sufficientBalance: true on an unfunded workspace.
      const estimate = await engine.estimateGeneration(imageRequest, {
        workspaceId,
        scopes: ['read', 'generate'],
      });
      expect(estimate).not.toHaveProperty('reservationMicros');
      expect(estimate.recommendedMaxCostMicros).toBe(0);
      expect(estimate.workspaceEligibility?.sufficientBalance).toBe(true);

      // Admission honors reservationMicros: 0 even though candidate.estimatedCostMicros is still 40_000.
      const submitted = await engine.submit({
        workspaceId,
        idempotencyKey: `oss-promo-${randomUUID()}`,
        input: imageRequest,
      });
      expect(submitted.reservedMicros).toBe(0);
      expect(recordedJobs).toEqual([submitted.id]);

      const completed = await workUntilJob(
        engine,
        workspaceId,
        submitted.id,
        (j) => j.status === 'succeeded' && j.settledMicros !== null,
      );
      expect(completed.settledMicros).toBe(0);
      expect(settledOutcomes).toEqual([
        { jobId: submitted.id, outcome: 'succeeded', baseChargedMicros: 40_000 },
      ]);
      const auditRow = (
        await engine.pool.query<{ upstream_cost_micros: string; settled_micros: string }>(
          'SELECT upstream_cost_micros, settled_micros FROM mr_jobs WHERE id = $1',
          [submitted.id],
        )
      ).rows[0]!;
      expect(Number(auditRow.upstream_cost_micros)).toBe(40_000);
      expect(Number(auditRow.settled_micros)).toBe(0);

      // Engine-owned ledger & event fields take precedence over hook-supplied keys, and customer
      // billing.settled events only allow-list public promotion fields.
      const ledgerRow = (
        await engine.pool.query<{ details: Record<string, unknown> }>(
          "SELECT details FROM mr_ledger WHERE job_id = $1 AND kind = 'settle'",
          [submitted.id],
        )
      ).rows[0]!;
      expect(ledgerRow.details.upstreamCostMicros).toBe(40_000);
      expect(ledgerRow.details.promotion).toMatchObject({ id: 'test-free', status: 'consumed' });

      const eventRow = (
        await engine.pool.query<{ data: Record<string, unknown> }>(
          "SELECT data FROM mr_events WHERE workspace_id = $1 AND type = 'billing.settled'",
          [workspaceId],
        )
      ).rows[0]!;
      expect(eventRow.data.jobId).toBe(submitted.id);
      expect(eventRow.data.chargedMicros).toBe(0);
      expect(eventRow.data.promotion).toEqual({ id: 'test-free', status: 'consumed' });

      // A hook returning reservationMicros: 0 when fallback includes an unpromoted 40_000 candidate is rejected.
      await expect(
        engine.submit({
          workspaceId,
          idempotencyKey: `oss-promo-fallback-invalid-${randomUUID()}`,
          input: {
            modelId: 'xai/grok-imagine-image-2.0',
            operation: 'text-to-image',
            billing: 'managed',
            routing: { fallback: true },
            input: { prompt: 'Minimal ceramic bowl on linen table', count: 1 },
          },
        }),
      ).rejects.toMatchObject({ code: 'invalid_promotion_quote', statusCode: 409 });
    },
  );
});

describe('applyWebPromotionDiscountMicros', () => {
  it('handles full-cost promos, clamps/truncates malformed discountBps, and never throws', () => {
    expect(applyWebPromotionDiscountMicros(40_000, { coversFullCost: true, discountBps: 0 })).toBe(
      0,
    );
    expect(
      applyWebPromotionDiscountMicros(40_000, { coversFullCost: false, discountBps: 5000 }),
    ).toBe(20_000);
    expect(
      applyWebPromotionDiscountMicros(40_000, { coversFullCost: false, discountBps: 3333.7 }),
    ).toBe(26_668);
    expect(
      applyWebPromotionDiscountMicros(40_000, { coversFullCost: false, discountBps: 15_000 }),
    ).toBe(0);
    expect(
      applyWebPromotionDiscountMicros(40_000, { coversFullCost: false, discountBps: -500 }),
    ).toBe(40_000);
    expect(
      applyWebPromotionDiscountMicros(40_000, { coversFullCost: false, discountBps: Number.NaN }),
    ).toBe(40_000);
  });
});
