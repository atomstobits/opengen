import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultWorldSessionAdapters,
  createEngine,
  type PublicWebSocketConnector,
  type WorldSessionAdapter,
} from '@media-router/engine';

const VAULT_KEY = '00'.repeat(32);

function makePglitePool(db: PGlite): Pool {
  const query = async (text: string, values?: unknown[]) => {
    if (!values || values.length === 0) {
      const results = await db.exec(text);
      const last = results.at(-1);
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

const dbs: PGlite[] = [];
afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.close()));
});

async function setupEngine(options: {
  providerEnv?: Record<string, string>;
  providerFetch?: typeof fetch;
  worldSessionAdapters?: WorldSessionAdapter[];
  storage?: Parameters<typeof createEngine>[0]['storage'];
  inputDownloader?: Parameters<typeof createEngine>[0]['inputDownloader'];
  initialTimeIso?: string;
  creatingTtlMs?: number;
  byokUnknownSubmissionTimeoutMs?: number;
  workspaceMaxActive?: number;
  providerMaxActive?: number;
  openingBalanceMicros?: number;
}) {
  const db = new PGlite();
  dbs.push(db);
  const pool = makePglitePool(db);
  let nowMs = Date.parse(options.initialTimeIso ?? '2026-12-16T12:00:00.000Z');
  const advanceMs = (deltaMs: number) => {
    nowMs += deltaMs;
  };
  const engine = createEngine({
    databaseUrl: 'postgres://pglite/test',
    pool,
    publicUrl: 'https://opengen.example',
    vaultKey: VAULT_KEY,
    ...(options.storage ? { storage: options.storage } : {}),
    ...(options.inputDownloader ? { inputDownloader: options.inputDownloader } : {}),
    providerEnv: options.providerEnv ?? {
      FAL_KEY: 'test-fal-secret',
      FAL_BILLING_KEY: 'test-fal-billing-secret',
      GEMINI_API_KEY: 'test-gemini-secret',
    },
    providerFetch: options.providerFetch,
    ...(options.worldSessionAdapters ? { worldSessionAdapters: options.worldSessionAdapters } : {}),
    worldSessionClock: () => new Date(nowMs),
    worldSessionCreatingTtlMs: options.creatingTtlMs ?? 60_000,
    ...(options.byokUnknownSubmissionTimeoutMs !== undefined
      ? { byokUnknownSubmissionTimeoutMs: options.byokUnknownSubmissionTimeoutMs }
      : {}),
    worldSessionWorkspaceMaxActive: options.workspaceMaxActive ?? 2,
    worldSessionProviderMaxActive: options.providerMaxActive ?? 8,
  });
  await engine.initialize();
  await engine.ensureWorkspace('ws-world', options.openingBalanceMicros ?? 50_000_000);
  await engine.ensureWorkspace('ws-other', 50_000_000);
  return { db, pool, engine, advanceMs, getNow: () => new Date(nowMs) };
}

