import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  createFalWorldSessionAdapter,
  createGoogleWorldSessionAdapter,
  GOOGLE_GENIE_API_REVISION,
  GOOGLE_GENIE_LIVE_WS_URL,
  observedGoogleWorldCostMicros,
  SubmissionRejected,
  SubmissionUnknown,
  WebSocketHandshakeError,
  type PublicWebSocketConnector,
} from '@media-router/engine';

function getRouteAndDeployment(routeId: string) {
  const route = catalog.routes.find((r) => r.id === routeId)!;
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
  return { route, deployment };
}

describe('observedGoogleWorldCostMicros (Genie 4 token usage)', () => {
  it('computes exact integer micro-USD ceiling for Genie 4 input, text, and video output tokens', () => {
    // 25s @ 24fps * 240 tok/frame = 144,000 video tokens * $17.50/1M = $2.52 (2,520,000 micros)
    // 1,200 input tokens * $1.50/1M = 1,800 micros
    // 100 text output tokens * $9.00/1M = 900 micros
    // Total = 2,522,700 micros
    const cost = observedGoogleWorldCostMicros(
      {
        status: 'completed',
        usage: {
          total_input_tokens: 1_200,
          total_output_tokens: 144_100,
          total_tokens: 145_300,
          output_tokens_by_modality: [
            { modality: 'VIDEO', tokens: 144_000 },
            { modality: 'TEXT', tokens: 100 },
          ],
        },
      },
      'genie-4',
    );
    expect(cost).toBe(2_522_700);
  });

  it('settles zero-output cancelled interactions cleanly when output_tokens_by_modality is omitted', () => {
    const cost = observedGoogleWorldCostMicros(
      {
        status: 'cancelled',
        usage: {
          total_input_tokens: 400,
          total_output_tokens: 0,
          total_tokens: 400,
        },
      },
      'genie-4',
    );
    // 400 * 1,500 nano-USD = 600,000 nano-USD = 600 micro-USD
    expect(cost).toBe(600);
  });

  it('fails closed on non-conserving tokens, cached tokens, or unknown model IDs', () => {
    expect(
      observedGoogleWorldCostMicros(
        {
          usage: {
            total_input_tokens: 100,
            total_output_tokens: 200,
            total_tokens: 999,
            output_tokens_by_modality: [{ modality: 'video', tokens: 200 }],
          },
        },
        'genie-4',
      ),
    ).toBeNull();
    expect(
      observedGoogleWorldCostMicros(
        {
          usage: {
            total_input_tokens: 100,
            total_output_tokens: 0,
            total_cached_tokens: 50,
            total_tokens: 100,
          },
        },
        'genie-4',
      ),
    ).toBeNull();
    expect(
      observedGoogleWorldCostMicros(
        {
          usage: {
            total_input_tokens: 100,
            total_output_tokens: 0,
            total_tokens: 100,
          },
        },
        'unknown-model',
      ),
    ).toBeNull();
  });
});

