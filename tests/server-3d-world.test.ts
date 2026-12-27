import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  WorldSessionCreateRequest,
  WorldSessionEndResponse,
  WorldSessionHeartbeatResponse,
  WorldSessionListPage,
  WorldSessionListQuery,
  WorldSessionSignalRequest,
  WorldSessionSignalResponse,
  WorldSessionView,
} from '@media-router/contracts';
import {
  WebSocketHandshakeError,
  type AccountStore,
  type OwnedAssetService,
} from '@media-router/engine';
import {
  buildModelConnectGuide,
  renderDocsLlmsIndex,
  renderModelConnectMarkdown,
} from '@media-router/docs';
import { OpenGen, SubmissionUncertainError } from '@media-router/sdk';
import { runCommand, serializeCommandError } from '../apps/cli/src/index.js';
import { buildApp, type EngineLike } from '../apps/server/src/app.js';
import { jobResultHtml } from '../apps/server/src/mcp-job-preview.js';
import { openApiDocument } from '../apps/server/src/openapi.js';
import { openPreviewCard } from './helpers/preview-card.js';
import {
  DEFAULT_WORLD_REAPER_INTERVAL_MS,
  readWorldReaperIntervalMs,
  runWorkerLoop,
  workServerOnce,
} from '../apps/server/src/worker-turn.js';
import {
  classifyGoogleUpstreamFrame,
  evaluateManagedGenieClientEvent,
  parseRelayUpgradeRequest,
} from '../apps/server/src/world-session-relay.js';

const PUBLIC_ORIGIN = 'https://opengen.example';
const SESSION_ID = '550e8400-e29b-41d4-a716-446655440001';
const JOB_ID = 'acb44a4c-3cc8-4c24-a44c-8c78829d585d';