describe('World Sessions SQL Control Plane (PGlite 001..056, zero paid calls)', () => {
  it('rejects world-session on engine.submit() and quotes managed routes via estimateGeneration()', async () => {
    const { engine } = await setupEngine({});

    await expect(
      engine.submit({
        workspaceId: 'ws-world',
        idempotencyKey: 'bad-gen-op',
        input: {
          modelId: 'google/genie-4',
          operation: 'world-session',
          input: { prompt: 'Alpine glacier', maxDurationSeconds: 30 },
        },
      }),
    ).rejects.toMatchObject({
      code: 'operation_requires_world_session',
      statusCode: 400,
    });

    const estimate = await engine.estimateGeneration({
      modelId: 'google/genie-4',
      operation: 'world-session',
      input: { prompt: 'Alpine glacier', maxDurationSeconds: 60 },
    });
    expect(estimate.selectedRouteId).toBe('google-undisclosed/google-genie-4');
    expect(estimate.lowestEstimatedCostMicros).toBeGreaterThan(6_000_000);
    expect(estimate.recommendedMaxCostMicros).toBeGreaterThanOrEqual(
      estimate.lowestEstimatedCostMicros!,
    );
  });

  it('runs fal WMA 2-phase deferred start, SDP proxy, heartbeat, and FAL_BILLING_KEY short-session refund', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://wma.fal.run/ice') {
        return new Response(
          JSON.stringify({
            status: 'ok',
            ice_servers: [{ urls: 'turns:turn.fal.example:443', username: 'u', credential: 'c' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://wma.fal.run/session') {
        expect((init?.headers as Record<string, string>).Authorization).toBe('Key test-fal-secret');
        return new Response(
          JSON.stringify({
            sdp: 'v=0\r\no=- 42 1 IN IP4 127.0.0.1\r\ns=-\r\n',
            type: 'answer',
            session_id: 'wma-live-1',
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'x-fal-request-id': 'fal-req-live-1',
            },
          },
        );
      }
      if (url === 'https://wma.fal.run/session/heartbeat') {
        return new Response(JSON.stringify({ alive: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.startsWith('https://api.fal.ai/v1/models/billing-events')) {
        return new Response(
          JSON.stringify({
            has_more: false,
            next_cursor: null,
            billing_events: [
              {
                request_id: 'fal-req-live-1',
                cost_subtotal: '5.20',
                cost_estimate_nano_usd: 4_800_000_000,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, pool, advanceMs } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 50_000_000,
    });

    // Phase 1: create holds worst-case 1080p budget ($0.16/s * (120+15)s = $21.60) with 0 upstream calls!
    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'world-session-1',
      input: {
        modelId: 'minimax/h3-max-director',
        input: { prompt: 'Cyberpunk subway rain', resolution: '768p', maxDurationSeconds: 120 },
      },
    });
    expect(created.status).toBe('creating');
    expect(created.reservedMicros).toBe(21_600_000);
    expect(created.playgroundUrl).toBe(
      `https://opengen.example/playground?worldSession=${created.id}`,
    );
    expect(mockFetch).not.toHaveBeenCalled();

    // Idempotent replay returns same session without double hold.
    const replay = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'world-session-1',
      input: {
        modelId: 'minimax/h3-max-director',
        input: { prompt: 'Cyberpunk subway rain', resolution: '768p', maxDurationSeconds: 120 },
      },
    });
    expect(replay.id).toBe(created.id);

    // Conflicting idempotency key returns 409.
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'world-session-1',
        input: {
          modelId: 'minimax/h3-max-director',
          input: { prompt: 'Different prompt', resolution: '768p', maxDurationSeconds: 120 },
        },
      }),
    ).rejects.toMatchObject({ code: 'idempotency_conflict', statusCode: 409 });

    // Cross-tenant isolation returns null / 404.
    expect(await engine.getWorldSession('ws-other', created.id)).toBeNull();
    await expect(
      engine.signalWorldSession('ws-other', created.id, { action: 'ice' }),
    ).rejects.toMatchObject({ statusCode: 404 });

    // Phase 2: ICE + SDP offer activation
    const ice = await engine.signalWorldSession('ws-world', created.id, { action: 'ice' });
    expect(ice.action).toBe('ice');
    expect(JSON.stringify(ice)).not.toContain('test-fal-secret');

    const answer = await engine.signalWorldSession('ws-world', created.id, {
      action: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
    });
    expect(answer.action).toBe('offer');
    if (answer.action === 'offer') {
      expect(answer.answerSdp).toContain('v=0');
      expect(answer.heartbeatIntervalSeconds).toBe(5);
    }

    // Heartbeat at +20s succeeds
    advanceMs(20_000);
    const hb = await engine.heartbeatWorldSession('ws-world', created.id);
    expect(hb.alive).toBe(true);
    expect(hb.status).toBe('active');
    expect(hb.remainingSeconds).toBe(100);

    // End at +65s settles at exact FAL_BILLING_KEY pre-discount ($5.20) and releases $16.40!
    advanceMs(45_000);
    const ended = await engine.endWorldSession('ws-world', created.id);
    expect(ended.status).toBe('settled');
    expect(ended.settledMicros).toBe(5_200_000);

    const balance = await engine.getBalance('ws-world');
    expect(balance.reservedMicros).toBe(0);
    expect(balance.availableMicros).toBe(50_000_000 - 5_200_000);

    // Ledger integrity: reserve, settle, release all linked strictly via world_session_id (job_id NULL).
    const ledger = await engine.ledger('ws-world');
    const sessionEntries = ledger.filter((row) => row.world_session_id === created.id);
    expect(sessionEntries.map((row) => row.kind).sort()).toEqual(['release', 'reserve', 'settle']);
    expect(sessionEntries.every((row) => row.job_id === null)).toBe(true);

    // Verify private supplier cost recorded internally but absent from public DTO.
    const dbRow = (
      await pool.query(
        'SELECT upstream_cost_micros, upstream_session_id FROM mr_world_sessions WHERE id=$1',
        [created.id],
      )
    ).rows[0];
    expect(Number(dbRow.upstream_cost_micros)).toBe(4_800_000);
    expect(dbRow.upstream_session_id).toBe('wma-live-1');
    const publicDto = await engine.getWorldSession('ws-world', created.id);
    expect(JSON.stringify(publicDto)).not.toContain('wma-live-1');
    expect(JSON.stringify(publicDto)).not.toContain('test-fal-secret');
  });

  it('settles fal WMA opaque fallback (no FAL_BILLING_KEY) on observed active seconds without over-flooring', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://wma.fal.run/session') {
        return new Response(
          JSON.stringify({
            sdp: 'v=0\r\no=- 7 1 IN IP4 127.0.0.1\r\n',
            type: 'answer',
            session_id: 'wma-eden-1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, advanceMs } = await setupEngine({
      providerEnv: { FAL_KEY: 'test-fal-only' }, // FAL_BILLING_KEY deliberately omitted
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 5_000_000,
    });

    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'eden-short-1',
      input: {
        modelId: 'vast/eden-live-14b-game',
        input: { prompt: 'Snowball arena', maxDurationSeconds: 60 },
      },
    });
    // Hold covers (60 + 15)s * $0.01/s = 750,000 micros
    expect(created.reservedMicros).toBe(750_000);

    await engine.signalWorldSession('ws-world', created.id, {
      action: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
    });

    // Run 17.2s (< 60s maxDurationSeconds, > 10s minBillableSeconds) -> settle 18s * $0.01 = 180,000 micros!
    advanceMs(17_200);
    const ended = await engine.endWorldSession('ws-world', created.id);
    expect(ended.status).toBe('settled');
    expect(ended.settledMicros).toBe(180_000);

    const balance = await engine.getBalance('ws-world');
    expect(balance.availableMicros).toBe(5_000_000 - 180_000);
    expect(balance.reservedMicros).toBe(0);
  });

  it('runs Google Genie 4 activation, bounded token refresh cap, cancel teardown, and exact token usage settlement', async () => {
    let tokenCounter = 0;
    const cancelCalls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url === 'https://generativelanguage.googleapis.com/v1beta/interactions' &&
        init?.method === 'POST'
      ) {
        return new Response(JSON.stringify({ id: 'genie-int-7' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/auth_tokens')) {
        tokenCounter += 1;
        return new Response(
          JSON.stringify({
            auth_token: `auth_tokens/ephem-${tokenCounter}`,
            expires_at: '2026-12-16T12:01:15.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/cancel')) {
        cancelCalls.push(url);
        return new Response(JSON.stringify({ id: 'genie-int-7', status: 'cancelled' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/interactions/genie-int-7') {
        return new Response(
          JSON.stringify({
            id: 'genie-int-7',
            status: 'cancelled',
            usage: {
              total_input_tokens: 1_200,
              total_output_tokens: 144_000,
              total_tokens: 145_200,
              output_tokens_by_modality: [{ modality: 'video', tokens: 144_000 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, pool, advanceMs } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 20_000_000,
    });

    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-run-1',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Misty mountain castle', maxDurationSeconds: 60 },
      },
    });
    expect(created.status).toBe('creating');
    expect(mockFetch).not.toHaveBeenCalled();

    // Managed Genie 4 rejects direct WebRTC (requires server-metered WebSocket relay).
    await expect(
      engine.signalWorldSession('ws-world', created.id, {
        action: 'activate',
        transport: 'webrtc',
      }),
    ).rejects.toMatchObject({ code: 'managed_transport_unsupported', statusCode: 422 });

    const activated = await engine.signalWorldSession('ws-world', created.id, {
      action: 'activate',
      transport: 'websocket',
    });
    expect(activated.action).toBe('activate');
    let relayToken = '';
    if (
      activated.action === 'activate' &&
      'relayMode' in activated &&
      activated.relayMode === 'server-metered'
    ) {
      relayToken = activated.relayToken;
      expect(activated.protocol).toBe('google-interactions-ws');
      expect(activated.relayPath).toBe(`/v1/world-sessions/${created.id}/relay`);
      expect(activated.relayUrl).toBe(
        `wss://opengen.example/v1/world-sessions/${created.id}/relay`,
      );
      expect(activated.steeringBudget.maxSteeringInputTokens).toBe(2_048);
      expect(activated.steeringBudget.maxUserActionEvents).toBe(1_200);
      expect('ephemeralToken' in activated).toBe(false);
    } else {
      throw new Error('Expected server-metered managed Genie 4 relay activation');
    }

    // Plaintext relay ticket and Google ephemeral token are never stored in Postgres.
    const serializedRows = JSON.stringify(
      (await pool.query('SELECT * FROM mr_world_sessions WHERE id=$1', [created.id])).rows,
    );
    expect(serializedRows).not.toContain(relayToken);
    expect(serializedRows).not.toContain('ephem-1');

    // Managed Genie 4 rejects refresh-token so clients cannot bypass the single-use metered relay.
    await expect(
      engine.signalWorldSession('ws-world', created.id, { action: 'refresh-token' }),
    ).rejects.toMatchObject({ code: 'managed_relay_single_session', statusCode: 409 });

    // Single-use relay ticket can be claimed exactly once, mints internal upstream WS URL, headers & world_setup.
    const claimed = await engine.claimManagedGoogleRelay(created.id, relayToken);
    expect(claimed).not.toBeNull();
    expect(claimed?.upstreamSessionId).toBe('genie-int-7');
    expect(claimed?.upstreamWsUrl).toBe(
      'wss://generativelanguage.googleapis.com/v1beta/interactions/live',
    );
    expect(claimed?.upstreamHeaders).toEqual({
      'x-goog-api-key': 'auth_tokens/ephem-1',
      'api-revision': '2026-05-20',
    });
    expect(claimed?.worldSetupEvent).toEqual({
      event_type: 'world_setup',
      world_prompt: { text: 'Misty mountain castle' },
    });
    // Replay of the consumed relay ticket is atomically rejected.
    expect(await engine.claimManagedGoogleRelay(created.id, relayToken)).toBeNull();

    advanceMs(25_000);
    const ended = await engine.endWorldSession('ws-world', created.id);
    expect(cancelCalls).toHaveLength(1);
    expect(ended.status).toBe('settled');
    // 144,000 * 17.5 + 1,200 * 1.5 = 2,520,000 + 1,800 = 2,521,800 micros
    expect(ended.settledMicros).toBe(2_521_800);

    const balance = await engine.getBalance('ws-world');
    expect(balance.availableMicros).toBe(20_000_000 - 2_521_800);
    expect(balance.reservedMicros).toBe(0);

    // BYOK Genie 4 keeps direct ephemeral token flow with bounded 3-mint refresh cap.
    await engine.accounts.putConnection('ws-world', 'google-undisclosed', {
      apiKey: 'byok-gemini',
    });
    const byokCreated = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-byok-1',
      input: {
        modelId: 'google/genie-4',
        billing: 'byok',
        input: { prompt: 'BYOK coastal lighthouse', maxDurationSeconds: 60 },
      },
    });
    const byokActivated = await engine.signalWorldSession('ws-world', byokCreated.id, {
      action: 'activate',
      transport: 'webrtc',
    });
    expect(byokActivated).toMatchObject({
      protocol: 'google-interactions-webrtc',
      action: 'activate',
      relayMode: 'byok-direct',
      interactionId: 'genie-int-7',
      ephemeralToken: 'auth_tokens/ephem-2',
      worldSetupPayload: { worldPrompt: 'BYOK coastal lighthouse' },
    });
    await engine.signalWorldSession('ws-world', byokCreated.id, { action: 'refresh-token' });
    await engine.signalWorldSession('ws-world', byokCreated.id, { action: 'refresh-token' });
    await expect(
      engine.signalWorldSession('ws-world', byokCreated.id, { action: 'refresh-token' }),
    ).rejects.toMatchObject({ code: 'token_refresh_limit_exceeded', statusCode: 429 });
    await engine.endWorldSession('ws-world', byokCreated.id);
  });

  it('reaps unclaimed creating sessions ($0 release), orphaned heartbeat timeouts, and hard deadlines', async () => {
    const cancelCalls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1beta/interactions') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'genie-orphan-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/auth_tokens')) {
        return new Response(
          JSON.stringify({
            auth_token: 'auth_tokens/ephem-o1',
            expires_at: '2026-12-16T12:05:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/cancel')) {
        cancelCalls.push(url);
        return new Response(JSON.stringify({ id: 'genie-orphan-1', status: 'cancelled' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/genie-orphan-1')) {
        return new Response(
          JSON.stringify({
            id: 'genie-orphan-1',
            status: 'cancelled',
            usage: {
              total_input_tokens: 500,
              total_output_tokens: 172_800, // 30s
              total_tokens: 173_300,
              output_tokens_by_modality: [{ modality: 'video', tokens: 172_800 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://wma.fal.run/session') {
        return new Response(
          JSON.stringify({ sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n', session_id: 'wma-cap-1' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, advanceMs } = await setupEngine({
      providerEnv: { FAL_KEY: 'test-fal', GEMINI_API_KEY: 'test-gemini' },
      providerFetch: mockFetch as typeof fetch,
      creatingTtlMs: 30_000,
      openingBalanceMicros: 30_000_000,
    });

    // A. Unclaimed session expires -> $0 settle, 100% hold released, 0 provider HTTP calls.
    const unclaimed = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'unclaimed-1',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Never clicked', maxDurationSeconds: 30 },
      },
    });
    advanceMs(31_000);
    expect(await engine.workWorldSessionsOnce()).toBe(true);
    const unclaimedAfter = await engine.getWorldSession('ws-world', unclaimed.id);
    expect(unclaimedAfter?.status).toBe('failed');
    expect(unclaimedAfter?.endReason).toBe('handshake_timeout');
    expect(unclaimedAfter?.settledMicros).toBe(0);
    expect((await engine.getBalance('ws-world')).availableMicros).toBe(30_000_000);
    expect(mockFetch).not.toHaveBeenCalled();

    // B. Tab crash / orphan heartbeat timeout -> reaper auto-cancels Genie 4 and settles!
    const orphan = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'orphan-1',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Tab closed', maxDurationSeconds: 120 },
        heartbeatTimeoutSeconds: 30,
      },
    });
    await engine.signalWorldSession('ws-world', orphan.id, { action: 'activate' });
    advanceMs(31_000); // No heartbeat sent!
    expect(await engine.workWorldSessionsOnce()).toBe(true);
    expect(cancelCalls).toHaveLength(1);
    const orphanAfter = await engine.getWorldSession('ws-world', orphan.id);
    expect(orphanAfter?.status).toBe('settled');
    expect(orphanAfter?.endReason).toBe('heartbeat_timeout');
    expect(orphanAfter?.settledMicros).toBe(3_024_750); // 172800*17.5 + 500*1.5

    // C. Hard deadline_at enforcement: heartbeat refused at deadline and reaper settles!
    const capped = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'deadline-1',
      input: {
        modelId: 'alibaba/abot-world-0',
        input: { prompt: 'Bounded walk', maxDurationSeconds: 20 },
      },
    });
    await engine.signalWorldSession('ws-world', capped.id, {
      action: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
    });
    advanceMs(20_000);
    const lateHb = await engine.heartbeatWorldSession('ws-world', capped.id);
    expect(lateHb.alive).toBe(false);
    expect(lateHb.status).toBe('closing');
    expect(await engine.workWorldSessionsOnce()).toBe(true);
    const cappedAfter = await engine.getWorldSession('ws-world', capped.id);
    expect(cappedAfter?.status).toBe('settled');
    expect(cappedAfter?.endReason).toBe('deadline_reached');
    expect(cappedAfter?.settledMicros).toBe(25_000); // 20s * $0.00125/s
  });

  it('enforces concurrency cap (429), API key monthly budget cap (402), and BYOK session parity', async () => {
    const { engine, pool } = await setupEngine({
      workspaceMaxActive: 1,
      openingBalanceMicros: 50_000_000,
    });

    // Concurrency cap = 1 active session per workspace.
    const first = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'conc-1',
      input: {
        modelId: 'alibaba/abot-world-0',
        input: { prompt: 'First', maxDurationSeconds: 30 },
      },
    });
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'conc-2',
        input: {
          modelId: 'alibaba/abot-world-0',
          input: { prompt: 'Second', maxDurationSeconds: 30 },
        },
      }),
    ).rejects.toMatchObject({ code: 'world_session_concurrency_limit', statusCode: 429 });

    // Ending first frees slot immediately.
    await engine.endWorldSession('ws-world', first.id);

    // API key monthly cap enforcement (402) via mr_world_session_key_reservations + mr_key_months!
    const createdKey = await engine.accounts.createKey('ws-world', {
      name: 'capped-world-key',
      scopes: ['read', 'generate'],
    });
    // Set $0.10 monthly cap and align cap_coverage_started_at before our fake clock (2026-12-16).
    await pool.query(
      "UPDATE mr_api_keys SET monthly_cap_micros=$1, cap_coverage_started_at='2026-01-01T00:00:00Z' WHERE id=$2",
      [100_000, createdKey.id],
    );
    const principal = await engine.accounts.authenticate(createdKey.token);

    // Eden Live 14B 60s holds 750,000 micros > 100,000 monthly cap -> 402!
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'cap-exceeded',
        principal: principal!,
        input: {
          modelId: 'vast/eden-live-14b-game',
          input: { prompt: 'Too expensive for key', maxDurationSeconds: 60 },
        },
      }),
    ).rejects.toMatchObject({ code: 'key_monthly_cap_exceeded', statusCode: 402 });

    // ABot World 0 30s holds (30+15)*1250 = 56,250 micros <= 100,000 -> succeeds and tracks held_micros!
    const withinCap = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'cap-ok',
      principal: principal!,
      input: {
        modelId: 'alibaba/abot-world-0',
        input: { prompt: 'Within key cap', maxDurationSeconds: 30 },
      },
    });
    expect(withinCap.reservedMicros).toBe(56_250);
    const monthBeforeEnd = (
      await pool.query(
        'SELECT held_micros, gross_debit_micros FROM mr_key_months WHERE key_id=$1',
        [createdKey.id],
      )
    ).rows[0];
    expect(Number(monthBeforeEnd.held_micros)).toBe(56_250);
    await engine.endWorldSession('ws-world', withinCap.id);
    const monthAfterEnd = (
      await pool.query(
        'SELECT held_micros, gross_debit_micros FROM mr_key_months WHERE key_id=$1',
        [createdKey.id],
      )
    ).rows[0];
    expect(Number(monthAfterEnd.held_micros)).toBe(0);
    expect(Number(monthAfterEnd.gross_debit_micros)).toBe(0);

    // BYOK world session parity (reserves $0 managed credit, requires workspace connection).
    await engine.accounts.putConnection('ws-world', 'fal-undisclosed', { apiKey: 'byok-fal-key' });
    const byokSession = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'byok-1',
      input: {
        modelId: 'alibaba/abot-world-0',
        billing: 'byok',
        input: { prompt: 'BYOK world', maxDurationSeconds: 30 },
      },
    });
    expect(byokSession.reservedMicros).toBe(0);
    const listPage = await engine.listWorldSessions('ws-world', { limit: 2 });
    expect(listPage.items).toHaveLength(2);
    expect(listPage.nextCursor).not.toBeNull();
    const lookup = await engine.lookupWorldSession('ws-world', 'byok-1');
    expect(lookup?.id).toBe(byokSession.id);
  });

  it('preserves credit hold and blocks retry/auto-refund when upstream start outcome is uncertain (SubmissionUnknown)', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === 'https://wma.fal.run/session') {
        return new Response('Upstream gateway timeout', { status: 504 });
      }
      throw new Error(`Unexpected URL: ${String(input)}`);
    });

    const { engine, pool, advanceMs } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      creatingTtlMs: 30_000,
      openingBalanceMicros: 5_000_000,
    });

    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'uncertain-start-1',
      input: {
        modelId: 'vast/eden-live-14b-game',
        input: { prompt: 'Uncertain gateway start', maxDurationSeconds: 60 },
      },
    });
    expect(created.reservedMicros).toBe(750_000);

    // HTTP 504 -> SubmissionUnknown -> 502 world_session_start_unknown with hold LOCKED.
    await expect(
      engine.signalWorldSession('ws-world', created.id, {
        action: 'offer',
        sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
      }),
    ).rejects.toMatchObject({ code: 'world_session_start_unknown', statusCode: 502 });

    // Retrying offer is rejected (409) so we never double-start upstream.
    await expect(
      engine.signalWorldSession('ws-world', created.id, {
        action: 'offer',
        sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
      }),
    ).rejects.toMatchObject({ code: 'world_session_not_creatable', statusCode: 409 });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Even after creating_expires_at passes, reaper MUST NOT auto-release a reconciliation_required hold!
    advanceMs(60_000);
    expect(await engine.workWorldSessionsOnce()).toBe(false);

    // Explicit endWorldSession MUST NOT auto-release a reconciliation_required hold either!
    const ended = await engine.endWorldSession('ws-world', created.id);
    expect(ended.status).toBe('creating');
    expect(ended.settledMicros).toBeNull();

    const dbRow = (
      await pool.query(
        'SELECT reconciliation_required, settled_micros FROM mr_world_sessions WHERE id=$1',
        [created.id],
      )
    ).rows[0];
    expect(dbRow.reconciliation_required).toBe(true);
    expect(dbRow.settled_micros).toBeNull();

    const balance = await engine.getBalance('ws-world');
    expect(balance.reservedMicros).toBe(750_000);
    expect(balance.availableMicros).toBe(5_000_000 - 750_000);
  });

  it('prevents zero-cost bypass when end() races in-flight signal(), fences slow starts against double-start/auto-refund, and enforces seed image & Genie token expiry bounds', async () => {
    let releaseOffer!: () => void;
    const offerStarted = new Promise<void>((resolve) => {
      releaseOffer = resolve;
    });
    let resolveOfferResponse!: (res: Response) => void;
    const offerResponsePromise = new Promise<Response>((resolve) => {
      resolveOfferResponse = resolve;
    });
    let genieMintExpireTime: string | undefined;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://wma.fal.run/session') {
        releaseOffer();
        return offerResponsePromise;
      }
      if (
        url === 'https://generativelanguage.googleapis.com/v1beta/interactions' &&
        init?.method === 'POST'
      ) {
        return new Response(JSON.stringify({ id: 'genie-exp-1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/auth_tokens')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { expire_time?: string };
        genieMintExpireTime = body.expire_time;
        return new Response(
          JSON.stringify({
            auth_token: 'auth_tokens/ephem-tight',
            expires_at: body.expire_time ?? '2026-12-16T12:00:32.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, pool, advanceMs } = await setupEngine({
      providerEnv: {
        FAL_KEY: 'test-fal-secret',
        GEMINI_API_KEY: 'test-gemini-secret',
      },
      providerFetch: mockFetch as typeof fetch,
      creatingTtlMs: 30_000,
      openingBalanceMicros: 20_000_000,
    });

    // Reject non-HTTPS / private firstFrame URL at admission before reserving funds.
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'bad-seed-url',
        input: {
          modelId: 'google/genie-4',
          input: {
            prompt: 'Private SSRF seed',
            firstFrame: { url: 'https://127.0.0.1/secret.png' },
            maxDurationSeconds: 30,
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid_input_url', statusCode: 400 });

    // Create fal session and start an in-flight offer that pauses mid-wire.
    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'race-offer-1',
      input: {
        modelId: 'vast/eden-live-14b-game',
        input: { prompt: 'Race test world', maxDurationSeconds: 60 },
      },
    });
    expect(created.reservedMicros).toBe(750_000);

    const offerPromise = engine.signalWorldSession('ws-world', created.id, {
      action: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n',
    });
    await offerStarted;

    // 1. Concurrent end() while offer is in flight MUST NOT settle $0 or release the hold!
    const racingEnd = await engine.endWorldSession('ws-world', created.id);
    expect(racingEnd.status).toBe('creating');
    expect(racingEnd.settledMicros).toBeNull();
    expect((await engine.getBalance('ws-world')).reservedMicros).toBe(750_000);

    // 2. Even after advancing past both the 60s lease and 30s creating TTL while in-flight,
    //    neither a second offer retry (409) nor reaper Step 1 can double-start or auto-refund!
    advanceMs(90_000);
    await expect(
      engine.signalWorldSession('ws-world', created.id, {
        action: 'offer',
        sdp: 'v=0\r\no=- 2 1 IN IP4 0.0.0.0\r\n',
      }),
    ).rejects.toMatchObject({ code: 'world_session_not_creatable', statusCode: 409 });
    expect(await engine.workWorldSessionsOnce()).toBe(false);
    expect((await engine.getBalance('ws-world')).reservedMicros).toBe(750_000);

    // 3. When the original offer completes, it transitions cleanly to active with hold intact!
    resolveOfferResponse(
      new Response(
        JSON.stringify({
          sdp: 'v=0\r\no=- 99 1 IN IP4 127.0.0.1\r\n',
          type: 'answer',
          session_id: 'wma-raced-1',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const answer = await offerPromise;
    expect(answer.action).toBe('offer');
    const activeRow = (
      await pool.query(
        'SELECT status, reconciliation_required, settled_micros FROM mr_world_sessions WHERE id=$1',
        [created.id],
      )
    ).rows[0];
    expect(activeRow).toEqual({
      status: 'active',
      reconciliation_required: false,
      settled_micros: null,
    });

    // End the active session cleanly so workspace slot is freed.
    advanceMs(12_000);
    const settled = await engine.endWorldSession('ws-world', created.id);
    expect(settled.status).toBe('settled');
    expect(settled.settledMicros).toBe(120_000);

    // 4. Verify Genie 4 ephemeral token expire_time is tightly bounded to deadlineAt + 2s (not +15s).
    const genie = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-exp-bound-1',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Tight token expiry', maxDurationSeconds: 30 },
      },
    });
    const activated = await engine.signalWorldSession('ws-world', genie.id, { action: 'activate' });
    expect(activated.action).toBe('activate');
    if (
      activated.action === 'activate' &&
      'relayMode' in activated &&
      activated.relayMode === 'server-metered'
    ) {
      const deadlineMs = Date.parse(activated.deadlineAt);
      const tokenExpMs = Date.parse(activated.tokenExpiresAt);
      expect(tokenExpMs - deadlineMs).toBeLessThanOrEqual(2_000);
      expect(tokenExpMs).toBeGreaterThanOrEqual(deadlineMs);
      // Claiming the managed relay mints the server-internal Google auth_token with the exact same bound.
      expect(await engine.claimManagedGoogleRelay(genie.id, activated.relayToken)).not.toBeNull();
      const expireMs = Date.parse(genieMintExpireTime!);
      expect(expireMs - deadlineMs).toBeLessThanOrEqual(2_000);
      expect(expireMs).toBeGreaterThanOrEqual(deadlineMs);
    } else {
      throw new Error('Expected server-metered Genie 4 activation');
    }
  });

  it('bounds $0-hold BYOK unconfirmed activation after timeout while keeping managed reconciliation holds intact (#202)', async () => {
    const providerFetch: typeof fetch = vi.fn(async () => {
      throw new Error('simulated network drop during WMA offer');
    });
    const { pool, engine, advanceMs } = await setupEngine({
      initialTimeIso: '2026-12-24T12:00:00Z',
      providerEnv: { FAL_KEY: 'fal-managed-secret' },
      providerFetch,
      byokUnknownSubmissionTimeoutMs: 15 * 60_000,
    });
    await engine.ensureWorkspace('ws-byok-bound', 10_000_000);
    await engine.accounts.putConnection('ws-byok-bound', 'fal-undisclosed', {
      apiKey: 'fal-byok-secret',
    });

    // 1. $0-hold BYOK world session hitting SubmissionUnknown during /signal offer
    const byokSession = await engine.createWorldSession({
      workspaceId: 'ws-byok-bound',
      idempotencyKey: 'byok-unknown-1',
      input: {
        modelId: 'alibaba/abot-world-0',
        billing: 'byok',
        input: { prompt: 'BYOK unknown test', maxDurationSeconds: 60 },
      },
    });
    expect(byokSession.reservedMicros).toBe(0);
    await expect(
      engine.signalWorldSession('ws-byok-bound', byokSession.id, {
        action: 'offer',
        sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n',
      }),
    ).rejects.toMatchObject({ code: 'world_session_start_unknown', statusCode: 502 });

    // 2. Managed world session hitting SubmissionUnknown during /signal offer
    const managedSession = await engine.createWorldSession({
      workspaceId: 'ws-byok-bound',
      idempotencyKey: 'managed-unknown-1',
      input: {
        modelId: 'alibaba/abot-world-0',
        billing: 'managed',
        maxCostMicros: 500_000,
        input: { prompt: 'Managed unknown test', maxDurationSeconds: 60 },
      },
    });
    expect(managedSession.reservedMicros).toBeGreaterThan(0);
    await expect(
      engine.signalWorldSession('ws-byok-bound', managedSession.id, {
        action: 'offer',
        sdp: 'v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\n',
      }),
    ).rejects.toMatchObject({ code: 'world_session_start_unknown', statusCode: 502 });

    // Before timeout: neither session is reaped.
    advanceMs(10 * 60_000);
    expect(await engine.workWorldSessionsOnce()).toBe(false);

    // Past 15-minute timeout: ONLY the $0-hold BYOK session terminally fails and releases its BYOK slot.
    advanceMs(6 * 60_000);
    expect(await engine.workWorldSessionsOnce()).toBe(true);
    expect(await engine.workWorldSessionsOnce()).toBe(false);

    const byokRow = (
      await pool.query(
        'SELECT status, end_reason, settled_micros, reconciliation_required, structured_error FROM mr_world_sessions WHERE id=$1',
        [byokSession.id],
      )
    ).rows[0];
    expect(byokRow).toMatchObject({
      status: 'failed',
      end_reason: 'provider_failed',
      reconciliation_required: false,
      structured_error: expect.objectContaining({
        code: 'byok_submission_unknown',
        category: 'unknown',
        retryable: false,
      }),
    });
    expect(Number(byokRow.settled_micros)).toBe(0);
    const byokSlot = (
      await pool.query(
        'SELECT state, release_evidence FROM mr_world_session_slots WHERE world_session_id=$1',
        [byokSession.id],
      )
    ).rows[0];
    expect(byokSlot).toEqual({ state: 'released', release_evidence: 'byok_unconfirmed_timeout' });

    // Managed session MUST remain held for operator reconciliation (zero silent release!).
    const managedRow = (
      await pool.query(
        'SELECT status, settled_micros, reconciliation_required FROM mr_world_sessions WHERE id=$1',
        [managedSession.id],
      )
    ).rows[0];
    expect(managedRow).toEqual({
      status: 'creating',
      settled_micros: null,
      reconciliation_required: true,
    });
    const managedSlot = (
      await pool.query(
        'SELECT state, release_evidence FROM mr_world_session_slots WHERE world_session_id=$1',
        [managedSession.id],
      )
    ).rows[0];
    expect(managedSlot).toEqual({ state: 'occupied', release_evidence: null });
  });

  it('validates input.references URLs, tenant ownership, and media types identically to firstFrame before reserving credit', async () => {
    const inspectUpload = vi.fn(async (workspaceId: string, assetKey: string) => {
      if (!assetKey.startsWith(`inputs/${workspaceId}/`)) {
        throw Object.assign(new Error('Asset does not belong to this workspace.'), {
          code: 'forbidden',
          statusCode: 403,
        });
      }
      if (assetKey.endsWith('.mp3')) {
        return { mediaType: 'audio/mpeg', byteLength: 1024, sha256: 'a'.repeat(64) };
      }
      return { mediaType: 'image/png', byteLength: 1024, sha256: 'b'.repeat(64) };
    });
    const { engine } = await setupEngine({
      storage: { inspectUpload } as unknown as Parameters<typeof createEngine>[0]['storage'],
      openingBalanceMicros: 50_000_000,
    });

    // 1. Private/SSRF reference URL rejected (400) before any hold.
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'ref-ssrf-1',
        input: {
          modelId: 'minimax/h3-max-reference-director',
          input: {
            prompt: 'SSRF ref test',
            maxDurationSeconds: 60,
            references: [{ type: 'image', asset: { url: 'https://127.0.0.1/private.png' } }],
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid_input_url', statusCode: 400 });

    // 2. Cross-tenant owned assetKey rejected (403) via storage.inspectUpload.
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'ref-cross-tenant-1',
        input: {
          modelId: 'minimax/h3-max-reference-director',
          input: {
            prompt: 'Cross tenant ref test',
            maxDurationSeconds: 60,
            references: [{ type: 'image', asset: { assetKey: 'inputs/ws-other/ref.png' } }],
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'forbidden', statusCode: 403 });

    // 3. Mismatched mediaType (audio uploaded as image ref) rejected (422).
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'ref-wrong-type-1',
        input: {
          modelId: 'minimax/h3-max-reference-director',
          input: {
            prompt: 'Wrong media type ref test',
            maxDurationSeconds: 60,
            references: [{ type: 'image', asset: { assetKey: 'inputs/ws-world/voice.mp3' } }],
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid_input_media_type', statusCode: 422 });

    // Balance untouched after all 3 pre-admission refusals.
    expect((await engine.getBalance('ws-world')).availableMicros).toBe(50_000_000);

    // 4. Valid owned image + audio references pass admission cleanly AND resolve into fal configurePayload on offer!
    const valid = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'ref-valid-1',
      input: {
        modelId: 'minimax/h3-max-reference-director',
        input: {
          prompt: 'Valid ref world',
          resolution: '768p',
          aspectRatio: '16:9',
          seed: 42,
          maxDurationSeconds: 60,
          firstFrame: { assetKey: 'inputs/ws-world/scene.png' },
          references: [
            { type: 'image', asset: { assetKey: 'inputs/ws-world/scene.png' } },
            { type: 'audio', asset: { assetKey: 'inputs/ws-world/voice.mp3' } },
          ],
        },
      },
    });
    expect(valid.status).toBe('creating');
    expect(inspectUpload).toHaveBeenCalledWith('ws-world', 'inputs/ws-world/scene.png');
    expect(inspectUpload).toHaveBeenCalledWith('ws-world', 'inputs/ws-world/voice.mp3');
  });

  it('builds model-specific fal WMA configurePayload with signed owned assets on offer and fails closed before upstream call if an asset vanished', async () => {
    let offerCalls = 0;
    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === 'https://wma.fal.run/session') {
        offerCalls += 1;
        return new Response(
          JSON.stringify({
            sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=fal\r\n',
            session_id: 'wma-ref-1',
            request_id: 'req-ref-1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    let sceneAvailable = true;
    const storage = {
      inspectUpload: vi.fn(async (workspaceId: string, key: string) => {
        if (workspaceId !== 'ws-world') {
          throw Object.assign(new Error('Forbidden'), { code: 'forbidden', statusCode: 403 });
        }
        if (key === 'inputs/ws-world/scene.png') {
          if (!sceneAvailable) throw new Error('missing');
          return { mediaType: 'image/png', size: 2048, sha256: 'abc' };
        }
        if (key === 'inputs/ws-world/voice.mp3') {
          return { mediaType: 'audio/mpeg', size: 4096, sha256: 'def' };
        }
        throw new Error('missing');
      }),
      sign: vi.fn(async (key: string) => ({
        url: `https://storage.opengen.example/${key}?sig=signed`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
    };

    const { engine } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 50_000_000,
      storage,
    });

    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'ref-config-offer-1',
      input: {
        modelId: 'minimax/h3-max-reference-director',
        input: {
          prompt: 'Rainy neon harbor',
          resolution: '768p',
          aspectRatio: '16:9',
          seed: 7,
          maxDurationSeconds: 60,
          firstFrame: { assetKey: 'inputs/ws-world/scene.png' },
          references: [
            { type: 'image', asset: { assetKey: 'inputs/ws-world/scene.png' } },
            { type: 'audio', asset: { assetKey: 'inputs/ws-world/voice.mp3' } },
          ],
        },
      },
    });

    const offered = await engine.signalWorldSession('ws-world', created.id, {
      action: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=client\r\n',
    });
    expect(offered.protocol).toBe('fal-wma-webrtc-proxy');
    expect(offered.action).toBe('offer');
    if (offered.protocol === 'fal-wma-webrtc-proxy' && offered.action === 'offer') {
      expect(offered.configurePayload).toEqual({
        type: 'configure',
        protocol_version: 1,
        prompt_version: 1,
        prompt: 'Rainy neon harbor',
        resolution: '768p',
        aspect_ratio: '16:9',
        seed: 7,
        image_url: 'https://storage.opengen.example/inputs/ws-world/scene.png?sig=signed',
        reference_image_urls: [
          'https://storage.opengen.example/inputs/ws-world/scene.png?sig=signed',
        ],
        reference_audio_urls: [
          'https://storage.opengen.example/inputs/ws-world/voice.mp3?sig=signed',
        ],
      });
    }
    expect(offerCalls).toBe(1);

    // If an owned asset disappears between create and signal, fail closed with 422 & $0 before upstream call!
    const created2 = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'ref-config-offer-2',
      input: {
        modelId: 'vast/eden-live-5b-game',
        input: {
          prompt: 'Snowy ridge',
          worldPreset: 'snowball',
          seed: 9,
          maxDurationSeconds: 60,
          firstFrame: { assetKey: 'inputs/ws-world/scene.png' },
        },
      },
    });
    sceneAvailable = false;
    await expect(
      engine.signalWorldSession('ws-world', created2.id, {
        action: 'offer',
        sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=client\r\n',
      }),
    ).rejects.toMatchObject({ code: 'world_session_rejected', statusCode: 422 });
    expect(offerCalls).toBe(1);
    const failed2 = await engine.getWorldSession('ws-world', created2.id);
    expect(failed2.status).toBe('failed');
    expect(failed2.settledMicros).toBe(0);
  });

  it('recovers fenced creating sessions once upstream_session_id is persisted after lease expiry while keeping unknown acceptance fenced', async () => {
    const cancelCalls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/v1beta/interactions/genie-crash-1/cancel')) {
        cancelCalls.push('genie-crash-1');
        return new Response(
          JSON.stringify({
            id: 'genie-crash-1',
            status: 'cancelled',
            usage: {
              total_input_tokens: 200,
              total_output_tokens: 5_760,
              total_tokens: 5_960,
              output_tokens_by_modality: [{ modality: 'video', tokens: 5_760 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1beta/interactions/genie-crash-2/cancel')) {
        cancelCalls.push('genie-crash-2');
        return new Response(
          JSON.stringify({
            id: 'genie-crash-2',
            status: 'cancelled',
            usage: {
              total_input_tokens: 200,
              total_output_tokens: 5_760,
              total_tokens: 5_960,
              output_tokens_by_modality: [{ modality: 'video', tokens: 5_760 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, pool, advanceMs, getNow } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 50_000_000,
    });

    // Session 1: simulates crash AFTER createUpstreamSession persisted upstream_session_id
    // while reconciliation_required=true and lease_until is set (before mintAuthToken finished).
    const crashedReap = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-crash-reap-1',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Crashing activation', maxDurationSeconds: 60 },
      },
    });
    const activeLease = new Date(getNow().getTime() + 60_000);
    await pool.query(
      `UPDATE mr_world_sessions
          SET upstream_session_id='genie-crash-1',
              upstream_request_id='genie-crash-1',
              reconciliation_required=true,
              lease_until=$2
        WHERE id=$1`,
      [crashedReap.id, activeLease],
    );

    // While lease is active, neither reaper nor /end touches it.
    expect(await engine.workWorldSessionsOnce()).toBe(false);
    const duringLeaseEnd = await engine.endWorldSession('ws-world', crashedReap.id);
    expect(duringLeaseEnd.status).toBe('creating');
    expect(cancelCalls).toHaveLength(0);

    // Once lease expires, reaper recovers it through teardown, cancels upstream, settles, and frees slot!
    advanceMs(65_000);
    expect(await engine.workWorldSessionsOnce()).toBe(true);
    expect(cancelCalls).toEqual(['genie-crash-1']);
    const recovered1 = await engine.getWorldSession('ws-world', crashedReap.id);
    expect(recovered1.status).toBe('settled');
    expect(recovered1.settledMicros).toBe(101_100);

    // Session 2: same crash state, explicitly ended by caller via /end after lease expiry.
    const crashedEnd = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-crash-end-2',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Crashing activation ended manually', maxDurationSeconds: 60 },
      },
    });
    await pool.query(
      `UPDATE mr_world_sessions
          SET upstream_session_id='genie-crash-2',
              upstream_request_id='genie-crash-2',
              reconciliation_required=true,
              lease_until=$2
        WHERE id=$1`,
      [crashedEnd.id, new Date(getNow().getTime() - 1_000)],
    );
    const ended2 = await engine.endWorldSession('ws-world', crashedEnd.id);
    expect(ended2.status).toBe('settled');
    expect(cancelCalls).toEqual(['genie-crash-1', 'genie-crash-2']);

    // Session 3: genuinely unknown acceptance (upstream_session_id IS NULL, reconciliation_required=true)
    // MUST stay fenced against both reaper and /end even after lease & creating_expires_at pass!
    const unknownAccept = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-unknown-fence-3',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Unknown acceptance stays fenced', maxDurationSeconds: 60 },
      },
    });
    await pool.query(
      `UPDATE mr_world_sessions
          SET reconciliation_required=true,
              lease_until=NULL
        WHERE id=$1`,
      [unknownAccept.id],
    );
    advanceMs(400_000);
    expect(await engine.workWorldSessionsOnce()).toBe(false);
    const untouchedEnd = await engine.endWorldSession('ws-world', unknownAccept.id);
    expect(untouchedEnd.status).toBe('creating');
    expect(untouchedEnd.settledMicros).toBeNull();
  });

  it('fails Google Genie 4 activation closed with $0 settled before creating upstream compute when accepted seed image cannot be resolved', async () => {
    let interactionCreateCalls = 0;
    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/v1beta/interactions')) {
        interactionCreateCalls += 1;
        return new Response(JSON.stringify({ id: 'genie-should-not-create' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    let seedAvailable = true;
    const storage = {
      inspectUpload: vi.fn(async (workspaceId: string, key: string) => {
        if (workspaceId !== 'ws-world' || key !== 'inputs/ws-world/seed.jpg' || !seedAvailable) {
          throw new Error('missing');
        }
        return { mediaType: 'image/jpeg', size: 1024, sha256: 'abc' };
      }),
      sign: vi.fn(async (key: string) => ({
        url: `https://storage.opengen.example/${key}?sig=signed`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
      readInput: vi.fn(async () => {
        if (!seedAvailable) throw new Error('storage read failed');
        return {
          bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
          storageKey: 'inputs/ws-world/seed.jpg',
          mediaType: 'image/jpeg',
          size: 4,
          sha256: 'abc',
        };
      }),
    };

    const { engine } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 50_000_000,
      storage,
    });

    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-seed-missing-1',
      input: {
        modelId: 'google/genie-4',
        input: {
          prompt: 'Seeded coastal cliff',
          maxDurationSeconds: 60,
          firstFrame: { assetKey: 'inputs/ws-world/seed.jpg' },
        },
      },
    });
    expect(created.status).toBe('creating');

    // Seed image disappears between create and activate: activation must fail closed (422, $0 settled)
    // WITHOUT ever calling POST /v1beta/interactions!
    seedAvailable = false;
    await expect(
      engine.signalWorldSession('ws-world', created.id, {
        action: 'activate',
        transport: 'websocket',
      }),
    ).rejects.toMatchObject({ code: 'world_session_rejected', statusCode: 422 });
    expect(interactionCreateCalls).toBe(0);

    const failed = await engine.getWorldSession('ws-world', created.id);
    expect(failed.status).toBe('failed');
    expect(failed.settledMicros).toBe(0);
    expect((await engine.getBalance('ws-world')).availableMicros).toBe(50_000_000);
  });

  it('enforces revalidated key spending cap and narrowed routing policy under the reservation lock', async () => {
    let mutateDuringStorageIo: (() => Promise<void>) | null = null;
    const storage = {
      inspectUpload: vi.fn(async (workspaceId: string, key: string) => {
        if (mutateDuringStorageIo) {
          const fn = mutateDuringStorageIo;
          mutateDuringStorageIo = null;
          await fn();
        }
        if (workspaceId !== 'ws-world' || key !== 'inputs/ws-world/scene.png') {
          throw new Error('missing');
        }
        return { mediaType: 'image/png', size: 1024, sha256: 'abc' };
      }),
      sign: vi.fn(async (key: string) => ({
        url: `https://storage.opengen.example/${key}?sig=signed`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
    };

    const { engine, pool } = await setupEngine({
      openingBalanceMicros: 50_000_000,
      storage,
    });

    const initialPolicy = await engine.accounts.savePolicy('ws-world', {
      name: 'initial-world-cap',
      policy: {},
      maxCostMicros: 30_000_000,
    });
    const createdKey = await engine.accounts.createKey('ws-world', {
      name: 'governed-world-key',
      scopes: ['read', 'generate'],
      policyId: initialPolicy.id,
    });
    const principal = await engine.accounts.authenticate(createdKey.token, 'generate');

    // 1. Admin lowers policy max_cost_micros below the $21.60 Director hold while asset storage I/O runs.
    mutateDuringStorageIo = async () => {
      await pool.query('UPDATE mr_policies SET max_cost_micros = $2 WHERE id = $1', [
        initialPolicy.id,
        1_000_000,
      ]);
    };
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'gov-1',
        principal,
        input: {
          modelId: 'minimax/h3-max-director',
          input: {
            prompt: 'Cap race test',
            maxDurationSeconds: 120,
            firstFrame: { assetKey: 'inputs/ws-world/scene.png' },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'budget_exceeded', statusCode: 402 });
    expect((await engine.getBalance('ws-world')).reservedMicros).toBe(0);

    // 2. Restore cap, then admin switches the key's policy to forbid provider 'fal' during storage I/O.
    await pool.query('UPDATE mr_policies SET max_cost_micros = $2 WHERE id = $1', [
      initialPolicy.id,
      30_000_000,
    ]);
    const googleOnlyPolicy = await engine.accounts.savePolicy('ws-world', {
      name: 'google-only-policy',
      policy: { providerIds: ['google'] },
    });
    const freshPrincipal = await engine.accounts.authenticate(createdKey.token, 'generate');
    mutateDuringStorageIo = async () => {
      await pool.query('UPDATE mr_api_keys SET policy_id = $2 WHERE id = $1', [
        createdKey.id,
        googleOnlyPolicy.id,
      ]);
    };
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'gov-2',
        principal: freshPrincipal,
        input: {
          modelId: 'minimax/h3-max-director',
          input: {
            prompt: 'Policy race test',
            maxDurationSeconds: 60,
            firstFrame: { assetKey: 'inputs/ws-world/scene.png' },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'no_matching_route' });
    expect((await engine.getBalance('ws-world')).reservedMicros).toBe(0);

    // 3. Restore policy, then admin lowers key monthly_cap_micros below the hold during storage I/O.
    await pool.query('UPDATE mr_api_keys SET policy_id = $2 WHERE id = $1', [
      createdKey.id,
      initialPolicy.id,
    ]);
    const capPrincipal = await engine.accounts.authenticate(createdKey.token, 'generate');
    mutateDuringStorageIo = async () => {
      await pool.query(
        "UPDATE mr_api_keys SET monthly_cap_micros = $2, cap_coverage_started_at = '2026-01-01T00:00:00Z' WHERE id = $1",
        [createdKey.id, 1_000_000],
      );
    };
    await expect(
      engine.createWorldSession({
        workspaceId: 'ws-world',
        idempotencyKey: 'gov-3',
        principal: capPrincipal,
        input: {
          modelId: 'minimax/h3-max-director',
          input: {
            prompt: 'Monthly cap race test',
            maxDurationSeconds: 60,
            firstFrame: { assetKey: 'inputs/ws-world/scene.png' },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'key_monthly_cap_exceeded', statusCode: 402 });
    expect((await engine.getBalance('ws-world')).reservedMicros).toBe(0);
  });

  it('cancels an expired active session via reapWorldSessionDeadlinesOnce without waiting on a stalled billing poll', async () => {
    const cancelledIds: string[] = [];
    let releaseStalledBillingPoll!: () => void;
    const stalledBillingPoll = new Promise<Response>((resolve) => {
      releaseStalledBillingPoll = () =>
        resolve(
          new Response(
            JSON.stringify({
              id: 'genie-ended-slow',
              status: 'cancelled',
              usage: {
                total_input_tokens: 200,
                total_output_tokens: 5_760,
                total_tokens: 5_960,
                output_tokens_by_modality: [{ modality: 'video', tokens: 5_760 }],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
    });

    const mockFetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (
        url === 'https://generativelanguage.googleapis.com/v1beta/interactions/genie-ended-slow'
      ) {
        return stalledBillingPoll;
      }
      if (url.endsWith('/v1beta/interactions/genie-deadline-fast/cancel')) {
        cancelledIds.push('genie-deadline-fast');
        return new Response(
          JSON.stringify({
            id: 'genie-deadline-fast',
            status: 'cancelled',
            usage: {
              total_input_tokens: 100,
              total_output_tokens: 5_760,
              total_tokens: 5_860,
              output_tokens_by_modality: [{ modality: 'video', tokens: 5_760 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { engine, pool, getNow } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      openingBalanceMicros: 50_000_000,
      workspaceMaxActive: 4,
    });

    const endedSlow = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'ended-slow-poll-1',
      input: { modelId: 'google/genie-4', input: { prompt: 'Slow poll', maxDurationSeconds: 60 } },
    });
    const activeExpired = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'active-deadline-fast-2',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Deadline fast', maxDurationSeconds: 60 },
      },
    });

    const past = new Date(getNow().getTime() - 2_000);
    await pool.query(
      `UPDATE mr_world_sessions
          SET status='ended', upstream_session_id='genie-ended-slow', upstream_request_id='genie-ended-slow',
              activated_at=$2, ended_at=$2, closed_at=$2, next_poll_at=$2, billing_poll_pending=true
        WHERE id=$1`,
      [endedSlow.id, past],
    );
    await pool.query(
      `UPDATE mr_world_sessions
          SET status='active', upstream_session_id='genie-deadline-fast', upstream_request_id='genie-deadline-fast',
              activated_at=$2, deadline_at=$2, last_heartbeat_at=$2, next_poll_at=$2
        WHERE id=$1`,
      [activeExpired.id, past],
    );

    // Start slow billing settlement lane (blocks on stalledBillingPoll)
    const slowSettlementPromise = engine.workWorldSessionSettlementsOnce();
    // Independently run deadline enforcement — cancels activeExpired immediately!
    const reaped = await engine.reapWorldSessionDeadlinesOnce();
    expect(reaped).toBe(true);
    expect(cancelledIds).toEqual(['genie-deadline-fast']);
    const afterDeadline = await engine.getWorldSession('ws-world', activeExpired.id);
    expect(afterDeadline.status).toBe('settled');

    // Release slow billing poll and verify settlement completes cleanly too.
    releaseStalledBillingPoll();
    expect(await slowSettlementPromise).toBe(true);
    expect((await engine.getWorldSession('ws-world', endedSlow.id)).status).toBe('settled');
  });

  it('resolves URL-backed Google Genie 4 seed images into reference_image and fails closed before upstream create if download fails', async () => {
    let interactionCreateCalls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1beta/interactions') && init?.method === 'POST') {
        interactionCreateCalls += 1;
        return new Response(JSON.stringify({ id: `genie-url-${interactionCreateCalls}` }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/auth_tokens')) {
        return new Response(
          JSON.stringify({
            auth_token: 'auth_tokens/ephem-url-1',
            expires_at: '2026-12-16T12:05:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/cancel')) {
        return new Response(JSON.stringify({ id: 'genie-url-1', status: 'cancelled' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/v1beta/interactions/genie-url-')) {
        return new Response(
          JSON.stringify({
            id: 'genie-url-1',
            status: 'cancelled',
            usage: {
              total_input_tokens: 1_200,
              total_output_tokens: 5_760,
              total_tokens: 6_960,
              output_tokens_by_modality: [{ modality: 'video', tokens: 5_760 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const sampleJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    let downloadOk = true;
    const inputDownloader = vi.fn(async (url: string) => {
      if (!downloadOk || url.includes('broken')) {
        throw new Error('upstream fetch failed');
      }
      return {
        bytes: sampleJpeg,
        mediaType: 'image/jpeg',
        byteLength: sampleJpeg.byteLength,
        sha256: '00'.repeat(32),
      };
    });

    const { engine } = await setupEngine({
      providerFetch: mockFetch as typeof fetch,
      inputDownloader,
      openingBalanceMicros: 50_000_000,
    });

    // 1. Failing public HTTPS seed URL must fail closed (422, $0 settled) with ZERO upstream interactions created.
    const failingSession = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'url-seed-fail-1',
      input: {
        modelId: 'google/genie-4',
        input: {
          prompt: 'Broken seed URL test',
          maxDurationSeconds: 30,
          firstFrame: { url: 'https://assets.opengen.example/broken.jpg' },
        },
      },
    });
    await expect(
      engine.signalWorldSession('ws-world', failingSession.id, {
        action: 'activate',
        transport: 'websocket',
      }),
    ).rejects.toMatchObject({ code: 'world_session_rejected', statusCode: 422 });
    expect(interactionCreateCalls).toBe(0);
    const failedView = await engine.getWorldSession('ws-world', failingSession.id);
    expect(failedView.status).toBe('failed');
    expect(failedView.settledMicros).toBe(0);
    expect((await engine.getBalance('ws-world')).availableMicros).toBe(50_000_000);

    // 2. Valid public HTTPS seed URL resolves into inline base64 reference_image in managed relay world_setup!
    downloadOk = true;
    const okSession = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'url-seed-ok-1',
      input: {
        modelId: 'google/genie-4',
        input: {
          prompt: 'Seeded harbor dusk',
          maxDurationSeconds: 30,
          firstFrame: { url: 'https://assets.opengen.example/harbor.jpg' },
        },
      },
    });
    const activated = await engine.signalWorldSession('ws-world', okSession.id, {
      action: 'activate',
      transport: 'websocket',
    });
    expect(interactionCreateCalls).toBe(1);
    if (!('relayMode' in activated) || activated.relayMode !== 'server-metered') {
      throw new Error('Expected managed server-metered relay activation');
    }
    const claimed = await engine.claimManagedGoogleRelay(okSession.id, activated.relayToken);
    expect(claimed?.worldSetupEvent).toEqual({
      event_type: 'world_setup',
      world_prompt: { text: 'Seeded harbor dusk' },
      reference_image: {
        mime_type: 'image/jpeg',
        data: sampleJpeg.toString('base64'),
      },
    });
    await engine.endWorldSession('ws-world', okSession.id);

    // 3. BYOK URL-backed seed image ALSO includes referenceImage in worldSetupPayload!
    await engine.accounts.putConnection('ws-world', 'google-undisclosed', {
      apiKey: 'byok-gemini',
    });
    const byokSeeded = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'url-seed-byok-1',
      input: {
        modelId: 'google/genie-4',
        billing: 'byok',
        input: {
          prompt: 'BYOK seeded harbor dusk',
          firstFrame: { url: 'https://assets.opengen.example/harbor.jpg' },
          maxDurationSeconds: 30,
        },
      },
    });
    const byokActivated = await engine.signalWorldSession('ws-world', byokSeeded.id, {
      action: 'activate',
      transport: 'websocket',
    });
    expect(byokActivated).toMatchObject({
      relayMode: 'byok-direct',
      worldSetupPayload: {
        referenceImage: {
          mimeType: 'image/jpeg',
          data: sampleJpeg.toString('base64'),
        },
      },
    });
    await engine.endWorldSession('ws-world', byokSeeded.id);
  });

  it('settles $0 and releases 100% hold via non-destructive Live WS teardown when an unstarted Genie 4 interaction returns 400 on /cancel', async () => {
    const providerEnv = {
      FAL_KEY: 'test-fal-secret',
      FAL_BILLING_KEY: 'test-fal-billing-secret',
      GEMINI_API_KEY: 'test-gemini-secret',
    };
    const providerFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      expect(method).not.toBe('DELETE');
      if (url.endsWith('/v1beta/interactions') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'genie-unstarted-400' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/cancel') && method === 'POST') {
        return new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/genie-unstarted-400') && method === 'GET') {
        return new Response(JSON.stringify({ id: 'genie-unstarted-400', status: 'idle' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected upstream call: ${method} ${url}`);
    }) as typeof fetch;
    const wsFrames: string[] = [];
    const connectWebSocket: PublicWebSocketConnector = vi.fn(async () => ({
      sendText(data: string) {
        wsFrames.push(data);
      },
      close() {},
      async *messages() {
        yield {
          type: 'text' as const,
          data: JSON.stringify({ event_type: 'interaction.connected' }),
        };
        yield {
          type: 'text' as const,
          data: JSON.stringify({
            event_type: 'interaction.completed',
            usage: { total_input_tokens: 0, total_output_tokens: 0, total_tokens: 0 },
          }),
        };
      },
    }));

    const { engine, pool } = await setupEngine({
      openingBalanceMicros: 10_000_000,
      providerEnv,
      providerFetch,
      worldSessionAdapters: createDefaultWorldSessionAdapters({
        env: providerEnv,
        fetch: providerFetch,
        connectWebSocket,
      }),
    });

    const created = await engine.createWorldSession({
      workspaceId: 'ws-world',
      idempotencyKey: 'genie-unstarted-reconcile-1',
      input: {
        modelId: 'google/genie-4',
        input: { prompt: 'Unstarted world connect fail', maxDurationSeconds: 15 },
      },
    });
    expect((await engine.getBalance('ws-world')).reservedMicros).toBeGreaterThan(0);

    await engine.signalWorldSession('ws-world', created.id, {
      action: 'activate',
      transport: 'websocket',
    });

    // Simulate relay upstream handshake failure calling endWorldSession immediately:
    const ended = await engine.endWorldSession('ws-world', created.id);
    expect(ended.status).toBe('settled');
    expect(ended.settledMicros).toBe(0);
    expect(wsFrames.map((f) => JSON.parse(f))).toEqual([
      { event_type: 'interaction.connect', id: 'genie-unstarted-400' },
      { event_type: 'interaction.complete' },
    ]);

    const dbRow = (
      await pool.query<{
        status: string;
        reconciliation_required: boolean;
        settled_micros: string | number;
      }>(
        'SELECT status, reconciliation_required, settled_micros FROM mr_world_sessions WHERE id=$1',
        [created.id],
      )
    ).rows[0]!;
    expect({
      status: dbRow.status,
      reconciliation_required: dbRow.reconciliation_required,
      settled_micros: Number(dbRow.settled_micros),
    }).toEqual({
      status: 'settled',
      reconciliation_required: false,
      settled_micros: 0,
    });

    const balance = await engine.getBalance('ws-world');
    expect(balance.availableMicros).toBe(10_000_000);
    expect(balance.reservedMicros).toBe(0);
  });
});
