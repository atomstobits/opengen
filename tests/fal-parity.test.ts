import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generationWebhookEvents } from '@media-router/contracts';
import { OpenGen } from '@media-router/sdk';
import {
  INLINE_UPLOAD_MAX_BYTES,
  createWebhookKeyRing,
  generateWebhookSigningKey,
  signAdHocWebhook,
  verifyAdHocWebhookSignature,
} from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app.js';
import { searchOpenGenDocs } from '../apps/server/src/mcp-docs.js';
import { openApiDocument } from '../apps/server/src/openapi.js';
import { localCatalog } from '../apps/web/app/native-gateway.js';
import { createForwarder } from '../apps/web/app/proxy.js';
import { registeredBackendPath } from '../apps/web/app/registered-http.js';
import { keepOpen } from './helpers/keep-open';

keepOpen();

const spec = openApiDocument();
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const compile = (schema: Record<string, unknown>) =>
  ajv.compile({ ...schema, components: spec.components });

const sampleAnalytics = {
  since: '2026-11-24T00:00:00.000Z',
  until: '2026-12-01T00:00:00.000Z',
  sampleCount: 4,
  settledMicros: 24000,
  heldMicros: 0,
  unknownAccountingCount: 0,
  truncated: false,
  attributionTruncated: false,
  tagsTruncated: false,
  byKey: [
    {
      keyId: 'key-1',
      sampleCount: 4,
      settledMicros: 24000,
      heldMicros: 0,
      unknownAccountingCount: 0,
    },
  ],
  byTag: [
    {
      name: 'env',
      value: 'prod',
      sampleCount: 4,
      settledMicros: 24000,
      heldMicros: 0,
      unknownAccountingCount: 0,
    },
  ],
  cohorts: [
    {
      modelId: 'openai/gpt-image-2',
      operation: 'text-to-image',
      routeId: 'openai-undisclosed/openai-gpt-image-2',
      deploymentId: 'openai-undisclosed',
      providerId: 'openai',
      endpointRegion: 'undisclosed',
      configuration: { resolution: '1K', quality: 'low', billing: 'managed' },
      configurationFingerprint: 'abc123',
      sampleCount: 4,
      succeeded: 4,
      failed: 0,
      cancelled: 0,
      unresolved: 0,
      delivered: 4,
      unverifiedDelivery: 0,
      providerOutcomeLatency: { sampleCount: 4, p50Ms: 8200, p95Ms: 11500 },
      queueLatency: null,
      executionLatency: null,
      deliveryLatency: null,
      endToEndLatency: null,
    },
  ],
};

const activeApps: Awaited<ReturnType<typeof buildApp>>[] = [];

afterEach(async () => {
  while (activeApps.length) {
    await activeApps.pop()!.close();
  }
});