function makeWorldSessionFixture(overrides: Partial<WorldSessionView> = {}): WorldSessionView {
  const now = '2026-12-16T20:00:00.000Z';
  return {
    id: SESSION_ID,
    workspaceId: 'ws_test',
    modelId: 'google/genie-4',
    operation: 'world-session',
    routeId: 'google-undisclosed/google-genie-4',
    deploymentId: 'google-undisclosed',
    status: 'creating',
    protocol: 'google-interactions-webrtc',
    maxDurationSeconds: 60,
    minBillableSeconds: 1,
    heartbeatTimeoutSeconds: 30,
    creatingExpiresAt: '2026-12-16T20:05:00.000Z',
    activatedAt: null,
    deadlineAt: null,
    lastHeartbeatAt: null,
    endedAt: null,
    closedAt: null,
    settledAt: null,
    endReason: null,
    reservedMicros: 6_260_000,
    settledMicros: null,
    input: { prompt: 'Misty alpine valley with a wooden footbridge', maxDurationSeconds: 60 },
    error: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMockWorldEngine() {
  const sessions = new Map<string, WorldSessionView>();
  const byIdempotencyKey = new Map<string, string>();
  const submit = vi.fn(async () => {
    throw new Error('submit should not be called for world-session');
  });
  const ownedAssetList = vi.fn(async () => ({ items: [], nextCursor: null }));
  const ownedAssetImport = vi.fn(
    async (_workspaceId: string, _url: string, _type: string, _key: string) => ({
      assetKey: 'inputs/ws_test/00000000-0000-4000-8000-000000000009.glb',
      state: 'ready' as const,
      mediaType: 'model/gltf-binary',
      byteLength: 1024,
      sha256: 'a'.repeat(64),
      expiresAt: '2026-12-17T20:00:00.000Z',
      deletionPending: false,
    }),
  );
  const ownedAssetPrepare = vi.fn(async (_workspaceId: string, mediaType: string) => ({
    key:
      mediaType === 'model/gltf-binary'
        ? 'inputs/ws_test/00000000-0000-4000-8000-000000000010.glb'
        : 'inputs/ws_test/00000000-0000-4000-8000-000000000010.png',
    uploadUrl: 'https://storage.example/upload-slot',
    headers: { 'Content-Type': mediaType },
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  }));
  const ownedAssetComplete = vi.fn(async (_workspaceId: string, key: string) => ({
    assetKey: key,
    state: 'ready' as const,
    mediaType: key.endsWith('.glb') ? 'model/gltf-binary' : 'image/png',
    byteLength: 256,
    sha256: 'b'.repeat(64),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    deletionPending: false,
  }));

  const accounts = {
    authenticate: async (token: string) => {
      if (token === 'rw-token') return { workspaceId: 'ws_test', scopes: ['read', 'generate'] };
      if (token === 'ro-token') return { workspaceId: 'ws_test', scopes: ['read'] };
      if (token === 'gen-only-token') return { workspaceId: 'ws_test', scopes: ['generate'] };
      if (token === 'other-ws-token')
        return { workspaceId: 'ws_other', scopes: ['read', 'generate'] };
      return null;
    },
  } as unknown as AccountStore;

  const createWorldSession = vi.fn(
    async (args: {
      workspaceId: string;
      idempotencyKey: string;
      input: WorldSessionCreateRequest;
    }): Promise<WorldSessionView> => {
      const compositeKey = `${args.workspaceId}:${args.idempotencyKey}`;
      const existingId = byIdempotencyKey.get(compositeKey);
      if (existingId) {
        return sessions.get(existingId)!;
      }
      const protocol =
        args.input.modelId === 'google/genie-4'
          ? 'google-interactions-webrtc'
          : 'fal-wma-webrtc-proxy';
      const session = makeWorldSessionFixture({
        workspaceId: args.workspaceId,
        modelId: args.input.modelId,
        protocol,
        maxDurationSeconds: args.input.input.maxDurationSeconds ?? 60,
        heartbeatTimeoutSeconds: args.input.heartbeatTimeoutSeconds ?? 30,
        playgroundUrl: `/playground?worldSession=${SESSION_ID}`,
        input: args.input.input,
      });
      sessions.set(session.id, session);
      byIdempotencyKey.set(compositeKey, session.id);
      return session;
    },
  );

  const signalWorldSession = vi.fn(
    async (
      workspaceId: string,
      id: string,
      signal: WorldSessionSignalRequest,
    ): Promise<WorldSessionSignalResponse> => {
      const session = sessions.get(id);
      if (!session || session.workspaceId !== workspaceId) {
        throw Object.assign(new Error('World session not found.'), {
          statusCode: 404,
          code: 'not_found',
        });
      }
      const activatedAt = '2026-12-16T20:00:05.000Z';
      const deadlineAt = '2026-12-16T20:01:05.000Z';
      if (signal.action === 'ice') {
        return {
          protocol: 'fal-wma-webrtc-proxy',
          action: 'ice',
          iceServers: [{ urls: 'stun:stun.example.invalid:3478' }],
        };
      }
      if (signal.action === 'offer') {
        sessions.set(id, {
          ...session,
          status: 'active',
          activatedAt,
          deadlineAt,
          lastHeartbeatAt: activatedAt,
        });
        return {
          protocol: 'fal-wma-webrtc-proxy',
          action: 'offer',
          answerSdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n',
          iceServers: [{ urls: 'stun:stun.example.invalid:3478' }],
          activatedAt,
          deadlineAt,
          heartbeatIntervalSeconds: 5,
        };
      }
      sessions.set(id, {
        ...session,
        status: 'active',
        activatedAt,
        deadlineAt,
        lastHeartbeatAt: activatedAt,
      });
      return {
        protocol: 'google-interactions-webrtc',
        action: signal.action,
        relayMode: 'byok-direct',
        interactionId: 'interactions/mock-genie-1',
        ephemeralToken: 'ephemeral-mock-token',
        tokenExpiresAt: '2026-12-16T20:01:20.000Z',
        activatedAt,
        deadlineAt,
        heartbeatIntervalSeconds: 10,
        worldSetupPayload: {
          worldPrompt: session.input.prompt,
        },
      };
    },
  );

  const heartbeatWorldSession = vi.fn(
    async (workspaceId: string, id: string): Promise<WorldSessionHeartbeatResponse> => {
      const session = sessions.get(id);
      if (!session || session.workspaceId !== workspaceId) {
        throw Object.assign(new Error('World session not found.'), {
          statusCode: 404,
          code: 'not_found',
        });
      }
      return {
        id,
        status: session.status,
        serverNow: '2026-12-16T20:00:25.000Z',
        deadlineAt: session.deadlineAt,
        remainingSeconds: 40,
        heartbeatIntervalSeconds: 10,
        alive: session.status === 'active',
      };
    },
  );

  const endWorldSession = vi.fn(
    async (workspaceId: string, id: string): Promise<WorldSessionEndResponse> => {
      const session = sessions.get(id);
      if (!session || session.workspaceId !== workspaceId) {
        throw Object.assign(new Error('World session not found.'), {
          statusCode: 404,
          code: 'not_found',
        });
      }
      const nextStatus = session.status === 'active' ? 'closing' : 'settled';
      const settledMicros = nextStatus === 'settled' ? 0 : null;
      const endedAt = '2026-12-16T20:00:30.000Z';
      sessions.set(id, {
        ...session,
        status: nextStatus,
        endReason: 'client_ended',
        endedAt,
        settledMicros,
      });
      return {
        id,
        status: nextStatus,
        endReason: 'client_ended',
        endedAt,
        settledMicros,
        reservedMicros: session.reservedMicros,
      };
    },
  );

  const getWorldSession = vi.fn(async (workspaceId: string, id: string) => {
    const session = sessions.get(id);
    return session && session.workspaceId === workspaceId ? session : null;
  });

  const lookupWorldSession = vi.fn(async (workspaceId: string, idempotencyKey: string) => {
    const id = byIdempotencyKey.get(`${workspaceId}:${idempotencyKey}`);
    return id ? (sessions.get(id) ?? null) : null;
  });

  const listWorldSessions = vi.fn(
    async (
      workspaceId: string,
      query: WorldSessionListQuery = {},
    ): Promise<WorldSessionListPage> => {
      const items = [...sessions.values()].filter(
        (s) =>
          s.workspaceId === workspaceId &&
          (!query.status || s.status === query.status) &&
          (!query.modelId || s.modelId === query.modelId),
      );
      return {
        items: query.limit ? items.slice(0, query.limit) : items,
        nextCursor: items.length > 0 ? 'cursor-next-1' : null,
      };
    },
  );

  const glbJob = {
    id: JOB_ID,
    workspaceId: 'ws_test',
    status: 'succeeded',
    deliveryStatus: 'available',
    routeId: 'fal-undisclosed/tripo-h3.5',
    input: {
      modelId: 'tripo/tripo-h3.5',
      operation: 'text-to-3d',
      input: { prompt: 'A brushed brass lantern' },
    },
    outputs: [
      {
        url: `https://storage.example/bucket/outputs/${JOB_ID}/mesh.glb?X-Amz-Signature=sig`,
        mediaType: 'model/gltf-binary',
        byteLength: 2_621_440,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    ],
  };

  const engine: EngineLike = {
    accounts,
    ownedAssets: {
      list: ownedAssetList,
      importAsset: ownedAssetImport,
      prepareUpload: ownedAssetPrepare,
      completeUpload: ownedAssetComplete,
      delete: vi.fn(async () => ({ state: 'deleted', inUse: false })),
      get: vi.fn(),
      reuse: vi.fn(),
      prepareMultipart: vi.fn(),
      signMultipartPart: vi.fn(),
      resumeMultipart: vi.fn(),
      completeMultipart: vi.fn(),
      abortMultipart: vi.fn(),
    } as unknown as OwnedAssetService,
    getExecutableRouteIds: () => [],
    submit,
    getJob: async (workspaceId, id) =>
      workspaceId === 'ws_test' && id.toLowerCase() === JOB_ID ? (glbJob as never) : null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('unused');
    },
    getBalance: async () => ({
      availableMicros: 20_000_000,
      reservedMicros: 0,
      currency: 'USD',
    }),
    routeMetrics: async () => [],
    createWorldSession,
    signalWorldSession,
    heartbeatWorldSession,
    endWorldSession,
    getWorldSession,
    lookupWorldSession,
    listWorldSessions,
    workWorldSessionsOnce: vi.fn(async () => false),
  };

  return {
    engine,
    submit,
    ownedAssetList,
    ownedAssetImport,
    ownedAssetPrepare,
    ownedAssetComplete,
    createWorldSession,
    signalWorldSession,
    heartbeatWorldSession,
    endWorldSession,
    getWorldSession,
    lookupWorldSession,
    listWorldSessions,
  };
}

const activeResources: Array<{ close: () => Promise<unknown> }> = [];
afterEach(async () => {
  while (activeResources.length) {
    const resource = activeResources.pop()!;
    await resource.close();
  }
});

describe('OpenAPI 3.1 parity for 3D and World Sessions', () => {
  it('names the real number of public endpoints in the docs index and in every model page', () => {
    const spec = openApiDocument({ publicUrl: PUBLIC_ORIGIN });
    const count = Object.values(spec.paths).flatMap((methods) => Object.keys(methods)).length;
    expect(renderDocsLlmsIndex(PUBLIC_ORIGIN)).toContain(`${count} public REST endpoints`);

    const guide = buildModelConnectGuide({
      modelId: 'tripo/tripo-h3.5',
      operation: 'text-to-3d',
      origin: PUBLIC_ORIGIN,
    });
    expect(renderModelConnectMarkdown(guide, PUBLIC_ORIGIN)).toContain(
      `All ${count} public REST endpoints`,
    );
  });

  it('advertises 39 public endpoints across 8 tags with 3D/world modalities, units, operations, and valid schemas', () => {
    const spec = openApiDocument({ publicUrl: PUBLIC_ORIGIN });
    const endpoints: string[] = [];
    for (const [path, methods] of Object.entries(spec.paths)) {
      for (const method of Object.keys(methods)) {
        endpoints.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(endpoints).toHaveLength(39);
    expect(spec.tags.map((tag) => tag.name)).toEqual([
      'models',
      'pricing',
      'generations',
      'world-sessions',
      'assets',
      'media',
      'webhooks',
      'account',
    ]);

    for (const expected of [
      'POST /v1/world-sessions',
      'GET /v1/world-sessions',
      'GET /v1/world-sessions/lookup',
      'GET /v1/world-sessions/{id}',
      'POST /v1/world-sessions/{id}/signal',
      'POST /v1/world-sessions/{id}/heartbeat',
      'POST /v1/world-sessions/{id}/end',
    ]) {
      expect(endpoints).toContain(expected);
    }

    const schemas = spec.components.schemas as Record<string, Record<string, unknown>>;
    expect(
      (schemas.ModelSummary!.properties as Record<string, { enum: string[] }>).modality.enum,
    ).toEqual(['image', 'video', 'audio', '3d', 'world']);
    expect((schemas.Rate!.properties as Record<string, { enum: string[] }>).unit.enum).toEqual([
      'image',
      'output-second',
      'character-1k',
      'megapixel',
      'model',
      'session-second',
    ]);
    expect(
      (schemas.PublishedOutputRate!.properties as Record<string, { enum: string[] }>).unit.enum,
    ).toEqual(['image', 'output-second', 'character-1k', 'megapixel', 'model', 'session-second']);

    const opEnum = (schemas.GenerateInput!.properties as Record<string, { enum: string[] }>)
      .operation.enum;
    expect(opEnum).toHaveLength(24);
    expect(opEnum).toEqual(
      expect.arrayContaining([
        'text-to-3d',
        'image-to-3d',
        '3d-retexture',
        '3d-rig',
        'world-session',
      ]),
    );

    const refsProps = (
      (
        (schemas.GenerationProfile!.properties as Record<string, Record<string, unknown>>)
          .capabilities as Record<string, Record<string, unknown>>
      ).properties as Record<string, Record<string, unknown>>
    ).references as Record<string, Record<string, unknown>>;
    expect((refsProps.properties!.types as { items: { enum: string[] } }).items.enum).toContain(
      'mesh',
    );

    const assetsGetParams = (
      spec.paths['/v1/assets']!.get as {
        parameters: Array<{ name: string; schema: { enum?: string[] } }>;
      }
    ).parameters;
    const prefixParam = assetsGetParams.find((p) => p.name === 'mediaTypePrefix');
    expect(prefixParam?.schema.enum).toContain('model/gltf-binary');

    const signalOp = spec.paths['/v1/world-sessions/{id}/signal']!.post as {
      requestBody?: { content?: Record<string, unknown> };
    };
    expect(signalOp.requestBody?.content?.['application/json']).toBeDefined();

    // Validate real DTO fixtures against published OpenAPI schemas using Ajv 2020.
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    const validateSession = ajv.compile({
      $ref: '#/components/schemas/WorldSession',
      components: spec.components,
    });
    expect(
      validateSession(
        makeWorldSessionFixture({
          playgroundUrl: `${PUBLIC_ORIGIN}/playground?worldSession=${SESSION_ID}`,
        }),
      ),
    ).toBe(true);

    const validateSignalRes = ajv.compile({
      $ref: '#/components/schemas/WorldSessionSignalResponse',
      components: spec.components,
    });
    expect(
      validateSignalRes({
        protocol: 'fal-wma-webrtc-proxy',
        action: 'offer',
        answerSdp: 'v=0\r\n',
        activatedAt: '2026-12-16T20:00:05.000Z',
        deadlineAt: '2026-12-16T20:01:05.000Z',
        heartbeatIntervalSeconds: 5,
      }),
    ).toBe(true);
    expect(
      validateSignalRes({
        protocol: 'google-interactions-ws',
        action: 'activate',
        relayMode: 'server-metered',
        relayPath: `/v1/world-sessions/${SESSION_ID}/relay`,
        relayUrl: `wss://opengen.example/v1/world-sessions/${SESSION_ID}/relay`,
        relayToken: '00'.repeat(32),
        tokenExpiresAt: '2026-12-16T20:01:20.000Z',
        activatedAt: '2026-12-16T20:00:05.000Z',
        deadlineAt: '2026-12-16T20:01:05.000Z',
        heartbeatIntervalSeconds: 10,
        steeringBudget: {
          maxSteeringInputTokens: 2048,
          maxSteeringMessageBytes: 400,
          maxUserActionEvents: 1200,
        },
      }),
    ).toBe(true);
    expect(
      validateSignalRes({
        protocol: 'google-interactions-webrtc',
        action: 'activate',
        relayMode: 'byok-direct',
        interactionId: 'interactions/1',
        ephemeralToken: 'tok',
        tokenExpiresAt: '2026-12-16T20:01:20.000Z',
        activatedAt: '2026-12-16T20:00:05.000Z',
        deadlineAt: '2026-12-16T20:01:05.000Z',
        heartbeatIntervalSeconds: 10,
      }),
    ).toBe(true);
  });
});

describe('Fastify HTTP routes for /v1/world-sessions, /v1/generations guard, assets & reaper', () => {
  it('rejects operation="world-session" on POST /v1/generations with 400 operation_requires_world_session', async () => {
    const mock = createMockWorldEngine();
    const app = await buildApp({ engine: mock.engine, publicUrl: PUBLIC_ORIGIN });
    activeResources.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer rw-token',
        'idempotency-key': 'gen-world-reject-1',
      },
      payload: {
        modelId: 'google/genie-4',
        operation: 'world-session',
        input: { prompt: 'Sunlit canyon', maxDurationSeconds: 30 },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('operation_requires_world_session');
    expect(mock.submit).not.toHaveBeenCalled();
  });

  it('serves all 7 /v1/world-sessions endpoints with auth scopes, Idempotency-Key, RateLimit, and no-store', async () => {
    const mock = createMockWorldEngine();
    const app = await buildApp({ engine: mock.engine, publicUrl: PUBLIC_ORIGIN });
    activeResources.push(app);

    // Read-only key cannot create a session
    const denied = await app.inject({
      method: 'POST',
      url: '/v1/world-sessions',
      headers: { authorization: 'Bearer ro-token', 'idempotency-key': 'ws-1' },
      payload: {
        modelId: 'google/genie-4',
        input: { prompt: 'Alpine forest', maxDurationSeconds: 30 },
      },
    });
    expect(denied.statusCode).toBe(403);

    // Missing Idempotency-Key returns 400
    const missingKey = await app.inject({
      method: 'POST',
      url: '/v1/world-sessions',
      headers: { authorization: 'Bearer rw-token' },
      payload: {
        modelId: 'google/genie-4',
        input: { prompt: 'Alpine forest', maxDurationSeconds: 30 },
      },
    });
    expect(missingKey.statusCode).toBe(400);
    expect(missingKey.json().error.code).toBe('idempotency_key_required');

    // Create session (201, Location, no-store, world-session-create rate limit)
    const created = await app.inject({
      method: 'POST',
      url: '/v1/world-sessions',
      headers: { authorization: 'Bearer rw-token', 'idempotency-key': 'ws-create-1' },
      payload: {
        modelId: 'google/genie-4',
        input: { prompt: 'Alpine forest', maxDurationSeconds: 30 },
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers.location).toBe(`/v1/world-sessions/${SESSION_ID}`);
    expect(created.headers['cache-control']).toContain('no-store');
    expect(created.headers['ratelimit-policy']).toBe('"world-session-create";q=15;w=60');
    expect(created.json()).toMatchObject({
      id: SESSION_ID,
      status: 'creating',
      playgroundUrl: `${PUBLIC_ORIGIN}/playground?worldSession=${SESSION_ID}`,
    });

    // Lookup by idempotencyKey (read scope allowed)
    const lookup = await app.inject({
      method: 'GET',
      url: '/v1/world-sessions/lookup?idempotencyKey=ws-create-1',
      headers: { authorization: 'Bearer ro-token' },
    });
    expect(lookup.statusCode).toBe(200);
    expect(lookup.headers['cache-control']).toContain('no-store');
    expect(lookup.json().id).toBe(SESSION_ID);

    // Cross-workspace GET returns 404
    const foreignGet = await app.inject({
      method: 'GET',
      url: `/v1/world-sessions/${SESSION_ID}`,
      headers: { authorization: 'Bearer other-ws-token' },
    });
    expect(foreignGet.statusCode).toBe(404);

    // Malformed UUID returns 404
    const badId = await app.inject({
      method: 'GET',
      url: '/v1/world-sessions/not-a-uuid',
      headers: { authorization: 'Bearer ro-token' },
    });
    expect(badId.statusCode).toBe(404);

    // List sessions emits X-Next-Cursor and no-store
    const listed = await app.inject({
      method: 'GET',
      url: '/v1/world-sessions?status=creating&limit=10',
      headers: { authorization: 'Bearer ro-token' },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.headers['cache-control']).toContain('no-store');
    expect(listed.headers['x-next-cursor']).toBe('cursor-next-1');
    expect(listed.json().items).toHaveLength(1);

    // Signal with invalid SDP rejected 400
    const badSdp = await app.inject({
      method: 'POST',
      url: `/v1/world-sessions/${SESSION_ID}/signal`,
      headers: { authorization: 'Bearer rw-token' },
      payload: { action: 'offer', sdp: 'invalid-sdp-without-v0' },
    });
    expect(badSdp.statusCode).toBe(400);

    // Signal activate transitions to active with world-session-signal rate limit
    const signaled = await app.inject({
      method: 'POST',
      url: `/v1/world-sessions/${SESSION_ID}/signal`,
      headers: { authorization: 'Bearer rw-token' },
      payload: { action: 'activate', transport: 'webrtc' },
    });
    expect(signaled.statusCode).toBe(200);
    expect(signaled.headers['cache-control']).toContain('no-store');
    expect(signaled.headers['ratelimit-policy']).toBe('"world-session-signal";q=30;w=60');
    expect(signaled.json()).toMatchObject({
      protocol: 'google-interactions-webrtc',
      action: 'activate',
      ephemeralToken: 'ephemeral-mock-token',
    });

    // Heartbeat returns synchronized countdown
    const hb = await app.inject({
      method: 'POST',
      url: `/v1/world-sessions/${SESSION_ID}/heartbeat`,
      headers: { authorization: 'Bearer rw-token' },
    });
    expect(hb.statusCode).toBe(200);
    expect(hb.headers['cache-control']).toContain('no-store');
    expect(hb.json()).toMatchObject({ id: SESSION_ID, alive: true, remainingSeconds: 40 });

    // End active session returns 202 closing
    const ended = await app.inject({
      method: 'POST',
      url: `/v1/world-sessions/${SESSION_ID}/end`,
      headers: { authorization: 'Bearer rw-token' },
    });
    expect(ended.statusCode).toBe(202);
    expect(ended.headers['cache-control']).toContain('no-store');
    expect(ended.json()).toMatchObject({
      id: SESSION_ID,
      status: 'closing',
      endReason: 'client_ended',
    });

    // /v1/assets accepts model/gltf-binary prefix and type="mesh"
    const listGlb = await app.inject({
      method: 'GET',
      url: '/v1/assets?mediaTypePrefix=model/gltf-binary',
      headers: { authorization: 'Bearer ro-token' },
    });
    expect(listGlb.statusCode).toBe(200);
    expect(mock.ownedAssetList).toHaveBeenCalledWith('ws_test', {
      mediaTypePrefix: 'model/gltf-binary',
    });

    const importGlb = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: 'Bearer rw-token', 'idempotency-key': 'mesh-import-1' },
      payload: { source: 'url', url: 'https://assets.example/model.glb', type: 'mesh' },
    });
    expect(importGlb.statusCode).toBe(200);
    expect(mock.ownedAssetImport).toHaveBeenCalledWith(
      'ws_test',
      'https://assets.example/model.glb',
      'mesh',
      'mesh-import-1',
    );
  });

  it('runs the world-sessions reaper lane in worker-turn and respects abort signals', async () => {
    expect(readWorldReaperIntervalMs({})).toBe(DEFAULT_WORLD_REAPER_INTERVAL_MS);
    expect(readWorldReaperIntervalMs({ OPENGEN_WORLD_REAPER_INTERVAL_MS: '500' })).toBe(500);
    expect(() => readWorldReaperIntervalMs({ OPENGEN_WORLD_REAPER_INTERVAL_MS: '50' })).toThrow();

    let reaped = 0;
    const controller = new AbortController();
    const workWorldSessionsOnce = vi.fn(async () => {
      reaped += 1;
      if (reaped >= 2) {
        controller.abort();
        return false;
      }
      return true;
    });
    const engine = {
      workOnce: vi.fn(async () => false),
      workWorldSessionsOnce,
      events: { workOnce: vi.fn(async () => false), scanAlerts: vi.fn(async () => undefined) },
    };

    await workServerOnce(engine as never);
    expect(workWorldSessionsOnce).toHaveBeenCalledTimes(1);

    await runWorkerLoop(engine as never, {
      signal: controller.signal,
      concurrency: 1,
      idleDelayMs: 5_000,
      maintenanceIntervalMs: 5_000,
      worldReaperIntervalMs: 1_000,
    });
    expect(reaped).toBe(2);
  });
});

describe('MCP 25/4/13 tool registration, auth gating, world session tools & 3D preview card', () => {
  it('enforces exact 25 (/mcp), 4 (unauth /mcp/readonly), and 13 (auth /mcp/readonly) tools and exercises 3D/world tools', async () => {
    const mock = createMockWorldEngine();
    const app = await buildApp({
      engine: mock.engine,
      publicUrl: PUBLIC_ORIGIN,
      env: { NODE_ENV: 'test', S3_ENDPOINT: 'https://storage.example' },
    });
    activeResources.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    // 1. Unauthenticated /mcp/readonly -> 4 public tools, HTTP 401 on workspace world_session_get
    const unauthClient = new Client({ name: 'test-unauth', version: '1' });
    await unauthClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin)),
    );
    activeResources.push(unauthClient);
    const unauthTools = (await unauthClient.listTools()).tools.map((t) => t.name).sort();
    expect(unauthTools).toEqual(['estimate_cost', 'find_models', 'get_model', 'search_docs']);

    const unauthCall = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: { accept: 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'world_session_get', arguments: { id: SESSION_ID } },
      },
    });
    expect(unauthCall.statusCode).toBe(401);
    expect(unauthCall.headers['www-authenticate']).toContain('resource_metadata=');

    const underScopedCall = await app.inject({
      method: 'POST',
      url: '/mcp/readonly',
      headers: { accept: 'application/json', authorization: 'Bearer gen-only-token' },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'world_session_list', arguments: {} },
      },
    });
    expect(underScopedCall.statusCode).toBe(403);
    expect(underScopedCall.headers['www-authenticate']).toContain('insufficient_scope');

    // 2. Read-authenticated /mcp/readonly -> 12 tools (4 public + 8 workspace read-only)
    const roClient = new Client({ name: 'test-ro', version: '1' });
    await roClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer ro-token' } },
      }),
    );
    activeResources.push(roClient);
    const roTools = (await roClient.listTools()).tools.map((t) => t.name).sort();
    expect(roTools).toHaveLength(13);
    expect(roTools).toEqual(expect.arrayContaining(['world_session_get', 'world_session_list']));
    expect(roTools).not.toContain('world_session_create');
    expect(roTools).not.toContain('world_session_end');

    // 3. Full /mcp -> 26 tools
    const fullClient = new Client({ name: 'test-full', version: '1' });
    await fullClient.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
        requestInit: { headers: { Authorization: 'Bearer rw-token' } },
      }),
    );
    activeResources.push(fullClient);
    const fullToolDefs = (await fullClient.listTools()).tools;
    expect(fullToolDefs).toHaveLength(26);
    for (const tool of fullToolDefs) {
      const serialized = JSON.stringify(tool.inputSchema);
      expect(serialized, `${tool.name} schema`).not.toContain('propertyNames');
      expect(serialized, `${tool.name} schema`).not.toContain('anyOf');
      expect(serialized, `${tool.name} schema`).not.toContain('oneOf');
      expect(serialized, `${tool.name} schema`).not.toContain('allOf');
    }
    for (const toolName of [
      'world_session_create',
      'world_session_get',
      'world_session_list',
      'world_session_end',
    ]) {
      const def = fullToolDefs.find((t) => t.name === toolName);
      expect(def).toBeDefined();
      expect(def?.title).toBeTruthy();
      expect(def?.annotations?.title).toBe(def?.title);
      expect(typeof def?.annotations?.readOnlyHint).toBe('boolean');
      expect(typeof def?.annotations?.destructiveHint).toBe('boolean');
      expect(typeof def?.annotations?.idempotentHint).toBe('boolean');
      expect(typeof def?.annotations?.openWorldHint).toBe('boolean');
    }

    // 4. Discovery & estimate for 3D and world models
    const models3d = await unauthClient.callTool({
      name: 'find_models',
      arguments: { modality: '3d' },
    });
    expect(models3d.isError).toBeFalsy();
    expect((models3d.structuredContent as { models: unknown[] }).models.length).toBeGreaterThan(0);

    const modelsWorld = await unauthClient.callTool({
      name: 'find_models',
      arguments: { modality: 'world' },
    });
    expect(modelsWorld.isError).toBeFalsy();
    expect((modelsWorld.structuredContent as { models: unknown[] }).models.length).toBeGreaterThan(
      0,
    );

    const genieEstimate = await unauthClient.callTool({
      name: 'estimate_cost',
      arguments: {
        modelId: 'google/genie-4',
        operation: 'world-session',
        input: { prompt: 'Foggy pine forest', maxDurationSeconds: 30 },
      },
    });
    expect(genieEstimate.isError).toBeFalsy();
    expect(
      (genieEstimate.structuredContent as { lowestEstimatedCostMicros: number })
        .lowestEstimatedCostMicros,
    ).toBeGreaterThan(0);

    // 5. generate tool rejects world-session with operation_requires_world_session
    const rejectedGen = await fullClient.callTool({
      name: 'generate',
      arguments: {
        modelId: 'google/genie-4',
        operation: 'world-session',
        input: { prompt: 'Foggy pine forest', maxDurationSeconds: 30 },
        idempotencyKey: 'mcp-gen-world-reject',
      },
    });
    expect(rejectedGen.isError).toBe(true);
    expect((rejectedGen.structuredContent as { error: { code: string } }).error.code).toBe(
      'operation_requires_world_session',
    );

    // 6. world_session_create -> world_session_get (by id & key) -> world_session_list -> world_session_end
    const wsCreate = await fullClient.callTool({
      name: 'world_session_create',
      arguments: {
        modelId: 'google/genie-4',
        input: { prompt: 'Foggy pine forest', maxDurationSeconds: 30 },
        idempotencyKey: 'mcp-ws-1',
      },
    });
    expect(wsCreate.isError).toBeFalsy();
    expect(wsCreate.structuredContent).toMatchObject({
      id: SESSION_ID,
      status: 'creating',
      playgroundUrl: `${PUBLIC_ORIGIN}/playground?worldSession=${SESSION_ID}`,
    });

    const wsGetById = await roClient.callTool({
      name: 'world_session_get',
      arguments: { id: SESSION_ID },
    });
    expect(wsGetById.isError).toBeFalsy();
    expect((wsGetById.structuredContent as { id: string }).id).toBe(SESSION_ID);

    const wsGetByKey = await roClient.callTool({
      name: 'world_session_get',
      arguments: { idempotencyKey: 'mcp-ws-1' },
    });
    expect(wsGetByKey.isError).toBeFalsy();
    expect((wsGetByKey.structuredContent as { id: string }).id).toBe(SESSION_ID);

    const wsList = await roClient.callTool({
      name: 'world_session_list',
      arguments: { status: 'creating', limit: 5 },
    });
    expect(wsList.isError).toBeFalsy();
    expect((wsList.structuredContent as { items: unknown[] }).items).toHaveLength(1);

    const wsEnd = await fullClient.callTool({
      name: 'world_session_end',
      arguments: { id: SESSION_ID },
    });
    expect(wsEnd.isError).toBeFalsy();
    expect(wsEnd.structuredContent).toMatchObject({
      id: SESSION_ID,
      status: 'settled',
      endReason: 'client_ended',
    });

    // 7. 3D .glb job_preview attaches resource_link, byteLength, and playgroundUrl
    const preview3d = await roClient.callTool({
      name: 'job_preview',
      arguments: { id: JOB_ID },
    });
    expect(preview3d.isError).toBeFalsy();
    expect(preview3d.content).toContainEqual(
      expect.objectContaining({
        type: 'resource_link',
        name: 'Open private 3D model 1',
        mimeType: 'model/gltf-binary',
      }),
    );
    expect(preview3d._meta?.openGenPreview).toMatchObject({
      jobId: JOB_ID,
      modelId: 'tripo/tripo-h3.5',
      playgroundUrl: `${PUBLIC_ORIGIN}/playground?model=tripo%2Ftripo-h3.5`,
      media: [
        expect.objectContaining({
          mediaType: 'model/gltf-binary',
          byteLength: 2_621_440,
        }),
      ],
    });
  });

  it('renders a CSP-safe zero-CDN 3D .glb result card in ui://opengen/job-result', () => {
    // Zero external scripts, stylesheets, or CDN URLs in preview HTML (only the W3C SVG XML namespace string is allowed)
    const withoutSvgNs = jobResultHtml.replaceAll('http://www.w3.org/2000/svg', '');
    expect(withoutSvgNs).not.toMatch(/https?:\/\//i);
    expect(jobResultHtml).not.toContain('<script src=');
    expect(jobResultHtml).not.toContain('<link ');

    const card = openPreviewCard();
    card.send({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2026-01-26',
        hostCapabilities: { openLinks: true, serverTools: false },
        hostContext: { theme: 'dark' },
      },
    });
    card.send({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: {
        _meta: {
          openGenPreview: {
            jobId: JOB_ID,
            modelId: 'tripo/tripo-h3.5',
            modelName: 'Tripo H3.5',
            modality: '3d',
            status: 'available',
            playgroundUrl: `${PUBLIC_ORIGIN}/playground?model=tripo%2Ftripo-h3.5`,
            media: [
              {
                url: `${PUBLIC_ORIGIN}/media/v1.mock.sig.glb`,
                mediaType: 'model/gltf-binary',
                byteLength: 2_621_440,
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
              },
              // Insecure HTTP URL must be silently skipped
              {
                url: 'http://insecure.example/evil.glb',
                mediaType: 'model/gltf-binary',
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
              },
            ],
          },
        },
      },
    });

    expect((card.elements.preview.dataset as Record<string, string>).state).toBe('ready');
    expect((card.elements.preview.dataset as Record<string, string>).kind).toBe('3d');
    expect(card.elements.media.children).toHaveLength(1);
    const figure = card.elements.media.children[0]!;
    const modelCard = figure.children[0]!;
    expect(modelCard.className).toBe('model-card');
    const collectText = (node: { textContent?: string; children?: unknown[] }): string =>
      [
        node.textContent ?? '',
        ...(node.children ?? []).map((child) =>
          collectText(child as { textContent?: string; children?: unknown[] }),
        ),
      ].join(' ');
    const cardText = collectText(modelCard);
    expect(cardText).toContain('3D model (.glb)');
    expect(cardText).toContain('glTF 2.0 binary');
    expect(cardText).toContain('2.5 MB');
    const links = card.elements.actions.children.filter((el) => el.tagName === 'A');
    expect(links.map((a) => a.textContent)).toEqual(['Download .glb', 'Open in Playground']);
    expect(links[0]!.href).toBe(`${PUBLIC_ORIGIN}/media/v1.mock.sig.glb`);
    expect(links[1]!.href).toBe(`${PUBLIC_ORIGIN}/playground?model=tripo%2Ftripo-h3.5`);
    card.send({ jsonrpc: '2.0', id: 99, method: 'ui/resource-teardown', params: {} });
  });
});