describe('createFalWorldSessionAdapter (fal Worlds WMA)', () => {
  it('verifies configuration, fetches ICE with app_managed fallback, exchanges SDP offer/answer, heartbeats, and polls FAL_BILLING_KEY', async () => {
    const { route, deployment } = getRouteAndDeployment('fal-undisclosed/minimax-h3-max-director');
    const calls: Array<{
      url: string;
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method,
        headers: init?.headers as Record<string, string> | undefined,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (url === 'https://wma.fal.run/ice') {
        return new Response(JSON.stringify({ status: 'app_managed', ice_servers: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://fal.run/minimax/h3-max/director/ice') {
        return new Response(
          JSON.stringify({
            ice_servers: [{ urls: 'turns:turn.fal.example:443', username: 'u', credential: 'p' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://wma.fal.run/session') {
        return new Response(
          JSON.stringify({
            sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\n',
            type: 'answer',
            session_id: 'wma-sess-123',
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'x-fal-request-id': 'fal-req-999',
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
                request_id: 'fal-req-999',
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

    const env = { FAL_KEY: 'fal-secret-key', FAL_BILLING_KEY: 'fal-billing-secret' };
    const adapter = createFalWorldSessionAdapter({ env, fetch: mockFetch as typeof fetch });
    expect(adapter.isConfigured(route, deployment, env)).toBe(true);
    expect(adapter.isConfigured(route, deployment, {})).toBe(false);

    const ctx = {
      sessionId: 'sess-1',
      workspaceId: 'ws-1',
      route,
      deployment,
      input: {
        modelId: 'minimax/h3-max-director',
        operation: 'world-session' as const,
        input: { prompt: 'Neon rainy rooftop', resolution: '768p', maxDurationSeconds: 90 },
      },
      env,
    };

    const ice = await adapter.fetchIce!(ctx);
    expect(ice.status).toBe('app_managed');
    expect(ice.iceServers[0]?.urls).toBe('turns:turn.fal.example:443');
    expect(calls[0]?.headers?.Authorization).toBe('Key fal-secret-key');

    const started = await adapter.startWithOffer!(ctx, 'v=0\r\no=- 0 0 IN IP4 0.0.0.0\r\n');
    expect(started.upstreamSessionId).toBe('wma-sess-123');
    expect(started.upstreamRequestId).toBe('fal-req-999');
    expect(started.answerSdp).toContain('v=0');

    const hb = await adapter.heartbeat!({
      ...ctx,
      upstreamSessionId: started.upstreamSessionId,
    });
    expect(hb.alive).toBe(true);

    const billing = await adapter.pollBilling!({
      ...ctx,
      upstreamSessionId: started.upstreamSessionId,
      upstreamRequestId: started.upstreamRequestId,
      activatedAt: new Date('2026-12-16T00:00:00.000Z'),
      endedAt: new Date('2026-12-16T00:01:05.000Z'),
    });
    expect(billing).toEqual({
      status: 'settled',
      billedCostMicros: 5_200_000,
      supplierCostMicros: 4_800_000,
    });
  });

  it('classifies 4xx offer rejections as SubmissionRejected and 5xx as SubmissionUnknown', async () => {
    const { route, deployment } = getRouteAndDeployment('fal-undisclosed/alibaba-abot-world-0');
    const env = { FAL_KEY: 'fal-secret-key' };
    const ctx = {
      sessionId: 'sess-2',
      workspaceId: 'ws-1',
      route,
      deployment,
      input: {
        modelId: 'alibaba/abot-world-0',
        operation: 'world-session' as const,
        input: { prompt: 'Forest trail', maxDurationSeconds: 60 },
      },
      env,
    };

    const rejectAdapter = createFalWorldSessionAdapter({
      env,
      fetch: (async () => new Response('bad sdp', { status: 400 })) as typeof fetch,
    });
    await expect(rejectAdapter.startWithOffer!(ctx, 'v=0\r\n')).rejects.toBeInstanceOf(
      SubmissionRejected,
    );

    const unknownAdapter = createFalWorldSessionAdapter({
      env,
      fetch: (async () => new Response('upstream error', { status: 503 })) as typeof fetch,
    });
    await expect(unknownAdapter.startWithOffer!(ctx, 'v=0\r\n')).rejects.toBeInstanceOf(
      SubmissionUnknown,
    );
  });
});

describe('createGoogleWorldSessionAdapter (Google DeepMind Genie 4)', () => {
  it('creates interaction, mints bounded auth_token, enforces cancel teardown, and settles from usage', async () => {
    const { route, deployment } = getRouteAndDeployment('google-undisclosed/google-genie-4');
    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seenUrls.push(`${init?.method ?? 'GET'} ${url}`);
      expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-secret');

      if (
        url === 'https://generativelanguage.googleapis.com/v1beta/interactions' &&
        init?.method === 'POST'
      ) {
        expect(JSON.parse(String(init.body))).toEqual({ model: 'genie-4' });
        return new Response(JSON.stringify({ id: 'inter-genie-42' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (
        url ===
        'https://generativelanguage.googleapis.com/v1beta/interactions/inter-genie-42/auth_tokens'
      ) {
        const body = JSON.parse(String(init?.body));
        expect(body.expire_time).toBe('2026-12-16T00:02:15.000Z');
        return new Response(
          JSON.stringify({
            auth_token: 'auth_tokens/ephem-xyz',
            expires_at: '2026-12-16T00:02:15.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (
        url ===
        'https://generativelanguage.googleapis.com/v1beta/interactions/inter-genie-42/cancel'
      ) {
        expect(init?.body).toBeUndefined();
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        expect(hdrs['Content-Type']).toBeUndefined();
        expect(hdrs['content-type']).toBeUndefined();
        expect(hdrs['api-revision']).toBe(GOOGLE_GENIE_API_REVISION);
        return new Response(JSON.stringify({ id: 'inter-genie-42', status: 'cancelled' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/interactions/inter-genie-42') {
        return new Response(
          JSON.stringify({
            id: 'inter-genie-42',
            status: 'cancelled',
            usage: {
              total_input_tokens: 1_000,
              total_output_tokens: 144_000,
              total_tokens: 145_000,
              output_tokens_by_modality: [{ modality: 'video', tokens: 144_000 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const env = { GEMINI_API_KEY: 'gemini-secret' };
    const adapter = createGoogleWorldSessionAdapter({ env, fetch: mockFetch as typeof fetch });
    expect(adapter.isConfigured(route, deployment, env)).toBe(true);
    expect(adapter.providerMaxActive!(route, deployment, env)).toBe(2);
    expect(
      adapter.providerMaxActive!(route, deployment, { ...env, OPENGEN_GENIE_MAX_CONCURRENT: '5' }),
    ).toBe(5);

    const ctx = {
      sessionId: 'sess-g1',
      workspaceId: 'ws-1',
      route,
      deployment,
      input: {
        modelId: 'google/genie-4',
        operation: 'world-session' as const,
        input: { prompt: 'Floating volcanic islands', maxDurationSeconds: 60 },
      },
      env,
    };

    const created = await adapter.createUpstreamSession!(ctx);
    expect(created.upstreamSessionId).toBe('inter-genie-42');

    const minted = await adapter.mintAuthToken!(
      { ...ctx, upstreamSessionId: created.upstreamSessionId },
      { expireTimeIso: '2026-12-16T00:02:15.000Z' },
    );
    expect(minted.ephemeralToken).toBe('auth_tokens/ephem-xyz');

    const teardown = await adapter.teardown({
      ...ctx,
      upstreamSessionId: created.upstreamSessionId,
    });
    expect(teardown.confirmed).toBe(true);

    const billing = await adapter.pollBilling!({
      ...ctx,
      upstreamSessionId: created.upstreamSessionId,
    });
    expect(billing).toEqual({
      status: 'settled',
      billedCostMicros: 2_521_500,
      supplierCostMicros: 2_521_500,
    });
    expect(seenUrls).toHaveLength(4);
  });

  it('terminates unstarted idle interactions non-destructively via Live WS complete/cancel without calling DELETE and settles explicit zero usage', async () => {
    const { route, deployment } = getRouteAndDeployment('google-undisclosed/google-genie-4');
    const calls: string[] = [];
    const sentFrames: string[] = [];
    const connectWebSocket: PublicWebSocketConnector = vi.fn(async () => ({
      sendText(data: string) {
        sentFrames.push(data);
      },
      close() {},
      async *messages() {
        // Must wait for interaction.connected before sending interaction.complete.
        expect(sentFrames.map((f) => JSON.parse(f))).toEqual([
          { event_type: 'interaction.connect', id: 'inter-idle-1' },
        ]);
        yield {
          type: 'text' as const,
          data: JSON.stringify({ event_type: 'interaction.connected' }),
        };
        // Simulate server rejecting interaction.complete on idle -> adapter falls back to interaction.cancel!
        yield {
          type: 'text' as const,
          data: JSON.stringify({ event_type: 'error', error: { message: 'Not started' } }),
        };
        yield {
          type: 'text' as const,
          data: JSON.stringify({
            event_type: 'interaction.cancelled',
            usage: { total_input_tokens: 0, total_output_tokens: 0, total_tokens: 0 },
          }),
        };
      },
    }));

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);
      if (url.endsWith('/cancel') && method === 'POST') {
        expect(init?.body).toBeUndefined();
        return new Response(
          JSON.stringify({ error: { code: 400, message: 'Cannot cancel live interaction' } }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/inter-idle-1') && method === 'GET') {
        return new Response(JSON.stringify({ id: 'inter-idle-1', status: 'idle' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const env = { GEMINI_API_KEY: 'gemini-secret' };
    const adapter = createGoogleWorldSessionAdapter({
      env,
      fetch: mockFetch as typeof fetch,
      connectWebSocket,
    });
    const result = await adapter.teardown({
      sessionId: 'sess-idle',
      workspaceId: 'ws-1',
      route,
      deployment,
      input: {
        modelId: 'google/genie-4',
        operation: 'world-session',
        input: { prompt: 'Unstarted world', maxDurationSeconds: 15 },
      },
      env,
      upstreamSessionId: 'inter-idle-1',
    });

    expect(result).toEqual({
      confirmed: true,
      billedCostMicros: 0,
      supplierCostMicros: 0,
    });
    expect(sentFrames.map((f) => JSON.parse(f))).toEqual([
      { event_type: 'interaction.connect', id: 'inter-idle-1' },
      { event_type: 'interaction.complete' },
      { event_type: 'interaction.cancel' },
    ]);
    // Never issues destructive DELETE — preserves upstream interaction audit trail on Google.
    expect(calls).toEqual([
      'POST https://generativelanguage.googleapis.com/v1beta/interactions/inter-idle-1/cancel',
      'GET https://generativelanguage.googleapis.com/v1beta/interactions/inter-idle-1',
    ]);
  });

  it('confirms already-completed interactions with authoritative usage when REST /cancel returns 400', async () => {
    const { route, deployment } = getRouteAndDeployment('google-undisclosed/google-genie-4');
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/cancel') && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { code: 400 } }), { status: 400 });
      }
      if (url.endsWith('/inter-done-1') && (init?.method ?? 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'inter-done-1',
            status: 'completed',
            usage: {
              total_input_tokens: 1_000,
              total_output_tokens: 144_000,
              total_tokens: 145_000,
              output_tokens_by_modality: [{ modality: 'video', tokens: 144_000 }],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`);
    });

    const env = { GEMINI_API_KEY: 'gemini-secret' };
    const adapter = createGoogleWorldSessionAdapter({ env, fetch: mockFetch as typeof fetch });
    const result = await adapter.teardown({
      sessionId: 'sess-done',
      workspaceId: 'ws-1',
      route,
      deployment,
      input: {
        modelId: 'google/genie-4',
        operation: 'world-session',
        input: { prompt: 'Completed world', maxDurationSeconds: 30 },
      },
      env,
      upstreamSessionId: 'inter-done-1',
    });

    expect(result).toEqual({
      confirmed: true,
      billedCostMicros: 2_521_500,
      supplierCostMicros: 2_521_500,
    });
  });

  it('falls back to Live WebSocket interaction.connect + interaction.complete when REST /cancel rejects a live in_progress interaction', async () => {
    const { route, deployment } = getRouteAndDeployment('google-undisclosed/google-genie-4');
    const sentFrames: string[] = [];
    let dialedUrl = '';
    let dialedHeaders: Record<string, string> = {};
    const connectWebSocket: PublicWebSocketConnector = vi.fn(async (url, headers) => {
      dialedUrl = url;
      dialedHeaders = headers;
      return {
        sendText(data: string) {
          sentFrames.push(data);
        },
        close() {},
        async *messages() {
          // Verify interaction.complete is NOT sent until interaction.connected arrives (even inside ServerEventBatch).
          expect(sentFrames.map((f) => JSON.parse(f))).toEqual([
            { event_type: 'interaction.connect', id: 'inter-live-9' },
          ]);
          yield {
            type: 'text' as const,
            data: JSON.stringify({
              events: [{ event_type: 'interaction.connected' }],
            }),
          };
          yield {
            type: 'text' as const,
            data: JSON.stringify({
              events: [
                {
                  event_type: 'interaction.completed',
                  usage: {
                    total_input_tokens: 400,
                    total_output_tokens: 57_600,
                    total_tokens: 58_000,
                    output_tokens_by_modality: [{ modality: 'video', tokens: 57_600 }],
                  },
                },
              ],
            }),
          };
        },
      };
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/cancel') && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { code: 400 } }), { status: 400 });
      }
      if (url.endsWith('/inter-live-9') && (init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ id: 'inter-live-9', status: 'in_progress' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`);
    });

    const env = { GEMINI_API_KEY: 'gemini-secret' };
    const adapter = createGoogleWorldSessionAdapter({
      env,
      fetch: mockFetch as typeof fetch,
      connectWebSocket,
    });
    const result = await adapter.teardown({
      sessionId: 'sess-live',
      workspaceId: 'ws-1',
      route,
      deployment,
      input: {
        modelId: 'google/genie-4',
        operation: 'world-session',
        input: { prompt: 'Live world', maxDurationSeconds: 30 },
      },
      env,
      upstreamSessionId: 'inter-live-9',
    });

    expect(dialedUrl).toBe(GOOGLE_GENIE_LIVE_WS_URL);
    expect(dialedHeaders).toMatchObject({
      'x-goog-api-key': 'gemini-secret',
      'api-revision': GOOGLE_GENIE_API_REVISION,
    });
    expect(sentFrames.map((f) => JSON.parse(f))).toEqual([
      { event_type: 'interaction.connect', id: 'inter-live-9' },
      { event_type: 'interaction.complete' },
    ]);
    // 57,600 * 17.5 + 400 * 1.5 = 1,008,000 + 600 = 1,008,600 micros
    expect(result).toEqual({
      confirmed: true,
      billedCostMicros: 1_008_600,
      supplierCostMicros: 1_008_600,
    });
  });

  it('never settles $0 on missing/unpriceable usage, never treats live WS 404 as confirmed, and preserves non-retryable auth failures', async () => {
    const { route, deployment } = getRouteAndDeployment('google-undisclosed/google-genie-4');
    const env = { GEMINI_API_KEY: 'gemini-secret' };

    // 1. Omitted usage on terminal interaction confirms teardown WITHOUT fabricating $0 cost.
    const omittedUsageAdapter = createGoogleWorldSessionAdapter({
      env,
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/cancel') && method === 'POST')
          return new Response('{}', { status: 400 });
        if (url.endsWith('/inter-no-usage') && method === 'GET') {
          return new Response(JSON.stringify({ id: 'inter-no-usage', status: 'completed' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        throw new Error(`Unexpected: ${method} ${url}`);
      }) as typeof fetch,
    });
    expect(
      await omittedUsageAdapter.teardown({
        sessionId: 'sess-no-usage',
        workspaceId: 'ws-1',
        route,
        deployment,
        input: {
          modelId: 'google/genie-4',
          operation: 'world-session',
          input: { prompt: 'Completed without usage yet', maxDurationSeconds: 15 },
        },
        env,
        upstreamSessionId: 'inter-no-usage',
      }),
    ).toEqual({ confirmed: true });

    // 2. Shared /v1beta/interactions/live handshake 404 must NOT confirm teardown while GET reports in_progress.
    const ws404Adapter = createGoogleWorldSessionAdapter({
      env,
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/cancel') && method === 'POST')
          return new Response('{}', { status: 400 });
        if (url.endsWith('/inter-still-live') && method === 'GET') {
          return new Response(JSON.stringify({ id: 'inter-still-live', status: 'in_progress' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        throw new Error(`Unexpected: ${method} ${url}`);
      }) as typeof fetch,
      connectWebSocket: vi.fn(async () => {
        throw new WebSocketHandshakeError(404, { error: { status: 'NOT_FOUND' } });
      }),
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(
        await ws404Adapter.teardown({
          sessionId: 'sess-ws-404',
          workspaceId: 'ws-1',
          route,
          deployment,
          input: {
            modelId: 'google/genie-4',
            operation: 'world-session',
            input: { prompt: 'Live WS 404 check', maxDurationSeconds: 15 },
          },
          env,
          upstreamSessionId: 'inter-still-live',
        }),
      ).toEqual({ confirmed: false, retryable: true });
      // Incomplete teardown emits sanitized diagnostics with zero credentials/prompts.
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const diagRaw = String(warnSpy.mock.calls[0]?.[0] ?? '');
      expect(diagRaw).not.toContain('gemini-secret');
      expect(diagRaw).not.toContain('Live WS 404 check');
      const diag = JSON.parse(diagRaw) as Record<string, unknown>;
      expect(diag).toMatchObject({
        event: 'world_session.google_teardown_incomplete',
        sessionId: 'sess-ws-404',
        cancelStatus: 400,
        getStatus: 200,
        interactionStatus: 'in_progress',
        wsOutcome: 'error',
        recheckStatus: 200,
        recheckInteractionStatus: 'in_progress',
      });
    } finally {
      warnSpy.mockRestore();
    }

    // 2b. Malformed HTTP 200 JSON from GET /v1beta/interactions/{id} preserves getStatus: 200 in diagnostics.
    const malformedGetWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const malformedAdapter = createGoogleWorldSessionAdapter({
        env,
        fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = init?.method ?? 'GET';
          if (url.endsWith('/cancel') && method === 'POST')
            return new Response('{}', { status: 400 });
          if (url.endsWith('/inter-malformed') && method === 'GET') {
            return new Response('not-json', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          throw new Error(`Unexpected: ${method} ${url}`);
        }) as typeof fetch,
        connectWebSocket: vi.fn(async () => {
          throw new WebSocketHandshakeError(503, {});
        }),
      });
      expect(
        await malformedAdapter.teardown({
          sessionId: 'sess-malformed',
          workspaceId: 'ws-1',
          route,
          deployment,
          input: {
            modelId: 'google/genie-4',
            operation: 'world-session',
            input: { prompt: 'Malformed GET check', maxDurationSeconds: 15 },
          },
          env,
          upstreamSessionId: 'inter-malformed',
        }),
      ).toEqual({ confirmed: false, retryable: true });
      const parsed = JSON.parse(String(malformedGetWarn.mock.calls[0]?.[0] ?? '{}')) as Record<
        string,
        unknown
      >;
      expect(parsed).toMatchObject({
        event: 'world_session.google_teardown_incomplete',
        sessionId: 'sess-malformed',
        cancelStatus: 400,
        getStatus: 200,
        wsOutcome: 'error',
        wsErrorCode: '503',
      });
    } finally {
      malformedGetWarn.mockRestore();
    }

    // 3. Unpriceable usage (e.g. audio modality) on an idle interaction is NEVER deleted and returns no fabricated cost.
    const audioUsageAdapter = createGoogleWorldSessionAdapter({
      env,
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        expect(method).not.toBe('DELETE');
        if (url.endsWith('/cancel') && method === 'POST')
          return new Response('{}', { status: 400 });
        if (url.endsWith('/inter-audio-usage') && method === 'GET') {
          return new Response(
            JSON.stringify({
              id: 'inter-audio-usage',
              status: 'idle',
              usage: {
                total_input_tokens: 100,
                total_output_tokens: 500,
                total_tokens: 600,
                output_tokens_by_modality: [{ modality: 'audio', tokens: 500 }],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        throw new Error(`Unexpected: ${method} ${url}`);
      }) as typeof fetch,
      connectWebSocket: vi.fn(async () => ({
        sendText() {},
        close() {},
        async *messages() {
          yield {
            type: 'text' as const,
            data: JSON.stringify({ event_type: 'interaction.completed' }),
          };
        },
      })),
    });
    expect(
      await audioUsageAdapter.teardown({
        sessionId: 'sess-audio-usage',
        workspaceId: 'ws-1',
        route,
        deployment,
        input: {
          modelId: 'google/genie-4',
          operation: 'world-session',
          input: { prompt: 'Unpriceable audio usage', maxDurationSeconds: 15 },
        },
        env,
        upstreamSessionId: 'inter-audio-usage',
      }),
    ).toEqual({ confirmed: true });

    // 4. Non-retryable 403 auth failure stays non-retryable.
    const authFailAdapter = createGoogleWorldSessionAdapter({
      env,
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/cancel') && init?.method === 'POST') {
          return new Response('{}', { status: 403 });
        }
        return new Response('{}', { status: 403 });
      }) as typeof fetch,
    });
    expect(
      await authFailAdapter.teardown({
        sessionId: 'sess-auth-fail',
        workspaceId: 'ws-1',
        route,
        deployment,
        input: {
          modelId: 'google/genie-4',
          operation: 'world-session',
          input: { prompt: 'Auth fail', maxDurationSeconds: 15 },
        },
        env,
        upstreamSessionId: 'inter-auth-fail',
      }),
    ).toEqual({ confirmed: false, retryable: false });
  });
});
