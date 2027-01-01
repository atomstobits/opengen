import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { build } from 'esbuild';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { modelProviders } from '@media-router/catalog';
import {
  MCP_URL_RESCUE_VARY_HEADER,
  hasMcpClientRequestHeaders,
  isBrowserHtmlNavigation,
} from '@media-router/contracts';
import { createEngine, McpOAuthStore } from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app.js';
import {
  PUBLIC_CORS_ALLOW_HEADERS,
  PUBLIC_CORS_EXPOSE_HEADERS,
} from '../apps/server/src/public-http.js';
import {
  GET as mpcMetadataGet,
  HEAD as mpcMetadataHead,
  OPTIONS as mpcMetadataOptions,
} from '../apps/web/app/.well-known/oauth-protected-resource/mpc/route';
import {
  isBypassedPath,
  isKnownWebRoute,
  resolveMarkdownRoute,
} from '../apps/web/app/agentic-markdown';
import { GET as mcpReadonlyGet } from '../apps/web/app/mcp/readonly/route';
import { GET as mcpGet, POST as mcpPost } from '../apps/web/app/mcp/route';
import { POST as v1Post } from '../apps/web/app/v1/[...path]/route';
import {
  DELETE as mpcDelete,
  GET as mpcGet,
  HEAD as mpcHead,
  OPTIONS as mpcOptions,
  POST as mpcPost,
} from '../apps/web/app/mpc/route';
import {
  DELETE as sseDelete,
  GET as sseGet,
  HEAD as sseHead,
  OPTIONS as sseOptions,
  POST as ssePost,
} from '../apps/web/app/sse/route';
import nextConfig from '../apps/web/next.config';
import { proxy } from '../apps/web/proxy';
import { isolatedEngineDatabase } from './helpers/isolated-engine';

const ossRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.mcp-url-rescue-ui-'));
const uiBundlePath = join(temporary, 'mcp-url-rescue-ui.cjs');

await build({
  stdin: {
    contents: [
      `export { McpConsent } from './apps/web/app/oauth/consent/consent';`,
      `export { default as ConsentPage } from './apps/web/app/oauth/consent/page';`,
      `export { PublicOriginProvider } from './apps/web/app/public-origin';`,
      `export { default as ProviderPage } from './apps/web/app/[provider]/page';`,
    ].join('\n'),
    resolveDir: ossRoot,
    loader: 'tsx',
  },
  outfile: uiBundlePath,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  alias: {
    '@opengen/web-edition': resolve(ossRoot, 'apps/web/app/edition-oss.ts'),
    '@opengen/web-edition/client': resolve(ossRoot, 'apps/web/app/edition-client-oss.ts'),
    '@opengen/web-edition/pages': resolve(ossRoot, 'apps/web/app/edition-pages-oss.ts'),
    '@opengen/web-edition/pricing-page': resolve(
      ossRoot,
      'apps/web/app/edition-pricing-page-oss.ts',
    ),
    '@opengen/web-edition/legal-pages': resolve(ossRoot, 'apps/web/app/edition-legal-pages-oss.ts'),
  },
  external: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    'next/image',
    'next/link',
    'next/navigation',
  ],
  loader: { '.css': 'empty' },
});

const { McpConsent, ConsentPage, PublicOriginProvider, ProviderPage } = createRequire(
  import.meta.url,
)(uiBundlePath) as {
  McpConsent: typeof import('../apps/web/app/oauth/consent/consent').McpConsent;
  ConsentPage: typeof import('../apps/web/app/oauth/consent/page').default;
  PublicOriginProvider: typeof import('../apps/web/app/public-origin').PublicOriginProvider;
  ProviderPage: typeof import('../apps/web/app/[provider]/page').default;
};

const activeApps: Awaited<ReturnType<typeof buildApp>>[] = [];
const activeEngines: ReturnType<typeof createEngine>[] = [];
const isolatedDatabases: Awaited<ReturnType<typeof isolatedEngineDatabase>>[] = [];

let sharedDatabaseUrl = process.env.TEST_DATABASE_URL;
let pgliteDb: PGlite | undefined;
let pgliteServer: PGLiteSocketServer | undefined;

beforeAll(async () => {
  if (!sharedDatabaseUrl) {
    pgliteDb = new PGlite();
    pgliteServer = new PGLiteSocketServer({
      db: pgliteDb,
      host: '127.0.0.1',
      port: 0,
      maxConnections: 20,
    });
    await pgliteServer.start();
    sharedDatabaseUrl = `postgres://postgres:postgres@${pgliteServer.getServerConn()}/postgres`;
  }
}, 30_000);

afterAll(async () => {
  if (pgliteServer) await pgliteServer.stop();
  if (pgliteDb) await pgliteDb.close();
  await rm(temporary, { recursive: true, force: true });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  while (activeApps.length) {
    const app = activeApps.pop()!;
    app.server.closeAllConnections?.();
    await app.close();
  }
  while (activeEngines.length) {
    const eng = activeEngines.pop()!;
    if (!eng.pool.ended) await eng.close();
  }
  while (isolatedDatabases.length) {
    await isolatedDatabases.pop()!.close();
  }
});

const jobId = '11111111-1111-4111-8111-111111111111';

