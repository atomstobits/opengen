import { createHash, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import {
  createEngine,
  createMediaCapabilityToken,
  McpOAuthStore,
  type AssetStore,
  type JobStatusRow,
} from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app.js';
import {
  PUBLIC_CDN_CACHE_CONTROL,
  PUBLIC_CORS_ALLOW_HEADERS,
  PUBLIC_CORS_EXPOSE_HEADERS,
} from '../apps/server/src/public-http.js';
import {
  GET as readonlyMetadataGet,
  HEAD as readonlyMetadataHead,
  OPTIONS as readonlyMetadataOptions,
} from '../apps/web/app/.well-known/oauth-protected-resource/mcp/readonly/route';
import {
  GET as healthGet,
  HEAD as healthHead,
  OPTIONS as healthOptions,
} from '../apps/web/app/health/route';
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  OPTIONS as mcpOptions,
  POST as mcpPost,
} from '../apps/web/app/mcp/route';
import {
  DELETE as mcpReadonlyDelete,
  GET as mcpReadonlyGet,
  OPTIONS as mcpReadonlyOptions,
  POST as mcpReadonlyPost,
} from '../apps/web/app/mcp/readonly/route';
import {
  GET as openapiGet,
  HEAD as openapiHead,
  OPTIONS as openapiOptions,
} from '../apps/web/app/openapi.json/route';
import { createForwarder, normalizeMcpAcceptHeader } from '../apps/web/app/proxy';
import { registeredBackendPath } from '../apps/web/app/registered-http';
import {
  DELETE as v1Delete,
  GET as v1Get,
  HEAD as v1Head,
  OPTIONS as v1Options,
  PATCH as v1Patch,
  POST as v1Post,
  PUT as v1Put,
} from '../apps/web/app/v1/[...path]/route';
import { isolatedEngineDatabase } from './helpers/isolated-engine';
import { keepOpen } from './helpers/keep-open';

keepOpen('openai/gpt-image-2');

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

const mediaSecret = 'c'.repeat(64);
const jobId = '11111111-1111-4111-8111-111111111111';

function makeBaseRow(): JobStatusRow {
  return {
    id: jobId,
    status: 'succeeded',
    delivery_status: 'available',
    cancellation_state: 'none',
    cancellation_requested_at: null,
    route_id: 'openai-undisclosed/openai-gpt-image-2',
    deployment_id: 'openai-undisclosed',
    created_at: '2026-12-01T12:00:00.000Z',
    updated_at: '2026-12-01T12:00:05.000Z',
    reserved_micros: 30_710,
    settled_micros: 5_980,
    execution_progress: null,
    execution_error: null,
    execution_timings: null,
  };
}

async function createTestApp(options: { oauthEnabled?: boolean } = {}) {
  const row = makeBaseRow();
  const engine: EngineLike = {
    accounts: {
      authenticate: async (token: string) =>
        token === 'token-rg'
          ? { workspaceId: 'ws-edge', scopes: ['read', 'generate'], keyId: 'key-rg' }
          : token === 'token-r'
            ? { workspaceId: 'ws-edge', scopes: ['read'], keyId: 'key-r' }
            : token === 'token-g'
              ? { workspaceId: 'ws-edge', scopes: ['generate'], keyId: 'key-g' }
              : null,
      session: async (token: string) =>
        token === 'valid-session'
          ? { workspaceId: 'ws-edge', scopes: ['read', 'generate'], keyKind: 'browser' }
          : null,
    } as EngineLike['accounts'],
    ...(options.oauthEnabled
      ? {
          mcpOAuth: {
            issuer: 'https://opengen.dev',
            resourceMetadata: () => ({
              resource: 'https://opengen.dev/mcp',
              authorization_servers: ['https://opengen.dev'],
              bearer_methods_supported: ['header'],
              scopes_supported: ['read', 'generate'],
              resource_name: 'OpenGen',
            }),
            authenticate: async (token: string) =>
              token === 'token-rg'
                ? { workspaceId: 'ws-edge', scopes: ['read', 'generate'], keyId: 'oauth-rg' }
                : token === 'token-r'
                  ? { workspaceId: 'ws-edge', scopes: ['read'], keyId: 'oauth-r' }
                  : null,
          } as unknown as EngineLike['mcpOAuth'],
        }
      : {}),
    getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
    executableForWorkspace: async () => ['openai-undisclosed/openai-gpt-image-2'],
    resolveInput: async (_ws, input) => input,
    submit: async () => {
      throw new Error('Unexpected submit in edge transport test.');
    },
    getJob: async (_ws, id) =>
      id === jobId
        ? {
            id: jobId,
            workspaceId: 'ws-edge',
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
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            reservedMicros: row.reserved_micros,
            settledMicros: row.settled_micros,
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
          routeId: row.route_id,
          deploymentId: row.deployment_id,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          reservedMicros: row.reserved_micros,
          settledMicros: row.settled_micros,
          progress: {
            phase: 'succeeded',
            percent: 100,
            source: 'provider',
            observedAt: row.updated_at,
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
            routeId: row.route_id,
            deploymentId: row.deployment_id,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            reservedMicros: row.reserved_micros,
            settledMicros: row.settled_micros,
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
    activity: {
      list: async () => ({ items: [], nextCursor: null }),
      analytics: async () => ({
        since: '2026-11-24T00:00:00.000Z',
        until: '2026-12-01T00:00:00.000Z',
        sampleCount: 0,
        settledMicros: 0,
        heldMicros: 0,
        unknownAccountingCount: 0,
        truncated: false,
        attributionTruncated: false,
        tagsTruncated: false,
        byKey: [],
        byTag: [],
        cohorts: [],
      }),
    } as unknown as EngineLike['activity'],
    ownedAssets: {
      list: async () => ({ items: [], nextCursor: null }),
    } as unknown as EngineLike['ownedAssets'],
    storage: {
      bucket: 'private-bucket',
      client: {
        send: async () => ({
          ContentLength: 4,
          ContentType: 'image/png',
        }),
      } as unknown as AssetStore['client'],
      sign: async () => ({
        url: 'https://storage.example/signed/output.png',
        expiresAt: '2026-12-02T00:00:00.000Z',
      }),
    } as unknown as AssetStore,
  };

  const app = await buildApp({
    engine,
    publicUrl: 'https://opengen.dev',
    env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
  });
  activeApps.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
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
    _meta: { progressToken: 'edge-progress-token' },
  },
});

