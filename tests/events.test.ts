import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createEngine } from '@media-router/engine';
import { EventStore } from '../packages/engine/src/events.js';
import {
  isPublicAddress,
  resolvePublicTarget,
  type WebhookRequest,
  type WebhookSender,
} from '../packages/engine/src/public-network.js';
import { sealVault, openVault } from '../packages/engine/src/vault.js';

const key = 'ab'.repeat(32);
const publicResolver = async () => [{ address: '1.1.1.1', family: 4 }];

describe('outbound webhook security contracts', () => {
  it('binds vault ciphertext to its owner and produces distinct nonces', () => {
    const encrypted = sealVault(
      { secret: 'synthetic webhook value' },
      key,
      'workspace-a:subscription',
    );
    expect(openVault(encrypted, key, 'workspace-a:subscription')).toEqual({
      secret: 'synthetic webhook value',
    });
    expect(() => openVault(encrypted, key, 'workspace-b:subscription')).toThrow();
    expect(() => openVault(encrypted, 'cd'.repeat(32), 'workspace-a:subscription')).toThrow();
    expect(
      sealVault({ secret: 'synthetic webhook value' }, key, 'workspace-a:subscription'),
    ).not.toBe(encrypted);
  });
  it('rejects private, mapped, link-local, documentation and transition addresses', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '169.254.169.254',
      '100.100.100.200',
      '192.168.1.2',
      '198.18.0.1',
      '203.0.113.5',
      '::1',
      '::ffff:127.0.0.1',
      'fd00::1',
      'fe80::1',
      '2001:0db8::1',
      '2002:7f00:0001::1',
    ])
      expect(isPublicAddress(address), address).toBe(false);
    expect(isPublicAddress('1.1.1.1')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
  });
  it('rejects mixed DNS answers, URL user information, non-HTTPS and unusual ports', async () => {
    await expect(
      resolvePublicTarget('https://hooks.example.com', async () => [
        { address: '1.1.1.1', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ]),
    ).rejects.toThrow(/public/);
    for (const url of [
      'http://hooks.example.com',
      'https://user:password@hooks.example.com',
      'https://hooks.example.com:8443',
      'https://localhost',
      'https://2130706433',
      'https://hooks.example.com/#fragment',
    ])
      await expect(resolvePublicTarget(url, publicResolver)).rejects.toThrow();
    expect(
      (await resolvePublicTarget('https://hooks.example.com/events', publicResolver)).address
        .address,
    ).toBe('1.1.1.1');
  });

  it('prefers verified IPv4 over IPv6 on dual-stack hosts while supporting IPv6-only hosts and still rejecting mixed private addresses', async () => {
    const dualStack = await resolvePublicTarget(
      'https://rr1.googlevideo.example/video',
      async () => [
        { address: '2607:f8b0:4007:1d::6', family: 6 },
        { address: '173.194.26.38', family: 4 },
      ],
    );
    expect(dualStack.address).toEqual({ address: '173.194.26.38', family: 4 });

    const ipv6Only = await resolvePublicTarget('https://v6only.example/video', async () => [
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
    expect(ipv6Only.address).toEqual({ address: '2606:4700:4700::1111', family: 6 });

    await expect(
      resolvePublicTarget('https://mixed-v6.example/video', async () => [
        { address: '173.194.26.38', family: 4 },
        { address: 'fd00::1', family: 6 },
      ]),
    ).rejects.toThrow(/public/);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
async function fixture<T>(
  send: WebhookSender,
  operation: (
    store: EventStore,
    engine: ReturnType<typeof createEngine>,
    workspaceId: string,
  ) => Promise<T>,
) {
  const engine = createEngine({ databaseUrl: databaseUrl! });
  await engine.initialize();
  const workspaceId = `events-${randomUUID()}`;
  await engine.ensureWorkspace(workspaceId, 0);
  const store = new EventStore(engine.pool, { vaultKey: key, resolve: publicResolver, send });
  try {
    return await operation(store, engine, workspaceId);
  } finally {
    await engine.pool.query(
      'DELETE FROM mr_webhook_deliveries WHERE event_id IN (SELECT id FROM mr_events WHERE workspace_id=$1)',
      [workspaceId],
    );
    await engine.pool.query('DELETE FROM mr_events WHERE workspace_id=$1', [workspaceId]);
    await engine.pool.query('DELETE FROM mr_webhook_subscriptions WHERE workspace_id=$1', [
      workspaceId,
    ]);
    await engine.pool.query('DELETE FROM mr_alert_state WHERE workspace_id=$1', [workspaceId]);
    await engine.pool.query('DELETE FROM mr_alert_settings WHERE workspace_id=$1', [workspaceId]);
    await engine.close();
  }
}

async function enqueue(
  store: EventStore,
  engine: ReturnType<typeof createEngine>,
  workspaceId: string,
  id = randomUUID(),
) {
  const client = await engine.pool.connect();
  try {
    await client.query('BEGIN');
    await store.enqueue(client, {
      workspaceId,
      type: 'generation.completed',
      dedupeKey: id,
      data: { jobId: id, status: 'succeeded' },
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

describe.skipIf(!databaseUrl)('transactional events and legacy subscription retirement', () => {
  it('rolls back with the owning transaction, deduplicates repeated transitions, and never fans out to retired subscriptions', async () => {
    const sent: WebhookRequest[] = [];
    await fixture(
      async (request) => {
        sent.push(request);
        return { statusCode: 204 };
      },
      async (store, engine, workspaceId) => {
        const legacySubId = randomUUID();
        await engine.pool.query(
          `INSERT INTO mr_webhook_subscriptions(id,workspace_id,name,url,event_types,secret_ciphertext,enabled)
           VALUES($1,$2,'Legacy Pre-Retirement','https://hooks.example.com/retired',$3,'ciphertext',true)`,
          [legacySubId, workspaceId, JSON.stringify(['generation.completed', 'billing.settled'])],
        );
        const client = await engine.pool.connect();
        try {
          await client.query('BEGIN');
          await store.enqueue(client, {
            workspaceId,
            type: 'generation.completed',
            dedupeKey: 'rollback',
            data: { jobId: 'rollback' },
          });
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }
        expect(
          (
            await engine.pool.query(
              'SELECT count(*)::int AS count FROM mr_events WHERE workspace_id=$1',
              [workspaceId],
            )
          ).rows[0].count,
        ).toBe(0);
        const id = randomUUID();
        await enqueue(store, engine, workspaceId, id);
        await enqueue(store, engine, workspaceId, id);
        const transaction = await engine.pool.connect();
        try {
          await transaction.query('BEGIN');
          await store.enqueue(transaction, {
            workspaceId,
            type: 'billing.settled',
            dedupeKey: id,
            data: { jobId: id, chargedMicros: 10 },
          });
          await transaction.query('COMMIT');
        } finally {
          transaction.release();
        }
        const events = (
          await engine.pool.query<{ type: string }>(
            'SELECT type FROM mr_events WHERE workspace_id=$1 ORDER BY type',
            [workspaceId],
          )
        ).rows;
        expect(events.map((row) => row.type)).toEqual(['billing.settled', 'generation.completed']);
        expect(
          (
            await engine.pool.query(
              'SELECT count(*)::int AS count FROM mr_webhook_deliveries WHERE subscription_id=$1',
              [legacySubId],
            )
          ).rows[0].count,
        ).toBe(0);
        expect(await store.workOnce()).toBe(false);
        expect(sent).toHaveLength(0);
      },
    );
  });

  it('never dispatches pre-existing pending legacy webhook deliveries and resolves active legacy webhook alerts', async () => {
    const sent: WebhookRequest[] = [];
    await fixture(
      async (request) => {
        sent.push(request);
        return { statusCode: 204 };
      },
      async (store, engine, workspaceId) => {
        const legacySubId = randomUUID();
        const legacyEventId = randomUUID();
        await engine.pool.query(
          `INSERT INTO mr_webhook_subscriptions(id,workspace_id,name,url,event_types,secret_ciphertext,enabled)
           VALUES($1,$2,'Pre-Upgrade Active','https://hooks.example.com/retired',$3,'ciphertext',true)`,
          [legacySubId, workspaceId, JSON.stringify(['generation.completed'])],
        );
        await engine.pool.query(
          `INSERT INTO mr_events(id,workspace_id,type,dedupe_key,data)
           VALUES($1,$2,'generation.completed',$3,'{}')`,
          [legacyEventId, workspaceId, `legacy-${legacyEventId}`],
        );
        await engine.pool.query(
          `INSERT INTO mr_webhook_deliveries(id,event_id,subscription_id,status)
           VALUES($1,$2,$3,'pending')`,
          [randomUUID(), legacyEventId, legacySubId],
        );
        await engine.pool.query(
          `INSERT INTO mr_alert_state(workspace_id,alert_key,active,change_count,data)
           VALUES($1,$2,true,1,$3)`,
          [
            workspaceId,
            `webhook:${legacySubId}`,
            JSON.stringify({ kind: 'webhook_delivery', subscriptionId: legacySubId }),
          ],
        );
        await store.configureAlerts(workspaceId, { enabled: true, webhookFailures: true });

        expect(await store.workOnce()).toBe(false);
        expect(sent).toHaveLength(0);

        await store.scanAlerts(true);
        const resolved = (await store.alerts(workspaceId)).find(
          (row) => row.alert_key === `webhook:${legacySubId}`,
        );
        expect(resolved?.active).toBe(false);
      },
    );
  });

  it('emits one alert per condition transition and an explicit resolution', async () => {
    await fixture(
      async () => ({ statusCode: 204 }),
      async (store, engine, workspaceId) => {
        await store.configureAlerts(workspaceId, {
          enabled: true,
          lowBalanceMicros: 10,
          webhookFailures: false,
        });
        await store.scanAlerts(true);
        await store.scanAlerts(true);
        expect((await store.alerts(workspaceId))[0]).toMatchObject({
          alert_key: 'balance',
          active: true,
        });
        expect(
          (
            await engine.pool.query<{ type: string }>(
              'SELECT type FROM mr_events WHERE workspace_id=$1',
              [workspaceId],
            )
          ).rows.map((row) => row.type),
        ).toEqual(['alert.triggered']);
        await engine.pool.query('UPDATE mr_workspaces SET available_micros=20 WHERE id=$1', [
          workspaceId,
        ]);
        await store.scanAlerts(true);
        expect((await store.alerts(workspaceId))[0]).toMatchObject({ active: false });
        expect(
          (
            await engine.pool.query<{ type: string }>(
              'SELECT type FROM mr_events WHERE workspace_id=$1 ORDER BY type',
              [workspaceId],
            )
          ).rows.map((row) => row.type),
        ).toEqual(['alert.resolved', 'alert.triggered']);
      },
    );
  });
  it('tracks rolling spending and key-expiry conditions through resolution', async () => {
    await fixture(
      async () => ({ statusCode: 204 }),
      async (store, engine, workspaceId) => {
        const keyId = randomUUID();
        await engine.pool.query(
          "INSERT INTO mr_api_keys(id,workspace_id,name,token_hash,scopes,expires_at) VALUES($1,$2,'Expiry fixture',$3,$4,now()+interval '30 minutes')",
          [keyId, workspaceId, randomUUID(), JSON.stringify(['read'])],
        );
        const ledgerId = randomUUID();
        await engine.pool.query(
          "INSERT INTO mr_ledger(id,workspace_id,kind,amount_micros,available_delta_micros,reserved_delta_micros) VALUES($1,$2,'settle',15,0,0)",
          [ledgerId, workspaceId],
        );
        await store.configureAlerts(workspaceId, {
          enabled: true,
          spendingLimitMicros: 10,
          keyExpiryHours: 1,
          webhookFailures: false,
        });
        await store.scanAlerts(true);
        const active = (await store.alerts(workspaceId)).filter((row) => row.active);
        expect(active.map((row) => row.data.kind).sort()).toEqual(['key_expiry', 'spending']);
        await engine.pool.query('UPDATE mr_api_keys SET revoked_at=now() WHERE id=$1', [keyId]);
        await engine.pool.query(
          "UPDATE mr_ledger SET created_at=now()-interval '2 days' WHERE id=$1",
          [ledgerId],
        );
        await store.scanAlerts(true);
        expect((await store.alerts(workspaceId)).every((row) => row.active === false)).toBe(true);
        expect(
          (
            await engine.pool.query(
              'SELECT type,count(*)::int AS count FROM mr_events WHERE workspace_id=$1 GROUP BY type',
              [workspaceId],
            )
          ).rows,
        ).toEqual(
          expect.arrayContaining([
            { type: 'alert.triggered', count: 2 },
            { type: 'alert.resolved', count: 2 },
          ]),
        );
      },
    );
  });
});