async function createLiveMcpApp(options: { listen?: boolean } = {}) {
  const engine: EngineLike = {
    accounts: {
      authenticate: async (token: string) =>
        token === 'token-rg'
          ? {
              workspaceId: 'ws-rescue',
              scopes: ['read', 'generate'],
              keyId: 'key-rg',
              oauthResource: 'https://opengen.dev/mcp',
            }
          : token === 'token-mpc-aud'
            ? {
                workspaceId: 'ws-rescue',
                scopes: ['read', 'generate'],
                keyId: 'key-mpc',
                oauthResource: 'https://opengen.dev/mpc',
              }
            : token === 'token-readonly-aud'
              ? {
                  workspaceId: 'ws-rescue',
                  scopes: ['read'],
                  keyId: 'key-ro',
                  oauthResource: 'https://opengen.dev/mcp/readonly',
                }
              : null,
      session: async () => null,
    } as EngineLike['accounts'],
    mcpOAuth: {
      issuer: 'https://opengen.dev',
      resourceMetadata: () => ({
        resource: 'https://opengen.dev/mcp',
        authorization_servers: ['https://opengen.dev'],
        bearer_methods_supported: ['header'],
        scopes_supported: ['read', 'generate'],
      }),
      rescueAliasResourceMetadata: () => ({
        resource: 'https://opengen.dev/mpc',
        authorization_servers: ['https://opengen.dev'],
        bearer_methods_supported: ['header'],
        scopes_supported: ['read', 'generate'],
      }),
      authenticate: async (token: string) =>
        token === 'token-rg'
          ? {
              workspaceId: 'ws-rescue',
              scopes: ['read', 'generate'],
              keyId: 'oauth-rg',
              oauthResource: 'https://opengen.dev/mcp',
            }
          : token === 'token-mpc-aud'
            ? {
                workspaceId: 'ws-rescue',
                scopes: ['read', 'generate'],
                keyId: 'oauth-mpc',
                oauthResource: 'https://opengen.dev/mpc',
              }
            : null,
    } as unknown as EngineLike['mcpOAuth'],
    getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
    executableForWorkspace: async () => ['openai-undisclosed/openai-gpt-image-2'],
    resolveInput: async (_ws, input) => input,
    submit: async () => {
      throw new Error('Unexpected submit in rescue test.');
    },
    getJob: async (_ws, id) =>
      id === jobId
        ? {
            id: jobId,
            workspaceId: 'ws-rescue',
            status: 'succeeded',
            deliveryStatus: 'available',
            input: {
              modelId: 'openai/gpt-image-2',
              operation: 'text-to-image',
              input: { prompt: 'Ceramic vase', resolution: '1K', quality: 'low' },
              billing: 'managed',
            },
            routeId: 'openai-undisclosed/openai-gpt-image-2',
            deploymentId: 'openai-undisclosed',
            upstreamId: null,
            outputs: [],
            error: null,
            createdAt: '2026-12-01T12:00:00.000Z',
            updatedAt: '2026-12-01T12:00:05.000Z',
            reservedMicros: 30_710,
            settledMicros: 5_980,
            attemptCount: 1,
          }
        : null,
    listJobs: async () => [],
    cancel: async () => null,
    getBalance: async () => ({ availableMicros: 5_000_000, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
    jobStatus: {
      wait: async (_ws, _id, opts) => {
        opts?.onProgress?.({
          id: jobId,
          status: 'succeeded',
          deliveryStatus: 'available',
          cancellationState: 'none',
          cancellationRequestedAt: null,
          routeId: 'openai-undisclosed/openai-gpt-image-2',
          deploymentId: 'openai-undisclosed',
          createdAt: '2026-12-01T12:00:00.000Z',
          updatedAt: '2026-12-01T12:00:05.000Z',
          reservedMicros: 30_710,
          settledMicros: 5_980,
          progress: {
            phase: 'succeeded',
            percent: 100,
            source: 'provider',
            observedAt: '2026-12-01T12:00:05.000Z',
            providerPhase: 'processing',
            queuePosition: null,
          },
          error: null,
          executionTiming: null,
          revision: 'rev-1',
        });
        return {
          job: {
            id: jobId,
            status: 'succeeded',
            deliveryStatus: 'available',
            cancellationState: 'none',
            cancellationRequestedAt: null,
            routeId: 'openai-undisclosed/openai-gpt-image-2',
            deploymentId: 'openai-undisclosed',
            createdAt: '2026-12-01T12:00:00.000Z',
            updatedAt: '2026-12-01T12:00:05.000Z',
            reservedMicros: 30_710,
            settledMicros: 5_980,
            progress: null,
            error: null,
            executionTiming: null,
            revision: 'rev-1',
          },
          changed: true,
          timedOut: false,
        };
      },
    },
  };

  const app = await buildApp({
    engine,
    publicUrl: 'https://opengen.dev',
    env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'c'.repeat(64) },
  });
  activeApps.push(app);
  if (options.listen !== false) {
    await app.listen({ host: '127.0.0.1', port: 0 });
  }
  return app;
}

const toolsListPayload = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/list',
  params: {},
});

const jobGetProgressPayload = JSON.stringify({
  jsonrpc: '2.0',
  id: 7,
  method: 'tools/call',
  params: {
    name: 'job_get',
    arguments: { id: jobId, waitMs: 5_000 },
    _meta: { progressToken: 'mpc-rescue-progress' },
  },
});

describe('MCP rescue header classification', () => {
  it('distinguishes MCP/stream/API client headers from browser HTML navigation', () => {
    const browserAccept =
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
    expect(hasMcpClientRequestHeaders(new Headers({ accept: browserAccept }))).toBe(false);
    expect(isBrowserHtmlNavigation(new Headers({ accept: browserAccept }))).toBe(true);
    expect(isBrowserHtmlNavigation(new Headers({ accept: 'text/html' }))).toBe(true);
    expect(isBrowserHtmlNavigation(new Headers({ accept: 'text/html;q=0' }))).toBe(false);
    expect(isBrowserHtmlNavigation(new Headers({ accept: '*/*' }))).toBe(false);
    expect(isBrowserHtmlNavigation(new Headers())).toBe(false);
    expect(isBrowserHtmlNavigation(new Headers({ accept: 'text/markdown, text/html;q=0.8' }))).toBe(
      false,
    );

    for (const headers of [
      { accept: 'text/event-stream' },
      { accept: 'application/json, text/event-stream' },
      { accept: 'application/json' },
      { accept: browserAccept, authorization: 'Bearer og_mcp_a_test' },
      { accept: browserAccept, 'mcp-session-id': 'sess-123' },
      { 'mcp-protocol-version': '2026-07-28' },
      { 'last-event-id': '42' },
    ]) {
      expect(hasMcpClientRequestHeaders(new Headers(headers))).toBe(true);
      expect(isBrowserHtmlNavigation(new Headers(headers))).toBe(false);
    }

    expect(
      hasMcpClientRequestHeaders(new Headers({ accept: 'text/html, text/event-stream;q=0' })),
    ).toBe(false);
    expect(
      isBrowserHtmlNavigation(new Headers({ accept: 'text/html, text/event-stream;q=0' })),
    ).toBe(true);
  });
});

