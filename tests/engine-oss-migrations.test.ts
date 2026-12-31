import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import type { Catalog, GenerateInput, GenerationPlan } from '@media-router/contracts';
import {
  CORE_LEGACY_MIGRATION_NAMES,
  createEngine,
  type ProviderAdapter,
} from '@media-router/engine';
import { outputExtensions } from '../packages/engine/src/output-types';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine';
import { privateOutputFixture, privateStorageFixture } from './helpers/private-storage';

const databaseUrl = process.env.TEST_DATABASE_URL;
const databases: Awaited<ReturnType<typeof isolatedEngineDatabase>>[] = [];
const engines: ReturnType<typeof createEngine>[] = [];

afterEach(async () => {
  await Promise.all(
    engines
      .splice(0)
      .filter((engine) => !engine.pool.ended)
      .map((engine) => engine.close()),
  );
  for (const database of databases.splice(0)) await database.close();
});

const source = { url: 'https://example.com/provider-docs', checkedAt: '2026-11-02' };
const input: GenerateInput = {
  modelId: 'fixture/oss-video',
  operation: 'text-to-video',
  input: {
    prompt: 'A quiet harbor at dawn.',
    resolution: '720p',
    duration: 5,
  },
};

function makeFixture(adapter: ProviderAdapter) {
  const suffix = randomUUID();
  const routeId = `fixture/${suffix}/video`;
  const deploymentId = `fixture/${suffix}/region`;
  const catalog: Catalog = {
    providers: [{ id: 'fixture', name: 'Fixture provider', website: source.url }],
    deployments: [
      {
        id: deploymentId,
        providerId: 'fixture',
        name: 'Fixture region',
        endpointRegion: 'test-region',
        scope: 'global',
        processingRegions: null,
        storageRegions: null,
        endpointTemplate: null,
        credentialEnv: null,
        source,
      },
    ],
    models: [
      {
        id: input.modelId,
        name: 'OSS fixture video',
        creator: 'Fixture',
        authorProviderIds: [],
        familyId: 'fixture',
        modality: 'video',
        aliases: [],
        openness: 'closed',
        license: 'Fixture only',
        source,
        description: 'Fixture only.',
      },
    ],
    routes: [
      {
        id: routeId,
        modelId: input.modelId,
        deploymentId,
        upstreamModelId: 'fixture-native',
        operations: ['text-to-video'],
        resolutions: ['720p'],
        durations: [5],
        fidelity: 'unknown',
        adapter: adapter.id,
        status: 'documented',
        rates: [{ resolution: '720p', unit: 'output-second', usdMicros: 12 }],
        pricingSource: source,
        source,
      },
    ],
  };
  const planGeneration = (
    _req: GenerateInput,
    options: { executableRouteIds: string[] },
  ): GenerationPlan => ({
    modelId: input.modelId,
    operation: input.operation,
    selectedRouteId: options.executableRouteIds.includes(routeId) ? routeId : null,
    estimateOnly: true,
    notices: [],
    candidates: [
      {
        routeId,
        deploymentId,
        providerId: 'fixture',
        endpointRegion: 'test-region',
        scope: 'global',
        estimatedCostMicros: 60,
        currency: 'USD',
        executable: options.executableRouteIds.includes(routeId),
        reason: options.executableRouteIds.includes(routeId) ? null : 'Not configured.',
        source,
        notices: [],
      },
    ],
  });
  return { catalog, planGeneration };
}