describe('SDK and CLI 3D / World Sessions commands', () => {
  it('supports SDK worldSessions.*, CLI --modality 3d|world, .glb upload, and opengen world start|get|recover|list|end', async () => {
    const mock = createMockWorldEngine();
    const app = await buildApp({ engine: mock.engine, publicUrl: PUBLIC_ORIGIN });
    activeResources.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const client = new OpenGen({ baseUrl: app.listeningOrigin, apiKey: 'rw-token' });

    // CLI catalog search with --modality 3d and --modality world
    const search3d = (await runCommand(['catalog', 'search', '--modality', '3d'], {
      client,
    })) as Array<{ modality: string }>;
    expect(search3d.length).toBeGreaterThan(0);
    expect(search3d.every((m) => m.modality === '3d')).toBe(true);

    const searchWorld = (await runCommand(['catalog', 'search', '--modality', 'world'], {
      client,
    })) as Array<{ modality: string }>;
    expect(searchWorld.length).toBeGreaterThan(0);
    expect(searchWorld.every((m) => m.modality === 'world')).toBe(true);

    // CLI assets list --media-type-prefix model/gltf-binary
    await runCommand(['assets', 'list', '--media-type-prefix', 'model/gltf-binary'], { client });
    expect(mock.ownedAssetList).toHaveBeenCalledWith('ws_test', {
      mediaTypePrefix: 'model/gltf-binary',
    });

    // CLI upload <file.glb> auto-detects model/gltf-binary
    const tempDir = await mkdtemp(join(tmpdir(), 'opengen-glb-cli-'));
    try {
      const glbPath = join(tempDir, 'sample.glb');
      await writeFile(glbPath, Buffer.from('glTF\x02\x00\x00\x00\x1c\x00\x00\x00'));
      const uploadFetch = vi.fn(async () => new Response(null, { status: 200 }));
      const uploaded = await runCommand(['upload', glbPath], { client, uploadFetch });
      expect(uploaded).toMatchObject({
        mediaType: 'model/gltf-binary',
      });
      expect(mock.ownedAssetPrepare).toHaveBeenCalledWith('ws_test', 'model/gltf-binary', 12);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }

    // CLI world start --open -> get -> recover -> list -> end
    const openedUrls: string[] = [];
    const reqJson = JSON.stringify({
      modelId: 'google/genie-4',
      input: { prompt: 'Desert canyon at dusk', maxDurationSeconds: 45 },
    });
    const started = (await runCommand(
      ['world', 'start', reqJson, '--idempotency-key', 'cli-ws-1', '--open'],
      {
        client,
        openBrowser: (url) => {
          openedUrls.push(url);
        },
      },
    )) as WorldSessionView;
    expect(started.id).toBe(SESSION_ID);
    expect(openedUrls).toEqual([`${PUBLIC_ORIGIN}/playground?worldSession=${SESSION_ID}`]);

    // CLI --open also resolves relative playgroundUrl safely against baseUrl without throwing
    const relativeOpened: string[] = [];
    const relativeClient = {
      worldSessions: {
        create: vi.fn(async () =>
          makeWorldSessionFixture({ playgroundUrl: `/playground?worldSession=${SESSION_ID}` }),
        ),
      },
    } as unknown as OpenGen;
    const relativeStarted = (await runCommand(
      ['world', 'start', reqJson, '--idempotency-key', 'cli-ws-rel', '--open'],
      {
        client: relativeClient,
        env: { OPENGEN_API_URL: PUBLIC_ORIGIN },
        openBrowser: (url) => {
          relativeOpened.push(url);
        },
      },
    )) as WorldSessionView;
    expect(relativeStarted.id).toBe(SESSION_ID);
    expect(relativeOpened).toEqual([`${PUBLIC_ORIGIN}/playground?worldSession=${SESSION_ID}`]);

    const fetched = (await runCommand(['world', 'get', SESSION_ID], {
      client,
    })) as WorldSessionView;
    expect(fetched.id).toBe(SESSION_ID);

    const recovered = (await runCommand(['world', 'recover', '--idempotency-key', 'cli-ws-1'], {
      client,
    })) as WorldSessionView;
    expect(recovered.id).toBe(SESSION_ID);

    const listed = (await runCommand(['world', 'list', '--status', 'creating', '--limit', '10'], {
      client,
    })) as WorldSessionListPage;
    expect(listed.items).toHaveLength(1);

    // SDK signal + heartbeat directly
    const signaled = await client.worldSessions.signal(SESSION_ID, { action: 'activate' });
    expect(signaled.protocol).toBe('google-interactions-webrtc');
    const hb = await client.worldSessions.heartbeat(SESSION_ID);
    expect(hb.alive).toBe(true);

    // CLI world end
    const ended = (await runCommand(['world', 'end', SESSION_ID], {
      client,
    })) as WorldSessionEndResponse;
    expect(ended).toMatchObject({ id: SESSION_ID, status: 'closing', endReason: 'client_ended' });

    // Recovery command formatting for uncertain worldSessions.create
    const uncertain = new SubmissionUncertainError('cli-ws-uncertain', 503, undefined, undefined, {
      operation: 'worldSessions.create',
    });
    const serialized = serializeCommandError(uncertain, { baseUrl: PUBLIC_ORIGIN });
    expect(serialized.error.recoveryPath).toBe('/v1/world-sessions/lookup');
    expect(serialized.error.resume?.args).toEqual([
      'world',
      'recover',
      '--idempotency-key',
      'cli-ws-uncertain',
    ]);
  });

  it('enforces server-metered Genie 4 WebSocket relay steering/action budgets and single-use tickets', async () => {
    const validTicket = '11'.repeat(32);
    expect(
      parseRelayUpgradeRequest(
        `/v1/world-sessions/${SESSION_ID}/relay`,
        `opengen-relay-v1, opengen-ticket.${validTicket}`,
      ),
    ).toEqual({ sessionId: SESSION_ID, relayToken: validTicket });
    expect(
      parseRelayUpgradeRequest(`/v1/world-sessions/${SESSION_ID}/relay`, 'opengen-relay-v1'),
    ).toBeNull();

    // Pure meter checks: rejects world_setup, non-text content, extra fields, and enforces exact budgets.
    const meterState = { usedSteeringInputTokens: 0, userActionCount: 0 };
    const tightBudget = {
      maxSteeringInputTokens: 160,
      maxSteeringMessageBytes: 400,
      maxUserActionEvents: 2,
    };
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({ event_type: 'world_setup', world_prompt: { text: 'hijack' } }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: false, code: 'unsupported_relay_event' });
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({
          event_type: 'input',
          content: [{ type: 'image', data: 'AAAA' }],
        }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: false, code: 'invalid_steering_event' });
    // First steering prompt: 64 + 10 = 74 tokens <= 160 -> allowed.
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({ event_type: 'input', content: [{ type: 'text', text: 'make it snow' }] }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: true, kind: 'forward' });
    // Second steering prompt: 76 + (64 + 30) = 170 > 160 -> rejected before forwarding!
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({
          event_type: 'input',
          content: [{ type: 'text', text: 'a'.repeat(30) }],
        }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: false, code: 'steering_budget_exceeded' });
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({ event_type: 'user_action', action: 'key_down', input: 'key_w' }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: true, kind: 'forward' });
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({ event_type: 'user_action', action: 'key_up', input: 'key_w' }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: true, kind: 'forward' });
    expect(
      evaluateManagedGenieClientEvent(
        JSON.stringify({ event_type: 'user_action', action: 'key_down', input: 'key_a' }),
        meterState,
        tightBudget,
      ),
    ).toMatchObject({ ok: false, code: 'user_action_budget_exceeded' });

    // Live loopback RFC 6455 relay integration test on ephemeral 127.0.0.1 port (zero external network).
    const upstreamSent: string[] = [];
    let dialedUrl = '';
    let dialedHeaders: Record<string, string> = {};
    let pushUpstream!: (msg: { type: 'text'; data: string } | null) => void;
    const upstreamQueue: Array<{ type: 'text'; data: string } | null> = [];
    let upstreamWaiter: (() => void) | null = null;
    pushUpstream = (msg) => {
      upstreamQueue.push(msg);
      upstreamWaiter?.();
      upstreamWaiter = null;
    };
    const connectWorldSessionRelayUpstream = vi.fn(
      async (url: string, headers: Record<string, string>) => {
        dialedUrl = url;
        dialedHeaders = headers;
        return {
          sendText(data: string) {
            upstreamSent.push(data);
          },
          close() {
            pushUpstream(null);
          },
          async *messages() {
            while (true) {
              while (upstreamQueue.length === 0) {
                await new Promise<void>((resolve) => {
                  upstreamWaiter = resolve;
                });
              }
              const next = upstreamQueue.shift()!;
              if (next === null) break;
              yield next;
            }
          },
        };
      },
    );

    let ticketUsed = false;
    const endCalls: string[] = [];
    const mock = createMockWorldEngine();
    mock.engine.claimManagedGoogleRelay = vi.fn(async (sid: string, token: string) => {
      if (sid !== SESSION_ID || token !== validTicket || ticketUsed) return null;
      ticketUsed = true;
      return {
        sessionId: SESSION_ID,
        workspaceId: 'ws-a',
        upstreamSessionId: 'inter-genie-live-42',
        upstreamWsUrl: 'wss://generativelanguage.googleapis.com/v1beta/interactions/live',
        upstreamHeaders: {
          'x-goog-api-key': 'auth_tokens/ephem-relay-secret-99',
          'api-revision': '2026-05-20',
        },
        deadlineAt: new Date(Date.now() + 60_000),
        worldSetupEvent: {
          event_type: 'world_setup',
          world_prompt: { text: 'Server-owned world setup' },
          reference_image: { mime_type: 'image/jpeg', data: 'AAAA' },
        },
        steeringBudget: {
          maxSteeringInputTokens: 160,
          maxSteeringMessageBytes: 400,
          maxUserActionEvents: 2,
        },
      };
    });
    mock.engine.endWorldSession = vi.fn(async (_wsId: string, sid: string) => {
      endCalls.push(sid);
      return {
        id: sid,
        status: 'closing',
        endReason: 'client_ended',
        endedAt: new Date().toISOString(),
        settledMicros: null,
        reservedMicros: 6_000_000,
      };
    });

    const app = await buildApp({
      engine: mock.engine,
      publicUrl: PUBLIC_ORIGIN,
      connectWorldSessionRelayUpstream,
    });
    activeResources.push(app);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const wsBase = address.replace(/^http:/, 'ws:');

    // 1. Invalid ticket is rejected before upgrading.
    await expect(
      new Promise<void>((resolve, reject) => {
        const badWs = new WebSocket(`${wsBase}/v1/world-sessions/${SESSION_ID}/relay`, [
          'opengen-relay-v1',
          `opengen-ticket.${'22'.repeat(32)}`,
        ]);
        badWs.addEventListener('open', () => {
          badWs.close();
          resolve();
        });
        badWs.addEventListener('error', () => reject(new Error('rejected')));
      }),
    ).rejects.toThrow('rejected');

    // 2. Valid ticket connects, dials /v1beta/interactions/live with x-goog-api-key + api-revision,
    //    sends interaction.connect BEFORE world_setup, forwards video + bounded steering, blocks excess.
    const received: string[] = [];
    const ws = new WebSocket(`${wsBase}/v1/world-sessions/${SESSION_ID}/relay`, [
      'opengen-relay-v1',
      `opengen-ticket.${validTicket}`,
    ]);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('ws_open_failed')), { once: true });
    });
    expect(ws.protocol).toBe('opengen-relay-v1');
    expect(dialedUrl).toBe('wss://generativelanguage.googleapis.com/v1beta/interactions/live');
    expect(dialedHeaders).toEqual({
      'api-revision': '2026-05-20',
      'x-goog-api-key': 'auth_tokens/ephem-relay-secret-99',
    });

    const nextClientMessage = () =>
      new Promise<string>((resolve) => {
        ws.addEventListener('message', (ev) => resolve(String(ev.data)), { once: true });
      });

    // Server sends mandatory interaction.connect FIRST, then world_setup automatically.
    expect(JSON.parse(upstreamSent[0]!)).toEqual({
      event_type: 'interaction.connect',
      id: 'inter-genie-live-42',
    });
    expect(JSON.parse(upstreamSent[1]!)).toEqual({
      event_type: 'world_setup',
      world_prompt: { text: 'Server-owned world setup' },
      reference_image: { mime_type: 'image/jpeg', data: 'AAAA' },
    });

    // Upstream step.delta arrives at client.
    const videoPromise = nextClientMessage();
    pushUpstream({
      type: 'text',
      data: JSON.stringify({ event_type: 'step.delta', delta: { type: 'video', data: 'JPEG1' } }),
    });
    received.push(await videoPromise);
    expect(JSON.parse(received[0]!)).toMatchObject({ event_type: 'step.delta' });

    // Client world_setup attempt is rejected and NEVER forwarded upstream.
    const hijackErrPromise = nextClientMessage();
    ws.send(JSON.stringify({ event_type: 'world_setup', world_prompt: { text: 'evil' } }));
    expect(JSON.parse(await hijackErrPromise)).toMatchObject({
      event_type: 'error',
      error: { code: 'unsupported_relay_event' },
    });

    // Valid steering prompt forwarded; over-budget prompt rejected before reaching upstream!
    ws.send(JSON.stringify({ event_type: 'input', content: [{ type: 'text', text: 'add mist' }] }));
    const budgetErrPromise = nextClientMessage();
    ws.send(
      JSON.stringify({ event_type: 'input', content: [{ type: 'text', text: 'x'.repeat(120) }] }),
    );
    expect(JSON.parse(await budgetErrPromise)).toMatchObject({
      event_type: 'error',
      error: { code: 'steering_budget_exceeded' },
    });

    // Verify upstream only received interaction.connect + world_setup + the single in-budget steering prompt!
    expect(upstreamSent).toHaveLength(3);
    expect(JSON.parse(upstreamSent[2]!)).toEqual({
      event_type: 'input',
      content: [{ type: 'text', text: 'add mist' }],
    });

    // Client sends interaction.complete -> relay forwards it and keeps socket open briefly so
    // upstream's terminal interaction.completed acknowledgement reaches the client before closing.
    const completedPromise = nextClientMessage();
    const closedPromise = new Promise<number>((resolve) => {
      ws.addEventListener('close', (ev) => resolve(ev.code), { once: true });
    });
    ws.send(JSON.stringify({ event_type: 'interaction.complete' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(JSON.parse(upstreamSent[3]!)).toEqual({ event_type: 'interaction.complete' });
    pushUpstream({
      type: 'text',
      data: JSON.stringify({ event_type: 'interaction.completed' }),
    });
    expect(JSON.parse(await completedPromise)).toEqual({ event_type: 'interaction.completed' });
    expect(await closedPromise).toBe(1000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(endCalls).toContain(SESSION_ID);

    // Frame classifier handles single events, batched { events: [...] }, and cancelled/canceled variants.
    expect(
      classifyGoogleUpstreamFrame(
        JSON.stringify({ event_type: 'step.delta', delta: { type: 'video', data: 'AAA' } }),
      ),
    ).toEqual({ terminal: false, dropEligibleVideoOnly: true });
    expect(
      classifyGoogleUpstreamFrame(
        JSON.stringify({
          events: [
            { event_type: 'step.delta', delta: { type: 'video', data: 'AAA' } },
            { event_type: 'step.delta', delta: { type: 'audio', data: 'BBB' } },
          ],
        }),
      ),
    ).toEqual({ terminal: false, dropEligibleVideoOnly: false });
    expect(
      classifyGoogleUpstreamFrame(
        JSON.stringify({
          events: [
            { event_type: 'step.delta', delta: { type: 'video', data: 'AAA' } },
            { event_type: 'interaction.cancelled' },
          ],
        }),
      ),
    ).toEqual({
      terminal: true,
      terminalEventType: 'interaction.cancelled',
      terminalEvent: { event_type: 'interaction.cancelled' },
      dropEligibleVideoOnly: false,
    });
    expect(
      classifyGoogleUpstreamFrame(JSON.stringify({ event_type: 'interaction.canceled' })),
    ).toEqual({
      terminal: true,
      terminalEventType: 'interaction.canceled',
      terminalEvent: { event_type: 'interaction.canceled' },
      dropEligibleVideoOnly: false,
    });
  });

  it('logs sanitized upstream handshake status/code without leaking tokens, keys, or query params on relay 502', async () => {
    const ticket = 'ab'.repeat(32);
    const leakedSecret = 'auth_tokens/super-secret-ephemeral-token-42';
    const mock = createMockWorldEngine();
    mock.engine.claimManagedGoogleRelay = vi.fn(async (sid: string, token: string) => {
      if (sid !== SESSION_ID || token !== ticket) return null;
      return {
        sessionId: SESSION_ID,
        workspaceId: 'ws-a',
        upstreamSessionId: 'inter-reject-1',
        upstreamWsUrl: `wss://generativelanguage.googleapis.com/v1beta/interactions/live?auth_token=${encodeURIComponent(leakedSecret)}`,
        upstreamHeaders: {
          'x-goog-api-key': leakedSecret,
          'api-revision': '2026-05-20',
        },
        deadlineAt: new Date(Date.now() + 60_000),
        worldSetupEvent: null,
        steeringBudget: {
          maxSteeringInputTokens: 160,
          maxSteeringMessageBytes: 400,
          maxUserActionEvents: 2,
        },
      };
    });
    mock.engine.endWorldSession = vi.fn(async (_wsId: string, sid: string) => ({
      id: sid,
      status: 'settled',
      endReason: 'client_ended',
      endedAt: new Date().toISOString(),
      settledMicros: 0,
      reservedMicros: 1_500_000,
    }));

    const connectWorldSessionRelayUpstream = vi.fn(async () => {
      throw new WebSocketHandshakeError(403, {
        error: {
          status: 'PERMISSION_DENIED',
          message: `Denied for ${leakedSecret}`,
        },
      });
    });

    const app = await buildApp({
      engine: mock.engine,
      publicUrl: PUBLIC_ORIGIN,
      connectWorldSessionRelayUpstream,
    });
    activeResources.push(app);
    const warnSpy = vi.spyOn(app.log, 'warn');
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const wsBase = address.replace(/^http:/, 'ws:');

    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/v1/world-sessions/${SESSION_ID}/relay`, [
          'opengen-relay-v1',
          `opengen-ticket.${ticket}`,
        ]);
        ws.addEventListener('open', () => {
          ws.close();
          resolve();
        });
        ws.addEventListener('error', () => reject(new Error('handshake_502')));
      }),
    ).rejects.toThrow('handshake_502');

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(warnSpy).toHaveBeenCalledWith(
      {
        sessionId: SESSION_ID,
        stage: 'upstream_handshake',
        upstreamPath: 'wss://generativelanguage.googleapis.com/v1beta/interactions/live',
        httpStatus: 403,
        upstreamCode: 'PERMISSION_DENIED',
      },
      expect.any(String),
    );
    const serializedLogs = JSON.stringify(warnSpy.mock.calls);
    expect(serializedLogs).not.toContain(leakedSecret);
    expect(serializedLogs).not.toContain(ticket);
    expect(serializedLogs).not.toContain('auth_token=');
    expect(mock.engine.endWorldSession).toHaveBeenCalledWith('ws-a', SESSION_ID, {
      endedAt: expect.any(Date),
    });
  });
});