describe('/mpc typo rescue and /.well-known/oauth-protected-resource/mpc', () => {
  it('proxies POST /mpc (auth challenge, JSON-RPC, SSE progress streaming), OPTIONS /mpc, and RFC 9728 /mpc metadata to canonical /mcp', async () => {
    const app = await createLiveMcpApp();
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    // 1. Unauthenticated POST /mpc triggers RFC 9728 401 challenge matching /mpc and advertises
    // canonical /mcp via Link header + JSON metadata.
    const unauth = await mpcPost(
      new Request('https://opengen.dev/mpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: toolsListPayload,
      }),
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mpc", scope="read generate"',
    );
    expect(unauth.headers.get('link')).toBe('<https://opengen.dev/mcp>; rel="canonical"');
    expect(unauth.headers.get('access-control-allow-origin')).toBe('*');
    expect(unauth.headers.get('cache-control')).toBe('no-store');
    expect(await unauth.json()).toMatchObject({
      error: 'unauthorized',
      canonical_mcp_url: 'https://opengen.dev/mcp',
      alias_notice: expect.stringContaining('/mpc is a typo-rescue alias'),
    });

    // 2. /.well-known/oauth-protected-resource/mpc serves RFC 9728 §3.3 matching resource https://opengen.dev/mpc
    const metaGet = await mpcMetadataGet(
      new Request('https://opengen.dev/.well-known/oauth-protected-resource/mpc'),
    );
    expect(metaGet.status).toBe(200);
    expect(metaGet.headers.get('access-control-allow-origin')).toBe('*');
    expect(await metaGet.json()).toMatchObject({
      resource: 'https://opengen.dev/mpc',
      authorization_servers: ['https://opengen.dev'],
      scopes_supported: ['read', 'generate'],
      bearer_methods_supported: ['header'],
    });

    const metaHead = await mpcMetadataHead(
      new Request('https://opengen.dev/.well-known/oauth-protected-resource/mpc', {
        method: 'HEAD',
      }),
    );
    expect(metaHead.status).toBe(200);
    expect(await metaHead.text()).toBe('');
    expect(metaHead.headers.get('access-control-allow-origin')).toBe('*');

    const metaOpt = await mpcMetadataOptions(
      new Request('https://opengen.dev/.well-known/oauth-protected-resource/mpc', {
        method: 'OPTIONS',
      }),
    );
    expect(metaOpt.status).toBe(204);
    expect(metaOpt.headers.get('access-control-allow-origin')).toBe('*');

    // 3. Authenticated POST /mpc executes real MCP tools/list on canonical /mcp
    const authed = await mpcPost(
      new Request('https://opengen.dev/mpc', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
          Accept: '*/*',
        },
        body: toolsListPayload,
      }),
    );
    expect(authed.status).toBe(200);
    expect(authed.headers.get('content-type')).toContain('application/json');
    expect(authed.headers.get('cache-control')).toBe('no-store');
    expect(authed.headers.get('access-control-allow-origin')).toBe('*');
    expect(authed.headers.get('link')).toBe('<https://opengen.dev/mcp>; rel="canonical"');
    const toolsBody = (await authed.json()) as { result?: { tools?: Array<{ name: string }> } };
    expect(toolsBody.result?.tools?.some((tool) => tool.name === 'generate')).toBe(true);

    // 3b. Modern MCP 2026-07-28 server/discover works through POST /mpc preserving MCP headers
    const modernDiscover = await mpcPost(
      new Request('https://opengen.dev/mpc', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'MCP-Protocol-Version': '2026-07-28',
          'Mcp-Method': 'server/discover',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'server/discover',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientInfo': {
                name: 'claude-rescue-test',
                version: '1.0.0',
              },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    );
    expect(modernDiscover.status).toBe(200);
    const discoverBody = (await modernDiscover.json()) as {
      result?: { supportedVersions?: string[]; capabilities?: { tools?: unknown } };
    };
    expect(discoverBody.result?.supportedVersions).toContain('2026-07-28');
    expect(discoverBody.result?.capabilities?.tools).toBeDefined();

    // 3c. Strict RFC 9728 /mpc-audience token succeeds on POST /mpc and is rejected on canonical POST /mcp
    const mpcAudOnMpc = await mpcPost(
      new Request('https://opengen.dev/mpc', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-mpc-aud',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: toolsListPayload,
      }),
    );
    expect(mpcAudOnMpc.status).toBe(200);
    const mpcAudTools = (await mpcAudOnMpc.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(mpcAudTools.result?.tools?.some((tool) => tool.name === 'generate')).toBe(true);

    const mpcAudOnCanonicalMcp = await mcpPost(
      new Request('https://opengen.dev/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-mpc-aud',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: toolsListPayload,
      }),
    );
    expect(mpcAudOnCanonicalMcp.status).toBe(401);
    expect(mpcAudOnCanonicalMcp.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mcp", scope="read generate"',
    );
    await mpcAudOnCanonicalMcp.body?.cancel();

    // 4. Audience-isolated /mcp/readonly token is still rejected on POST /mpc (same security boundary as /mcp)
    const wrongAud = await mpcPost(
      new Request('https://opengen.dev/mpc', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-readonly-aud',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: toolsListPayload,
      }),
    );
    expect(wrongAud.status).toBe(401);
    await wrongAud.body?.cancel();

    // 5. Streaming SSE progress works transparently through POST /mpc
    const sseProgress = await mpcPost(
      new Request('https://opengen.dev/mpc', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: jobGetProgressPayload,
      }),
    );
    expect(sseProgress.status).toBe(200);
    expect(sseProgress.headers.get('content-type')).toContain('text/event-stream');
    expect(sseProgress.headers.get('cache-control')).toBe('private, no-store, no-transform');
    expect(sseProgress.headers.get('x-accel-buffering')).toBe('no');
    const sseText = await sseProgress.text();
    expect(sseText).toContain('mpc-rescue-progress');
    expect(sseText).toContain('"id":7');

    // 6. OPTIONS /mpc returns 204 CORS preflight matching /mcp
    const opt = await mpcOptions(new Request('https://opengen.dev/mpc', { method: 'OPTIONS' }));
    expect(opt.status).toBe(204);
    expect(opt.headers.get('access-control-allow-origin')).toBe('*');
    expect(opt.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS');
  });

  describe('opening the connection address itself', () => {
    const addresses = [
      ['/mcp', mcpGet, 'Use Streamable HTTP POST /mcp.'],
      ['/mcp/readonly', mcpReadonlyGet, 'Use Streamable HTTP POST /mcp/readonly.'],
    ] as const;
    const open = (path: string, headers: Record<string, string>) =>
      new Request(`https://opengen.dev${path}`, { headers });

    it.each(addresses)('sends a person opening %s to the connect page', async (path, get) => {
      const browsers = [
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ];
      for (const accept of browsers) {
        const response = await get(open(path, { Accept: accept }));
        // Temporary, so a browser never remembers it for an address assistants use.
        expect(response.status, accept).toBe(307);
        expect(response.headers.get('location')).toBe('/docs/clients');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('vary')).toBe(MCP_URL_RESCUE_VARY_HEADER);
      }
    });

    it.each(addresses)('keeps the reply assistants get from %s', async (path, get, error) => {
      const html = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
      const assistants: Array<Record<string, string>> = [
        {},
        { Accept: '*/*' },
        { Accept: 'text/event-stream' },
        { Accept: 'application/json' },
        { Accept: 'application/json, text/event-stream' },
        { Accept: 'text/event-stream, text/html' },
        { Accept: html, Authorization: 'Bearer token' },
        { Accept: html, 'Mcp-Session-Id': 'session' },
        { Accept: html, 'Mcp-Protocol-Version': '2025-06-18' },
        { Accept: html, 'Last-Event-ID': '7' },
      ];
      for (const headers of assistants) {
        const response = await get(open(path, headers));
        const label = JSON.stringify(headers);
        expect(response.status, label).toBe(405);
        expect(await response.json(), label).toEqual({ error });
        expect(response.headers.get('allow'), label).toBe('POST, OPTIONS');
        expect(response.headers.get('cache-control'), label).toBe('no-store');
        expect(response.headers.get('access-control-allow-origin'), label).toBe('*');
        expect(response.headers.get('location'), label).toBeNull();
      }
    });
  });

  it('matches /mcp 405 semantics for DELETE /mpc and MCP-header GET/HEAD /mpc while 308-redirecting browser HTML GET /mpc to /docs/mcp', async () => {
    const del = mpcDelete();
    expect(del.status).toBe(405);
    expect(del.headers.get('allow')).toBe('POST, OPTIONS');
    expect(del.headers.get('cache-control')).toBe('no-store');
    expect(del.headers.get('access-control-allow-origin')).toBe('*');
    expect(await del.json()).toEqual({ error: 'Use Streamable HTTP POST /mcp.' });

    for (const headers of [
      { accept: 'text/event-stream' },
      { accept: 'application/json, text/event-stream' },
      { accept: 'application/json' },
      { authorization: 'Bearer token-rg' },
      { 'mcp-session-id': 'sess-abc' },
      { 'mcp-protocol-version': '2026-07-28' },
      { 'last-event-id': 'evt-1' },
    ]) {
      const getRes = mpcGet(new Request('https://opengen.dev/mpc', { headers }));
      expect(getRes.status).toBe(405);
      expect(getRes.headers.get('allow')).toBe('POST, OPTIONS');
      expect(getRes.headers.get('cache-control')).toBe('no-store');
      expect(getRes.headers.get('vary')).toBe(MCP_URL_RESCUE_VARY_HEADER);
      expect(getRes.headers.get('access-control-allow-origin')).toBe('*');
      expect(await getRes.json()).toEqual({ error: 'Use Streamable HTTP POST /mcp.' });

      const headRes = mpcHead(new Request('https://opengen.dev/mpc', { method: 'HEAD', headers }));
      expect(headRes.status).toBe(405);
      expect(await headRes.text()).toBe('');
      expect(headRes.headers.get('allow')).toBe('POST, OPTIONS');
    }

    for (const headers of [
      {
        accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      },
      { accept: 'text/html' },
      { accept: 'text/html', cookie: 'og_session=browser-cookie' },
      {},
    ]) {
      const getRes = mpcGet(new Request('https://opengen.dev/mpc', { headers }));
      expect(getRes.status).toBe(308);
      expect(getRes.headers.get('location')).toBe('/docs/mcp');
      expect(getRes.headers.get('cache-control')).toBe('no-store');
      expect(getRes.headers.get('vary')).toBe(MCP_URL_RESCUE_VARY_HEADER);

      const headRes = mpcHead(new Request('https://opengen.dev/mpc', { method: 'HEAD', headers }));
      expect(headRes.status).toBe(308);
      expect(headRes.headers.get('location')).toBe('/docs/mcp');
      expect(await headRes.text()).toBe('');
    }
  });
});

