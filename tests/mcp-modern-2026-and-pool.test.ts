import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  SERVER_INFO_META_KEY,
} from '@modelcontextprotocol/server';
import { Engine, type AccountStore } from '@media-router/engine';
import { describe, expect, it, vi } from 'vitest';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { PUBLIC_CORS_ALLOW_HEADERS } from '../apps/server/src/public-http';
import { createForwarder } from '../apps/web/app/proxy';

const MODERN_VERSION = '2026-07-28';

function modernMeta() {
  return {
    [PROTOCOL_VERSION_META_KEY]: MODERN_VERSION,
    [CLIENT_INFO_META_KEY]: { name: 'modern-test-client', version: '1.0.0' },
    [CLIENT_CAPABILITIES_META_KEY]: {},
  };
}

describe('MCP 2026-07-28 dual-era support and idle pg.Pool error resilience', () => {
  it('serves 2026-07-28 server/discover, tools/list, and tools/call alongside legacy 2025-11-25 on /mcp/readonly and /mcp', async () => {
    const accounts = {
      authenticate: async (token: string) => {
        if (token === 'valid-read-gen-token') {
          return { workspaceId: 'ws-modern', scopes: ['read', 'generate'] };
        }
        return null;
      },
    } as unknown as AccountStore;

    const engine: EngineLike = {
      accounts,
      getExecutableRouteIds: () => [],
      submit: async () => {
        throw new Error('Unexpected submit in discovery test.');
      },
      getJob: async () => null,
      listJobs: async () => [],
      cancel: async () => {
        throw new Error('Unexpected cancel in discovery test.');
      },
      getBalance: async () => ({ availableMicros: 5_000_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };

    const app = await buildApp({
      engine,
      env: { NODE_ENV: 'test' },
    });

    try {
      await app.listen({ host: '127.0.0.1', port: 0 });
      const base = app.listeningOrigin;

      // 1. Modern 2026-07-28 server/discover on zero-auth /mcp/readonly returns 200 (not 400).
      const discoverRes = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': MODERN_VERSION,
          'Mcp-Method': 'server/discover',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'server/discover',
          params: { _meta: modernMeta() },
        }),
      });
      expect(discoverRes.status).toBe(200);
      expect(discoverRes.headers.get('cache-control')).toBe('no-store');
      expect(discoverRes.headers.get('vary')).toBe('Authorization');
      expect(discoverRes.headers.get('access-control-allow-origin')).toBe('*');
      expect(discoverRes.headers.get('access-control-allow-headers')).toBe(
        PUBLIC_CORS_ALLOW_HEADERS,
      );
      expect(PUBLIC_CORS_ALLOW_HEADERS).toContain('Mcp-Method');
      expect(PUBLIC_CORS_ALLOW_HEADERS).toContain('Mcp-Name');
      const discoverJson = (await discoverRes.json()) as {
        result?: {
          supportedVersions?: string[];
          instructions?: string;
          capabilities?: {
            tools?: { listChanged?: boolean };
            resources?: { listChanged?: boolean; subscribe?: boolean };
            prompts?: { listChanged?: boolean };
          };
          _meta?: Record<string, { name?: string; version?: string }>;
        };
      };
      expect(discoverJson.result?.supportedVersions).toContain(MODERN_VERSION);
      expect(discoverJson.result?._meta?.[SERVER_INFO_META_KEY]?.name).toBe('opengen-readonly');
      expect(discoverJson.result?.instructions).toContain('Read-only OpenGen MCP server');
      expect(discoverJson.result?.capabilities?.tools?.listChanged).toBe(false);
      expect(discoverJson.result?.capabilities?.resources?.listChanged).toBe(false);
      expect(discoverJson.result?.capabilities?.resources?.subscribe).not.toBe(true);
      expect(discoverJson.result?.capabilities?.prompts?.listChanged).toBe(false);

      // 2. Modern 2026-07-28 tools/list on zero-auth /mcp/readonly returns the 4 public tools.
      const listRes = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': MODERN_VERSION,
          'Mcp-Method': 'tools/list',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: { _meta: modernMeta() },
        }),
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        result?: { tools?: Array<{ name: string }> };
      };
      expect((listJson.result?.tools ?? []).map((tool) => tool.name).sort()).toEqual([
        'estimate_cost',
        'find_models',
        'get_model',
        'search_docs',
      ]);

      // 3. Modern 2026-07-28 tools/call on /mcp/readonly succeeds with Mcp-Name header.
      const callRes = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': MODERN_VERSION,
          'Mcp-Method': 'tools/call',
          'Mcp-Name': 'find_models',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'find_models',
            arguments: { modality: 'image' },
            _meta: modernMeta(),
          },
        }),
      });
      expect(callRes.status).toBe(200);
      const callJson = (await callRes.json()) as {
        result?: { isError?: boolean; structuredContent?: { models?: unknown[] } };
      };
      expect(callJson.result?.isError).not.toBe(true);
      expect(Array.isArray(callJson.result?.structuredContent?.models)).toBe(true);
      expect((callJson.result?.structuredContent?.models ?? []).length).toBeGreaterThan(0);

      // 4. Unauthenticated modern 2026-07-28 call to workspace-private tool on /mcp/readonly still returns 401.
      const privateCallRes = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': MODERN_VERSION,
          'Mcp-Method': 'tools/call',
          'Mcp-Name': 'balance',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'balance',
            arguments: {},
            _meta: modernMeta(),
          },
        }),
      });
      expect(privateCallRes.status).toBe(401);
      expect(privateCallRes.headers.get('www-authenticate')).toContain('resource_metadata=');

      // 5. Authenticated modern 2026-07-28 tools/call on /mcp works end-to-end.
      const authCallRes = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-read-gen-token',
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': MODERN_VERSION,
          'Mcp-Method': 'tools/call',
          'Mcp-Name': 'balance',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'balance',
            arguments: {},
            _meta: modernMeta(),
          },
        }),
      });
      expect(authCallRes.status).toBe(200);
      const authCallJson = (await authCallRes.json()) as {
        result?: { structuredContent?: { availableMicros?: number } };
      };
      expect(authCallJson.result?.structuredContent?.availableMicros).toBe(5_000_000);

      // 6. Unsupported modern revision (2026-99-99) returns 400 with UnsupportedProtocolVersion (-32022).
      const unsupportedRes = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2026-99-99',
          'Mcp-Method': 'server/discover',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method: 'server/discover',
          params: {
            _meta: {
              ...modernMeta(),
              [PROTOCOL_VERSION_META_KEY]: '2026-99-99',
            },
          },
        }),
      });
      expect(unsupportedRes.status).toBe(400);
      const unsupportedJson = (await unsupportedRes.json()) as {
        error?: { code?: number; message?: string };
      };
      expect(unsupportedJson.error?.code).toBe(-32022);

      // 7. Next.js edge proxy forwards Mcp-Method and Mcp-Name headers so 2026-07-28 requests pass through opengen.dev.
      const forward = createForwarder({
        env: { MEDIA_ROUTER_API_URL: base },
      });
      const proxiedDiscover = await forward(
        new Request('https://opengen.dev/mcp/readonly', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'MCP-Protocol-Version': MODERN_VERSION,
            'Mcp-Method': 'tools/call',
            'Mcp-Name': 'find_models',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 7,
            method: 'tools/call',
            params: {
              name: 'find_models',
              arguments: { modality: 'video' },
              _meta: modernMeta(),
            },
          }),
        }),
        '/mcp/readonly',
      );
      expect(proxiedDiscover.status).toBe(200);
      const proxiedJson = (await proxiedDiscover.json()) as {
        result?: { isError?: boolean; structuredContent?: { models?: unknown[] } };
      };
      expect(proxiedJson.result?.isError).not.toBe(true);
      expect((proxiedJson.result?.structuredContent?.models ?? []).length).toBeGreaterThan(0);

      // 8. Legacy 2025-11-25 initialize still works cleanly on the exact same endpoint.
      const legacyInitRes = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 8,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'legacy-test-client', version: '1.0.0' },
          },
        }),
      });
      expect(legacyInitRes.status).toBe(200);
      const legacyInitJson = (await legacyInitRes.json()) as {
        result?: { protocolVersion?: string; serverInfo?: { name?: string } };
      };
      expect(legacyInitJson.result?.protocolVersion).toBe('2025-11-25');
      expect(legacyInitJson.result?.serverInfo?.name).toBe('opengen-readonly');
      // 9. Modern 2026-07-28 subscriptions/listen on stateless /mcp and /mcp/readonly completes
      //    immediately with empty honored notifications instead of opening an infinite SSE stream.
      for (const target of [
        { path: '/mcp/readonly', headers: {} as Record<string, string> },
        { path: '/mcp', headers: { Authorization: 'Bearer valid-read-gen-token' } },
      ]) {
        const listenRes = await fetch(`${base}${target.path}`, {
          method: 'POST',
          headers: {
            Accept: 'application/json, text/event-stream',
            'Content-Type': 'application/json',
            'MCP-Protocol-Version': MODERN_VERSION,
            'Mcp-Method': 'subscriptions/listen',
            ...target.headers,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 9,
            method: 'subscriptions/listen',
            params: {
              notifications: {
                toolsListChanged: true,
                resourcesListChanged: true,
                promptsListChanged: true,
              },
              _meta: modernMeta(),
            },
          }),
          signal: AbortSignal.timeout(5_000),
        });
        expect(listenRes.status).toBe(200);
        expect(listenRes.headers.get('content-type')).toContain('text/event-stream');
        const sseText = await listenRes.text();
        expect(sseText).toContain('notifications/subscriptions/acknowledged');
        expect(sseText).toContain('"notifications":{}');
        expect(sseText).toContain('"resultType":"complete"');
      }
    } finally {
      await app.close();
    }
  });

  it('attaches idle client error listeners to engine-owned pg.Pool instances so disconnects do not crash the process', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = new Engine({
      databaseUrl: 'postgres://user:supersecret@127.0.0.1:5432/opengen',
      poolSize: 1,
      statusPoolSize: 1,
    });
    try {
      const internal = engine as unknown as {
        pool: { listenerCount(event: string): number; emit(event: string, err: Error): boolean };
        statusPool: {
          listenerCount(event: string): number;
          emit(event: string, err: Error): boolean;
        };
      };
      expect(internal.pool.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect(internal.statusPool.listenerCount('error')).toBeGreaterThanOrEqual(1);

      const err = Object.assign(new Error('Connection terminated unexpectedly'), { code: '57P01' });
      expect(() => internal.pool.emit('error', err)).not.toThrow();
      expect(() => internal.statusPool.emit('error', err)).not.toThrow();

      expect(errorSpy).toHaveBeenCalledTimes(2);
      const logged = errorSpy.mock.calls.map((args) => String(args[0]));
      expect(logged[0]).toContain('postgres.pool.idle_client_error');
      expect(logged[0]).toContain('"pool":"main"');
      expect(logged[0]).toContain('"code":"57P01"');
      expect(logged[1]).toContain('"pool":"status"');
      expect(logged.join('\n')).not.toContain('supersecret');
    } finally {
      errorSpy.mockRestore();
      await engine.close();
    }
  });
});