describe('MCP Accept normalization (fixes 406 for curl/fetch while preserving SSE opt-in and q=0 JSON-only)', () => {
  it('accepts */*, application/json, missing Accept, and mixed-case Accept on POST /mcp/readonly and POST /mcp without 406', async () => {
    const app = await createTestApp({ oauthEnabled: true });
    const base = app.listeningOrigin;

    // 1. Default curl / fetch() sends Accept: */*
    for (const [path, auth] of [
      ['/mcp/readonly', undefined],
      ['/mcp', 'Bearer token-rg'],
    ] as const) {
      for (const accept of [
        '*/*',
        'application/json',
        'application/*',
        'application/json;q=0.9, */*;q=0.8',
        'Application/JSON',
        '*/*, text/event-stream;q=0',
        'application/json, text/event-stream;q=0',
      ]) {
        const res = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: accept,
            ...(auth ? { Authorization: auth } : {}),
          },
          body: toolsListPayload,
        });
        expect(res.status, `${path} Accept=${accept}`).toBe(200);
        expect(res.headers.get('content-type')).toContain('application/json');
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('access-control-allow-origin')).toBe('*');
        expect(res.headers.has('access-control-allow-credentials')).toBe(false);
        const body = await res.json();
        expect(Array.isArray(body.result?.tools)).toBe(true);
      }
    }

    // 2. Omitted Accept header directly against Fastify succeeds as JSON.
    const omittedRo = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: { 'content-type': 'application/json' },
      payload: toolsListPayload,
    });
    expect(omittedRo.statusCode).toBe(200);
    expect(omittedRo.headers['content-type']).toContain('application/json');

    const omittedFull = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json', authorization: 'Bearer token-rg' },
      payload: toolsListPayload,
    });
    expect(omittedFull.statusCode).toBe(200);
    expect(omittedFull.headers['content-type']).toContain('application/json');

    // 3. Incompatible Accept headers still fail with 406 Not Acceptable (both direct and via Next.js proxy).
    vi.stubEnv('MEDIA_ROUTER_API_URL', base);
    for (const badAccept of [
      'text/plain',
      'application/xml',
      'application/json;q=0',
      'application/json;q=0, */*',
      'application/json;q=0, text/event-stream',
      'text/event-stream',
    ]) {
      const rejected = await fetch(`${base}/mcp/readonly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: badAccept },
        body: toolsListPayload,
      });
      expect(rejected.status, `direct bad Accept=${badAccept}`).toBe(406);
      expect(rejected.headers.get('access-control-allow-origin')).toBe('*');
      expect(rejected.headers.get('cache-control')).toBe('no-store');
      await rejected.body?.cancel();

      const proxiedRejected = await mcpReadonlyPost(
        new Request('https://opengen.dev/mcp/readonly', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: badAccept },
          body: toolsListPayload,
        }),
      );
      expect(proxiedRejected.status, `proxied bad Accept=${badAccept}`).toBe(406);
      expect(proxiedRejected.headers.get('access-control-allow-origin')).toBe('*');
      expect(proxiedRejected.headers.get('cache-control')).toBe('no-store');
      await proxiedRejected.body?.cancel();
    }
  });

  it('keeps Accept: */*, application/json, and text/event-stream;q=0 JSON-only even with progressToken, while explicit SSE still streams', async () => {
    const app = await createTestApp({ oauthEnabled: true });
    const base = app.listeningOrigin;
    const forwarder = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: base },
      transport: async () => undefined,
      request: fetch,
    });

    // JSON-only Accept values MUST stay JSON both directly and through proxy even with _meta.progressToken + waitMs!
    for (const accept of [
      '*/*',
      'application/json',
      'application/json, text/event-stream;q=0',
      '*/*, text/event-stream;q=0',
    ]) {
      const directRes = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
          Accept: accept,
        },
        body: jobGetProgressPayload,
      });
      expect(directRes.status, `direct ${accept}`).toBe(200);
      expect(directRes.headers.get('content-type'), `direct ${accept}`).toContain(
        'application/json',
      );
      await directRes.body?.cancel();

      const proxiedRes = await forwarder(
        new Request('https://opengen.dev/mcp', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-rg',
            'Content-Type': 'application/json',
            Accept: accept,
          },
          body: jobGetProgressPayload,
        }),
        '/mcp',
      );
      expect(proxiedRes.status, `proxy ${accept}`).toBe(200);
      expect(proxiedRes.headers.get('content-type'), `proxy ${accept}`).toContain(
        'application/json',
      );
      expect(proxiedRes.headers.get('cache-control')).toBe('no-store');
      expect(proxiedRes.headers.get('access-control-allow-origin')).toBe('*');
      expect(proxiedRes.headers.get('access-control-expose-headers')).toBe(
        PUBLIC_CORS_EXPOSE_HEADERS,
      );
      await proxiedRes.body?.cancel();
    }

    // Omitted Accept header through proxy -> real Fastify MUST also stay JSON-only even with _meta.progressToken!
    const omittedDirect = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: jobGetProgressPayload,
    });
    expect(omittedDirect.statusCode).toBe(200);
    expect(omittedDirect.headers['content-type']).toContain('application/json');

    const omittedProxied = await forwarder(
      new Request('https://opengen.dev/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
        },
        body: jobGetProgressPayload,
      }),
      '/mcp',
    );
    expect(omittedProxied.status).toBe(200);
    expect(omittedProxied.headers.get('content-type')).toContain('application/json');
    expect(omittedProxied.headers.get('cache-control')).toBe('no-store');
    await omittedProxied.body?.cancel();

    // Explicit Accept: application/json, text/event-stream STILL streams SSE progress + private headers + CORS!
    const sseProxied = await forwarder(
      new Request('https://opengen.dev/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: jobGetProgressPayload,
      }),
      '/mcp',
    );
    expect(sseProxied.status).toBe(200);
    expect(sseProxied.headers.get('content-type')).toContain('text/event-stream');
    expect(sseProxied.headers.get('cache-control')).toBe('private, no-store, no-transform');
    expect(sseProxied.headers.get('access-control-allow-origin')).toBe('*');
    expect(sseProxied.headers.has('access-control-allow-credentials')).toBe(false);
    const sseText = await sseProxied.text();
    const ssePayloads = sseText
      .split(/\r?\n\r?\n/)
      .map((frame) =>
        frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n')
          .trim(),
      )
      .filter((data) => data.length > 0)
      .map((data) => JSON.parse(data) as Record<string, unknown>);
    expect(
      ssePayloads.some(
        (msg) =>
          msg.method === 'notifications/progress' &&
          (msg.params as Record<string, unknown> | undefined)?.progressToken ===
            'edge-progress-token',
      ),
    ).toBe(true);
    const finalRpc = ssePayloads.find((msg) => msg.id === 7);
    expect(finalRpc).toBeDefined();
    expect((finalRpc?.result as Record<string, unknown> | undefined)?.isError).not.toBe(true);

    // Direct helper check for proxy Accept normalization.
    expect(normalizeMcpAcceptHeader(undefined)).toBe('application/json, text/event-stream;q=0');
    expect(normalizeMcpAcceptHeader('*/*')).toContain('application/json');
    expect(normalizeMcpAcceptHeader('*/*')).toContain('text/event-stream;q=0');
    expect(normalizeMcpAcceptHeader('application/json')).toBe(
      'application/json, text/event-stream;q=0',
    );
    expect(normalizeMcpAcceptHeader('application/json, text/event-stream;q=0')).toBe(
      'application/json, text/event-stream;q=0',
    );
    expect(normalizeMcpAcceptHeader('text/plain')).toBe('text/plain');
  });
});

describe('RFC 9728 /.well-known/oauth-protected-resource/mcp/readonly', () => {
  it('serves GET, HEAD, and OPTIONS metadata with CORS * and wires /mcp/readonly WWW-Authenticate', async () => {
    const app = await createTestApp({ oauthEnabled: true });
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    expect(registeredBackendPath('/.well-known/oauth-protected-resource/mcp/readonly', 'GET')).toBe(
      true,
    );
    expect(
      registeredBackendPath('/.well-known/oauth-protected-resource/mcp/readonly', 'HEAD'),
    ).toBe(true);
    expect(
      registeredBackendPath('/.well-known/oauth-protected-resource/mcp/readonly', 'OPTIONS'),
    ).toBe(true);
    expect(
      registeredBackendPath('/.well-known/oauth-protected-resource/mcp/readonly', 'POST'),
    ).toBe(false);

    // Direct Fastify checks
    const getRes = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mcp/readonly',
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.headers['access-control-allow-origin']).toBe('*');
    expect(getRes.headers['access-control-allow-credentials']).toBeUndefined();
    expect(getRes.json()).toMatchObject({
      resource: 'https://opengen.dev/mcp/readonly',
      authorization_servers: ['https://opengen.dev'],
      scopes_supported: ['read'],
      bearer_methods_supported: ['header'],
    });

    const headRes = await app.inject({
      method: 'HEAD',
      url: '/.well-known/oauth-protected-resource/mcp/readonly',
    });
    expect(headRes.statusCode).toBe(200);
    expect(headRes.body).toBe('');
    expect(headRes.headers['access-control-allow-origin']).toBe('*');

    const optRes = await app.inject({
      method: 'OPTIONS',
      url: '/.well-known/oauth-protected-resource/mcp/readonly',
    });
    expect(optRes.statusCode).toBe(204);
    expect(optRes.headers['access-control-allow-origin']).toBe('*');
    expect(optRes.headers['access-control-allow-methods']).toBe('GET, HEAD, OPTIONS');

    // WWW-Authenticate on /mcp/readonly points to readonly metadata; /mcp keeps full metadata
    const ro401 = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: { authorization: 'Bearer invalid', 'content-type': 'application/json' },
      payload: toolsListPayload,
    });
    expect(ro401.statusCode).toBe(401);
    expect(ro401.headers['www-authenticate']).toBe(
      'Bearer resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly", scope="read"',
    );
    expect(ro401.headers['access-control-allow-origin']).toBe('*');
    expect(ro401.headers['access-control-expose-headers']).toContain('WWW-Authenticate');

    const full401 = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json' },
      payload: toolsListPayload,
    });
    expect(full401.statusCode).toBe(401);
    expect(full401.headers['www-authenticate']).toBe(
      'Bearer resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mcp", scope="read generate"',
    );
    expect(full401.headers['access-control-allow-origin']).toBe('*');

    // Next.js route handler end-to-end against real backend
    const routeGet = await readonlyMetadataGet(
      new Request('https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly'),
    );
    expect(routeGet.status).toBe(200);
    expect(routeGet.headers.get('access-control-allow-origin')).toBe('*');
    expect(routeGet.headers.has('access-control-allow-credentials')).toBe(false);
    expect(await routeGet.json()).toMatchObject({
      resource: 'https://opengen.dev/mcp/readonly',
      scopes_supported: ['read'],
    });

    const routeHead = await readonlyMetadataHead(
      new Request('https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly', {
        method: 'HEAD',
      }),
    );
    expect(routeHead.status).toBe(200);
    expect(await routeHead.text()).toBe('');
    expect(routeHead.headers.get('access-control-allow-origin')).toBe('*');

    const routeOptions = await readonlyMetadataOptions(
      new Request('https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly', {
        method: 'OPTIONS',
      }),
    );
    expect(routeOptions.status).toBe(204);
    expect(routeOptions.headers.get('access-control-allow-origin')).toBe('*');

    // Next.js proxy preserves HTTP 401 and HTTP 403 insufficient_scope WWW-Authenticate challenges on /mcp/readonly
    const forwarder = createForwarder({
      apiUrl: () => app.listeningOrigin,
      upstreamOrigin: () => app.listeningOrigin,
      publicOrigin: () => 'https://opengen.dev',
    });
    const balancePayload = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'balance', arguments: {} },
    });
    const proxied401 = await forwarder(
      new Request('https://opengen.dev/mcp/readonly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: '*/*' },
        body: balancePayload,
      }),
      '/mcp/readonly',
    );
    expect(proxied401.status).toBe(401);
    expect(proxied401.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly", scope="read"',
    );
    expect(proxied401.headers.get('cache-control')).toBe('no-store');
    expect(proxied401.headers.get('access-control-allow-origin')).toBe('*');
    expect(proxied401.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate');
    await proxied401.body?.cancel();

    const proxied403 = await forwarder(
      new Request('https://opengen.dev/mcp/readonly', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-g',
          'Content-Type': 'application/json',
          Accept: '*/*',
        },
        body: balancePayload,
      }),
      '/mcp/readonly',
    );
    expect(proxied403.status).toBe(403);
    expect(proxied403.headers.get('www-authenticate')).toBe(
      'Bearer error="insufficient_scope", resource_metadata="https://opengen.dev/.well-known/oauth-protected-resource/mcp/readonly", scope="read"',
    );
    expect(proxied403.headers.get('cache-control')).toBe('no-store');
    expect(proxied403.headers.get('access-control-allow-origin')).toBe('*');
    expect(proxied403.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate');
    await proxied403.body?.cancel();
  });
});

describe('CORS + OPTIONS preflight across public API & MCP endpoints and private route isolation', () => {
  it('returns 204 CORS preflight and response CORS headers across Fastify and Next.js edge routes', async () => {
    const app = await createTestApp();
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    const publicPreflightTargets: Array<[string, string]> = [
      ['/mcp', 'POST, OPTIONS'],
      ['/mcp/readonly', 'POST, OPTIONS'],
      ['/openapi.json', 'GET, HEAD, OPTIONS'],
      ['/health', 'GET, HEAD, OPTIONS'],
      ['/v1/models', 'GET, HEAD, OPTIONS'],
      ['/v1/models/openai/gpt-image-2', 'GET, HEAD, OPTIONS'],
      ['/v1/models/schema', 'GET, HEAD, OPTIONS'],
      ['/v1/collections', 'GET, HEAD, OPTIONS'],
      ['/v1/collections/fast-image', 'GET, HEAD, OPTIONS'],
      ['/v1/routes', 'GET, HEAD, OPTIONS'],
      ['/v1/pricing', 'GET, HEAD, OPTIONS'],
      ['/v1/pricing/estimate', 'POST, OPTIONS'],
    ];

    for (const [path, expectedMethods] of publicPreflightTargets) {
      expect(registeredBackendPath(path, 'OPTIONS'), `registered OPTIONS ${path}`).toBe(true);

      const directOpt = await app.inject({ method: 'OPTIONS', url: path });
      expect(directOpt.statusCode, `direct OPTIONS ${path}`).toBe(204);
      expect(directOpt.headers['access-control-allow-origin']).toBe('*');
      expect(directOpt.headers['access-control-allow-methods']).toBe(expectedMethods);
      expect(directOpt.headers['access-control-allow-headers']).toBe(PUBLIC_CORS_ALLOW_HEADERS);
      expect(directOpt.headers['access-control-expose-headers']).toBe(PUBLIC_CORS_EXPOSE_HEADERS);
      expect(directOpt.headers['access-control-allow-credentials']).toBeUndefined();
      expect(directOpt.headers['cache-control']).toBe('no-store');
    }

    // Exercise every Next.js route handler directly against the live Fastify backend.
    const routeChecks: Array<[string, Promise<Response>, number, string]> = [
      [
        'OPTIONS /mcp',
        mcpOptions(new Request('https://opengen.dev/mcp', { method: 'OPTIONS' })),
        204,
        'POST, OPTIONS',
      ],
      [
        'OPTIONS /mcp/readonly',
        mcpReadonlyOptions(new Request('https://opengen.dev/mcp/readonly', { method: 'OPTIONS' })),
        204,
        'POST, OPTIONS',
      ],
      [
        'POST /mcp/readonly',
        mcpReadonlyPost(
          new Request('https://opengen.dev/mcp/readonly', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: '*/*' },
            body: toolsListPayload,
          }),
        ),
        200,
        'POST, OPTIONS',
      ],
      [
        'POST /mcp',
        mcpPost(
          new Request('https://opengen.dev/mcp', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer token-rg',
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: toolsListPayload,
          }),
        ),
        200,
        'POST, OPTIONS',
      ],
      [
        'GET /mcp (405)',
        Promise.resolve(mcpGet(new Request('https://opengen.dev/mcp'))),
        405,
        'POST, OPTIONS',
      ],
      ['DELETE /mcp (405)', Promise.resolve(mcpDelete()), 405, 'POST, OPTIONS'],
      [
        'GET /mcp/readonly (405)',
        Promise.resolve(mcpReadonlyGet(new Request('https://opengen.dev/mcp/readonly'))),
        405,
        'POST, OPTIONS',
      ],
      ['DELETE /mcp/readonly (405)', Promise.resolve(mcpReadonlyDelete()), 405, 'POST, OPTIONS'],
      [
        'OPTIONS /openapi.json',
        openapiOptions(new Request('https://opengen.dev/openapi.json', { method: 'OPTIONS' })),
        204,
        'GET, HEAD, OPTIONS',
      ],
      [
        'GET /openapi.json',
        openapiGet(new Request('https://opengen.dev/openapi.json')),
        200,
        'GET, HEAD, OPTIONS',
      ],
      [
        'HEAD /openapi.json',
        openapiHead(new Request('https://opengen.dev/openapi.json', { method: 'HEAD' })),
        200,
        'GET, HEAD, OPTIONS',
      ],
      [
        'OPTIONS /health',
        healthOptions(new Request('https://opengen.dev/health', { method: 'OPTIONS' })),
        204,
        'GET, HEAD, OPTIONS',
      ],
      [
        'GET /health',
        healthGet(new Request('https://opengen.dev/health')),
        200,
        'GET, HEAD, OPTIONS',
      ],
      [
        'HEAD /health',
        healthHead(new Request('https://opengen.dev/health', { method: 'HEAD' })),
        200,
        'GET, HEAD, OPTIONS',
      ],
      [
        'OPTIONS /v1/models',
        v1Options(new Request('https://opengen.dev/v1/models', { method: 'OPTIONS' })),
        204,
        'GET, HEAD, OPTIONS',
      ],
      [
        'OPTIONS /v1/models/openai/gpt-image-2',
        v1Options(
          new Request('https://opengen.dev/v1/models/openai/gpt-image-2', { method: 'OPTIONS' }),
        ),
        204,
        'GET, HEAD, OPTIONS',
      ],
      [
        'OPTIONS /v1/pricing/estimate',
        v1Options(new Request('https://opengen.dev/v1/pricing/estimate', { method: 'OPTIONS' })),
        204,
        'POST, OPTIONS',
      ],
      [
        'POST /v1/pricing/estimate',
        v1Post(
          new Request('https://opengen.dev/v1/pricing/estimate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              modelId: 'openai/gpt-image-2',
              operation: 'text-to-image',
              input: { prompt: 'A red apple', resolution: '1K', quality: 'low' },
              billing: 'managed',
            }),
          }),
        ),
        200,
        'POST, OPTIONS',
      ],
    ];

    for (const [label, promise, status, expectedMethods] of routeChecks) {
      const res = await promise;
      expect(res.status, label).toBe(status);
      expect(res.headers.get('access-control-allow-origin'), label).toBe('*');
      expect(res.headers.get('access-control-allow-methods'), label).toBe(expectedMethods);
      expect(res.headers.get('access-control-allow-headers'), label).toBe(
        PUBLIC_CORS_ALLOW_HEADERS,
      );
      expect(res.headers.get('access-control-expose-headers'), label).toBe(
        PUBLIC_CORS_EXPOSE_HEADERS,
      );
      expect(res.headers.has('access-control-allow-credentials'), label).toBe(false);
      await res.body?.cancel();
    }

    // Also verify local-catalog fallback (no MEDIA_ROUTER_API_URL) adds CORS on /v1 public routes only.
    vi.stubEnv('MEDIA_ROUTER_API_URL', '');
    const localOpt = await v1Options(
      new Request('https://opengen.dev/v1/models', { method: 'OPTIONS' }),
    );
    expect(localOpt.status).toBe(204);
    expect(localOpt.headers.get('access-control-allow-origin')).toBe('*');
    expect(localOpt.headers.get('access-control-allow-methods')).toBe('GET, HEAD, OPTIONS');
    expect(localOpt.headers.has('access-control-allow-credentials')).toBe(false);

    const localGet = await v1Get(new Request('https://opengen.dev/v1/models'));
    expect(localGet.status).toBe(200);
    expect(localGet.headers.get('access-control-allow-origin')).toBe('*');
    expect(localGet.headers.get('cache-control')).toBe(PUBLIC_CDN_CACHE_CONTROL);
    expect(localGet.headers.get('vary')).toContain('Authorization');
    await localGet.body?.cancel();
  });

  it('allows cross-origin POSTs on /mcp, /mcp/readonly, and /v1/pricing/estimate without cookies while blocking cookie-bearing and private cross-origin mutations', async () => {
    const app = await createTestApp({ oauthEnabled: true });
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    const crossOrigin = 'https://browser-client.example';
    const estimateBody = JSON.stringify({
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      input: { prompt: 'A red apple', resolution: '1K', quality: 'low' },
      billing: 'managed',
    });

    // 1. Direct Fastify: cross-origin POSTs without Cookie succeed (or return OAuth 401 on unauthenticated /mcp) with CORS *.
    const directReadonlyZeroAuth = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: {
        origin: crossOrigin,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(directReadonlyZeroAuth.statusCode).toBe(200);
    expect(directReadonlyZeroAuth.headers['access-control-allow-origin']).toBe('*');
    expect(directReadonlyZeroAuth.headers['access-control-allow-credentials']).toBeUndefined();

    const directMcpBearer = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        origin: crossOrigin,
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(directMcpBearer.statusCode).toBe(200);
    expect(directMcpBearer.headers['access-control-allow-origin']).toBe('*');
    expect(directMcpBearer.headers['access-control-allow-credentials']).toBeUndefined();

    const directMcpUnauth = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        origin: crossOrigin,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      payload: toolsListPayload,
    });
    expect(directMcpUnauth.statusCode).toBe(401);
    expect(directMcpUnauth.headers['access-control-allow-origin']).toBe('*');
    expect(directMcpUnauth.headers['www-authenticate']).toContain(
      '/.well-known/oauth-protected-resource/mcp',
    );

    const directEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: {
        origin: crossOrigin,
        'content-type': 'application/json',
      },
      payload: estimateBody,
    });
    expect(directEstimate.statusCode).toBe(200);
    expect(directEstimate.headers['access-control-allow-origin']).toBe('*');
    expect(directEstimate.headers['access-control-allow-credentials']).toBeUndefined();

    const directEstimateBearer = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: {
        origin: crossOrigin,
        authorization: 'Bearer token-r',
        'content-type': 'application/json',
      },
      payload: estimateBody,
    });
    expect(directEstimateBearer.statusCode).toBe(200);
    expect(directEstimateBearer.headers['access-control-allow-origin']).toBe('*');
    expect(directEstimateBearer.headers['cache-control']).toBe('private, no-store');

    // 2. Next.js proxy forwarder preserves Origin and succeeds end-to-end against live Fastify.
    const proxiedReadonly = await mcpReadonlyPost(
      new Request('https://opengen.dev/mcp/readonly', {
        method: 'POST',
        headers: {
          Origin: crossOrigin,
          'Content-Type': 'application/json',
          Accept: '*/*',
        },
        body: toolsListPayload,
      }),
    );
    expect(proxiedReadonly.status).toBe(200);
    expect(proxiedReadonly.headers.get('access-control-allow-origin')).toBe('*');
    expect(proxiedReadonly.headers.has('access-control-allow-credentials')).toBe(false);
    await proxiedReadonly.body?.cancel();

    const proxiedMcp = await mcpPost(
      new Request('https://opengen.dev/mcp', {
        method: 'POST',
        headers: {
          Origin: crossOrigin,
          Authorization: 'Bearer token-rg',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: toolsListPayload,
      }),
    );
    expect(proxiedMcp.status).toBe(200);
    expect(proxiedMcp.headers.get('access-control-allow-origin')).toBe('*');
    expect(proxiedMcp.headers.has('access-control-allow-credentials')).toBe(false);
    await proxiedMcp.body?.cancel();

    const proxiedEstimate = await v1Post(
      new Request('https://opengen.dev/v1/pricing/estimate', {
        method: 'POST',
        headers: {
          Origin: crossOrigin,
          'Content-Type': 'application/json',
        },
        body: estimateBody,
      }),
    );
    expect(proxiedEstimate.status).toBe(200);
    expect(proxiedEstimate.headers.get('access-control-allow-origin')).toBe('*');
    expect(proxiedEstimate.headers.get('cache-control')).toBe('no-store');
    await proxiedEstimate.body?.cancel();

    // 3. Cookie-bearing cross-origin POSTs remain blocked with 403 origin_denied (CSRF defense-in-depth).
    for (const [path, payload] of [
      ['/mcp/readonly', toolsListPayload],
      ['/mcp', toolsListPayload],
      ['/v1/pricing/estimate', estimateBody],
    ] as const) {
      const directCookieCsrf = await app.inject({
        method: 'POST',
        url: path,
        headers: {
          origin: crossOrigin,
          cookie: 'og_session=valid-session',
          'content-type': 'application/json',
          accept: 'application/json',
        },
        payload,
      });
      expect(directCookieCsrf.statusCode, `direct cookie CSRF ${path}`).toBe(403);
      expect(directCookieCsrf.json().error.code, `direct cookie CSRF ${path}`).toBe(
        'origin_denied',
      );
      expect(directCookieCsrf.headers['cache-control'], `direct cookie CSRF ${path}`).toBe(
        'no-store',
      );
    }

    const proxiedCookieCsrf = await mcpReadonlyPost(
      new Request('https://opengen.dev/mcp/readonly', {
        method: 'POST',
        headers: {
          Origin: crossOrigin,
          Cookie: 'og_session=valid-session',
          'Content-Type': 'application/json',
        },
        body: toolsListPayload,
      }),
    );
    expect(proxiedCookieCsrf.status).toBe(403);
    expect((await proxiedCookieCsrf.json()).error.code).toBe('origin_denied');
    expect(proxiedCookieCsrf.headers.get('cache-control')).toBe('no-store');

    const proxiedEstimateCookieCsrf = await v1Post(
      new Request('https://opengen.dev/v1/pricing/estimate', {
        method: 'POST',
        headers: {
          Origin: crossOrigin,
          Cookie: 'og_session=valid-session',
          'Content-Type': 'application/json',
        },
        body: estimateBody,
      }),
    );
    expect(proxiedEstimateCookieCsrf.status).toBe(403);
    expect((await proxiedEstimateCookieCsrf.json()).error.code).toBe('origin_denied');
    expect(proxiedEstimateCookieCsrf.headers.get('cache-control')).toBe('no-store');

    // 4. Same-origin cookie-bearing POST /v1/pricing/estimate still works.
    const sameOriginCookieEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: {
        origin: 'https://opengen.dev',
        cookie: 'og_session=valid-session',
        'content-type': 'application/json',
      },
      payload: estimateBody,
    });
    expect(sameOriginCookieEstimate.statusCode).toBe(200);
    expect(sameOriginCookieEstimate.headers['cache-control']).toBe('private, no-store');

    // 5. Private cross-origin mutations remain blocked with 403 origin_denied (even without cookies) and never emit CORS.
    const privateCrossOriginPost = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        origin: crossOrigin,
        authorization: 'Bearer token-rg',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ mediaType: 'image/png', size: 128 }),
    });
    expect(privateCrossOriginPost.statusCode).toBe(403);
    expect(privateCrossOriginPost.json().error.code).toBe('origin_denied');
    expect(privateCrossOriginPost.headers['access-control-allow-origin']).toBeUndefined();
    expect(privateCrossOriginPost.headers['cache-control']).toBe('no-store');

    const privateCrossOriginDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/assets?key=inputs/ws-edge/sample.png',
      headers: {
        origin: crossOrigin,
        authorization: 'Bearer token-rg',
      },
    });
    expect(privateCrossOriginDelete.statusCode).toBe(403);
    expect(privateCrossOriginDelete.json().error.code).toBe('origin_denied');
    expect(privateCrossOriginDelete.headers['access-control-allow-origin']).toBeUndefined();
    expect(privateCrossOriginDelete.headers['cache-control']).toBe('no-store');
  });

  it('NEVER exposes CORS on browser cookie /auth/*, /v1/session*, /v1/billing*, /v1/analytics, /v1/generations, or traversal routes', async () => {
    const app = await createTestApp();
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    const privatePaths = [
      '/auth/login',
      '/v1/session',
      '/v1/analytics',
      '/v1/balance',
      '/v1/assets',
      '/v1/generations',
      '/v1/billing',
    ];
    for (const path of privatePaths) {
      expect(registeredBackendPath(path, 'OPTIONS'), `blocked OPTIONS ${path}`).toBe(false);

      const directOpt = await app.inject({ method: 'OPTIONS', url: path });
      expect(directOpt.headers['access-control-allow-origin'], `direct OPTIONS ${path}`).toBe(
        undefined,
      );
      expect(directOpt.headers['access-control-allow-credentials']).toBeUndefined();

      const directGet = await app.inject({
        method: 'GET',
        url: path,
        headers: { authorization: 'Bearer token-rg' },
      });
      expect(directGet.headers['access-control-allow-origin'], `direct GET ${path}`).toBe(
        undefined,
      );
      expect(directGet.headers['access-control-allow-credentials']).toBeUndefined();
      expect(directGet.headers['cache-control'], `direct GET ${path} cache`).toMatch(/no-store/i);
    }

    // Next.js /v1/[...path] OPTIONS and GET on private routes emit ZERO CORS headers.
    for (const path of ['/v1/session', '/v1/analytics', '/v1/balance', '/v1/generations']) {
      const optRes = await v1Options(
        new Request(`https://opengen.dev${path}`, { method: 'OPTIONS' }),
      );
      expect(optRes.headers.has('access-control-allow-origin'), `v1 OPTIONS ${path}`).toBe(false);
      expect(optRes.headers.has('access-control-allow-credentials')).toBe(false);

      const getRes = await v1Get(
        new Request(`https://opengen.dev${path}`, {
          headers: { Authorization: 'Bearer token-rg' },
        }),
      );
      expect(getRes.headers.has('access-control-allow-origin'), `v1 GET ${path}`).toBe(false);
      expect(getRes.headers.get('cache-control'), `v1 GET ${path} cache`).toMatch(/no-store/i);
      await getRes.body?.cancel();
    }

    // Traversal segments under /v1/models and /v1/collections are rejected without CORS.
    for (const badPath of ['/v1/models/openai/..', '/v1/collections/..']) {
      expect(registeredBackendPath(badPath, 'OPTIONS')).toBe(false);
      const res = await app.inject({ method: 'OPTIONS', url: badPath });
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
  });
});