describe('/sse actionable Streamable HTTP guidance and browser redirect', () => {
  it('returns 410 Gone JSON with Streamable HTTP guidance for POST/DELETE and non-HTML/MCP GET/HEAD /sse', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');

    const postRes = ssePost();
    expect(postRes.status).toBe(410);
    expect(postRes.headers.get('cache-control')).toBe('no-store');
    expect(postRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(postRes.headers.get('access-control-allow-headers')).toBe(PUBLIC_CORS_ALLOW_HEADERS);
    expect(postRes.headers.get('access-control-expose-headers')).toBe(PUBLIC_CORS_EXPOSE_HEADERS);
    expect(postRes.headers.get('link')).toBe(
      '<https://opengen.dev/mcp>; rel="alternate", <https://opengen.dev/docs/mcp>; rel="help"',
    );
    expect(await postRes.json()).toEqual({
      error: 'sse_transport_not_supported',
      message:
        'OpenGen does not serve the legacy /sse MCP transport. Use Streamable HTTP at https://opengen.dev/mcp (or zero-auth read-only discovery at https://opengen.dev/mcp/readonly).',
      transport: 'streamable-http',
      mcp_url: 'https://opengen.dev/mcp',
      readonly_mcp_url: 'https://opengen.dev/mcp/readonly',
      docs_url: 'https://opengen.dev/docs/mcp',
    });

    const delRes = sseDelete();
    expect(delRes.status).toBe(410);
    expect((await delRes.json()).mcp_url).toBe('https://opengen.dev/mcp');

    const optRes = sseOptions();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('allow')).toBe('GET, POST, DELETE, OPTIONS');
    expect(optRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(optRes.headers.get('access-control-allow-methods')).toBe('GET, POST, DELETE, OPTIONS');
    expect(optRes.headers.get('cache-control')).toBe('no-store');

    for (const headers of [
      { accept: 'text/event-stream' },
      { accept: 'application/json' },
      { authorization: 'Bearer token-rg' },
      { accept: 'text/html', authorization: 'Bearer token-rg' },
      { 'mcp-session-id': 'sess-legacy' },
      { accept: '*/*' },
      { accept: 'text/markdown' },
      {},
    ]) {
      const getRes = sseGet(new Request('https://opengen.dev/sse', { headers }));
      expect(getRes.status).toBe(410);
      expect(getRes.headers.get('cache-control')).toBe('no-store');
      expect(getRes.headers.get('vary')).toBe(MCP_URL_RESCUE_VARY_HEADER);
      const body = await getRes.json();
      expect(body.mcp_url).toBe('https://opengen.dev/mcp');
      expect(body.readonly_mcp_url).toBe('https://opengen.dev/mcp/readonly');
      expect(body.docs_url).toBe('https://opengen.dev/docs/mcp');

      const headRes = sseHead(new Request('https://opengen.dev/sse', { method: 'HEAD', headers }));
      expect(headRes.status).toBe(410);
      expect(await headRes.text()).toBe('');
    }

    // Respects configured OPENGEN_PUBLIC_URL rather than hardcoding opengen.dev
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://selfhosted.example');
    const customOriginRes = ssePost();
    expect(customOriginRes.status).toBe(410);
    expect(await customOriginRes.json()).toMatchObject({
      mcp_url: 'https://selfhosted.example/mcp',
      readonly_mcp_url: 'https://selfhosted.example/mcp/readonly',
      docs_url: 'https://selfhosted.example/docs/mcp',
    });
  });

  it('redirects browser HTML GET/HEAD /sse to /docs/mcp with 308', async () => {
    for (const headers of [
      {
        accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      },
      { accept: 'text/html' },
      { accept: 'text/html', cookie: 'og_session=browser-cookie' },
    ]) {
      const getRes = sseGet(new Request('https://opengen.dev/sse', { headers }));
      expect(getRes.status).toBe(308);
      expect(getRes.headers.get('location')).toBe('/docs/mcp');
      expect(getRes.headers.get('cache-control')).toBe('no-store');
      expect(getRes.headers.get('vary')).toBe(MCP_URL_RESCUE_VARY_HEADER);

      const headRes = sseHead(new Request('https://opengen.dev/sse', { method: 'HEAD', headers }));
      expect(headRes.status).toBe(308);
      expect(headRes.headers.get('location')).toBe('/docs/mcp');
      expect(await headRes.text()).toBe('');
    }
  });
});

