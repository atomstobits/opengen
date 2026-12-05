import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { EventStore } from '../packages/engine/src/events.js';
import type { WebhookRequest, WebhookSender } from '../packages/engine/src/public-network.js';
import {
  createWebhookKeyRing,
  generateWebhookSigningKey,
} from '../packages/engine/src/webhook-jwks.js';

// Reuse one WASM runtime; every fixture still owns a fresh SQL schema.
let localDb: PGlite | undefined;
afterAll(async () => {
  await localDb?.close();
});

async function fixture(
  run: (store: EventStore, pool: Pool, workspaceId: string) => Promise<void>,
  send: WebhookSender = async () => ({ statusCode: 204 }),
) {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const db = databaseUrl ? new Pool({ connectionString: databaseUrl }) : (localDb ??= new PGlite());
  const native = databaseUrl ? await (db as Pool).connect() : null;
  const schema = `webhook_retire_${randomUUID().replaceAll('-', '')}`;
  const query = native
    ? native.query.bind(native)
    : async (sql: string, params?: unknown[]) => {
        const result = await (db as PGlite).query(sql, params);
        return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
      };
  const pool = { query, connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
  try {
    await query(`CREATE SCHEMA ${schema}`);
    await query(`SET search_path TO ${schema}`);
    const exec = native ? query : (sql: string) => (db as PGlite).exec(sql);
    for (const name of ['001', '002', '003', '014', '043'])
      await exec(
        await readFile(
          new URL(`../packages/engine/migrations/${name}.sql`, import.meta.url),
          'utf8',
        ),
      );
    const workspaceId = `hooks-${randomUUID()}`;
    await query('INSERT INTO mr_workspaces(id,available_micros) VALUES($1,0)', [workspaceId]);
    const keyRing = createWebhookKeyRing([generateWebhookSigningKey('retire-test-v1')]);
    await run(
      new EventStore(pool, {
        resolve: async () => [{ address: '1.1.1.1', family: 4 }],
        send,
        keyRing,
      }),
      pool,
      workspaceId,
    );
  } finally {
    await query('SET search_path TO public');
    await query(`DROP SCHEMA ${schema} CASCADE`);
    if (native) {
      native.release();
      await (db as Pool).end();
    }
  }
}

describe('legacy workspace webhook subscription retirement', () => {
  it('stops fan-out and delivery for pre-existing legacy subscriptions while still delivering per-job Ed25519 webhooks', async () => {
    const sent: WebhookRequest[] = [];
    await fixture(
      async (store, pool, workspaceId) => {
        const legacySubId = randomUUID();
        const legacyEventId = randomUUID();
        const jobId = randomUUID();

        // Simulate a pre-retirement active subscription, pending legacy delivery, and active alert.
        await pool.query(
          `INSERT INTO mr_webhook_subscriptions(id,workspace_id,name,url,event_types,secret_ciphertext,enabled)
           VALUES($1,$2,'Legacy Hook','https://hooks.example.com/retired',$3,'ciphertext',true)`,
          [legacySubId, workspaceId, JSON.stringify(['generation.completed', 'billing.settled'])],
        );
        await pool.query(
          `INSERT INTO mr_events(id,workspace_id,type,dedupe_key,data)
           VALUES($1,$2,'generation.completed',$3,'{}')`,
          [legacyEventId, workspaceId, `legacy-${legacyEventId}`],
        );
        await pool.query(
          `INSERT INTO mr_webhook_deliveries(id,event_id,subscription_id,status)
           VALUES($1,$2,$3,'pending')`,
          [randomUUID(), legacyEventId, legacySubId],
        );
        await pool.query(
          `INSERT INTO mr_alert_state(workspace_id,alert_key,active,change_count,data)
           VALUES($1,$2,true,1,$3)`,
          [
            workspaceId,
            `webhook:${legacySubId}`,
            JSON.stringify({ kind: 'webhook_delivery', subscriptionId: legacySubId }),
          ],
        );
        await store.configureAlerts(workspaceId, { enabled: true, webhookFailures: true });

        // New transactional mr_events do NOT fan out into mr_webhook_deliveries.
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await store.enqueue(client, {
            workspaceId,
            type: 'billing.settled',
            dedupeKey: randomUUID(),
            data: { jobId, chargedMicros: 10 },
          });
          await client.query('COMMIT');
        } finally {
          client.release();
        }
        const legacyDeliveryCount = (
          await pool.query<{ count: number }>(
            'SELECT count(*)::int AS count FROM mr_webhook_deliveries WHERE subscription_id=$1',
            [legacySubId],
          )
        ).rows[0]!.count;
        expect(legacyDeliveryCount).toBe(1);

        // workOnce() must never dispatch the pre-existing pending legacy delivery.
        expect(await store.workOnce()).toBe(false);
        expect(sent).toHaveLength(0);

        // Alert scan clears previously active legacy subscription alerts cleanly.
        await store.scanAlerts(true);
        const legacyAlert = (await store.alerts(workspaceId)).find(
          (row) => row.alert_key === `webhook:${legacySubId}`,
        );
        expect(legacyAlert?.active).toBe(false);

        // Per-job Ed25519 ad-hoc webhooks continue delivering normally.
        await pool.query(
          `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,status,input,route_snapshot,deployment_snapshot,reserved_micros)
           VALUES($1,$2,$3,'hash','succeeded','{}','{}','{}',0)`,
          [jobId, workspaceId, `key-${jobId}`],
        );
        const jobClient = await pool.connect();
        try {
          await jobClient.query('BEGIN');
          await store.enqueueJobWebhook(jobClient, {
            jobId,
            workspaceId,
            eventType: 'generation.completed',
            dedupeKey: `job-wh-${jobId}`,
            webhookUrl: 'https://hooks.example.com/per-job-ed25519',
            webhookEvents: ['generation.completed'],
            payload: { jobId, status: 'succeeded' },
          });
          await jobClient.query('COMMIT');
        } finally {
          jobClient.release();
        }
        expect(await store.workOnce()).toBe(true);
        expect(sent.map((request) => request.url)).toEqual([
          'https://hooks.example.com/per-job-ed25519',
        ]);
        expect(sent[0]?.headers['X-OpenGen-Webhook-Signature']).toBeTruthy();
      },
      async (request) => {
        sent.push(request);
        return { statusCode: 204 };
      },
    );
  });
});
