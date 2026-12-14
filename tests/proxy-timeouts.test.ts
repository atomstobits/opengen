import { afterEach, describe, expect, it, vi } from 'vitest';
import { createForwarder, proxyUpstreamTimeoutMs } from '../apps/web/app/proxy';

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
      label: 'POST /mcp uses 52s (above 45s MCP SSE cap, below 60s Vercel maxDuration)',
      method: 'POST',
      path: '/mcp',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      expectedMs: 52_000,
    },
    {
      label: 'POST /mcp/readonly uses 52s',
      method: 'POST',
      path: '/mcp/readonly',
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      expectedMs: 52_000,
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