describe('Public CDN Cache-Control and strict no-store security invariant', () => {
  const publicCacheablePaths = [
    '/openapi.json',
    '/v1/models',
    '/v1/models/openai/gpt-image-2',
    '/v1/models/schema?modelId=openai%2Fgpt-image-2&operation=text-to-image',
    '/v1/collections',
    '/v1/collections/fast-image',
    '/v1/routes',
    '/v1/pricing',
  ];

  it('sets public, max-age=60, s-maxage=300 and Vary: Authorization on anonymous 200 GET/HEAD responses across server and edge proxy', async () => {
    const app = await createTestApp();
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    for (const path of publicCacheablePaths) {
      for (const method of ['GET', 'HEAD'] as const) {
        const direct = await app.inject({ method, url: path });
        expect(direct.statusCode, `direct ${method} ${path}`).toBe(200);
        expect(direct.headers['cache-control'], `direct ${method} ${path}`).toBe(
          PUBLIC_CDN_CACHE_CONTROL,
        );
        expect(String(direct.headers['vary'] ?? ''), `direct vary ${method} ${path}`).toContain(
          'Authorization',
        );

        const req = new Request(`https://opengen.dev${path}`, { method });
        const edge =
          path === '/openapi.json'
            ? await (method === 'GET' ? openapiGet(req) : openapiHead(req))
            : await (method === 'GET' ? v1Get(req) : v1Head(req));
        expect(edge.status, `edge ${method} ${path}`).toBe(200);
        expect(edge.headers.get('cache-control'), `edge ${method} ${path}`).toBe(
          PUBLIC_CDN_CACHE_CONTROL,
        );
        expect(edge.headers.get('vary'), `edge vary ${method} ${path}`).toContain('Authorization');
        await edge.body?.cancel();
      }
    }
  });

  it('forces strict no-store when Authorization or Cookie is present, on non-200 responses, on Set-Cookie, and on /health, /mcp*, /media/*, and private routes', async () => {
    const app = await createTestApp();
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    // 1. Authorization (including empty header) or Cookie (session or arbitrary) MUST NEVER be publicly cached!
    for (const path of publicCacheablePaths) {
      for (const headers of [
        { Authorization: 'Bearer token-r' },
        { Authorization: '' },
        { Cookie: 'og_session=valid-session' },
        { Cookie: 'theme=dark' },
      ]) {
        const direct = await app.inject({ method: 'GET', url: path, headers });
        expect(direct.headers['cache-control'], `direct auth/cookie ${path}`).toMatch(/no-store/i);
        expect(direct.headers['cache-control']).not.toMatch(/public/i);

        const req = new Request(`https://opengen.dev${path}`, { headers });
        const edge = path === '/openapi.json' ? await openapiGet(req) : await v1Get(req);
        expect(edge.headers.get('cache-control'), `edge auth/cookie ${path}`).toMatch(/no-store/i);
        expect(edge.headers.get('cache-control')).not.toMatch(/public/i);
        await edge.body?.cancel();
      }
    }

    // 2. Non-200 responses on public routes MUST stay strictly no-store.
    for (const missingPath of [
      '/v1/models/openai/does-not-exist',
      '/v1/collections/does-not-exist',
      '/v1/models?modality=invalid-modality',
    ]) {
      const direct = await app.inject({ method: 'GET', url: missingPath });
      expect(direct.statusCode).toBeGreaterThanOrEqual(400);
      expect(direct.headers['cache-control'], `direct non-200 ${missingPath}`).toBe('no-store');

      const edge = await v1Get(new Request(`https://opengen.dev${missingPath}`));
      expect(edge.status).toBeGreaterThanOrEqual(400);
      expect(edge.headers.get('cache-control'), `edge non-200 ${missingPath}`).toBe('no-store');
      await edge.body?.cancel();
    }

    // 3. /health MUST stay strictly no-store (even on 200 anonymous).
    const directHealth = await app.inject({ method: 'GET', url: '/health' });
    expect(directHealth.statusCode).toBe(200);
    expect(directHealth.headers['cache-control']).toBe('no-store');
    const edgeHealth = await healthGet(new Request('https://opengen.dev/health'));
    expect(edgeHealth.status).toBe(200);
    expect(edgeHealth.headers.get('cache-control')).toBe('no-store');
    await edgeHealth.body?.cancel();

    // 4. /media/* MUST stay private, no-store with NO CORS.
    const { token } = createMediaCapabilityToken({
      key: `outputs/${jobId}/55555555-5555-4555-8555-555555555555.png`,
      mediaType: 'image/png',
      secret: mediaSecret,
      expiresInSeconds: 600,
    });
    const mediaHead = await app.inject({ method: 'HEAD', url: `/media/${token}` });
    expect(mediaHead.statusCode).toBe(200);
    expect(mediaHead.headers['cache-control']).toBe('private, no-store');
    expect(mediaHead.headers['access-control-allow-origin']).toBeUndefined();

    // 5. Proxy defense-in-depth: upstream Set-Cookie or Cache-Control: private, no-store on a public path NEVER upgrades to public.
    for (const upstreamHeaders of [
      new Headers({
        'content-type': 'application/json',
        'cache-control': 'private, no-store',
      }),
      new Headers({
        'content-type': 'application/json',
        'cache-control': 'public, max-age=60, s-maxage=300',
        'set-cookie': 'og_session=never-cache; HttpOnly; Secure',
      }),
    ]) {
      const defensiveForward = createForwarder({
        env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: 'https://backend.example' },
        transport: async () => undefined,
        request: async () => new Response('{"data":[]}', { status: 200, headers: upstreamHeaders }),
      });
      const res = await defensiveForward(
        new Request('https://opengen.dev/v1/models'),
        '/v1/models',
      );
      expect(res.headers.get('cache-control')).toBe('no-store');
    }

    // 6. Local fallback (no MEDIA_ROUTER_API_URL) also enforces no-store whenever Authorization or Cookie is sent!
    vi.stubEnv('MEDIA_ROUTER_API_URL', '');
    const localWithAuth = await v1Get(
      new Request('https://opengen.dev/v1/models', {
        headers: { Authorization: 'Bearer token-r' },
      }),
    );
    expect(localWithAuth.status).toBe(200);
    expect(localWithAuth.headers.get('cache-control')).toBe('no-store');
    await localWithAuth.body?.cancel();

    const localWithCookie = await v1Get(
      new Request('https://opengen.dev/v1/models', {
        headers: { Cookie: 'og_session=valid-session' },
      }),
    );
    expect(localWithCookie.status).toBe(200);
    expect(localWithCookie.headers.get('cache-control')).toBe('no-store');
    await localWithCookie.body?.cancel();

    // 7. Non-200 error responses outside public catalog paths MUST strictly get no-store on Fastify.
    const badEstimate = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: { modelId: 'openai/gpt-image-2', operation: 'text-to-image', input: {} },
    });
    expect(badEstimate.statusCode).toBe(400);
    expect(badEstimate.headers['cache-control']).toBe('no-store');
    expect(badEstimate.headers['access-control-allow-origin']).toBe('*');

    const unknownFastify = await app.inject({ method: 'GET', url: '/v1/not-a-real-endpoint' });
    expect(unknownFastify.statusCode).toBe(404);
    expect(unknownFastify.headers['cache-control']).toBe('no-store');
    expect(unknownFastify.headers['access-control-allow-origin']).toBeUndefined();

    // 8. Local-fallback POST /v1/pricing/estimate (200 OK) enforces Cache-Control: no-store + CORS consistently with proxy.
    const localEstimate = await v1Post(
      new Request('https://opengen.dev/v1/pricing/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'A terracotta cup', resolution: '1K', quality: 'low' },
          billing: 'managed',
        }),
      }),
    );
    expect(localEstimate.status).toBe(200);
    expect(localEstimate.headers.get('cache-control')).toBe('no-store');
    expect(localEstimate.headers.get('access-control-allow-origin')).toBe('*');
    expect(localEstimate.headers.has('access-control-allow-credentials')).toBe(false);
    await localEstimate.body?.cancel();

    // 9. PUT/PATCH/DELETE 405 on public catalog routes emit no-store + CORS; unknown/private 404/405 emit no-store + ZERO CORS.
    for (const [label, handler, method] of [
      ['PUT /v1/models', v1Put, 'PUT'],
      ['PATCH /v1/models', v1Patch, 'PATCH'],
      ['DELETE /v1/models', v1Delete, 'DELETE'],
    ] as const) {
      const res = await handler(new Request('https://opengen.dev/v1/models', { method }));
      expect(res.status, label).toBe(405);
      expect(res.headers.get('cache-control'), label).toBe('no-store');
      expect(res.headers.get('access-control-allow-origin'), label).toBe('*');
      expect(res.headers.has('access-control-allow-credentials'), label).toBe(false);
      await res.body?.cancel();
    }

    for (const [label, handler, url, method, status] of [
      ['GET /v1/unknown', v1Get, 'https://opengen.dev/v1/unknown-route', 'GET', 404],
      ['OPTIONS /v1/unknown', v1Options, 'https://opengen.dev/v1/unknown-route', 'OPTIONS', 404],
      ['OPTIONS /v1/session', v1Options, 'https://opengen.dev/v1/session', 'OPTIONS', 204],
      ['DELETE /v1/generations', v1Delete, 'https://opengen.dev/v1/generations', 'DELETE', 405],
    ] as const) {
      const res = await handler(new Request(url, { method }));
      expect(res.status, label).toBe(status);
      expect(res.headers.get('cache-control'), label).toBe('no-store');
      expect(res.headers.has('access-control-allow-origin'), label).toBe(false);
      expect(res.headers.has('access-control-allow-credentials'), label).toBe(false);
      await res.body?.cancel();
    }
  });
});

