import { createHash, randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  createDefaultWorldSessionAdapters,
  createEngine,
  createGoogleWorldSessionAdapter,
  createPublicPinnedWebSocket,
  type PublicWebSocketConnector,
  type WorldSessionAdapter,
} from '@media-router/engine';
import { attachManagedWorldSessionRelay } from '../apps/server/src/world-session-relay.js';

const GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const PROVIDER_ENV = { FAL_KEY: 'test-fal-secret', GEMINI_API_KEY: 'test-gemini-secret' };
const SESSION_ID = '0b9d6c1e-5b0f-4c53-9f0f-0d6f1c0a7b11';
// 57,600 video tokens * $17.50/1M + 400 input tokens * $1.50/1M.
const TEN_SECOND_USAGE = {
  total_input_tokens: 400,
  total_output_tokens: 57_600,
  total_tokens: 58_000,
  output_tokens_by_modality: [{ modality: 'video', tokens: 57_600 }],
};
const TEN_SECOND_COST = 1_008_600;

/** The shape in Google's API reference: usage belongs to the nested `interaction` resource. */
function completedEvent(usage?: Record<string, unknown>): Record<string, unknown> {
  return {
    event_type: 'interaction.completed',
    interaction: { id: 'inter-1', status: 'completed', ...(usage ? { usage } : {}) },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Google as seen in production: a live session refuses /cancel and its status cannot be read. */
function googleWithUnreadableStatus(calls: string[] = []): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.replace(GOOGLE, '')}`);
    if (url === GOOGLE && method === 'POST') return json({ id: 'inter-1' });
    if (url.endsWith('/auth_tokens')) return json({ auth_token: 'auth_tokens/ephem-1' });
    if (url.endsWith('/cancel')) return json({ error: { code: 400 } }, 400);
    if (url === `${GOOGLE}/inter-1` && method === 'GET') return json({ error: { code: 500 } }, 500);
    throw new Error(`Unexpected request: ${method} ${url}`);
  }) as unknown as typeof fetch;
}

/** A live connection that answers with the given events and then closes. */
function liveSocket(events: Record<string, unknown>[], sent: string[] = []) {
  return vi.fn(async () => ({
    sendText(data: string) {
      sent.push((JSON.parse(data) as { event_type: string }).event_type);
    },
    close() {},
    async *messages() {
      for (const event of events) yield { type: 'text' as const, data: JSON.stringify(event) };
    },
  })) as unknown as PublicWebSocketConnector;
}

const refusedLiveSocket: PublicWebSocketConnector = async () => {
  throw new Error('connection refused');
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A local stand-in for Google's live endpoint, reached through the real connector. */
async function fakeGoogleServer() {
  const received: string[] = [];
  const server = createServer();
  const upgraded = new Set<Duplex>();
  server.on('upgrade', (req, socket) => {
    upgraded.add(socket);
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.on('error', () => {});
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      // Client frames here are masked and shorter than 126 bytes.
      while (buffer.length >= 6 && buffer.length >= 6 + (buffer[1]! & 0x7f)) {
        const length = buffer[1]! & 0x7f;
        const mask = buffer.subarray(2, 6);
        const payload = buffer.subarray(6, 6 + length).map((byte, i) => byte ^ mask[i % 4]!);
        const isText = (buffer[0]! & 0x0f) === 1;
        buffer = buffer.subarray(6 + length);
        if (!isText) continue;
        const type = (JSON.parse(Buffer.from(payload).toString()) as { event_type: string })
          .event_type;
        received.push(type);
        if (type !== 'interaction.complete') continue;
        const answer = Buffer.from(JSON.stringify(completedEvent(TEN_SECOND_USAGE)));
        socket.write(
          Buffer.concat([
            Buffer.from([0x81, 126, answer.length >> 8, answer.length & 255]),
            answer,
          ]),
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    for (const socket of upgraded) socket.destroy();
    await closed;
  });
  const { port } = server.address() as AddressInfo;
  const connector = createPublicPinnedWebSocket({
    resolve: async () => [{ address: '142.250.72.10', family: 4 }],
    httpsRequest: ((_url: URL, options: { headers: Record<string, string> }) =>
      httpRequest({
        host: '127.0.0.1',
        port,
        headers: options.headers,
      })) as never,
  });
  return { received, connector };
}

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe('Genie 4 teardown when Google cannot report the session status', () => {
  const route = catalog.routes.find((r) => r.id === 'google-undisclosed/google-genie-4')!;
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
  const context = {
    sessionId: 'sess-1',
    workspaceId: 'ws-1',
    route,
    deployment,
    input: {
      modelId: 'google/genie-4',
      operation: 'world-session' as const,
      input: { prompt: 'Private prompt', maxDurationSeconds: 10 },
    },
    env: PROVIDER_ENV,
    upstreamSessionId: 'inter-1',
  };

  it('still completes the session over the live connection and reads the nested usage', async () => {
    const sent: string[] = [];
    const adapter = createGoogleWorldSessionAdapter({
      env: PROVIDER_ENV,
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: liveSocket(
        [{ event_type: 'interaction.connected' }, completedEvent(TEN_SECOND_USAGE)],
        sent,
      ),
    });
    expect(await adapter.teardown(context)).toEqual({
      confirmed: true,
      billedCostMicros: TEN_SECOND_COST,
      supplierCostMicros: TEN_SECOND_COST,
    });
    expect(sent).toEqual(['interaction.connect', 'interaction.complete']);
  });

  it('stays unconfirmed and says why when the live connection is refused too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const adapter = createGoogleWorldSessionAdapter({
      env: PROVIDER_ENV,
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: liveSocket([
        { event_type: 'error', error: { code: 'failed_precondition', message: 'Private prompt' } },
      ]),
    });
    expect(await adapter.teardown(context)).toEqual({ confirmed: false, retryable: true });
    const line = String(warn.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      event: 'world_session.google_teardown_incomplete',
      sessionId: 'sess-1',
      cancelStatus: 400,
      getStatus: 500,
      interactionStatus: null,
      wsOutcome: 'closed',
      wsErrorCode: 'failed_precondition',
      recheckStatus: 500,
    });
    expect(line).not.toContain('Private prompt');
    expect(line).not.toContain('test-gemini-secret');
  });
});

function makePool(db: PGlite): Pool {
  const query = async (text: string, values?: unknown[]) => {
    if (!values?.length) {
      const last = (await db.exec(text)).at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const result = await db.query(text, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  return {
    query,
    connect: async () => ({ query, release() {} }),
    end: async () => {},
  } as unknown as Pool;
}

async function setup(options: {
  fetch: typeof fetch;
  connectWebSocket: PublicWebSocketConnector;
  falTeardown?: WorldSessionAdapter['teardown'];
}) {
  const db = new PGlite();
  cleanups.push(() => db.close());
  const pool = makePool(db);
  let nowMs = Date.parse('2026-12-16T12:00:00.000Z');
  const engine = createEngine({
    databaseUrl: 'postgres://pglite/test',
    pool,
    publicUrl: 'https://opengen.example',
    vaultKey: '00'.repeat(32),
    providerEnv: PROVIDER_ENV,
    providerFetch: options.fetch,
    worldSessionAdapters: createDefaultWorldSessionAdapters({
      env: PROVIDER_ENV,
      fetch: options.fetch,
      connectWebSocket: options.connectWebSocket,
    }).map((adapter) =>
      adapter.id === 'fal' && options.falTeardown
        ? { ...adapter, teardown: options.falTeardown }
        : adapter,
    ),
    worldSessionClock: () => new Date(nowMs),
  });
  await engine.initialize();
  await engine.ensureWorkspace('ws-world', 50_000_000);
  let started = 0;
  return {
    engine,
    pool,
    now: () => new Date(nowMs),
    advanceSeconds: (seconds: number) => {
      nowMs += seconds * 1_000;
    },
    /** Starts a session and, unless told otherwise, connects its relay as the player does. */
    async startGenie(
      maxDurationSeconds = 10,
      options: { connect?: boolean; connectAfterSeconds?: number } = {},
    ) {
      started += 1;
      const created = await engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: `genie-${started}`,
        input: {
          modelId: 'google/genie-4',
          input: { prompt: 'Misty castle', maxDurationSeconds },
        },
      });
      const signal = (await engine.signalWorldSession('ws-world', created.id, {
        action: 'activate',
        transport: 'websocket',
      })) as { relayToken: string };
      nowMs += (options.connectAfterSeconds ?? 0) * 1_000;
      if (options.connect !== false) {
        await engine.claimManagedGoogleRelay(created.id, signal.relayToken);
      }
      return created.id;
    },
    async state(id: string) {
      const row = (
        await pool.query(
          `SELECT s.status, s.reconciliation_required AS held, s.settled_micros, s.reserved_micros,
                  s.next_poll_at, s.error, l.state AS slot, l.release_evidence AS evidence
             FROM mr_world_sessions s JOIN mr_world_session_slots l ON l.world_session_id = s.id
            WHERE s.id = $1`,
          [id],
        )
      ).rows[0]!;
      return {
        status: row.status as string,
        held: row.held as boolean,
        settledMicros: row.settled_micros === null ? null : Number(row.settled_micros),
        reservedMicros: Number(row.reserved_micros),
        nextPollAt: new Date(row.next_poll_at),
        error: row.error as string | null,
        slot: row.slot as string,
        evidence: row.evidence as string | null,
      };
    },
    /** Runs the worker's settlement lane until it has nothing due. */
    async work() {
      let turns = 0;
      while (turns < 20 && (await engine.workWorldSessionsOnce())) turns += 1;
      return turns;
    },
  };
}

describe('ending a managed Genie 4 session', () => {
  it("settles exactly from Google's own completed event without asking Google again", async () => {
    const calls: string[] = [];
    const world = await setup({
      fetch: googleWithUnreadableStatus(calls),
      connectWebSocket: refusedLiveSocket,
    });
    const id = await world.startGenie();
    calls.length = 0;
    world.advanceSeconds(10);
    const ended = await world.engine.endWorldSession('ws-world', id, {
      endedAt: world.now(),
      terminalEvent: completedEvent(TEN_SECOND_USAGE),
    });
    expect(ended).toMatchObject({ status: 'settled', settledMicros: TEN_SECOND_COST });
    expect(calls).toEqual([]);
    expect(await world.state(id)).toMatchObject({
      slot: 'released',
      evidence: 'confirmed_terminal',
    });
    expect(await world.engine.getBalance('ws-world')).toMatchObject({
      availableMicros: 50_000_000 - TEN_SECOND_COST,
      reservedMicros: 0,
    });
  });

  it('frees the place at once when the completed event has no usage, then bills the seconds served', async () => {
    const world = await setup({
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: refusedLiveSocket,
    });
    const id = await world.startGenie(30);
    world.advanceSeconds(4);
    const stoppedAt = world.now();
    // The relay waited three more seconds for Google's answer: the customer does not pay for them.
    world.advanceSeconds(3);
    await world.engine.endWorldSession('ws-world', id, {
      endedAt: stoppedAt,
      terminalEvent: completedEvent(),
    });
    expect(await world.state(id)).toMatchObject({ status: 'ended', slot: 'released' });
    world.advanceSeconds(601);
    await world.work();
    // 4 s * 100,800 micro-USD + 3 prompt tokens * 1.5, rounded up.
    expect(await world.state(id)).toMatchObject({ status: 'settled', settledMicros: 403_205 });
  });

  it('does not take any other event as proof that Google ended the session', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = await setup({
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: refusedLiveSocket,
    });
    const id = await world.startGenie();
    world.advanceSeconds(5);
    await world.engine.endWorldSession('ws-world', id, {
      endedAt: world.now(),
      terminalEvent: { event_type: 'step.delta', interaction: { usage: TEN_SECOND_USAGE } },
    });
    expect(await world.state(id)).toMatchObject({
      status: 'closing',
      slot: 'occupied',
      settledMicros: null,
    });
  });

  it('keeps the place while Google may still be running the session, and frees it after its hard cap', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = await setup({
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: refusedLiveSocket,
    });
    const id = await world.startGenie(10);
    world.advanceSeconds(10);
    await world.engine.endWorldSession('ws-world', id);
    // Google's cap (120 s) counts from the last moment the session could have started.
    world.advanceSeconds(120);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'closing', slot: 'occupied' });
    world.advanceSeconds(60);
    await world.work();
    expect(await world.state(id)).toMatchObject({
      status: 'ended',
      held: false,
      slot: 'released',
      evidence: 'provider_lifetime_elapsed',
      settledMicros: null,
    });
    world.advanceSeconds(601);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'settled', settledMicros: 1_008_005 });
    expect((await world.engine.getBalance('ws-world')).reservedMicros).toBe(0);
  });

  it('clears a session that an earlier release left held, and lets new sessions start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = await setup({
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: refusedLiveSocket,
    });
    const held = [await world.startGenie(), await world.startGenie()];
    world.advanceSeconds(10);
    for (const id of held) await world.engine.endWorldSession('ws-world', id);
    world.advanceSeconds(8 * 3_600);
    await world.pool.query(
      `UPDATE mr_world_sessions
          SET reconciliation_required = true, next_poll_at = $1,
              error = 'Upstream session teardown could not be confirmed; held for operator reconciliation.'`,
      [new Date(world.now().getTime() - 3_600_000)],
    );
    await expect(world.startGenie()).rejects.toMatchObject({ statusCode: 429 });

    await world.work();
    for (const id of held) {
      expect(await world.state(id)).toMatchObject({
        status: 'ended',
        held: false,
        slot: 'released',
        error: null,
      });
    }
    await expect(world.startGenie()).resolves.toEqual(expect.any(String));
    world.advanceSeconds(601);
    await world.work();
    for (const id of held) {
      expect(await world.state(id)).toMatchObject({ status: 'settled', settledMicros: 1_008_005 });
    }
  });

  it('accepts the completed event for a session that is already held', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const world = await setup({
      fetch: googleWithUnreadableStatus(),
      connectWebSocket: refusedLiveSocket,
    });
    const id = await world.startGenie();
    world.advanceSeconds(10);
    await world.engine.endWorldSession('ws-world', id);
    await world.pool.query('UPDATE mr_world_sessions SET reconciliation_required = true');
    await world.engine.endWorldSession('ws-world', id, {
      endedAt: world.now(),
      terminalEvent: completedEvent(TEN_SECOND_USAGE),
    });
    expect(await world.state(id)).toMatchObject({
      status: 'settled',
      settledMicros: TEN_SECOND_COST,
      slot: 'released',
    });
  });
});

describe('what a managed Genie 4 session without reported usage costs', () => {
  /** Lets the provider cap and the billing wait pass, then returns the settled cost. */
  async function settle(world: Awaited<ReturnType<typeof setup>>, id: string) {
    world.advanceSeconds(400);
    await world.work();
    world.advanceSeconds(601);
    await world.work();
    return world.state(id);
  }

  async function silentGoogle(fetch = googleWithUnreadableStatus()) {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    return setup({ fetch, connectWebSocket: refusedLiveSocket });
  }

  it('is nothing when the player never connected, because no world was started', async () => {
    const world = await silentGoogle();
    const id = await world.startGenie(60, { connect: false });
    world.advanceSeconds(30);
    await world.engine.endWorldSession('ws-world', id);
    expect(await settle(world, id)).toMatchObject({ status: 'settled', settledMicros: 0 });
    expect(await world.engine.getBalance('ws-world')).toMatchObject({
      availableMicros: 50_000_000,
      reservedMicros: 0,
    });
  });

  it('is nothing when the relay could not get a connection token', async () => {
    const google = googleWithUnreadableStatus();
    const world = await silentGoogle((async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith('/auth_tokens')
        ? json({}, 403)
        : google(input, init)) as typeof fetch);
    await expect(world.startGenie(60, { connectAfterSeconds: 3 })).rejects.toThrow();
    const id = (await world.pool.query('SELECT id FROM mr_world_sessions')).rows[0]!.id as string;
    expect(await settle(world, id)).toMatchObject({ status: 'settled', settledMicros: 0 });
  });

  it('counts from the moment the relay connected, not from activation', async () => {
    const world = await silentGoogle();
    const id = await world.startGenie(60, { connectAfterSeconds: 3 });
    world.advanceSeconds(2);
    await world.engine.endWorldSession('ws-world', id);
    // 2 s * 100,800 micro-USD + 3 prompt tokens * 1.5, rounded up.
    expect(await settle(world, id)).toMatchObject({ status: 'settled', settledMicros: 201_605 });
  });

  it('leaves out the relay’s wait even when the deadline passes during it', async () => {
    const world = await silentGoogle();
    const id = await world.startGenie(10);
    world.advanceSeconds(6);
    const stoppedAt = world.now();
    world.advanceSeconds(4);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'closing' });
    await world.engine.endWorldSession('ws-world', id, { endedAt: stoppedAt });
    expect(await settle(world, id)).toMatchObject({ status: 'settled', settledMicros: 604_805 });
  });

  it('uses an end time that is corrected while the worker is asking Google for the cost', async () => {
    const google = googleWithUnreadableStatus();
    let onRequest: (() => Promise<unknown>) | null = null;
    const world = await silentGoogle((async (input: RequestInfo | URL, init?: RequestInit) => {
      const correct = onRequest;
      onRequest = null;
      await correct?.();
      return google(input, init);
    }) as typeof fetch);
    const id = await world.startGenie(10);
    world.advanceSeconds(6);
    const stoppedAt = world.now();
    world.advanceSeconds(4);
    await world.engine.endWorldSession('ws-world', id);
    world.advanceSeconds(400);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'ended', settledMicros: null });
    world.advanceSeconds(601);
    onRequest = () => world.engine.endWorldSession('ws-world', id, { endedAt: stoppedAt });
    await world.work();
    expect(onRequest).toBeNull();
    expect(await world.state(id)).toMatchObject({ status: 'settled', settledMicros: 604_805 });
  });

  it('is settled exactly when the completed event arrives after the place was freed', async () => {
    const world = await silentGoogle();
    const id = await world.startGenie(10);
    world.advanceSeconds(10);
    const stoppedAt = world.now();
    await world.engine.endWorldSession('ws-world', id);
    world.advanceSeconds(180);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'ended' });
    await world.engine.endWorldSession('ws-world', id, {
      endedAt: stoppedAt,
      terminalEvent: completedEvent(TEN_SECOND_USAGE),
    });
    expect(await world.state(id)).toMatchObject({
      status: 'settled',
      settledMicros: TEN_SECOND_COST,
    });
  });

  it('keeps the place until a session started at the last moment must be over', async () => {
    const world = await silentGoogle();
    const id = await world.startGenie(120);
    world.advanceSeconds(5);
    await world.engine.endWorldSession('ws-world', id);
    world.advanceSeconds(294);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'closing', slot: 'occupied' });
    world.advanceSeconds(1);
    await world.work();
    expect(await world.state(id)).toMatchObject({ status: 'ended', slot: 'released' });
  });
});

describe('a held session at a provider without a published hard cap', () => {
  it('is never freed unconfirmed, is retried every 15 minutes, and settles once confirmed', async () => {
    let tries = 0;
    let confirmed = false;
    const providerFetch = vi.fn(async () =>
      json({ session_id: 'wma-1', sdp: 'v=0\r\no=- 7 1 IN IP4 127.0.0.1\r\n', type: 'answer' }),
    ) as unknown as typeof fetch;
    const world = await setup({
      fetch: providerFetch,
      connectWebSocket: refusedLiveSocket,
      falTeardown: async () => {
        tries += 1;
        return confirmed ? { confirmed: true } : { confirmed: false, retryable: true };
      },
    });
    const created = await world.engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'fal-held',
      input: {
        modelId: 'vast/eden-live-14b-game',
        input: { prompt: 'Held world', maxDurationSeconds: 60 },
      },
    });
    await world.engine.signalWorldSession('ws-world', created.id, {
      action: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
    });
    world.advanceSeconds(20);
    await world.engine.endWorldSession('ws-world', created.id);
    world.advanceSeconds(24 * 3_600);
    await world.work();
    expect(await world.state(created.id)).toMatchObject({
      status: 'closing',
      held: true,
      slot: 'occupied',
      nextPollAt: new Date(world.now().getTime() + 15 * 60_000),
    });

    const before = tries;
    world.advanceSeconds(14 * 60);
    expect(await world.work()).toBe(0);
    world.advanceSeconds(60);
    expect(await world.work()).toBe(1);
    expect(tries).toBe(before + 1);
    expect(await world.state(created.id)).toMatchObject({
      status: 'closing',
      held: true,
      slot: 'occupied',
    });

    confirmed = true;
    world.advanceSeconds(15 * 60);
    await world.work();
    // 20 observed seconds at $0.01, not the day the session was held.
    expect(await world.state(created.id)).toMatchObject({
      status: 'settled',
      held: false,
      settledMicros: 200_000,
      slot: 'released',
      evidence: 'confirmed_terminal',
    });
  });
});

describe('the managed relay hands Google’s last word to the engine', () => {
  const TICKET = 'ab'.repeat(32);

  interface RelayOptions {
    deadlineMs?: number;
    terminalEventGraceMs?: number;
    onUpstreamText?: (type: string, push: (event: Record<string, unknown>) => void) => void;
    connectUpstream?: PublicWebSocketConnector;
    connectTimeoutMs?: number;
    connectDelayMs?: number;
    claimDelayMs?: number;
    sessionStatus?: () => string;
  }

  async function startRelay(options: RelayOptions = {}) {
    const sent: string[] = [];
    const queue: (string | null)[] = [];
    let wake: (() => void) | null = null;
    let upstreamClosedAt: number | null = null;
    const enqueue = (item: string | null) => {
      queue.push(item);
      wake?.();
      wake = null;
    };
    const push = (event: Record<string, unknown>) => enqueue(JSON.stringify(event));
    const ended = vi.fn(async () => ({}));
    const app: FastifyInstance = Fastify();
    attachManagedWorldSessionRelay(app, {
      engine: {
        claimManagedGoogleRelay: async () => {
          if (options.claimDelayMs) await sleep(options.claimDelayMs);
          return {
            sessionId: SESSION_ID,
            workspaceId: 'ws-a',
            upstreamSessionId: 'inter-1',
            upstreamWsUrl: 'wss://generativelanguage.googleapis.com/v1beta/interactions/live',
            upstreamHeaders: {},
            deadlineAt: new Date(Date.now() + (options.deadlineMs ?? 60_000)),
            worldSetupEvent: null,
            steeringBudget: {
              maxSteeringInputTokens: 160,
              maxSteeringMessageBytes: 400,
              maxUserActionEvents: 2,
            },
          };
        },
        endWorldSession: ended,
        getWorldSession: async () => ({ status: options.sessionStatus?.() ?? 'active' }),
      },
      terminalEventGraceMs: options.terminalEventGraceMs ?? 2_000,
      connectTimeoutMs: options.connectTimeoutMs,
      connectUpstream:
        options.connectUpstream ??
        (async (_url, _headers, connectOptions) => {
          if (options.connectDelayMs) await sleep(options.connectDelayMs);
          connectOptions?.signal?.throwIfAborted();
          return {
            sendText(data: string) {
              const type = (JSON.parse(data) as { event_type: string }).event_type;
              sent.push(type);
              options.onUpstreamText?.(type, push);
            },
            close() {
              upstreamClosedAt ??= Date.now();
              enqueue(null);
            },
            async *messages() {
              while (true) {
                while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
                const next = queue.shift()!;
                if (next === null) return;
                yield { type: 'text' as const, data: next };
              }
            },
          };
        }),
    });
    cleanups.push(() => app.close());
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    return { app, address, sent, push, ended, closedAt: () => upstreamClosedAt };
  }

  /** A bare TCP client, for the things a browser's WebSocket never does. */
  async function rawClient(address: string, path = `/v1/world-sessions/${SESSION_ID}/relay`) {
    const socket = connect(Number(new URL(address).port), '127.0.0.1');
    socket.on('error', () => {});
    cleanups.push(async () => socket.destroy());
    socket.write(
      [
        `GET ${path} HTTP/1.1`,
        'Host: localhost',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        `Sec-WebSocket-Protocol: opengen-relay-v1, opengen-ticket.${TICKET}`,
        '\r\n',
      ].join('\r\n'),
    );
    return socket;
  }

  async function openRelay(options: RelayOptions = {}) {
    const relay = await startRelay(options);
    const ws = new WebSocket(
      `${relay.address.replace(/^http:/, 'ws:')}/v1/world-sessions/${SESSION_ID}/relay`,
      ['opengen-relay-v1', `opengen-ticket.${TICKET}`],
    );
    const messages: Record<string, unknown>[] = [];
    ws.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))));
    const closed = new Promise<{ code: number; reason: string }>((resolve) =>
      ws.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason })),
    );
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('relay refused')), { once: true });
    });
    return { ...relay, ws, messages, closed };
  }

  const answerCompleteAfter =
    (ms: number) => (type: string, push: (event: Record<string, unknown>) => void) => {
      if (type === 'interaction.complete' || type === 'interaction.cancel') {
        setTimeout(() => push(completedEvent(TEN_SECOND_USAGE)), ms);
      }
    };

  it('waits for the completed event when the player ends and hangs up straight away', async () => {
    const relay = await openRelay({ onUpstreamText: answerCompleteAfter(150) });
    relay.ws.send(JSON.stringify({ event_type: 'interaction.complete' }));
    relay.ws.close(1000);
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(relay.ended).toHaveBeenCalledWith('ws-a', SESSION_ID, {
      endedAt: expect.any(Date),
      terminalEvent: completedEvent(TEN_SECOND_USAGE),
    });
    expect(relay.sent).toEqual(['interaction.connect', 'interaction.complete']);
  });

  it('asks Google to complete and waits when the browser tab just disappears', async () => {
    const relay = await openRelay({ onUpstreamText: answerCompleteAfter(150) });
    relay.ws.close(1000);
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(relay.sent).toEqual(['interaction.connect', 'interaction.complete']);
    expect(relay.ended.mock.calls[0]).toMatchObject([
      'ws-a',
      SESSION_ID,
      { terminalEvent: { event_type: 'interaction.completed' } },
    ]);
  });

  it('does the same at the reserved time limit, and stops showing frames there', async () => {
    const relay = await openRelay({ deadlineMs: 100, onUpstreamText: answerCompleteAfter(150) });
    setTimeout(
      () => relay.push({ event_type: 'step.delta', delta: { type: 'video', data: 'LATE' } }),
      180,
    );
    expect(await relay.closed).toEqual({ code: 1000, reason: 'deadline_reached' });
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(relay.messages).toMatchObject([
      { event_type: 'error', error: { code: 'deadline_reached' } },
    ]);
    expect(relay.ended.mock.calls[0]).toMatchObject([
      'ws-a',
      SESSION_ID,
      { terminalEvent: { event_type: 'interaction.completed' } },
    ]);
  });

  it('gives up after a short wait and reports when service stopped, not when it gave up', async () => {
    const relay = await openRelay({ terminalEventGraceMs: 400 });
    const closedAt = Date.now();
    relay.ws.close(1000);
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(Date.now() - closedAt).toBeGreaterThanOrEqual(390);
    const outcome = (relay.ended.mock.calls[0] as unknown[])[2] as Record<string, unknown>;
    expect(Object.keys(outcome)).toEqual(['endedAt']);
    expect((outcome.endedAt as Date).getTime() - closedAt).toBeLessThan(200);
    expect(relay.closedAt()).not.toBeNull();
  });

  it('keeps a session open for longer than the time allowed for connecting', async () => {
    const google = await fakeGoogleServer();
    const relay = await openRelay({
      connectUpstream: google.connector,
      connectTimeoutMs: 300,
      deadlineMs: 900,
    });
    expect(await relay.closed).toEqual({ code: 1000, reason: 'deadline_reached' });
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(google.received).toEqual(['interaction.connect', 'interaction.complete']);
    expect(relay.ended.mock.calls[0]).toMatchObject([
      'ws-a',
      SESSION_ID,
      { terminalEvent: completedEvent(TEN_SECOND_USAGE) },
    ]);
  });

  it('gives up connecting after that time and reports that nothing was served', async () => {
    const relay = await startRelay({
      connectTimeoutMs: 100,
      connectUpstream: (_url, _headers, connectOptions) =>
        new Promise((_resolve, reject) => {
          const { signal } = connectOptions!;
          signal!.addEventListener('abort', () => reject(signal!.reason as Error));
        }),
    });
    const startedAt = Date.now();
    const client = await rawClient(relay.address);
    let answer = '';
    client.on('data', (chunk) => (answer += String(chunk)));
    await vi.waitFor(() => expect(answer).toContain('502 Bad Gateway'));
    const outcome = (relay.ended.mock.calls[0] as unknown[])[2] as { endedAt: Date };
    expect(outcome.endedAt.getTime() - startedAt).toBeLessThan(90);
  });

  it('stops when the session was ended elsewhere, and still collects the last word', async () => {
    let status = 'active';
    const relay = await openRelay({
      sessionStatus: () => status,
      onUpstreamText: answerCompleteAfter(20),
    });
    await sleep(1_300);
    expect(relay.sent).toEqual(['interaction.connect']);
    status = 'closing';
    expect(await relay.closed).toEqual({ code: 1000, reason: 'session_ended' });
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(relay.sent).toEqual(['interaction.connect', 'interaction.complete']);
    expect(relay.ended.mock.calls[0]).toMatchObject([
      'ws-a',
      SESSION_ID,
      { terminalEvent: { event_type: 'interaction.completed' } },
    ]);
  });

  it('collects the last word before a server shuts down', async () => {
    const relay = await openRelay({ onUpstreamText: answerCompleteAfter(150) });
    await relay.app.close();
    expect(relay.sent).toEqual(['interaction.connect', 'interaction.complete']);
    expect(relay.ended.mock.calls).toMatchObject([
      ['ws-a', SESSION_ID, { terminalEvent: { event_type: 'interaction.completed' } }],
    ]);
  });

  it.each([
    ['its ticket is being checked', { claimDelayMs: 300 }],
    ['Google is being connected', { connectDelayMs: 300 }],
  ])('starts nothing new when the server shuts down while %s', async (_name, options) => {
    const relay = await startRelay(options);
    const client = await rawClient(relay.address);
    let answer = '';
    client.on('data', (chunk) => (answer += String(chunk)));
    await sleep(100);
    const startedAt = Date.now();
    await relay.app.close();
    expect(Date.now() - startedAt).toBeLessThan(1_500);
    expect(relay.ended).toHaveBeenCalledTimes(1);
    expect(relay.sent).toEqual([]);
    expect(answer).not.toContain('101');
  });

  it('survives a client whose connection is reset while it is being connected', async () => {
    const uncaught = vi.fn();
    process.on('uncaughtException', uncaught);
    try {
      const relay = await startRelay({ claimDelayMs: 200 });
      const client = await rawClient(relay.address);
      await sleep(80);
      client.resetAndDestroy();
      await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
      expect(uncaught).not.toHaveBeenCalled();
    } finally {
      process.off('uncaughtException', uncaught);
    }
  });

  it.each([
    ['its ticket is being checked', { claimDelayMs: 250 }],
    ['Google is being connected', { connectDelayMs: 250 }],
  ])('starts no world for a client that leaves while %s', async (_name, options) => {
    const relay = await startRelay(options);
    const client = await rawClient(relay.address);
    await sleep(80);
    const leftAt = Date.now();
    client.end();
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    expect(relay.sent).toEqual([]);
    const outcome = (relay.ended.mock.calls[0] as unknown[])[2] as { endedAt: Date };
    expect(outcome.endedAt.getTime()).toBeLessThan(leftAt);
  });

  it('answers an upgrade request to any other path, and survives its reset', async () => {
    const uncaught = vi.fn();
    process.on('uncaughtException', uncaught);
    try {
      const relay = await startRelay();
      const client = await rawClient(relay.address, '/v1/models');
      let answer = '';
      client.on('data', (chunk) => (answer += String(chunk)));
      await vi.waitFor(() => expect(answer).toContain('404 Not Found'));
      (await rawClient(relay.address, '/v1/models')).resetAndDestroy();
      await sleep(100);
      expect(uncaught).not.toHaveBeenCalled();
      expect(relay.ended).not.toHaveBeenCalled();
    } finally {
      process.off('uncaughtException', uncaught);
    }
  });

  it('drops a client that never closes its side', async () => {
    const relay = await startRelay({ deadlineMs: 200, onUpstreamText: answerCompleteAfter(10) });
    const client = await rawClient(relay.address);
    client.allowHalfOpen = true;
    client.resume();
    await vi.waitFor(() => expect(relay.ended).toHaveBeenCalledTimes(1));
    const connections = () =>
      new Promise<number>((resolve, reject) =>
        relay.app.server.getConnections((error, count) => (error ? reject(error) : resolve(count))),
      );
    expect(await connections()).toBe(1);
    await vi.waitFor(async () => expect(await connections()).toBe(0), { timeout: 4_000 });
  });

  it('hands over a session that is still waiting for Google when the server shuts down', async () => {
    const relay = await openRelay({ terminalEventGraceMs: 300 });
    relay.ws.send(JSON.stringify({ event_type: 'interaction.complete' }));
    await vi.waitFor(() => expect(relay.sent).toContain('interaction.complete'));
    expect(relay.ended).not.toHaveBeenCalled();
    await relay.app.close();
    expect(relay.ended).toHaveBeenCalledTimes(1);
    expect(relay.sent).toEqual(['interaction.connect', 'interaction.complete']);
  });

  it('passes the last message on to a client that stays, then closes', async () => {
    const relay = await openRelay({ onUpstreamText: answerCompleteAfter(20) });
    relay.ws.send(JSON.stringify({ event_type: 'interaction.cancel' }));
    expect(await relay.closed).toEqual({ code: 1000, reason: 'interaction.completed' });
    expect(relay.messages).toEqual([completedEvent(TEN_SECOND_USAGE)]);
  });
});
