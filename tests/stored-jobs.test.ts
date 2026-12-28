import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEngine,
  loadWebhookKeyRingFromEnv,
  type Engine,
  type ProviderAdapter,
} from '@media-router/engine';
import type { GenerateInput } from '@media-router/contracts';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import {
  pngFixture,
  privateOutputFixture,
  privateReadyInputFixture,
  privateStorageFixture,
} from './helpers/private-storage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('A job stored by a version that took more', () => {
  const storage = privateStorageFixture();
  const workspaceId = `stored-${randomUUID()}`;
  const key = 'stored-job';
  const submitted = vi.fn();
  let database: Awaited<ReturnType<typeof isolatedEngineDatabase>>;
  let engine: Engine;

  beforeEach(async () => {
    submitted.mockClear();
    database = await isolatedEngineDatabase(databaseUrl!, 'stored_jobs');
    const adapter: ProviderAdapter = {
      id: 'byteplus',
      isConfigured: () => true,
      submit: async () => {
        submitted();
        return { status: 'running', upstreamId: 'task' };
      },
      poll: async ({ jobId }) => ({
        status: 'succeeded',
        outputs: [await privateOutputFixture(storage, jobId, 'image/png')],
      }),
    };
    engine = database.bind(
      createEngine({
        databaseUrl: database.databaseUrl,
        vaultKey: '33'.repeat(32),
        storage,
        adapters: [adapter],
        pollIntervalMs: 0,
        webhookResolve: async () => [{ address: '93.184.216.34', family: 4 }],
        webhookKeyRing: loadWebhookKeyRingFromEnv({
          OPENGEN_WEBHOOK_SIGNING_KEYS_JSON: JSON.stringify([
            {
              kid: 'test',
              privateKeyPem: generateKeyPairSync('ed25519').privateKey.export({
                type: 'pkcs8',
                format: 'pem',
              }),
            },
          ]),
        }),
      }),
    );
    await engine.initialize();
    await engine.ensureWorkspace(workspaceId, 10_000_000);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await engine.close();
    await database.close();
  });

  const submit = async () => {
    const { assetKey } = await privateReadyInputFixture(
      engine,
      workspaceId,
      'image/png',
      pngFixture(1024, 1024),
    );
    return engine.submit({
      workspaceId,
      idempotencyKey: key,
      input: {
        modelId: 'bytedance/seedream-5.5',
        operation: 'image-edit',
        billing: 'managed',
        webhookUrl: 'https://hooks.example/generation',
        input: { prompt: 'Warm light', references: [{ type: 'image', asset: { assetKey } }] },
      },
    });
  };
  /** Seedream 5.5 took 14 references before, and takes 10 now. */
  const storeOldInput = async (id: string, minutesAgo = 11) => {
    const { rows } = await engine.pool.query('SELECT input FROM mr_jobs WHERE id=$1', [id]);
    const input = rows[0].input as GenerateInput;
    const old = {
      ...input,
      input: { ...input.input, references: Array(14).fill(input.input.references![0]) },
    };
    const sorted = (value: unknown): unknown =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([name, entry]) => [name, sorted(entry)]),
          )
        : Array.isArray(value)
          ? value.map(sorted)
          : value;
    const hash = createHash('sha256')
      .update(JSON.stringify(sorted(old)))
      .digest('hex');
    await engine.pool.query(
      `UPDATE mr_jobs SET input=$2, request_hash=$3,
         created_at=now()-$4*interval '1 minute' WHERE id=$1`,
      [id, JSON.stringify(old), hash, minutesAgo],
    );
    await engine.pool.query(
      'UPDATE mr_input_preparations SET input=$2, request_hash=$3 WHERE job_id=$1',
      [id, JSON.stringify(old), hash],
    );
    return old;
  };
  const due = () => engine.pool.query('UPDATE mr_jobs SET next_poll_at=now()');
  const count = async (sql: string, id: string) =>
    Number((await engine.pool.query(`SELECT count(*) FROM ${sql}`, [id])).rows[0].count);

  it('ends without a charge when this version cannot send it', async () => {
    const before = await engine.getBalance(workspaceId);
    const { id, reservedMicros } = await submit();
    expect(reservedMicros).toBeGreaterThan(0);
    await storeOldInput(id);
    await engine.workOnce();
    expect(await engine.getJob(workspaceId, id)).toMatchObject({
      status: 'failed',
      attemptCount: 0,
      settledMicros: 0,
      structuredError: {
        code: 'invalid_input',
        recovery: 'edit_request',
        message: 'input.references: Too many image references (limit: 10; received: 14)',
      },
    });
    expect(await engine.getBalance(workspaceId)).toEqual(before);
    expect(submitted).not.toHaveBeenCalled();
    expect(await count('mr_attempts WHERE job_id=$1', id)).toBe(0);
    expect(
      await count(
        'mr_dispatch_slots WHERE job_id=$1 AND (submission_intent_at IS NOT NULL OR released_at IS NULL)',
        id,
      ),
    ).toBe(0);
    expect(await count("mr_events WHERE type='generation.failed' AND data->>'jobId'=$1", id)).toBe(
      1,
    );
    expect(
      await count(
        "mr_job_webhook_deliveries WHERE event_type='generation.failed' AND job_id=$1",
        id,
      ),
    ).toBe(1);
  });

  it('waits while the job can come from a newer version', async () => {
    const { id } = await submit();
    await storeOldInput(id, 0);
    await engine.workOnce();
    expect(await engine.getJob(workspaceId, id)).toMatchObject({
      status: 'queued',
      settledMicros: null,
      structuredError: { code: 'input_preparation_unavailable' },
    });
  });

  it('is still tried again after an outage, however old it is', async () => {
    const { id } = await submit();
    await engine.pool.query("UPDATE mr_jobs SET created_at=now()-interval '1 day'");
    const outage = vi.spyOn(storage, 'sign').mockRejectedValue(new Error('Storage is down.'));
    await engine.workOnce();
    expect(await engine.getJob(workspaceId, id)).toMatchObject({
      status: 'queued',
      structuredError: { code: 'input_preparation_unavailable' },
    });
    outage.mockRestore();
    await due();
    await engine.workOnce();
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it('stays readable, and is delivered and charged, when it was already sent', async () => {
    const { id, reservedMicros } = await submit();
    await workUntilJob(engine, workspaceId, id, ({ status }) => status === 'running');
    const input = await storeOldInput(id);
    const job = await workUntilJob(
      engine,
      workspaceId,
      id,
      ({ settledMicros }) => settledMicros !== null,
      20,
    );
    expect(job).toMatchObject({ status: 'succeeded', input });
    expect(job.settledMicros).toBeGreaterThan(0);
    expect(job.settledMicros).toBeLessThanOrEqual(reservedMicros);
    expect(await engine.lookupJob(workspaceId, key)).toMatchObject({ id, input });
    expect(await engine.listJobs(workspaceId)).toMatchObject([{ id, input }]);
    expect(await engine.submit({ workspaceId, idempotencyKey: key, input })).toMatchObject({ id });
    expect(submitted).toHaveBeenCalledTimes(1);
  });
});
