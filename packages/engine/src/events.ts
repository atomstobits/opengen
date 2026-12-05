import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  defaultGenerationWebhookEvents,
  type GenerationWebhookEvent,
} from '@media-router/contracts';
import {
  PublicTargetRejectedError,
  resolvePublicTarget,
  sendPublicWebhook,
  type WebhookSender,
  type PublicResolver,
} from './public-network.js';
import {
  loadWebhookKeyRingFromEnv,
  signAdHocWebhook,
  type WebhookKeyRing,
} from './webhook-jwks.js';

export const eventTypes = [
  'generation.started',
  'generation.completed',
  'generation.failed',
  'generation.cancelled',
  'generation.delivery_ready',
  'billing.settled',
  'alert.triggered',
  'alert.resolved',
] as const;
export type EventType = (typeof eventTypes)[number];
export interface OutboxEvent {
  workspaceId: string;
  type: EventType;
  dedupeKey: string;
  data: Record<string, unknown>;
}
export interface AlertSettings {
  enabled: boolean;
  lowBalanceMicros?: number | null;
  spendingLimitMicros?: number | null;
  keyExpiryHours?: number | null;
  webhookFailures: boolean;
}
const retryDelays = [30_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000, 86_400_000];

export class EventStore {
  private lastAlertScan = 0;
  readonly keyRing: WebhookKeyRing;
  constructor(
    readonly pool: Pool,
    private options: {
      vaultKey?: string;
      send?: WebhookSender;
      resolve?: PublicResolver;
      keyRing?: WebhookKeyRing;
    } = {},
  ) {
    this.keyRing = options.keyRing ?? loadWebhookKeyRingFromEnv();
  }
  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Call with the same transaction that commits the job/ledger/alert transition.
   * Legacy workspace webhook subscription fan-out is retired: outbound webhooks
   * are exclusively per-request Ed25519 ad-hoc deliveries via enqueueJobWebhook(). */
  async enqueue(client: PoolClient, event: OutboxEvent): Promise<void> {
    await client.query(
      `INSERT INTO mr_events(id,workspace_id,type,dedupe_key,data)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,type,dedupe_key) DO NOTHING`,
      [randomUUID(), event.workspaceId, event.type, event.dedupeKey, JSON.stringify(event.data)],
    );
  }