describe('RFC 9728/8707 /mcp/readonly OAuth 2.1 end-to-end flow and audience/scope isolation', () => {
  it('completes authorize -> consent -> token -> refresh -> revoke for /mcp/readonly, enforces read-only scope, and blocks readonly tokens on /mcp', async () => {
    const db = await isolatedEngineDatabase(sharedDatabaseUrl!, 'edge_readonly_oauth');
    isolatedDatabases.push(db);
    const issuer = 'https://opengen.dev';
    const engine = db.bind(
      createEngine({
        databaseUrl: db.databaseUrl,
        publicUrl: issuer,
      }),
    );
    activeEngines.push(engine);
    await engine.initialize();

    const store = new McpOAuthStore(engine.pool, engine.accounts, { issuer });
    const app = await buildApp({
      engine,
      publicUrl: issuer,
      env: { NODE_ENV: 'test' },
    });
    activeApps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const actor = await engine.accounts.identity('https://identity.example', randomUUID());
    await engine.creditWorkspace(actor.workspaceId, 2_500_000, 'edge-readonly-oauth-credit');
    const client = await store.registerClient(
      {
        clientName: 'Readonly MCP Client',
        redirectUris: ['https://client.example/callback'],
      },
      randomUUID(),
    );
    const verifier = 'v'.repeat(43);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const readonlyResource = `${issuer}/mcp/readonly`;
    const fullResource = `${issuer}/mcp`;

    // 1. Metadata matches store.readonlyResource
    const metaRes = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mcp/readonly',
    });
    expect(metaRes.statusCode).toBe(200);
    expect(metaRes.json()).toMatchObject({
      resource: readonlyResource,
      authorization_servers: [issuer],
      scopes_supported: ['read'],
      bearer_methods_supported: ['header'],
    });

    // 2. Requesting generate scope on /mcp/readonly is rejected with invalid_scope.
    await expect(
      store.beginAuthorization(
        {
          clientId: client.client_id,
          redirectUri: client.redirect_uris[0]!,
          responseType: 'code',
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          scope: 'read generate',
          resource: readonlyResource,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: 'invalid_scope' });

    // 3. Omitting scope on /mcp/readonly defaults to ['read'] and persists readonlyResource.
    const started = await store.beginAuthorization(
      {
        clientId: client.client_id,
        redirectUri: client.redirect_uris[0]!,
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        state: 'ro-state',
        resource: readonlyResource,
      },
      randomUUID(),
    );
    expect(await store.pendingAuthorization(started.requestId)).toBe(true);
    const consent = await store.consentView(started.requestId, actor);
    expect(consent.resource).toBe(readonlyResource);
    expect(consent.requestedScopes).toEqual(['read']);
    expect(consent.availableScopes).toEqual(['read']);

    // Approving with generate scope is rejected.
    await expect(
      store.approve(started.requestId, actor, actor.workspaceId, ['read', 'generate'], true),
    ).rejects.toMatchObject({ code: 'invalid_scope' });

    const approved = await store.approve(
      started.requestId,
      actor,
      actor.workspaceId,
      ['read'],
      true,
    );
    const code = new URL(approved.redirectTo).searchParams.get('code')!;
    expect(code).toBeTruthy();

    // 4. Exchanging a /mcp/readonly code for full /mcp resource fails with invalid_target.
    await expect(
      store.exchangeCode({
        clientId: client.client_id,
        code,
        redirectUri: client.redirect_uris[0]!,
        verifier,
        resource: fullResource,
      }),
    ).rejects.toMatchObject({ code: 'invalid_target' });

    // Exchanging with matching /mcp/readonly resource succeeds and binds oauthResource + read scope.
    const tokens = await store.exchangeCode({
      clientId: client.client_id,
      code,
      redirectUri: client.redirect_uris[0]!,
      verifier,
      resource: readonlyResource,
    });
    expect(tokens.scope).toBe('read');
    const principal = await store.authenticate(tokens.access_token);
    expect(principal).toMatchObject({
      workspaceId: actor.workspaceId,
      scopes: ['read'],
      oauthResource: readonlyResource,
    });

    // 4b. Unauthenticated /mcp/readonly exposes ONLY the 4 public discovery tools and returns
    // HTTP 401 + RFC 9728 WWW-Authenticate on direct workspace-private tool calls (single or batch).
    const unauthRoList = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: '*/*' },
      body: toolsListPayload,
    });
    expect(unauthRoList.status).toBe(200);
    const unauthRoListBody = (await unauthRoList.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(unauthRoListBody.result?.tools?.map((t) => t.name).sort()).toEqual([
      'estimate_cost',
      'find_models',
      'get_model',
      'search_docs',
    ]);

    for (const [toolName, args] of [
      ['balance', {}],
      ['analytics', {}],
      ['jobs_list', {}],
      ['assets_list', {}],
      ['job_get', { id: '00000000-0000-4000-8000-000000000001' }],
      ['job_preview', { id: '00000000-0000-4000-8000-000000000001' }],
    ] as const) {
      const unauthPrivate = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: '*/*' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: toolName, arguments: args },
        }),
      });
      expect(unauthPrivate.status, `unauth ${toolName} on /mcp/readonly`).toBe(401);
      expect(unauthPrivate.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp/readonly", scope="read"`,
      );
      expect(unauthPrivate.headers.get('cache-control')).toBe('no-store');
      expect(unauthPrivate.headers.get('access-control-allow-origin')).toBe('*');
      expect(unauthPrivate.headers.get('access-control-expose-headers')).toContain(
        'WWW-Authenticate',
      );
      await unauthPrivate.body?.cancel();
    }

    const unauthBatch = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: '*/*' },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'balance', arguments: {} } },
      ]),
    });
    expect(unauthBatch.status).toBe(401);
    expect(unauthBatch.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp/readonly", scope="read"`,
    );
    await unauthBatch.body?.cancel();

    // Authenticated read OAuth token unlocks all 13 read-only tools on /mcp/readonly.
    const authRoList = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: toolsListPayload,
    });
    expect(authRoList.status).toBe(200);
    const authRoListBody = (await authRoList.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(authRoListBody.result?.tools?.map((t) => t.name).sort()).toEqual([
      'analytics',
      'assets_list',
      'balance',
      'estimate_cost',
      'find_models',
      'get_model',
      'job_get',
      'job_preview',
      'jobs_list',
      'media_task_get',
      'search_docs',
      'world_session_get',
      'world_session_list',
    ]);

    // 5. Readonly OAuth token works for private read tools on /mcp/readonly...
    const balanceCall = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'balance', arguments: {} },
    });
    const roAllowed = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: balanceCall,
    });
    expect(roAllowed.status).toBe(200);
    const roBody = await roAllowed.json();
    expect(roBody.result?.isError).not.toBe(true);
    expect(roBody.result?.structuredContent).toMatchObject({
      workspaceId: actor.workspaceId,
      availableMicros: 2_500_000,
    });

    // ...and is strictly REJECTED with 401 on full /mcp (audience isolation!).
    const fullRejected = await fetch(`${app.listeningOrigin}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: balanceCall,
    });
    expect(fullRejected.status).toBe(401);
    expect(fullRejected.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp", scope="read generate"`,
    );
    await fullRejected.body?.cancel();

    // 6. Refresh enforces exact resource binding and read-only scope, then rotates cleanly.
    await expect(
      store.refresh({
        clientId: client.client_id,
        refreshToken: tokens.refresh_token,
        resource: fullResource,
      }),
    ).rejects.toMatchObject({ code: 'invalid_target' });

    await expect(
      store.refresh({
        clientId: client.client_id,
        refreshToken: tokens.refresh_token,
        scope: 'read generate',
        resource: readonlyResource,
      }),
    ).rejects.toMatchObject({ code: 'invalid_scope' });

    const refreshed = await store.refresh({
      clientId: client.client_id,
      refreshToken: tokens.refresh_token,
      resource: readonlyResource,
    });
    expect(refreshed.scope).toBe('read');
    expect(await store.authenticate(refreshed.access_token)).toMatchObject({
      workspaceId: actor.workspaceId,
      scopes: ['read'],
      oauthResource: readonlyResource,
    });

    // 7. Grant listing includes the MCP resource audience, and revokeGrant / token revoke work for /mcp/readonly grants.
    const listedGrants = await store.grants(actor);
    expect(listedGrants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: principal!.grantId,
          resource: readonlyResource,
        }),
      ]),
    );
    await expect(store.revokeGrant(actor, principal!.grantId!)).resolves.toEqual({ revoked: true });
    expect(await store.authenticate(refreshed.access_token)).toBeNull();

    // Also verify client-side revoke(clientId, accessToken) revokes a /mcp/readonly grant.
    const secondRo = await store.beginAuthorization(
      {
        clientId: client.client_id,
        redirectUri: client.redirect_uris[0]!,
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        resource: readonlyResource,
      },
      randomUUID(),
    );
    const secondRoApproved = await store.approve(
      secondRo.requestId,
      actor,
      actor.workspaceId,
      ['read'],
      true,
    );
    const secondRoCode = new URL(secondRoApproved.redirectTo).searchParams.get('code')!;
    const secondRoTokens = await store.exchangeCode({
      clientId: client.client_id,
      code: secondRoCode,
      redirectUri: client.redirect_uris[0]!,
      verifier,
      resource: readonlyResource,
    });
    expect(await store.authenticate(secondRoTokens.access_token)).not.toBeNull();
    await store.revoke(client.client_id, secondRoTokens.access_token);
    expect(await store.authenticate(secondRoTokens.access_token)).toBeNull();

    // 8. Full /mcp code cannot be exchanged with /mcp/readonly resource either.
    const fullStart = await store.beginAuthorization(
      {
        clientId: client.client_id,
        redirectUri: client.redirect_uris[0]!,
        responseType: 'code',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        scope: 'read generate',
        resource: fullResource,
      },
      randomUUID(),
    );
    const fullApproved = await store.approve(
      fullStart.requestId,
      actor,
      actor.workspaceId,
      ['read', 'generate'],
      true,
    );
    const fullCode = new URL(fullApproved.redirectTo).searchParams.get('code')!;
    await expect(
      store.exchangeCode({
        clientId: client.client_id,
        code: fullCode,
        redirectUri: client.redirect_uris[0]!,
        verifier,
        resource: readonlyResource,
      }),
    ).rejects.toMatchObject({ code: 'invalid_target' });

    // 9. Full /mcp OAuth token succeeds on /mcp and is strictly REJECTED with 401 on /mcp/readonly (symmetric audience isolation).
    const fullTokens = await store.exchangeCode({
      clientId: client.client_id,
      code: fullCode,
      redirectUri: client.redirect_uris[0]!,
      verifier,
      resource: fullResource,
    });
    const fullPrincipal = await store.authenticate(fullTokens.access_token);
    expect(fullPrincipal).toMatchObject({
      workspaceId: actor.workspaceId,
      oauthResource: fullResource,
    });
    expect(await store.grants(actor)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: fullPrincipal!.grantId,
          resource: fullResource,
        }),
      ]),
    );

    const fullOnFull = await fetch(`${app.listeningOrigin}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${fullTokens.access_token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: balanceCall,
    });
    expect(fullOnFull.status).toBe(200);
    const fullOnFullBody = await fullOnFull.json();
    expect(fullOnFullBody.result?.isError).not.toBe(true);
    expect(fullOnFullBody.result?.structuredContent).toMatchObject({
      workspaceId: actor.workspaceId,
      availableMicros: 2_500_000,
    });

    const fullOnReadonly = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${fullTokens.access_token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: balanceCall,
    });
    expect(fullOnReadonly.status).toBe(401);
    expect(fullOnReadonly.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp/readonly", scope="read"`,
    );
    await fullOnReadonly.body?.cancel();

    // Workspace API keys (no oauthResource) continue working on both /mcp and /mcp/readonly.
    const apiKey = await engine.accounts.createKey(actor.workspaceId, {
      name: 'mcp-both-routes',
      scopes: ['read', 'generate'],
    });
    for (const path of ['/mcp', '/mcp/readonly'] as const) {
      const apiKeyRes = await fetch(`${app.listeningOrigin}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey.token}`,
          'Content-Type': 'application/json',
          Accept: '*/*',
        },
        body: balanceCall,
      });
      expect(apiKeyRes.status, `API key on ${path}`).toBe(200);
      await apiKeyRes.body?.cancel();
    }

    // A generate-only API key (missing read scope) on /mcp/readonly sees only the 4 public
    // discovery tools and gets HTTP 403 insufficient_scope on workspace-private read tools.
    const genOnlyKey = await engine.accounts.createKey(actor.workspaceId, {
      name: 'mcp-gen-only',
      scopes: ['generate'],
    });
    const genOnlyList = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${genOnlyKey.token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: toolsListPayload,
    });
    expect(genOnlyList.status).toBe(200);
    const genOnlyListBody = (await genOnlyList.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(genOnlyListBody.result?.tools?.map((t) => t.name).sort()).toEqual([
      'estimate_cost',
      'find_models',
      'get_model',
      'search_docs',
    ]);

    const genOnlyBalance = await fetch(`${app.listeningOrigin}/mcp/readonly`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${genOnlyKey.token}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
      body: balanceCall,
    });
    expect(genOnlyBalance.status).toBe(403);
    expect(genOnlyBalance.headers.get('www-authenticate')).toBe(
      `Bearer error="insufficient_scope", resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp/readonly", scope="read"`,
    );
    await genOnlyBalance.body?.cancel();
  });
});