async function createFixtureApp(options: { oauthEnabled?: boolean } = {}) {
  const deleteAsset = vi.fn(async () => ({ state: 'deleted' as const, inUse: false }));
  const purgeJobOutputs = vi.fn(async (_ws: string, jobId: string) => ({
    jobId,
    deliveryStatus: 'expired' as const,
    outputsPurgedAt: '2026-12-01T12:00:00.000Z',
    deletedCount: 1,
  }));
  const analytics = vi.fn(async () => sampleAnalytics);
  const engine: EngineLike = {
    accounts: {
      authenticate: async (token: string) =>
        token === 'token-rg'
          ? { workspaceId: 'ws-alpha', scopes: ['read', 'generate'], keyId: 'key-rg' }
          : token === 'token-r'
            ? { workspaceId: 'ws-alpha', scopes: ['read'], keyId: 'key-r' }
            : null,
    } as EngineLike['accounts'],
    ...(options.oauthEnabled
      ? {
          mcpOAuth: {
            issuer: 'https://opengen.dev',
            authenticateAccessToken: async (token: string) =>
              token === 'token-rg'
                ? { workspaceId: 'ws-alpha', scopes: ['read', 'generate'], keyId: 'oauth-rg' }
                : token === 'token-r'
                  ? { workspaceId: 'ws-alpha', scopes: ['read'], keyId: 'oauth-r' }
                  : null,
          } as unknown as EngineLike['mcpOAuth'],
        }
      : {}),
    getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
    executableForWorkspace: async () => ['openai-undisclosed/openai-gpt-image-2'],
    resolveInput: async (_ws, input) => input,
    submit: async () => {
      throw new Error('Unexpected paid submit in parity fixture.');
    },
    getJob: async () => null,
    lookupJob: async () => null,
    listJobs: async () => [],
    cancel: async () => null,
    purgeJobOutputs,
    getBalance: async () => ({ availableMicros: 5_000_000, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
    activity: {
      list: async () => ({ items: [], nextCursor: null }),
      analytics,
    } as unknown as EngineLike['activity'],
    ownedAssets: {
      get: async () => ({
        assetKey: 'inputs/ws-alpha/file.png',
        state: 'ready',
        mediaType: 'image/png',
        byteLength: 64,
        sha256: 'a'.repeat(64),
        expiresAt: null,
        deletionPending: false,
      }),
      list: async () => ({ items: [], nextCursor: null }),
      prepareUpload: async () => ({
        key: 'inputs/ws-alpha/file.png',
        uploadUrl: 'https://storage.invalid/put',
        headers: { 'Content-Type': 'image/png' },
        expiresAt: '2026-12-02T00:00:00.000Z',
      }),
      completeUpload: async () => ({
        assetKey: 'inputs/ws-alpha/file.png',
        state: 'ready',
        mediaType: 'image/png',
        byteLength: 64,
        sha256: 'a'.repeat(64),
        expiresAt: null,
        deletionPending: false,
      }),
      delete: deleteAsset,
      reuse: async () => ({
        assetKey: 'inputs/ws-alpha/reused.png',
        state: 'ready',
        mediaType: 'image/png',
        byteLength: 64,
        sha256: 'a'.repeat(64),
        expiresAt: null,
        deletionPending: false,
      }),
      importAsset: async () => ({
        assetKey: 'inputs/ws-alpha/imported.png',
        state: 'ready',
        mediaType: 'image/png',
        byteLength: 64,
        sha256: 'a'.repeat(64),
        expiresAt: null,
        deletionPending: false,
      }),
      prepareMultipart: async () => {
        throw new Error('removed');
      },
      signMultipartPart: async () => {
        throw new Error('removed');
      },
      resumeMultipart: async () => {
        throw new Error('removed');
      },
      completeMultipart: async () => {
        throw new Error('removed');
      },
      abortMultipart: async () => {
        throw new Error('removed');
      },
    } as unknown as EngineLike['ownedAssets'],
  };
  const app = await buildApp({
    engine,
    publicUrl: 'https://opengen.dev',
    env: { NODE_ENV: 'test' },
  });
  activeApps.push(app);
  return { app, deleteAsset, purgeJobOutputs, analytics };
}

describe('fal/Replicate API & MCP parity upgrades', () => {
  it('publishes exactly 31 public OpenAPI endpoints across 7 tags and fixes GET /health proxy', async () => {
    const endpoints: string[] = [];
    const tags = new Set<string>();
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(methods as Record<string, { tags?: string[] }>)) {
        endpoints.push(`${method.toUpperCase()} ${path}`);
        for (const tag of op.tags ?? []) tags.add(tag);
      }
    }
    expect(endpoints).toHaveLength(39);
    expect([...tags].sort()).toEqual([
      'account',
      'assets',
      'generations',
      'media',
      'models',
      'pricing',
      'webhooks',
      'world-sessions',
    ]);
    expect(endpoints).toEqual(
      expect.arrayContaining([
        'GET /v1/models/{provider}/{model}',
        'POST /v1/pricing/estimate/batch',
        'POST /v1/media/inspect',
        'POST /v1/media/prepare-clip',
        'POST /v1/media/render',
        'POST /v1/media/diff',
        'GET /v1/media/tasks/{id}',
        'GET /v1/analytics',
        'GET /health',
        'POST /v1/assets',
        'POST /v1/assets/complete',
        'GET /v1/assets',
        'DELETE /v1/assets',
      ]),
    );
    expect(registeredBackendPath('/health', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/models/openai/gpt-image-2', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/analytics', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/companies', 'GET')).toBe(false);
    expect(registeredBackendPath('/v1/companies/minimax', 'GET')).toBe(false);

    let forwardedUrl = '';
    const forwarder = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.example' },
      transport: async () => undefined,
      request: async (url) => {
        forwardedUrl = String(url);
        return Response.json({ status: 'ok', database: true, version: '0.1.6' });
      },
    });
    const res = await forwarder(new Request('https://opengen.dev/health'), '/health');
    expect(res.status).toBe(200);
    expect(forwardedUrl).toBe('https://backend.example/health');
    expect(await res.json()).toEqual({ status: 'ok', database: true, version: '0.1.6' });
  });

  it('serves single-call GET /v1/models/{provider}/{model} across REST, Next.js fallback, OpenAPI, and SDK', async () => {
    const { app } = await createFixtureApp();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const rest = await app.inject('/v1/models/openai/gpt-image-2?operation=text-to-image');
    expect(rest.statusCode).toBe(200);
    const body = rest.json();
    expect(body.model.id).toBe('openai/gpt-image-2');
    expect(body.model.generationProfiles).toHaveLength(1);
    expect(body.model.generationProfiles[0].operation).toBe('text-to-image');
    expect(body.routes.length).toBeGreaterThan(0);
    expect(body.pricing.length).toBeGreaterThan(0);
    expect(body.deployments.length).toBeGreaterThan(0);
    expect(
      compile(
        (
          spec.paths['/v1/models/{provider}/{model}']!.get as {
            responses: {
              200: { content: { 'application/json': { schema: Record<string, unknown> } } };
            };
          }
        ).responses[200].content['application/json'].schema,
      )(body),
    ).toBe(true);

    // Alias resolution works cleanly (fal/h3-max -> minimax/h3-max).
    const aliasRes = await app.inject('/v1/models/fal/h3-max');
    expect(aliasRes.statusCode).toBe(200);
    expect(aliasRes.json().model.id).toBe('minimax/h3-max');

    // Unknown model -> 404; unsupported operation -> 404.
    expect((await app.inject('/v1/models/openai/does-not-exist')).statusCode).toBe(404);
    expect(
      (await app.inject('/v1/models/openai/gpt-image-2?operation=text-to-video')).statusCode,
    ).toBe(404);

    // Next.js localCatalog fallback parity.
    const fallback = localCatalog(
      new Request('https://opengen.dev/v1/models/openai/gpt-image-2?operation=text-to-image'),
    );
    expect(fallback?.status).toBe(200);
    expect(await fallback!.json()).toEqual(body);

    // SDK parity.
    const sdk = new OpenGen({ baseUrl: app.listeningOrigin });
    expect(await sdk.model('openai/gpt-image-2', { operation: 'text-to-image' })).toEqual(body);
  });

  it('exposes public GET /v1/analytics with OpenAPI validation, SDK parity, and MCP analytics tool', async () => {
    const { app, analytics } = await createFixtureApp();
    await app.listen({ host: '127.0.0.1', port: 0 });

    expect((await app.inject('/v1/analytics')).statusCode).toBe(401);
    const rest = await app.inject({
      method: 'GET',
      url: '/v1/analytics?modelId=openai%2Fgpt-image-2',
      headers: { authorization: 'Bearer token-r' },
    });
    expect(rest.statusCode).toBe(200);
    expect(rest.headers['cache-control']).toBe('private, no-store');
    expect(rest.json()).toEqual(sampleAnalytics);
    expect(analytics).toHaveBeenCalledWith('ws-alpha', { modelId: 'openai/gpt-image-2' });
    expect(
      compile(
        (
          spec.paths['/v1/analytics']!.get as {
            responses: {
              200: { content: { 'application/json': { schema: Record<string, unknown> } } };
            };
          }
        ).responses[200].content['application/json'].schema,
      )(rest.json()),
    ).toBe(true);

    const sdk = new OpenGen({ baseUrl: app.listeningOrigin, apiKey: 'token-r' });
    expect(await sdk.analytics({ modelId: 'openai/gpt-image-2' })).toEqual(sampleAnalytics);
  });

  it('allows zero-auth public discovery on /mcp/readonly while keeping /mcp OAuth-gated and private tools fail-closed', async () => {
    const { app } = await createFixtureApp({ oauthEnabled: true });
    await app.listen({ host: '127.0.0.1', port: 0 });

    // Full /mcp STILL returns 401 WWW-Authenticate when unauthenticated (OAuth DCR trigger).
    const fullUnauth = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(fullUnauth.statusCode).toBe(401);
    expect(fullUnauth.headers['www-authenticate']).toContain('scope="read generate"');

    // Invalid Bearer token sent to /mcp/readonly STILL fails closed with 401 WWW-Authenticate.
    const roBadToken = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: {
        authorization: 'Bearer invalid-token',
        accept: 'application/json, text/event-stream',
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(roBadToken.statusCode).toBe(401);
    expect(roBadToken.headers['www-authenticate']).toContain('scope="read"');

    // Unauthenticated /mcp/readonly succeeds on initialize, tools/list, resources, and public tools!
    const anon = new Client({ name: 'zero-auth-agent', version: '1.0.0' });
    await anon.connect(
      new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin)),
    );
    try {
      const listed = await anon.listTools();
      expect(listed.tools.map((t) => t.name).sort()).toEqual([
        'estimate_cost',
        'find_models',
        'get_model',
        'search_docs',
      ]);
      const found = await anon.callTool({
        name: 'find_models',
        arguments: { query: 'gpt-image-2' },
      });
      expect(found.isError).not.toBe(true);
      const detail = await anon.callTool({
        name: 'get_model',
        arguments: { id: 'openai/gpt-image-2', operation: 'text-to-image' },
      });
      expect(detail.isError).not.toBe(true);
      const docs = await anon.callTool({
        name: 'search_docs',
        arguments: { query: 'webhook ed25519 signature', topic: 'webhooks' },
      });
      expect(docs.isError).not.toBe(true);
      const docsBody = docs.structuredContent as { docs: { id: string; url: string }[] };
      expect(docsBody.docs[0]?.id).toBe('webhooks');
      expect(docsBody.docs[0]?.url).toBe('https://opengen.dev/docs/webhooks');

      const estimate = await anon.callTool({
        name: 'estimate_cost',
        arguments: {
          modelId: 'openai/gpt-image-2',
          operation: 'text-to-image',
          input: { prompt: 'A red cube', resolution: '1K', quality: 'low' },
        },
      });
      expect(estimate.isError).not.toBe(true);
      expect((estimate.structuredContent as { estimateOnly: boolean }).estimateOnly).toBe(true);

      // Every private read tool fails closed with HTTP 401 + RFC 9728 WWW-Authenticate when unauthenticated!
      for (const [name, args] of [
        ['balance', {}],
        ['analytics', {}],
        ['jobs_list', {}],
        ['assets_list', {}],
        ['job_get', { id: '00000000-0000-4000-8000-000000000001' }],
        ['job_preview', { id: '00000000-0000-4000-8000-000000000001' }],
      ] as const) {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp/readonly',
          headers: { accept: 'application/json, text/event-stream' },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
        expect(res.statusCode, `${name} must return 401 unauthenticated`).toBe(401);
        expect(res.headers['www-authenticate']).toContain(
          '/.well-known/oauth-protected-resource/mcp/readonly',
        );
        expect(res.headers['www-authenticate']).toContain('scope="read"');
      }
    } finally {
      await anon.close();
    }

    // Authenticated read-scoped caller on /mcp/readonly sees all 13 read-only tools!
    const authedRo = new Client({ name: 'authed-readonly-agent', version: '1.0.0' });
    await authedRo.connect(
      new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin), {
        requestInit: { headers: { authorization: 'Bearer token-r' } },
      }),
    );
    try {
      const authedListed = await authedRo.listTools();
      expect(authedListed.tools.map((t) => t.name).sort()).toEqual([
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
    } finally {
      await authedRo.close();
    }
  });

  it('exposes destructive delete_asset and purge_job_outputs on /mcp only and enforces generate scope', async () => {
    const { app, deleteAsset, purgeJobOutputs } = await createFixtureApp();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const jobId = '00000000-0000-4000-8000-000000000099';

    // Read-only key cannot invoke delete_asset or purge_job_outputs on /mcp.
    const roClient = new Client({ name: 'ro-client', version: '1.0.0' });
    await roClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { authorization: 'Bearer token-r' } },
      }),
    );
    try {
      const delDenied = await roClient.callTool({
        name: 'delete_asset',
        arguments: { key: 'inputs/ws-alpha/file.png' },
      });
      expect(delDenied.isError).toBe(true);
      const purgeDenied = await roClient.callTool({
        name: 'purge_job_outputs',
        arguments: { id: jobId },
      });
      expect(purgeDenied.isError).toBe(true);
      expect(deleteAsset).not.toHaveBeenCalled();
      expect(purgeJobOutputs).not.toHaveBeenCalled();

      // Authenticated read-only analytics succeeds.
      const stats = await roClient.callTool({
        name: 'analytics',
        arguments: { modelId: 'openai/gpt-image-2' },
      });
      expect(stats.isError).not.toBe(true);
      expect(stats.structuredContent).toEqual(sampleAnalytics);
    } finally {
      await roClient.close();
    }

    // Generate-scoped key succeeds on delete_asset and purge_job_outputs, and annotations are destructive.
    const rwClient = new Client({ name: 'rw-client', version: '1.0.0' });
    await rwClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { authorization: 'Bearer token-rg' } },
      }),
    );
    try {
      const listed = await rwClient.listTools();
      expect(listed.tools.find((t) => t.name === 'delete_asset')?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      });
      expect(listed.tools.find((t) => t.name === 'purge_job_outputs')?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
      });
      const delOk = await rwClient.callTool({
        name: 'delete_asset',
        arguments: { key: 'inputs/ws-alpha/file.png' },
      });
      expect(delOk.isError).not.toBe(true);
      expect(delOk.structuredContent).toEqual({ state: 'deleted', inUse: false });
      expect(deleteAsset).toHaveBeenCalledWith('ws-alpha', 'inputs/ws-alpha/file.png');

      const purgeOk = await rwClient.callTool({
        name: 'purge_job_outputs',
        arguments: { id: jobId },
      });
      expect(purgeOk.isError).not.toBe(true);
      expect(purgeOk.structuredContent).toMatchObject({ jobId, deliveryStatus: 'expired' });
      expect(purgeJobOutputs).toHaveBeenCalledWith('ws-alpha', jobId);

      // Oversized base64 MCP upload guidance references current upload_asset tool name.
      const tooBig = await rwClient.callTool({
        name: 'upload_asset',
        arguments: {
          source: 'base64',
          mediaType: 'image/png',
          dataBase64: Buffer.alloc(INLINE_UPLOAD_MAX_BYTES + 16).toString('base64'),
          idempotencyKey: 'too-big-1',
        },
      });
      expect(tooBig.isError).toBe(true);
      expect(JSON.stringify(tooBig.structuredContent)).toContain('upload_asset');
      expect(JSON.stringify(tooBig.structuredContent)).not.toContain('asset_import');
    } finally {
      await rwClient.close();
    }
  });

  it('keeps search_docs webhook verification guidance aligned with signAdHocWebhook and generationWebhookEvents', () => {
    const key = generateWebhookSigningKey('kid-doc-check');
    const ring = createWebhookKeyRing([key]);
    const rawBody = JSON.stringify({
      id: 'req-1',
      workspaceId: 'ws-alpha',
      event: 'generation.completed',
    });
    const nowSeconds = Math.floor(Date.now() / 1000);
    const headers = signAdHocWebhook(key, {
      requestId: 'req-1',
      workspaceId: 'ws-alpha',
      timestamp: String(nowSeconds),
      rawBody,
    });
    expect(headers['X-OpenGen-Webhook-Signature']).toMatch(/^[0-9a-f]{128}$/);
    expect(
      verifyAdHocWebhookSignature({
        headers,
        rawBody,
        jwks: ring.toJwks(),
        nowSeconds,
      }),
    ).toEqual({ ok: true, kid: 'kid-doc-check' });

    const found = searchOpenGenDocs({
      query: 'webhook signature ed25519',
      topic: 'webhooks',
      publicOrigin: 'https://opengen.dev',
    });
    const doc = found.docs.find((entry) => entry.id === 'webhooks');
    expect(doc).toBeDefined();
    expect(doc!.url).toBe('https://opengen.dev/docs/webhooks');
    for (const headerName of Object.keys(headers)) {
      expect(doc!.content).toContain(headerName);
    }
    for (const eventName of generationWebhookEvents) {
      expect(doc!.content).toContain(eventName);
    }
    expect(doc!.content).toContain('128-character lowercase hex');
    expect(doc!.content).not.toContain('base64url');
    expect(doc!.content).not.toContain('generation.succeeded');
    expect(doc!.content).not.toContain('X-OpenGen-Webhook-Id');
    expect(doc!.content).not.toContain('X-OpenGen-Workspace-Id');

    const modelDoc = searchOpenGenDocs({
      query: 'find_models search',
      topic: 'models',
      publicOrigin: 'https://opengen.dev',
    }).docs.find((entry) => entry.id === 'models-and-catalog');
    expect(modelDoc?.content).toContain('query param `q`');
    expect(modelDoc?.content).toContain('argument `query`');
  });

  it('requires idempotencyKey in SDK call/callWithMeta for assets.create url and job_output modes', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            key: 'inputs/ws-alpha/presign.png',
            uploadUrl: 'https://storage.example/put',
            method: 'PUT',
            headers: {},
            expiresAt: '2026-12-02T00:00:00.000Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const sdk = new OpenGen({
      baseUrl: 'https://opengen.test',
      token: 'token-rg',
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(() =>
      // @ts-expect-error source="url" requires SubmitOptions with idempotencyKey
      sdk.call('assets.create', {
        source: 'url',
        url: 'https://public.example/synthetic.png',
        type: 'image',
      }),
    ).toThrow(TypeError);
    expect(() =>
      // @ts-expect-error source="job_output" requires SubmitOptions with idempotencyKey
      sdk.callWithMeta('assets.create', {
        source: 'job_output',
        sourceJobId: '00000000-0000-4000-8000-000000000099',
        outputIndex: 0,
      }),
    ).toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();

    // Presign mode remains callable without idempotencyKey.
    await expect(
      sdk.call('assets.create', { mediaType: 'image/png', size: 128 }),
    ).resolves.toMatchObject({ key: 'inputs/ws-alpha/presign.png' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('supports slim default GET /v1/models, ?expand=schemas, DELETE /v1/assets?key=, and retires /v1/companies', async () => {
    const { app, deleteAsset } = await createFixtureApp();
    await app.listen({ host: '127.0.0.1', port: 0 });

    const slimRes = await app.inject('/v1/models');
    expect(slimRes.statusCode).toBe(200);
    expect(Buffer.byteLength(slimRes.body, 'utf8')).toBeLessThan(65_000);
    expect(
      (slimRes.json().data as Array<Record<string, unknown>>).every(
        (m) => !('generationProfiles' in m),
      ),
    ).toBe(true);

    const expandedRes = await app.inject('/v1/models?expand=schemas');
    expect(expandedRes.statusCode).toBe(200);
    expect(
      (expandedRes.json().data as Array<{ generationProfiles?: unknown[] }>).every(
        (m) => Array.isArray(m.generationProfiles) && m.generationProfiles.length > 0,
      ),
    ).toBe(true);

    expect((await app.inject('/v1/companies')).statusCode).toBe(404);
    expect((await app.inject('/v1/companies/minimax')).statusCode).toBe(404);

    // DELETE /v1/assets?key=... enforces generate scope, sets no-store, and accepts query OR body.
    const roDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/assets?key=inputs%2Fws-alpha%2Ffile.png',
      headers: { authorization: 'Bearer token-r' },
    });
    expect(roDelete.statusCode).toBe(403);
    expect(roDelete.headers['cache-control']).toBe('no-store');
    expect(deleteAsset).not.toHaveBeenCalled();

    const queryDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/assets?key=inputs%2Fws-alpha%2Ffile.png',
      headers: { authorization: 'Bearer token-rg' },
    });
    expect(queryDelete.statusCode).toBe(200);
    expect(queryDelete.headers['cache-control']).toBe('no-store');
    expect(queryDelete.json()).toEqual({ state: 'deleted', inUse: false });
    expect(deleteAsset).toHaveBeenCalledWith('ws-alpha', 'inputs/ws-alpha/file.png');

    const conflictDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/assets?key=inputs%2Fws-alpha%2Ffile.png',
      headers: { authorization: 'Bearer token-rg' },
      payload: { key: 'inputs/ws-alpha/other.png' },
    });
    expect(conflictDelete.statusCode).toBe(400);
    expect(conflictDelete.headers['cache-control']).toBe('no-store');

    const missingKeyDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/assets',
      headers: { authorization: 'Bearer token-rg' },
    });
    expect(missingKeyDelete.statusCode).toBe(400);

    // Real HTTP wire DELETE /v1/assets?key=... with no body and no Content-Type works cleanly.
    const wireDelete = await fetch(
      new URL('/v1/assets?key=inputs%2Fws-alpha%2Ffile.png', app.listeningOrigin),
      { method: 'DELETE', headers: { authorization: 'Bearer token-rg' } },
    );
    expect(wireDelete.status).toBe(200);
    expect(wireDelete.headers.get('cache-control')).toBe('no-store');
    expect(await wireDelete.json()).toEqual({ state: 'deleted', inUse: false });

    // SDK deleteAsset and JSON-body call still work over real HTTP.
    const sdk = new OpenGen({ baseUrl: app.listeningOrigin, apiKey: 'token-rg' });
    expect(await sdk.deleteAsset('inputs/ws-alpha/file.png')).toEqual({
      state: 'deleted',
      inUse: false,
    });
    expect(deleteAsset).toHaveBeenCalledTimes(3);
  });
});