  /** Enqueue one ad-hoc per-job Ed25519-signed webhook delivery inside the owning job transition transaction. */
  async enqueueJobWebhook(
    client: PoolClient,
    input: {
      jobId: string;
      workspaceId: string;
      eventType: GenerationWebhookEvent;
      dedupeKey: string;
      webhookUrl: string | null | undefined;
      webhookEvents?: readonly GenerationWebhookEvent[] | null;
      payload: Record<string, unknown>;
    },
  ): Promise<boolean> {
    if (!input.webhookUrl) return false;
    const subscribed = input.webhookEvents?.length
      ? input.webhookEvents
      : defaultGenerationWebhookEvents;
    if (!subscribed.includes(input.eventType)) return false;
    const inserted = await client.query(
      `INSERT INTO mr_job_webhook_deliveries(id,job_id,workspace_id,event_type,dedupe_key,url,payload)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
      [
        randomUUID(),
        input.jobId,
        input.workspaceId,
        input.eventType,
        input.dedupeKey,
        input.webhookUrl,
        JSON.stringify(input.payload),
      ],
    );
    return Boolean(inserted.rowCount);
  }

  async jobWebhookDeliveries(workspaceId: string, jobId?: string) {
    return (
      await this.pool.query(
        `SELECT id,job_id,workspace_id,event_type,dedupe_key,url,status,attempt_count,
        next_attempt_at,last_status_code,last_error_code,delivered_at,created_at,updated_at
        FROM mr_job_webhook_deliveries
        WHERE workspace_id=$1 AND ($2::uuid IS NULL OR job_id=$2::uuid)
        ORDER BY updated_at DESC LIMIT 100`,
        [workspaceId, jobId ?? null],
      )
    ).rows;
  }

  async workOnce(): Promise<boolean> {
    return this.workJobWebhooksOnce();
  }

  /** Deliver one due ad-hoc per-job Ed25519-signed webhook with SSRF guard and retry backoff (up to 8 attempts). */
  async workJobWebhooksOnce(): Promise<boolean> {
    await this.pool.query(
      "UPDATE mr_job_webhook_deliveries SET status='dead',lease_until=NULL,last_error_code='worker_interrupted',updated_at=now() WHERE status='delivering' AND lease_until<now() AND attempt_count>=8",
    );
    const delivery = await this.transaction(async (client) => {
      const { rows } = await client.query<{
        id: string;
        job_id: string;
        workspace_id: string;
        event_type: GenerationWebhookEvent;
        url: string;
        payload: Record<string, unknown>;
        attempt_count: number;
        created_at: Date;
      }>(
        `SELECT id,job_id,workspace_id,event_type,url,payload,attempt_count,created_at
        FROM mr_job_webhook_deliveries
        WHERE attempt_count<8 AND next_attempt_at<=now()
          AND (status='pending' OR (status='delivering' AND lease_until<now()))
        ORDER BY next_attempt_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,
      );
      if (!rows[0]) return null;
      const row = rows[0];
      const claimed = await client.query<{ attempt_count: number }>(
        `UPDATE mr_job_webhook_deliveries
        SET status='delivering',attempt_count=attempt_count+1,lease_until=now()+interval '2 minutes',updated_at=now()
        WHERE id=$1 AND attempt_count<8 AND next_attempt_at<=now()
          AND (status='pending' OR (status='delivering' AND lease_until<now()))
        RETURNING attempt_count`,
        [row.id],
      );
      if (!claimed.rows[0]) return null;
      return { ...row, attempt_count: claimed.rows[0].attempt_count };
    });
    if (!delivery) return false;
    let statusCode: number | null = null,
      errorCode: string | null = null;
    try {
      const signingKey = this.keyRing.signingKey;
      if (!signingKey) {
        errorCode = 'signing_not_configured';
      } else {
        const body = JSON.stringify({
          id: delivery.id,
          jobId: delivery.job_id,
          workspaceId: delivery.workspace_id,
          event: delivery.event_type,
          createdAt: delivery.created_at.toISOString(),
          data: delivery.payload,
        });
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signedHeaders = signAdHocWebhook(signingKey, {
          requestId: delivery.id,
          workspaceId: delivery.workspace_id,
          timestamp,
          rawBody: body,
        });
        const requestPayload = {
          url: delivery.url,
          body,
          headers: { ...signedHeaders },
        };
        let result: { statusCode: number };
        if (this.options.send) {
          await resolvePublicTarget(delivery.url, this.options.resolve, { label: 'Webhook' });
          result = await this.options.send(requestPayload);
        } else {
          result = await sendPublicWebhook(requestPayload, { resolve: this.options.resolve });
        }
        statusCode =
          Number.isInteger(result.statusCode) &&
          result.statusCode >= 100 &&
          result.statusCode <= 599
            ? result.statusCode
            : null;
        if (!statusCode || statusCode < 200 || statusCode >= 300) errorCode = 'http_rejected';
      }
    } catch (error) {
      errorCode =
        error instanceof PublicTargetRejectedError ? 'public_target_rejected' : 'delivery_failed';
    }
    const succeeded = errorCode === null;
    const dead = !succeeded && delivery.attempt_count >= 8;
    await this.pool.query(
      `UPDATE mr_job_webhook_deliveries SET status=$3,last_status_code=$4,last_error_code=$5,lease_until=NULL,
      delivered_at=CASE WHEN $6 THEN now() ELSE delivered_at END,next_attempt_at=now()+($7 * interval '1 millisecond'),updated_at=now()
      WHERE id=$1 AND attempt_count=$2 AND status='delivering'`,
      [
        delivery.id,
        delivery.attempt_count,
        succeeded ? 'delivered' : dead ? 'dead' : 'pending',
        statusCode,
        errorCode,
        succeeded,
        retryDelays[Math.min(delivery.attempt_count - 1, retryDelays.length - 1)]!,
      ],
    );
    return true;
  }

  async getAlertSettings(workspaceId: string) {
    return (
      (
        await this.pool.query(
          'SELECT enabled,low_balance_micros,spending_limit_micros,key_expiry_hours,webhook_failures FROM mr_alert_settings WHERE workspace_id=$1',
          [workspaceId],
        )
      ).rows[0] ?? {
        enabled: false,
        low_balance_micros: null,
        spending_limit_micros: null,
        key_expiry_hours: null,
        webhook_failures: false,
      }
    );
  }
  async configureAlerts(workspaceId: string, settings: AlertSettings) {
    await this.pool.query(
      `INSERT INTO mr_alert_settings(workspace_id,enabled,low_balance_micros,spending_limit_micros,key_expiry_hours,webhook_failures)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(workspace_id) DO UPDATE SET enabled=EXCLUDED.enabled,low_balance_micros=EXCLUDED.low_balance_micros,
      spending_limit_micros=EXCLUDED.spending_limit_micros,key_expiry_hours=EXCLUDED.key_expiry_hours,webhook_failures=EXCLUDED.webhook_failures`,
      [
        workspaceId,
        settings.enabled,
        settings.lowBalanceMicros ?? null,
        settings.spendingLimitMicros ?? null,
        settings.keyExpiryHours ?? null,
        settings.webhookFailures,
      ],
    );
    return this.getAlertSettings(workspaceId);
  }
  async alerts(workspaceId: string) {
    return (
      await this.pool.query(
        'SELECT alert_key,active,data,updated_at FROM mr_alert_state WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 100',
        [workspaceId],
      )
    ).rows;
  }
  private async transition(
    client: PoolClient,
    workspaceId: string,
    key: string,
    active: boolean,
    data: Record<string, unknown>,
  ) {
    await client.query(
      'INSERT INTO mr_alert_state(workspace_id,alert_key,data) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [workspaceId, key, JSON.stringify(data)],
    );
    const row = (
      await client.query(
        'SELECT active,change_count FROM mr_alert_state WHERE workspace_id=$1 AND alert_key=$2 FOR UPDATE',
        [workspaceId, key],
      )
    ).rows[0];
    if (row.active === active) return;
    const version = row.change_count + 1;
    await client.query(
      'UPDATE mr_alert_state SET active=$3,change_count=$4,data=$5,updated_at=now() WHERE workspace_id=$1 AND alert_key=$2',
      [workspaceId, key, active, version, JSON.stringify(data)],
    );
    await this.enqueue(client, {
      workspaceId,
      type: active ? 'alert.triggered' : 'alert.resolved',
      dedupeKey: `${key}:${version}`,
      data: { alertKey: key, ...data },
    });
  }

  /** At most once/minute per worker; DB state makes concurrent scans and restarts safe. */
  async scanAlerts(force = false): Promise<void> {
    if (!force && Date.now() - this.lastAlertScan < 60_000) return;
    this.lastAlertScan = Date.now();
    await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('opengen-alert-scan'))");
      const settings = (
        await client.query(
          'SELECT a.*,w.available_micros FROM mr_alert_settings a JOIN mr_workspaces w ON w.id=a.workspace_id',
        )
      ).rows;
      for (const setting of settings) {
        const conditions = new Map<string, Record<string, unknown>>();
        if (setting.enabled) {
          if (
            setting.low_balance_micros !== null &&
            Number(setting.available_micros) <= Number(setting.low_balance_micros)
          )
            conditions.set('balance', {
              kind: 'low_balance',
              availableMicros: Number(setting.available_micros),
              thresholdMicros: Number(setting.low_balance_micros),
            });
          if (setting.spending_limit_micros !== null) {
            const spent = Number(
              (
                await client.query(
                  "SELECT coalesce(sum(amount_micros),0) AS amount FROM mr_ledger WHERE workspace_id=$1 AND kind='settle' AND created_at>=now()-interval '24 hours'",
                  [setting.workspace_id],
                )
              ).rows[0].amount,
            );
            if (spent >= Number(setting.spending_limit_micros))
              conditions.set('spending', {
                kind: 'spending',
                window: 'rolling_24_hours',
                spentMicros: spent,
                thresholdMicros: Number(setting.spending_limit_micros),
              });
          }
          if (setting.key_expiry_hours !== null) {
            const keys = (
              await client.query(
                "SELECT id,expires_at FROM mr_api_keys WHERE workspace_id=$1 AND revoked_at IS NULL AND expires_at<=now()+($2 * interval '1 hour')",
                [setting.workspace_id, setting.key_expiry_hours],
              )
            ).rows;
            for (const key of keys)
              conditions.set(`key:${key.id}`, {
                kind: 'key_expiry',
                keyId: key.id,
                expiresAt: key.expires_at.toISOString(),
              });
          }
          // Legacy workspace webhook subscriptions (mr_webhook_subscriptions) are retired;
          // omitting them from conditions ensures any previously active legacy webhook alerts
          // automatically resolve on the next scan.
        }
        for (const [key, data] of conditions)
          await this.transition(client, setting.workspace_id, key, true, data);
        const previous = (
          await client.query(
            'SELECT alert_key,data FROM mr_alert_state WHERE workspace_id=$1 AND active=true',
            [setting.workspace_id],
          )
        ).rows;
        for (const row of previous)
          if (!conditions.has(row.alert_key))
            await this.transition(client, setting.workspace_id, row.alert_key, false, {
              ...row.data,
              reason: setting.enabled ? 'condition_cleared' : 'alerts_disabled',
            });
      }
    });
  }
}
