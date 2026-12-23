import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWorkerLoop } from '../apps/server/src/worker-turn';
import { EventStore } from '../packages/engine/src/events';
import { sendPublicWebhook } from '../packages/engine/src/public-network';
import {
  createWebhookKeyRing,
  generateWebhookSigningKey,
} from '../packages/engine/src/webhook-jwks';

// Anyone can choose the address that receives a webhook, so the receiver can answer with anything. A
// real server answers here, byte for byte. Only the DNS answer and the socket's destination are
// replaced: the sender, the retry rules and the worker loop are the ones that production uses.
type Answer = (socket: Socket) => void;
const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
const ok = 'HTTP/1.1 200 OK\r\n';
const switching =
  'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n';
const accepted: Answer = (socket) => socket.end('HTTP/1.1 204 No Content\r\n\r\n');
const switches: Answer = (socket) => socket.end(switching);

const answers = new Map<string, Answer>();
const received: string[] = [];
const sockets = new Set<Socket>();
const server = createServer((socket) => {
  sockets.add(socket);
  socket.on('error', () => undefined);
  socket.on('close', () => sockets.delete(socket));
  socket.once('data', (head) => {
    const path = head.toString('latin1').split(' ')[1]!;
    received.push(path);
    const answer = answers.get(path);
    if (typeof answer === 'function') answer(socket);
    else socket.destroy();
  });
});
/** Registers an answer, and returns the address that gives it. */
function receiver(answer: Answer): string {
  const path = `/${randomUUID()}`;
  answers.set(path, answer);
  return `https://hooks.example${path}`;
}
const send = (answer: Answer) =>
  sendPublicWebhook({ url: receiver(answer), body: '{}', headers: {} }, { resolve });
/** The outcome, or `still waiting` after 2 seconds, so that a hang fails instead of blocking. */
const outcome = <T>(work: Promise<T>) =>
  Promise.race([
    work.catch((error: Error) => ({ failed: error.message })),
    new Promise<'still waiting'>((done) => setTimeout(done, 2_000, 'still waiting')),
  ]);
const failed = { failed: expect.any(String) };

beforeAll(async () => {
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
});
beforeEach(() => {
  vi.spyOn(https, 'request').mockImplementation(((
    url: URL,
    options: https.RequestOptions,
    done: Parameters<typeof httpRequest>[1],
  ) =>
    httpRequest(
      {
        host: '127.0.0.1',
        port: (server.address() as AddressInfo).port,
        path: url.pathname,
        method: options.method,
        headers: { ...options.headers, host: url.host },
        signal: options.signal,
        agent: false,
      },
      done,
    )) as unknown as typeof https.request);
  syncBuiltinESMExports();
});
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  answers.clear();
  received.length = 0;
});
afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise((closed) => server.close(closed));
});

describe('sending a webhook to a receiver that answers badly', () => {
  it('does not wait for a receiver that switches to another protocol', async () => {
    expect(await outcome(send(switches))).toEqual(failed);
    expect(await outcome(send((socket) => socket.write(switching)))).toEqual(failed);
  });

  it.each<[string, Answer]>([
    ['the body', (s) => s.end(`${ok}Content-Length: 100\r\n\r\nhalf`)],
    ['a chunk', (s) => s.end(`${ok}Transfer-Encoding: chunked\r\n\r\n64\r\nhalf`)],
    ['the headers', (s) => s.end(`${ok}Content-Le`)],
    [
      'the body, with a reset',
      (s) => s.write(`${ok}Content-Length: 100\r\n\r\nhalf`, () => s.resetAndDestroy()),
    ],
  ])('counts an answer that is cut off in %s as failed', async (_where, answer) => {
    expect(await outcome(send(answer))).toEqual(failed);
  });

  it.each<[string, Answer]>([
    ['never answers', () => undefined],
    ['stops half way', (s) => s.write(`${ok}Content-Length: 100\r\n\r\nhalf`)],
    ['only says that an answer will follow', (s) => s.write('HTTP/1.1 103 Early Hints\r\n\r\n')],
    [
      'sends a little at a time',
      (s) => {
        s.write(`${ok}Content-Length: 5000\r\n\r\n`);
        const more = setInterval(() => s.write('x'), 20);
        s.on('close', () => clearInterval(more));
      },
    ],
  ])('stops after 10 seconds when the receiver %s', async (_what, answer) => {
    // Only the 10 second limit is shortened. With any other limit, this test keeps waiting.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms === 10_000 ? 200 : ms));
    const started = performance.now();
    expect(await outcome(send(answer))).toEqual(failed);
    expect(performance.now() - started).toBeGreaterThan(150);
  });

  it.each<[string, number, Answer]>([
    ['without a body', 204, accepted],
    ['with a body', 200, (s) => s.end(`${ok}Content-Length: 2\r\n\r\nok`)],
    ['that ends when the connection closes', 200, (s) => s.end(`${ok}Connection: close\r\n\r\nok`)],
    [
      'before a reset',
      200,
      (s) => s.write(`${ok}Content-Length: 2\r\n\r\nok`, () => s.resetAndDestroy()),
    ],
    ['that refuses', 503, (s) => s.end('HTTP/1.1 503 Busy\r\nContent-Length: 0\r\n\r\n')],
  ])('still reports a complete answer %s', async (_what, statusCode, answer) => {
    expect(await outcome(send(answer))).toEqual({ statusCode });
  });
});

