import { afterEach, describe, expect, it, vi } from 'vitest';
import { createForwarder, proxyUpstreamTimeoutMs } from '../apps/web/app/proxy';
import { maxDuration as mcpLimit } from '../apps/web/app/mcp/route';
import { maxDuration as readonlyLimit } from '../apps/web/app/mcp/readonly/route';
import { maxDuration as mpcLimit } from '../apps/web/app/mpc/route';

const origin = 'https://opengen.example';
const backend = 'https://gateway.example';
const jobId = '11111111-2222-4333-8444-555555555555';

describe('proxy upstream timeouts aligned with Vercel maxDuration and MCP SSE cap', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const cases: Array<{
    label: string;
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
    expectedMs: number;
  }> = [
    {
      label: 'SSE generation events stay at 55s',
      method: 'GET',
      path: `/v1/generations/${jobId}/events`,
      expectedMs: 55_000,
    },
    {
      label: 'compact generation status uses 52s',
      method: 'GET',
      path: `/v1/generations/${jobId}/status?wait=25`,
      expectedMs: 52_000,
    },
    {
      label: 'POST /mcp uses 57s (above 45s MCP SSE cap, below 60s Vercel maxDuration)',
      method: 'POST',
      path: '/mcp',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      expectedMs: 57_000,
    },
    {
      label: 'POST /mcp/readonly uses 57s',
      method: 'POST',
      path: '/mcp/readonly',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      expectedMs: 57_000,
    },
    {
      label: 'POST /v1/generations with Prefer header uses 52s',
      method: 'POST',
      path: '/v1/generations',
      headers: { 'content-type': 'application/json', Prefer: 'wait=30' },
      body: '{"modelId":"x","operation":"text-to-image","input":{"prompt":"a"}}',
      expectedMs: 52_000,
    },
    {
      label: 'POST /v1/assets uses 52s',
      method: 'POST',
      path: '/v1/assets',
      headers: { 'content-type': 'application/json' },
      body: '{"mediaType":"image/png","size":1024}',
      expectedMs: 52_000,
    },
    {
      label: 'GET /media/* uses 52s',
      method: 'GET',
      path: '/media/cap-token-123',
      expectedMs: 52_000,
    },
    {
      label: 'POST /v1/generations without Prefer header uses 30s',
      method: 'POST',
      path: '/v1/generations',
      headers: { 'content-type': 'application/json' },
      body: '{"modelId":"x","operation":"text-to-image","input":{"prompt":"a"}}',
      expectedMs: 30_000,
    },
    {
      label: 'GET /v1/generations keeps 15s default',
      method: 'GET',
      path: '/v1/generations?limit=10',
      expectedMs: 15_000,
    },
    {
      label: 'GET /v1/generations/:id keeps 15s default',
      method: 'GET',
      path: `/v1/generations/${jobId}`,
      expectedMs: 15_000,
    },
    {
      label: 'GET /v1/models keeps 15s default',
      method: 'GET',
      path: '/v1/models',
      expectedMs: 15_000,
    },
    {
      label: 'POST /v1/pricing/estimate keeps 15s default',
      method: 'POST',
      path: '/v1/pricing/estimate',
      headers: { 'content-type': 'application/json' },
      body: '{"modelId":"x","operation":"text-to-image","input":{"prompt":"a"}}',
      expectedMs: 15_000,
    },
    {
      label: 'GET /health keeps 15s default',
      method: 'GET',
      path: '/health',
      expectedMs: 15_000,
    },
  ];

  it.each(cases)(
    '$label ($method $path -> $expectedMs ms)',
    async ({ method, path, headers, body, expectedMs }) => {
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      const forward = createForwarder({
        env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend },
        transport: async () => undefined,
        request: async () =>
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      });

      const req = new Request(`${origin}${path}`, {
        method,
        ...(headers ? { headers } : {}),
        ...(body !== undefined ? { body } : {}),
      });

      expect(proxyUpstreamTimeoutMs(req, path)).toBe(expectedMs);

      const res = await forward(req, path);
      expect(res.status).toBe(200);
      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      expect(timeoutSpy).toHaveBeenCalledWith(expectedMs);
    },
  );
});