describe.skipIf(!databaseUrl)('OSS core two-stream migrations and SQL compatibility', () => {
  it(
    'initializes only core migrations (001..045 core stream) with zero EE tables or fee columns and executes jobs end-to-end',
    { timeout: 30_000 },
    async () => {
      const db = await isolatedEngineDatabase(databaseUrl!, 'oss_mig');
      databases.push(db);
      const storage = privateStorageFixture();
      const adapter: ProviderAdapter = {
        id: 'alibaba',
        isConfigured: () => true,
        submit: async () => ({ upstreamId: `oss-task-${randomUUID()}` }),
        poll: async (context) => ({
          status: 'succeeded',
          billedCostMicros: 45,
          outputs: [await privateOutputFixture(storage, context.jobId)],
        }),
      };
      const { catalog, planGeneration } = makeFixture(adapter);
      const engine = db.bind(
        createEngine({
          databaseUrl: db.databaseUrl,
          vaultKey: 'ab'.repeat(32),
          storage,
          adapters: [adapter],
          catalog,
          planGeneration,
          pollIntervalMs: 0,
        }),
      );
      engines.push(engine);

      await engine.initialize();

      const applied = (
        await engine.pool.query<{ name: string }>('SELECT name FROM mr_migrations ORDER BY name')
      ).rows.map((r) => r.name);
      expect(applied).toEqual([
        ...CORE_LEGACY_MIGRATION_NAMES,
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
      expect(applied).toContain('034-core.sql');
      expect(applied).toContain('039.sql');
      expect(applied).toContain('041.sql');
      expect(applied).toContain('042.sql');
      expect(applied).toContain('043.sql');
      expect(applied).toContain('044.sql');
      expect(applied).toContain('045.sql');
      expect(applied).toContain('046.sql');
      expect(applied).toContain('047.sql');
      expect(applied).toContain('048.sql');
      expect(applied).toContain('049.sql');
      expect(applied).toContain('050.sql');
      expect(applied).toContain('051.sql');
      expect(applied).toContain('052.sql');
      expect(applied).toContain('053.sql');
      expect(applied).toContain('054.sql');
      expect(applied).toContain('055.sql');
      expect(applied).toContain('056.sql');
      expect(applied).toContain('057.sql');
      expect(applied).toContain('059.sql');
      expect(applied).toContain('060.sql');
      expect(applied).toContain('061.sql');
      expect(applied).not.toContain('040.sql');

      const eeTables = (
        await engine.pool.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables
           WHERE table_schema = current_schema()
             AND table_name IN (
               'mr_payment_orders',
               'mr_payment_events',
               'mr_billing_holds',
               'mr_billing_owners',
               'mr_billing_policies',
               'mr_billing_customers',
               'mr_billing_mandates',
               'mr_billing_recharge_attempts',
               'mr_terms_receipts',
               'mr_aged_cost_reliefs',
               'mr_staff_refund_cases',
               'mr_pending_email_credits',
               'mr_email_otp_challenges',
               'mr_billing_order_receipts',
               'mr_billing_order_card_saves'
             )`,
        )
      ).rows;
      expect(eeTables).toEqual([]);

      const feeCols = (
        await engine.pool.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'mr_jobs'
             AND column_name IN ('fee_admission', 'fee_settlement', 'fee_cost_evidence')`,
        )
      ).rows;
      expect(feeCols).toEqual([]);

      // Verify 041..045 core schema additions exist in OSS mode
      const coreJobCols = (
        await engine.pool.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = current_schema()
             AND table_name = 'mr_jobs'
             AND column_name IN ('cancellation_state', 'outputs_purged_at', 'webhook_url', 'webhook_events')
           ORDER BY column_name`,
        )
      ).rows.map((r) => r.column_name);
      expect(coreJobCols).toEqual([
        'cancellation_state',
        'outputs_purged_at',
        'webhook_events',
        'webhook_url',
      ]);

      const workspaceId = `oss-ws-${randomUUID()}`;
      await engine.ensureWorkspace(workspaceId, 500);

      const readiness = await engine.workspaceReadiness(workspaceId);
      expect(readiness.billingHold).toBe(false);
      expect(readiness.balance.availableMicros).toBe(500);

      // Verify 1f02e23 estimateGeneration works on OSS without mr_billing_holds table
      const estimate = await engine.estimateGeneration(
        {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          input: {
            prompt: 'A quiet harbor at dawn.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          },
          billing: 'managed',
        },
        {
          workspaceId,
          scopes: ['read', 'generate'],
        },
      );
      expect(estimate.workspaceEligibility?.hasActiveBillingHold).toBe(false);

      // Verify 045.sql display profile persistence works on OSS
      const issuer = 'https://identity.example';
      const subject = `oss-user-${randomUUID()}`;
      await engine.accounts.identity(issuer, subject);
      await engine.accounts.updateIdentityProfile(issuer, subject, {
        email: 'oss@example.com',
        handle: 'oss-builder',
        avatarUrl: 'https://avatars.example/oss.png',
      });
      expect(await engine.accounts.getIdentityProfile({ issuer, subject })).toEqual({
        email: 'oss@example.com',
        handle: 'oss-builder',
        avatarUrl: 'https://avatars.example/oss.png',
      });

      await expect(
        engine.submit({
          workspaceId,
          idempotencyKey: `fee-rejected-${randomUUID()}`,
          input: { ...input, feeAcceptance: { policyId: 'p1', policyVersion: 1 } },
        }),
      ).rejects.toMatchObject({ code: 'fee_policy_unavailable', statusCode: 503 });

      const created = await engine.submit({
        workspaceId,
        idempotencyKey: `oss-job-${randomUUID()}`,
        input,
      });
      expect(created.status).toBe('queued');
      expect(created.billing).toBeUndefined();

      const completed = await workUntilJob(
        engine,
        workspaceId,
        created.id,
        (job) =>
          job.status === 'succeeded' &&
          job.settledMicros !== null &&
          job.deliveryStatus === 'available',
      );
      expect(completed.settledMicros).toBe(45);
      expect(completed.outputs).toHaveLength(1);

      const balance = await engine.getBalance(workspaceId);
      expect(balance).toEqual({
        availableMicros: 455,
        reservedMicros: 0,
        currency: 'USD',
      });

      const toCancel = await engine.submit({
        workspaceId,
        idempotencyKey: `oss-cancel-${randomUUID()}`,
        input,
      });
      const cancelled = await engine.cancel(workspaceId, toCancel.id);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.settledMicros).toBe(0);
      expect(await engine.pendingReconciliations({ workspaceId })).toEqual([]);
    },
  );
});

describe('file types that a generation can deliver', () => {
  it('are all allowed by the last migration that lists them', async () => {
    const folder = new URL('../packages/engine/migrations/', import.meta.url);
    const rules: string[][] = [];
    for (const name of (await readdir(folder)).sort()) {
      const rule = (await readFile(new URL(name, folder), 'utf8')).match(
        /ADD CONSTRAINT mr_output_receipts_media_type_check\s+CHECK \(\s*media_type IN \(([^)]*)\)/,
      );
      if (rule) rules.push([...rule[1]!.matchAll(/'([^']+)'/g)].map((match) => match[1]!).sort());
    }
    // Each such migration replaces the whole list, so it must repeat the types that were there.
    expect(rules.at(-1)).toEqual(Object.keys(outputExtensions).sort());
  });
});