describe('a worker that delivers to a receiver that answers badly', () => {
  let db: PGlite;
  const query = async (sql: string, params?: unknown[]) => {
    const result = await db.query(sql, params);
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  const pool = { query, connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
  // The default sender, as in production.
  const store = new EventStore(pool, {
    resolve,
    keyRing: createWebhookKeyRing([generateWebhookSigningKey('sender-test-v1')]),
  });
  const jobId = randomUUID();
  beforeAll(async () => {
    // Not earlier: starting it holds up the timers of the tests above.
    db = new PGlite();
    for (const name of ['001', '002', '003', '014', '043'])
      await db.exec(
        await readFile(
          new URL(`../packages/engine/migrations/${name}.sql`, import.meta.url),
          'utf8',
        ),
      );
    await query("INSERT INTO mr_workspaces(id,available_micros) VALUES('hooks',0)");
    await query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,status,input,route_snapshot,deployment_snapshot,reserved_micros)
       VALUES($1,'hooks','key','hash','succeeded','{}','{}','{}',0)`,
      [jobId],
    );
  });
  afterEach(() => query('DELETE FROM mr_job_webhook_deliveries'));
  afterAll(() => db.close());

  /** Queues a delivery that has been due for this many seconds. The longest wait goes first. */
  async function enqueue(answer: Answer, dueForSeconds: number): Promise<string> {
    const url = receiver(answer);
    await store.enqueueJobWebhook(await pool.connect(), {
      jobId,
      workspaceId: 'hooks',
      eventType: 'generation.completed',
      dedupeKey: url,
      webhookUrl: url,
      payload: { jobId, status: 'succeeded' },
    });
    await query(
      "UPDATE mr_job_webhook_deliveries SET next_attempt_at=now()-($2 * interval '1 second') WHERE url=$1",
      [url, dueForSeconds],
    );
    return url;
  }
  const delivery = async (url: string) =>
    (
      await query(
        `SELECT status,attempt_count,last_status_code,last_error_code,lease_until,
         round(extract(epoch FROM next_attempt_at-updated_at))::int AS retry_in_seconds
         FROM mr_job_webhook_deliveries WHERE url=$1`,
        [url],
      )
    ).rows[0];

  it.each<[string, Answer]>([
    ['switches to another protocol', switches],
    ['cuts its answer off', (s) => s.end(`${ok}Content-Length: 100\r\n\r\nhalf`)],
  ])('retries as usual when the receiver %s', async (_what, answer) => {
    const url = await enqueue(answer, 1);
    expect(await outcome(store.workOnce())).toBe(true);
    expect(await delivery(url)).toEqual({
      status: 'pending',
      attempt_count: 1,
      last_status_code: null,
      last_error_code: 'delivery_failed',
      lease_until: null,
      retry_in_seconds: 30,
    });
    // The eighth failure is the last one.
    await query(
      'UPDATE mr_job_webhook_deliveries SET attempt_count=7,next_attempt_at=now() WHERE url=$1',
      [url],
    );
    expect(await outcome(store.workOnce())).toBe(true);
    expect(await delivery(url)).toMatchObject({ status: 'dead', attempt_count: 8 });
  });

  it('goes on to the other deliveries, the alerts and a clean stop', async () => {
    const bad = await enqueue(switches, 60);
    const good = await enqueue(accepted, 1);
    const scanAlerts = vi.spyOn(store, 'scanAlerts');
    const shutdown = new AbortController();
    const stopped = runWorkerLoop(
      { workOnce: async () => false, events: store } as unknown as Parameters<
        typeof runWorkerLoop
      >[0],
      { signal: shutdown.signal, concurrency: 1, idleDelayMs: 10, maintenanceIntervalMs: 10 },
    ).then(() => 'stopped');
    try {
      await vi.waitFor(() => expect(scanAlerts).toHaveBeenCalled(), 2_000);
      expect(received).toEqual([new URL(bad).pathname, new URL(good).pathname]);
      expect(await delivery(good)).toMatchObject({ status: 'delivered', last_status_code: 204 });
      expect(await delivery(bad)).toMatchObject({ status: 'pending', attempt_count: 1 });
    } finally {
      shutdown.abort();
    }
    expect(await outcome(stopped)).toBe('stopped');
  });
});