describe('when the website stops waiting for POST /mcp', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const post = (path: string) =>
    new Request(`${origin}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"generate"}}',
    });
  /** A gateway that never answers, until the website gives up. */
  const silent: typeof fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      const { signal } = init!;
      if (signal!.aborted) reject(signal!.reason);
      signal!.addEventListener('abort', () => reject(signal!.reason));
    });
  const stopWaiting = () =>
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const controller = new AbortController();
      setTimeout(
        () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')),
        5,
      );
      return controller.signal;
    });

  it.each([
    ['/mcp', mcpLimit],
    ['/mcp/readonly', readonlyLimit],
    ['/mpc', mpcLimit],
  ])('%s leaves the function time to say so', (path, limitSeconds) => {
    const waitMs = proxyUpstreamTimeoutMs(post(path), path);
    expect(limitSeconds).toBe(60);
    expect(waitMs).toBeLessThanOrEqual(limitSeconds * 1000 - 3_000);
  });

  it('says that the request may have been accepted and how to find it', async () => {
    stopWaiting();
    const forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend },
      transport: async () => undefined,
      request: silent,
    });
    const response = await forward(post('/mcp'), '/mcp');
    expect(response.status).toBe(504);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const { error } = await response.json();
    expect(error).toMatch(/may have been accepted/i);
    expect(error).toMatch(/call job_get with the same idempotencyKey/i);
    expect(error).toMatch(/never (?:send|submit) it (?:again )?with a new key/i);
    expect(error).not.toMatch(/start the api service|before submitting/i);
  });

  it('counts the time that the identity check took', async () => {
    let clockStarted = false;
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      clockStarted = true;
      return new AbortController().signal;
    });
    let startedBeforeIdentity = false;
    const forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend },
      transport: async () => {
        startedBeforeIdentity = clockStarted;
        return undefined;
      },
      request: async () => new Response('{}', { status: 200 }),
    });
    await forward(post('/mcp'), '/mcp');
    expect(startedBeforeIdentity).toBe(true);
  });

  const failing = (error: unknown) =>
    createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend },
      transport: async () => undefined,
      request: async () => {
        throw error;
      },
    });
  const fetchFailed = (code: string) =>
    new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });

  it.each(['ECONNREFUSED', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'])(
    'keeps the setup advice for a gateway that nobody can reach (%s)',
    async (code) => {
      for (const path of ['/mcp', '/v1/generations']) {
        const response = await failing(fetchFailed(code))(post(path), path);
        expect(response.status).toBe(503);
        expect((await response.json()).error).toContain('The gateway is not reachable.');
      }
    },
  );

  it.each(['ECONNRESET', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT'])(
    'never says that nothing was submitted when the connection broke later (%s)',
    async (code) => {
      const mcp = await failing(fetchFailed(code))(post('/mcp'), '/mcp');
      expect(mcp.status).toBe(504);
      expect((await mcp.json()).error).toMatch(/may have been accepted.*job_get.*new key/i);
      const rest = await failing(fetchFailed(code))(post('/v1/generations'), '/v1/generations');
      expect(rest.status).toBe(504);
      expect(rest.headers.get('cache-control')).toContain('no-store');
      const { error } = await rest.json();
      expect(error).toMatch(/may have been accepted/i);
      expect(error).toContain('GET /v1/generations/lookup');
      expect(error).toMatch(/never use a new key/i);
    },
  );

  it('says the same when the time for a generation request is over', async () => {
    stopWaiting();
    const forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: backend },
      transport: async () => undefined,
      request: silent,
    });
    const response = await forward(post('/v1/generations'), '/v1/generations');
    expect(response.status).toBe(504);
    expect((await response.json()).error).toMatch(/may have been accepted/i);
  });

  it('keeps the short answer for a request that submits nothing', async () => {
    const request = new Request(`${origin}/v1/models`);
    const response = await failing(fetchFailed('ECONNRESET'))(request, '/v1/models');
    expect(response.status).toBe(503);
  });
});