describe('Direct Fastify server parity for /mpc, /.well-known/oauth-protected-resource/mpc, and /sse', () => {
  it('handles /mpc, protected-resource /mpc, and /sse cleanly on Fastify', async () => {
    const app = await createLiveMcpApp();

    const meta = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mpc',
    });
    expect(meta.statusCode).toBe(200);
    expect(meta.headers['access-control-allow-origin']).toBe('*');
    expect(meta.json()).toMatchObject({
      resource: 'https://opengen.dev/mpc',
      scopes_supported: ['read', 'generate'],
    });

    const postMpc = await app.inject({
      method: 'POST',
      url: '/mpc',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(postMpc.statusCode).toBe(200);
    expect(postMpc.headers['access-control-allow-origin']).toBe('*');
    expect(postMpc.json().result?.tools?.length).toBeGreaterThan(0);

    const getMpcStream = await app.inject({
      method: 'GET',
      url: '/mpc',
      headers: { accept: 'text/event-stream' },
    });
    expect(getMpcStream.statusCode).toBe(405);
    expect(getMpcStream.headers.allow).toBe('POST, OPTIONS');

    const getMpcHtml = await app.inject({
      method: 'GET',
      url: '/mpc',
      headers: { accept: 'text/html' },
    });
    expect(getMpcHtml.statusCode).toBe(308);
    expect(getMpcHtml.headers.location).toBe('/docs/mcp');

    const delMpc = await app.inject({ method: 'DELETE', url: '/mpc' });
    expect(delMpc.statusCode).toBe(405);

    const optMpc = await app.inject({ method: 'OPTIONS', url: '/mpc' });
    expect(optMpc.statusCode).toBe(204);
    expect(optMpc.headers['access-control-allow-origin']).toBe('*');

    const postSse = await app.inject({ method: 'POST', url: '/sse' });
    expect(postSse.statusCode).toBe(410);
    expect(postSse.json()).toMatchObject({
      error: 'sse_transport_not_supported',
      mcp_url: 'https://opengen.dev/mcp',
      readonly_mcp_url: 'https://opengen.dev/mcp/readonly',
      docs_url: 'https://opengen.dev/docs/mcp',
    });

    const getSseStream = await app.inject({
      method: 'GET',
      url: '/sse',
      headers: { accept: 'text/event-stream' },
    });
    expect(getSseStream.statusCode).toBe(410);

    const getSseHtml = await app.inject({
      method: 'GET',
      url: '/sse',
      headers: { accept: 'text/html' },
    });
    expect(getSseHtml.statusCode).toBe(308);
    expect(getSseHtml.headers.location).toBe('/docs/mcp');

    const optSse = await app.inject({ method: 'OPTIONS', url: '/sse' });
    expect(optSse.statusCode).toBe(204);
    expect(optSse.headers.allow).toBe('GET, POST, DELETE, OPTIONS');
    expect(optSse.headers['access-control-allow-methods']).toBe('GET, POST, DELETE, OPTIONS');
  });

  it('completes end-to-end OAuth 2.1 DCR + PKCE flow for RFC 9728 /mpc resource while keeping /mcp audience isolated', async () => {
    const isolated = await isolatedEngineDatabase(sharedDatabaseUrl!);
    isolatedDatabases.push(isolated);
    const engine = createEngine({ databaseUrl: isolated.databaseUrl });
    activeEngines.push(engine);
    await engine.initialize();

    const issuer = 'https://opengen.dev';
    const store = new McpOAuthStore(engine.pool, engine.accounts, { issuer });
    const app = await buildApp({
      engine: Object.assign(engine, { mcpOAuth: store }),
      publicUrl: issuer,
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'c'.repeat(64) },
    });
    activeApps.push(app);

    const mpcResource = `${issuer}/mpc`;
    const canonicalResource = `${issuer}/mcp`;
    expect(store.rescueAliasResourceMetadata()).toMatchObject({
      resource: mpcResource,
      authorization_servers: [issuer],
      scopes_supported: ['read', 'generate'],
      bearer_methods_supported: ['header'],
    });

    const actor = await engine.accounts.identity('https://identity.example', randomUUID());
    const client = await store.registerClient(
      { clientName: 'Strict RFC 9728 client', redirectUris: ['https://client.example/callback'] },
      randomUUID(),
    );
    const verifier = 'v'.repeat(43);
    const challenge = createHash('sha256').update(verifier).digest('base64url');

    const started = await store.beginAuthorization(
      {
        clientId: client.client_id,
        redirectUri: client.redirect_uris[0]!,
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        resource: mpcResource,
      },
      randomUUID(),
    );
    const approved = await store.approve(
      started.requestId,
      actor,
      actor.workspaceId,
      ['read', 'generate'],
      true,
    );
    const code = new URL(approved.redirectTo).searchParams.get('code')!;
    const tokens = await store.exchangeCode({
      clientId: client.client_id,
      code,
      redirectUri: client.redirect_uris[0]!,
      verifier,
      resource: mpcResource,
    });

    // /mpc-audience token succeeds on POST /mpc
    const mpcOk = await app.inject({
      method: 'POST',
      url: '/mpc',
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(mpcOk.statusCode).toBe(200);
    expect(
      mpcOk.json().result?.tools?.some((tool: { name: string }) => tool.name === 'generate'),
    ).toBe(true);

    // /mpc-audience token does NOT widen canonical POST /mcp
    const mcpRejected = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(mcpRejected.statusCode).toBe(401);
    expect(mcpRejected.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp", scope="read generate"`,
    );

    // Refresh & revoke work cleanly for /mpc grants
    const refreshed = await store.refresh({
      clientId: client.client_id,
      refreshToken: tokens.refresh_token,
      resource: mpcResource,
    });
    expect(await store.authenticate(refreshed.access_token)).toMatchObject({
      workspaceId: actor.workspaceId,
      oauthResource: mpcResource,
    });
    await store.revoke(client.client_id, refreshed.access_token);
    expect(await store.authenticate(refreshed.access_token)).toBeNull();

    // Existing saved Claude connector token minted for canonical /mcp STILL succeeds on POST /mpc
    const savedStart = await store.beginAuthorization(
      {
        clientId: client.client_id,
        redirectUri: client.redirect_uris[0]!,
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        resource: canonicalResource,
      },
      randomUUID(),
    );
    const savedApproved = await store.approve(
      savedStart.requestId,
      actor,
      actor.workspaceId,
      ['read', 'generate'],
      true,
    );
    const savedCode = new URL(savedApproved.redirectTo).searchParams.get('code')!;
    const savedTokens = await store.exchangeCode({
      clientId: client.client_id,
      code: savedCode,
      redirectUri: client.redirect_uris[0]!,
      verifier,
      resource: canonicalResource,
    });
    const savedOnMpc = await app.inject({
      method: 'POST',
      url: '/mpc',
      headers: {
        authorization: `Bearer ${savedTokens.access_token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(savedOnMpc.statusCode).toBe(200);
    expect(
      savedOnMpc.json().result?.tools?.some((tool: { name: string }) => tool.name === 'generate'),
    ).toBe(true);
  });
});

describe('Proxy, config, and /[provider] isolation', () => {
  it('bypasses /mpc and /sse in root proxy/config/vercel.json without affecting real /[provider] routes', async () => {
    expect(modelProviders.some((p) => p.id === 'mpc' || p.id === 'sse')).toBe(false);

    for (const rescuedPath of ['/mpc', '/sse']) {
      expect(isBypassedPath(rescuedPath)).toBe(true);
      const res = proxy(
        new NextRequest(new URL(rescuedPath, 'https://opengen.dev'), {
          headers: { accept: 'text/markdown' },
        }),
      );
      expect(res.headers.get('x-middleware-next')).toBe('1');
    }

    // Real catalog /[provider] routes remain completely unaffected across proxy, Markdown, and page SSR
    for (const provider of modelProviders.slice(0, 5)) {
      const path = `/${provider.id}`;
      expect(isBypassedPath(path)).toBe(false);
      expect(isKnownWebRoute(path)).toBe(true);
      expect(resolveMarkdownRoute(path)?.canonicalPath).toBe(path);

      const mdRes = proxy(
        new NextRequest(new URL(path, 'https://opengen.dev'), {
          headers: { accept: 'text/markdown' },
        }),
      );
      expect(mdRes.status).toBe(200);
      expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');

      const htmlPass = proxy(
        new NextRequest(new URL(path, 'https://opengen.dev'), {
          headers: { accept: 'text/html' },
        }),
      );
      expect(htmlPass.headers.get('x-middleware-next')).toBe('1');
    }

    const providerElement = await ProviderPage({ params: Promise.resolve({ provider: 'openai' }) });
    const providerHtml = renderToStaticMarkup(providerElement);
    expect(providerHtml).toContain('OpenAI');

    // Verify vercel.json excludes /mpc and /sse while still matching real /[provider]
    const vercelConfig = JSON.parse(
      readFileSync(resolve(import.meta.dirname, '../apps/web/vercel.json'), 'utf8'),
    ) as { routes: Array<{ src: string }> };
    const regexes = vercelConfig.routes.map((route) => new RegExp(route.src));
    expect(regexes.some((re) => re.test('/mpc'))).toBe(false);
    expect(regexes.some((re) => re.test('/sse'))).toBe(false);
    expect(regexes.some((re) => re.test('/openai'))).toBe(true);

    // Verify next.config.ts headers exclude /mpc and /sse from catalog Vary & HTML CSP rules
    const headers = (await nextConfig.headers?.()) ?? [];
    const securityRule = headers.find((rule) =>
      rule.headers.some((header) => header.key === 'Content-Security-Policy'),
    );
    expect(securityRule?.source).toContain('mpc(?:/|$)');
    expect(securityRule?.source).toContain('sse(?:/|$)');
  });
});

describe('/oauth/consent canonical MCP URL and troubleshooting guidance', () => {
  it('renders the canonical /mcp endpoint from PublicOriginProvider with a Copy button and troubleshooting note', async () => {
    const defaultHtml = renderToStaticMarkup(
      createElement(
        PublicOriginProvider,
        { origin: 'https://opengen.dev' },
        createElement(McpConsent, { requestId: `og_req_${'a'.repeat(43)}` }),
      ),
    );
    expect(defaultHtml).toContain('data-testid="oauth-canonical-mcp-endpoint"');
    expect(defaultHtml).toContain('https://opengen.dev/mcp');
    expect(defaultHtml).toContain('aria-label="Copy MCP endpoint URL"');
    expect(defaultHtml).toContain(
      'If your client asks to authorize again, verify the connector URL ends with /mcp (not /mpc or the bare domain).',
    );

    const customOriginHtml = renderToStaticMarkup(
      createElement(
        PublicOriginProvider,
        { origin: 'https://gateway.example' },
        createElement(McpConsent, {
          requestId: `og_req_${'b'.repeat(43)}`,
          initialNeedsLogin: true,
        }),
      ),
    );
    expect(customOriginHtml).toContain('https://gateway.example/mcp');
    expect(customOriginHtml).not.toContain('https://opengen.dev/mcp');
    expect(customOriginHtml).toContain('aria-label="Copy MCP endpoint URL"');
    expect(customOriginHtml).toContain('Sign in to continue');

    // Exercise the real ConsentPage server component wrapper
    const pageElement = await ConsentPage({
      searchParams: Promise.resolve({ request: `og_req_${'c'.repeat(43)}` }),
    });
    const pageHtml = renderToStaticMarkup(
      createElement(PublicOriginProvider, { origin: 'https://opengen.dev' }, pageElement),
    );
    expect(pageHtml).toContain('https://opengen.dev/mcp');
    expect(pageHtml).toContain(
      'If your client asks to authorize again, verify the connector URL ends with /mcp (not /mpc or the bare domain).',
    );
  });
});

describe('MCP JSON-RPC wrong-endpoint rescue and structured 400 diagnostics on /v1/*', () => {
  it('returns 400 wrong_mcp_endpoint without WWW-Authenticate for MCP JSON-RPC calls to /v1/* and preserves headers through the Next.js proxy', async () => {
    const app = await createLiveMcpApp();
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    const initializePayload = JSON.stringify({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {} },
    });

    // 1. Unauthenticated POST /v1/generations returns 400 wrong_mcp_endpoint (NOT 401 WWW-Authenticate)
    const unauthDirect = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      payload: initializePayload,
    });
    expect(unauthDirect.statusCode).toBe(400);
    expect(unauthDirect.headers['www-authenticate']).toBeUndefined();
    expect(unauthDirect.headers['cache-control']).toBe('no-store');
    expect(unauthDirect.headers.link).toBe(
      '<https://opengen.dev/mcp>; rel="canonical", <https://opengen.dev/docs/mcp>; rel="help"',
    );
    expect(unauthDirect.json()).toEqual({
      error: {
        code: 'wrong_mcp_endpoint',
        message:
          'This is a REST API endpoint (/v1/generations), not the OpenGen MCP server. Connect your MCP client to https://opengen.dev/mcp (or zero-auth discovery at https://opengen.dev/mcp/readonly).',
        mcp_url: 'https://opengen.dev/mcp',
        readonly_mcp_url: 'https://opengen.dev/mcp/readonly',
        docs_url: 'https://opengen.dev/docs/mcp',
      },
    });

    // 2. Same response passes cleanly through the Next.js /v1/[...path] proxy with Link header intact
    const viaProxy = await v1Post(
      new Request('https://opengen.dev/v1/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: initializePayload,
      }),
    );
    expect(viaProxy.status).toBe(400);
    expect(viaProxy.headers.get('www-authenticate')).toBeNull();
    expect(viaProxy.headers.get('cache-control')).toBe('no-store');
    expect(viaProxy.headers.get('link')).toBe(
      '<https://opengen.dev/mcp>; rel="canonical", <https://opengen.dev/docs/mcp>; rel="help"',
    );
    expect(await viaProxy.json()).toMatchObject({
      error: {
        code: 'wrong_mcp_endpoint',
        mcp_url: 'https://opengen.dev/mcp',
        readonly_mcp_url: 'https://opengen.dev/mcp/readonly',
        docs_url: 'https://opengen.dev/docs/mcp',
      },
    });

    // 3. Authenticated MCP JSON-RPC calls and JSON-RPC batch payloads also receive 400 wrong_mcp_endpoint
    const authedBatch = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }]),
    });
    expect(authedBatch.statusCode).toBe(400);
    expect(authedBatch.headers['www-authenticate']).toBeUndefined();
    expect(authedBatch.json()).toMatchObject({
      error: {
        code: 'wrong_mcp_endpoint',
        message: expect.stringContaining('/v1/pricing/estimate'),
        mcp_url: 'https://opengen.dev/mcp',
      },
    });

    // 4. Normal non-JSON-RPC REST callers still receive 401 with WWW-Authenticate on POST /v1/generations
    const normalUnauth = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({}),
    });
    expect(normalUnauth.statusCode).toBe(401);
    expect(normalUnauth.headers['www-authenticate']).toBe('Bearer');

    // 5. Cross-origin CSRF protection still runs in onRequest before preHandler
    const crossOrigin = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        origin: 'https://attacker.example',
        'content-type': 'application/json',
      },
      payload: initializePayload,
    });
    expect(crossOrigin.statusCode).toBe(403);
    expect(crossOrigin.json()).toMatchObject({ error: { code: 'origin_denied' } });
  });

  it('emits structured non-PII api_bad_request logs for wrong_mcp_endpoint, GenerationValidationError, ZodError, and malformed 400s without leaking secrets or prompts', async () => {
    const app = await createLiveMcpApp({ listen: false });
    const badRequestLogs: Array<Record<string, unknown>> = [];
    const originalInfo = app.log.info.bind(app.log);
    app.log.info = ((...args: unknown[]) => {
      if (
        args[0] &&
        typeof args[0] === 'object' &&
        (args[0] as Record<string, unknown>).event === 'api_bad_request'
      ) {
        badRequestLogs.push(args[0] as Record<string, unknown>);
      }
      return (originalInfo as (...params: unknown[]) => unknown)(...args);
    }) as typeof app.log.info;

    // 1. wrong_mcp_endpoint (authenticated + unsafe rpc method stripped)
    const wrongEndpoint = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(wrongEndpoint.statusCode).toBe(400);

    const unrecognizedRpcMethod = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'TOP_SECRET_METHOD_123' }),
    });
    expect(unrecognizedRpcMethod.statusCode).toBe(400);

    // 2. GenerationValidationError with sensitive prompt value (must never leak)
    const invalidGen = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'TOP_SECRET_USER_PROMPT_999', resolution: 'INVALID_RES' },
      }),
    });
    expect(invalidGen.statusCode).toBe(400);

    // 2b. GenerationValidationError with secret-looking unknown modelId/operation/key (must classify as 'unknown' and omit unknown key)
    const secretShapedGen = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        modelId: 'private-tenant/sk_live_secret_model',
        operation: 'secret-op-999',
        TOP_SECRET_FIELD_KEY: 'value',
        input: {},
      }),
    });
    expect(secretShapedGen.statusCode).toBe(400);

    // 2c. GenerationValidationError with invalid user-defined metadata.tags value (must normalize to metadata.tags and never log tag key)
    const secretMetadataTag = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        metadata: { tags: { sk_live_secret123: null } },
        input: { prompt: 'hello' },
      }),
    });
    expect(secretMetadataTag.statusCode).toBe(400);

    // 2d. GenerationValidationError with unsupported_argument on input.* logs allowlisted schema key (never secret key)
    const unsupportedKnownAudioArg = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-audio',
        input: { prompt: 'TOP_SECRET_USER_PROMPT_999', duration: 10 },
      }),
    });
    expect(unsupportedKnownAudioArg.statusCode).toBe(400);

    const unsupportedSecretInputArg = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-audio',
        input: { prompt: 'hello', TOP_SECRET_FIELD_KEY: 'value' },
      }),
    });
    expect(unsupportedSecretInputArg.statusCode).toBe(400);

    // 3. ZodError on /v1/pricing/estimate/batch
    const invalidBatch = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate/batch',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ requests: [] }),
    });
    expect(invalidBatch.statusCode).toBe(400);

    // 4. Malformed JSON 400 on /v1/generations
    const malformedJson = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { 'content-type': 'application/json' },
      payload: '{"prompt":"TOP_SECRET_BROKEN_JSON"',
    });
    expect(malformedJson.statusCode).toBe(400);

    expect(badRequestLogs).toHaveLength(9);
    expect(badRequestLogs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/pricing/estimate',
          errorCode: 'invalid_generation',
          firstIssueCode: 'unsupported_argument',
          firstIssueField: 'input.duration',
          modelId: 'bytedance/seed-audio-1.5',
          operation: 'text-to-audio',
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/pricing/estimate',
          errorCode: 'invalid_generation',
          firstIssueCode: 'unsupported_argument',
          firstIssueField: 'input.other',
          modelId: 'bytedance/seed-audio-1.5',
          operation: 'text-to-audio',
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/generations',
          errorCode: 'wrong_mcp_endpoint',
          rpcMethod: 'initialize',
          hasAuthorization: true,
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/generations',
          errorCode: 'wrong_mcp_endpoint',
          rpcMethod: 'other',
          hasAuthorization: false,
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/generations',
          errorCode: 'invalid_generation',
          firstIssueField: 'input.resolution',
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/generations',
          errorCode: 'invalid_generation',
          modelId: 'unknown',
          operation: 'unknown',
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/generations',
          errorCode: 'invalid_generation',
          firstIssueField: 'metadata.tags',
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/pricing/estimate/batch',
          errorCode: 'invalid_input',
          firstIssueField: 'requests',
        }),
        expect.objectContaining({
          event: 'api_bad_request',
          statusCode: 400,
          method: 'POST',
          route: '/v1/generations',
          errorCode: 'FST_ERR_CTP_INVALID_JSON_BODY',
        }),
      ]),
    );

    const serialized = JSON.stringify(badRequestLogs);
    expect(serialized).not.toContain('TOP_SECRET_USER_PROMPT_999');
    expect(serialized).not.toContain('TOP_SECRET_BROKEN_JSON');
    expect(serialized).not.toContain('TOP_SECRET_METHOD_123');
    expect(serialized).not.toContain('sk_live_secret_model');
    expect(serialized).not.toContain('sk_live_secret123');
    expect(serialized).not.toContain('secret-op-999');
    expect(serialized).not.toContain('TOP_SECRET_FIELD_KEY');
    expect(serialized).not.toContain('token-rg');
  });
});
