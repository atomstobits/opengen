import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { catalog } from '@media-router/catalog';
import type { Catalog, GenerateInput, Job } from '@media-router/contracts';
import {
  createAlibabaAdapter,
  createBflAdapter,
  createBytePlusAdapter,
  createEngine,
  createFalAdapter,
  createGoogleVideoAdapter,
  createHappyHorseAdapter,
  createKlingAdapter,
  createMediaCapabilityToken,
  createMiniMaxAdapter,
  createPikaAdapter,
  createQwenImageAdapter,
  createReplicateAdapter,
  createRunwayAdapter,
  createXaiAdapter,
  JobStatusStore,
  projectJobStatus,
  type JobStatusRow,
  type ProviderAdapter,
} from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { openApiDocument } from '../apps/server/src/openapi';
import { createForwarder } from '../apps/web/app/proxy';
import { registeredBackendPath } from '../apps/web/app/registered-http';
import { isolatedEngineDatabase } from './helpers/isolated-engine';
import { privateInputBytesFixture, privateStorageFixture } from './helpers/private-storage';

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
const engines: ReturnType<typeof createEngine>[] = [];
const isolatedDatabases: Awaited<ReturnType<typeof isolatedEngineDatabase>>[] = [];

afterEach(async () => {
  await Promise.all(
    apps.splice(0).map((app) => {
      app.server.closeAllConnections?.();
      return app.close();
    }),
  );
  await Promise.all(
    engines
      .splice(0)
      .filter((engine) => !engine.pool.ended)
      .map((engine) => engine.close()),
  );
  for (const db of isolatedDatabases.splice(0)) {
    await db.close();
  }
});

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

const spec = openApiDocument(true);
function compile(schema: Record<string, unknown>) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: spec.components });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function routeFixture(routeId: string) {
  const route = catalog.routes.find((item) => item.id === routeId);
  if (!route) throw new Error(`Missing catalog route fixture: ${routeId}`);
  const deployment = catalog.deployments.find((item) => item.id === route.deploymentId);
  if (!deployment) throw new Error(`Missing deployment fixture: ${route.deploymentId}`);
  return { route, deployment };
}

interface ParsedSseFrame {
  id?: string;
  event?: string;
  retry?: string;
  data?: string;
  comment?: string;
}

function parseSseFrames(raw: string): ParsedSseFrame[] {
  return raw
    .split('\n\n')
    .map((block) => block.trimEnd())
    .filter((block) => block.length > 0)
    .map((block) => {
      const frame: ParsedSseFrame = {};
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) {
          frame.comment = line.slice(1).trim();
        } else if (line.startsWith('id:')) {
          frame.id = line.slice(3).trim();
        } else if (line.startsWith('event:')) {
          frame.event = line.slice(6).trim();
        } else if (line.startsWith('retry:')) {
          frame.retry = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length > 0) frame.data = dataLines.join('\n');
      return frame;
    });
}

describe('Phase 2 Migration 041.sql & OpenAPI Contracts', () => {
  it('defines additive cancellation columns on mr_jobs and mr_attempts without modifying 001..039', async () => {
    const sql = await readFile(
      new URL('../packages/engine/migrations/041.sql', import.meta.url),
      'utf8',
    );
    expect(sql).toMatch(/ALTER TABLE mr_jobs[\s\S]*cancellation_requested_at timestamptz/i);
    expect(sql).toMatch(
      /cancellation_state text NOT NULL DEFAULT 'none'[\s\S]*CHECK \(cancellation_state IN \('none', 'requested', 'confirmed', 'rejected', 'unsupported'\)\)/i,
    );
    expect(sql).toMatch(/ALTER TABLE mr_attempts[\s\S]*cancel_requested_at timestamptz/i);
    expect(sql).toMatch(/cancel_attempt_count integer NOT NULL DEFAULT 0/i);
    expect(sql).toMatch(/cancel_response_status text/i);
  });

  it('documents JobProgress providerPhase/queuePosition, cancellation fields, 202 cancel, and SSE events in OpenAPI', () => {
    const eventsPath = (spec.paths as Record<string, Record<string, unknown>>)[
      '/v1/generations/{id}/events'
    ];
    expect(eventsPath?.get).toMatchObject({
      operationId: 'jobs.events',
      tags: ['generations'],
    });
    const eventsGet = eventsPath!.get as {
      parameters: Array<{ name: string; in: string }>;
      responses: Record<string, { content?: Record<string, unknown> }>;
    };
    expect(eventsGet.parameters.map((p) => `${p.in}:${p.name}`)).toEqual([
      'path:id',
      'query:afterRevision',
      'header:Last-Event-ID',
    ]);
    expect(eventsGet.responses['200']?.content?.['text/event-stream']).toBeDefined();

    const cancelPost = (spec.paths as Record<string, Record<string, unknown>>)[
      '/v1/generations/{id}/cancel'
    ]?.post as { responses: Record<string, unknown> };
    expect(cancelPost.responses['200']).toBeDefined();
    expect(cancelPost.responses['202']).toBeDefined();
    expect(cancelPost.responses['409']).toBeDefined();

    const validateJob = compile({ $ref: '#/components/schemas/Job' });
    const sampleJob: Job = {
      id: '11111111-1111-4111-8111-111111111111',
      workspaceId: 'ws-phase2',
      status: 'running',
      deliveryStatus: 'pending',
      cancellationState: 'requested',
      cancellationRequestedAt: '2026-12-01T12:00:05.000Z',
      progress: {
        phase: 'running',
        percent: null,
        source: 'provider',
        observedAt: '2026-12-01T12:00:02.000Z',
        providerPhase: 'queued',
        queuePosition: 3,
      },
      input: {
        modelId: 'minimax/h3-max',
        operation: 'text-to-video',
        input: { prompt: 'Ocean swells at twilight', resolution: '768p', duration: 6 },
        billing: 'managed',
      },
      routeId: 'fal-undisclosed/minimax-h3-max',
      deploymentId: 'fal-undisclosed',
      upstreamId: null,
      outputs: [],
      error: null,
      createdAt: '2026-12-01T12:00:00.000Z',
      updatedAt: '2026-12-01T12:00:05.000Z',
      reservedMicros: 500_000,
      settledMicros: null,
      attemptCount: 1,
    };
    expect(validateJob(sampleJob)).toBe(true);

    const statusOp = (spec.paths as Record<string, Record<string, unknown>>)[
      '/v1/generations/{id}/status'
    ]?.get as {
      responses: {
        '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
      };
    };
    const validateStatus = compile(statusOp.responses['200'].content['application/json'].schema);
    const projected = projectJobStatus({
      id: sampleJob.id,
      status: 'running',
      delivery_status: 'pending',
      cancellation_state: 'requested',
      cancellation_requested_at: '2026-12-01T12:00:05.000Z',
      route_id: sampleJob.routeId,
      deployment_id: sampleJob.deploymentId,
      created_at: sampleJob.createdAt,
      updated_at: sampleJob.updatedAt,
      reserved_micros: 500_000,
      settled_micros: null,
      execution_progress: sampleJob.progress,
      execution_error: null,
      execution_timings: null,
    });
    expect(validateStatus({ job: projected, changed: true, timedOut: false })).toBe(true);
  });
});

describe('WS 2.1 — Provider Queue Progress & Execution Timings Across Adapters', () => {
  it('populates structured queue_position and phase on fal and recognizes documented COMPLETED cancellation without leaking raw logs', async () => {
    const { route, deployment } = routeFixture('fal-undisclosed/minimax-h3-max');
    const calls: string[] = [];
    const responses = [
      jsonResponse({
        status: 'IN_QUEUE',
        queue_position: 7,
        logs: [{ message: 'SECRET PROMPT DATA https://private.invalid/secret' }],
      }),
      jsonResponse({
        status: 'IN_PROGRESS',
        queue_position: 0,
        logs: [{ message: 'RAW RUNNER LOG SECRET' }],
      }),
      // Documented fal COMPLETED status carrying cancellation error metadata on /status
      jsonResponse({
        status: 'COMPLETED',
        error: 'SECRET USER CANCELLED MESSAGE',
        error_type: 'client_cancelled',
      }),
      // Documented fal COMPLETED status where cancellation is returned on response_url (HTTP 499)
      jsonResponse({
        status: 'COMPLETED',
        response_url: 'https://queue.fal.run/minimax/h3-max/requests/req-fal-123',
      }),
      jsonResponse(
        {
          detail: 'SECRET DETAIL Request was cancelled',
          type: 'client_cancelled',
        },
        499,
      ),
      // Non-cancellation COMPLETED error must remain status='failed'
      jsonResponse({
        status: 'COMPLETED',
        error: 'SECRET OOM ERROR',
        error_type: 'internal_server_error',
      }),
    ];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'fal-fixture-key' },
      fetch: async (url) => {
        calls.push(String(url));
        return responses.shift()!;
      },
    });
    const ctx = {
      jobId: randomUUID(),
      upstreamId: 'req-fal-123',
      input: {
        modelId: route.modelId,
        operation: 'text-to-video' as const,
        input: { prompt: 'Storm clouds gathering', resolution: '768p', duration: 6 },
      },
      route,
      deployment,
    };

    const queued = await adapter.poll(ctx);
    expect(queued.status).toBe('running');
    expect(queued.progress).toMatchObject({
      phase: 'running',
      percent: null,
      source: 'provider',
      providerPhase: 'queued',
      queuePosition: 7,
    });
    expect(JSON.stringify(queued)).not.toContain('SECRET');

    const processing = await adapter.poll(ctx);
    expect(processing.status).toBe('running');
    expect(processing.progress).toMatchObject({
      phase: 'running',
      percent: null,
      source: 'provider',
      providerPhase: 'processing',
      queuePosition: null,
    });
    expect(JSON.stringify(processing)).not.toContain('SECRET');

    const cancelledOnStatus = await adapter.poll(ctx);
    expect(cancelledOnStatus.status).toBe('cancelled');
    expect(cancelledOnStatus.billedCostMicros).toBeNull();
    expect(JSON.stringify(cancelledOnStatus)).not.toContain('SECRET');

    const cancelledOnResult = await adapter.poll(ctx);
    expect(cancelledOnResult.status).toBe('cancelled');
    expect(cancelledOnResult.billedCostMicros).toBeNull();
    expect(JSON.stringify(cancelledOnResult)).not.toContain('SECRET');

    const failed = await adapter.poll(ctx);
    expect(failed.status).toBe('failed');
    expect(failed.billedCostMicros).toBeNull();
    expect(JSON.stringify(failed)).not.toContain('SECRET');

    expect(calls).toEqual([
      'https://queue.fal.run/minimax/h3-max/requests/req-fal-123/status',
      'https://queue.fal.run/minimax/h3-max/requests/req-fal-123/status',
      'https://queue.fal.run/minimax/h3-max/requests/req-fal-123/status',
      'https://queue.fal.run/minimax/h3-max/requests/req-fal-123/status',
      'https://queue.fal.run/minimax/h3-max/requests/req-fal-123',
      'https://queue.fal.run/minimax/h3-max/requests/req-fal-123/status',
    ]);
  });

  it('populates Replicate starting/processing phase and metrics.predict_time execution timing', async () => {
    const { route, deployment } = routeFixture('replicate-undisclosed/bytedance-seedance-2.5');
    const responses = [
      jsonResponse({ status: 'starting', logs: 'SECRET BOOT LOG' }),
      jsonResponse({ status: 'processing', logs: 'SECRET INFERENCE LOG' }),
      jsonResponse({
        status: 'succeeded',
        output: 'https://replicate.delivery/pbxt/test/output.mp4',
        metrics: { predict_time: 12.345 },
      }),
      jsonResponse({
        status: 'canceled',
        metrics: { predict_time: 2.5 },
      }),
    ];
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      fetch: async () => responses.shift()!,
      captureOutputs: async (_context, sources) =>
        sources.map((s) => ({
          url: s.kind === 'url' ? s.url : '',
          mediaType: s.mediaType,
          fidelity: 'unverified' as const,
        })),
    });
    const ctx = {
      jobId: randomUUID(),
      upstreamId: 'pred-rep-1',
      input: {
        modelId: route.modelId,
        operation: 'text-to-video' as const,
        input: { prompt: 'City tram at dusk', resolution: '720p', duration: 5 },
      },
      route,
      deployment,
    };

    const starting = await adapter.poll(ctx);
    expect(starting.progress).toMatchObject({
      phase: 'running',
      percent: null,
      providerPhase: 'queued',
      queuePosition: null,
      source: 'provider',
    });
    expect(JSON.stringify(starting)).not.toContain('SECRET');

    const processing = await adapter.poll(ctx);
    expect(processing.progress).toMatchObject({
      phase: 'running',
      percent: null,
      providerPhase: 'processing',
      queuePosition: null,
      source: 'provider',
    });

    const succeeded = await adapter.poll(ctx);
    expect(succeeded.status).toBe('succeeded');
    expect(succeeded.timings?.execution).toMatchObject({
      durationMs: 12_345,
      source: 'provider',
    });

    const canceled = await adapter.poll(ctx);
    expect(canceled.status).toBe('cancelled');
    expect(canceled.billedCostMicros).toBeNull();
    expect(canceled.timings?.execution).toMatchObject({
      durationMs: 2_500,
      source: 'provider',
    });
  });

  it('populates explicit phase and documented percent across Runway, Kling, BytePlus, MiniMax, Google, BFL, xAI, Pika, HappyHorse, Wan, and Qwen', async () => {
    // Runway PENDING -> queued, RUNNING + 0.65 -> processing + 65%
    {
      const { route, deployment } = routeFixture('runway-undisclosed/kling-kling-4.0');
      const responses = [
        jsonResponse({ status: 'THROTTLED' }),
        jsonResponse({ status: 'RUNNING', progress: 0.65 }),
      ];
      const adapter = createRunwayAdapter({
        env: { RUNWAYML_API_SECRET: 'rw-key' },
        fetch: async () => responses.shift()!,
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'rw-task-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Mountain fog', resolution: '720p', duration: 5 },
        },
        route,
        deployment,
      };
      expect((await adapter.poll(ctx)).progress).toMatchObject({
        providerPhase: 'queued',
        percent: null,
        source: 'provider',
      });
      expect((await adapter.poll(ctx)).progress).toMatchObject({
        providerPhase: 'processing',
        percent: 65,
        source: 'provider',
      });
    }

    // Kling submitted -> queued, processing -> processing
    {
      const { route, deployment } = routeFixture('kling-ap-southeast-1/kling-kling-4.0');
      const responses = [
        jsonResponse({ code: 0, data: [{ id: 'k-1', status: 'submitted' }] }),
        jsonResponse({ code: 0, data: [{ id: 'k-1', status: 'processing' }] }),
      ];
      const adapter = createKlingAdapter({
        env: { KLING_API_KEY: 'kling-fixture-key' },
        fetch: async () => responses.shift()!,
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'k-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'River bend', resolution: '720p', duration: 5 },
        },
        route,
        deployment,
      };
      expect((await adapter.poll(ctx)).progress).toMatchObject({
        providerPhase: 'queued',
        percent: null,
      });
      expect((await adapter.poll(ctx)).progress).toMatchObject({
        providerPhase: 'processing',
        percent: null,
      });
    }

    // BytePlus Video queued -> queued, running -> processing
    {
      const { route, deployment } = routeFixture(
        'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
      );
      const responses = [jsonResponse({ status: 'queued' }), jsonResponse({ status: 'running' })];
      const adapter = createBytePlusAdapter({
        env: { BYTEPLUS_API_KEY: 'bp-key' },
        fetch: async () => responses.shift()!,
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'bp-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Pine trees', resolution: '720p', duration: 5 },
        },
        route,
        deployment,
      };
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('queued');
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('processing');
    }

    // MiniMax queued -> queued, running -> processing
    {
      const { route, deployment } = routeFixture('minimax-undisclosed/minimax-h3-max');
      const responses = [
        jsonResponse({ task: { status: 'queued' } }),
        jsonResponse({ task: { status: 'running' } }),
      ];
      const adapter = createMiniMaxAdapter({
        env: { MINIMAX_API_KEY: 'mm-key' },
        fetch: async () => responses.shift()!,
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'mm-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Lantern street', resolution: '768p', duration: 6 },
        },
        route,
        deployment,
      };
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('queued');
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('processing');
    }

    // Google Video in_progress -> processing
    {
      const { route, deployment } = routeFixture('google-undisclosed/google-gemini-omni-1.1-flash');
      const adapter = createGoogleVideoAdapter({
        env: { GEMINI_API_KEY: 'gm-key' },
        fetch: async () => jsonResponse({ status: 'in_progress' }),
        captureOutputs: async () => [],
      });
      const res = await adapter.poll({
        jobId: randomUUID(),
        upstreamId: 'gm-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video',
          input: { prompt: 'Sunset harbor', resolution: '720p', duration: 5 },
        },
        route,
        deployment,
      });
      expect(res.progress?.providerPhase).toBe('processing');
    }

    // BFL Pending -> queued, Generating -> processing
    {
      const { route, deployment } = routeFixture('bfl-undisclosed/bfl-flux-3-video');
      const responses = [
        jsonResponse({ status: 'Pending' }),
        jsonResponse({ status: 'Generating' }),
      ];
      const adapter = createBflAdapter({
        env: { BFL_API_KEY: 'bfl-key' },
        fetch: async () => responses.shift()!,
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'api.bfl.ai/bfl-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Waves', resolution: '720p', duration: 5 },
        },
        route,
        deployment,
      };
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('queued');
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('processing');
    }

    // xAI pending does not distinguish queued vs processing -> providerPhase stays null
    {
      const { route, deployment } = routeFixture('xai-undisclosed/xai-grok-imagine-video-1.5-lite');
      const adapter = createXaiAdapter({
        env: { XAI_API_KEY: 'xai-key' },
        fetch: async () => jsonResponse({ status: 'pending' }),
      });
      const res = await adapter.poll({
        jobId: randomUUID(),
        upstreamId: 'xai-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video',
          input: { prompt: 'Desert wind', resolution: '480p', duration: 5 },
        },
        route,
        deployment,
      });
      expect(res.progress).toMatchObject({
        phase: 'running',
        percent: null,
        providerPhase: null,
        queuePosition: null,
        source: 'provider',
      });
    }

    // Pika queued -> queued, running -> processing
    {
      const { route, deployment } = routeFixture('pika-undisclosed/pika-h3-flex');
      const responses = [jsonResponse({ status: 'queued' }), jsonResponse({ status: 'running' })];
      const adapter = createPikaAdapter({
        env: { PIKA_API_KEY: 'pika-key' },
        fetch: async () => responses.shift()!,
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'pika-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Paper crane', resolution: '768p', duration: 5 },
        },
        route,
        deployment,
      };
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('queued');
      expect((await adapter.poll(ctx)).progress?.providerPhase).toBe('processing');
    }

    // Alibaba HappyHorse, Wan, and Qwen: PENDING -> queued, RUNNING -> processing
    {
      const hh = routeFixture('alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1');
      const hhResponses = [
        jsonResponse({ output: { task_status: 'PENDING' } }),
        jsonResponse({ output: { task_status: 'RUNNING' } }),
      ];
      const hhAdapter = createHappyHorseAdapter({
        env: {
          ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
          ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
        },
        fetch: async () => hhResponses.shift()!,
      });
      const hhCtx = {
        jobId: randomUUID(),
        upstreamId: 'hh-1',
        input: {
          modelId: hh.route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Horse galloping', resolution: '720p', duration: 5 },
        },
        route: hh.route,
        deployment: hh.deployment,
      };
      expect((await hhAdapter.poll(hhCtx)).progress?.providerPhase).toBe('queued');
      expect((await hhAdapter.poll(hhCtx)).progress?.providerPhase).toBe('processing');

      const wan = routeFixture('alibaba/ap-southeast-1/wan-3.0');
      const wanResponses = [
        jsonResponse({ output: { task_status: 'PENDING' } }),
        jsonResponse({ output: { task_status: 'RUNNING' } }),
      ];
      const wanAdapter = createAlibabaAdapter({
        env: {
          ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
          ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
        },
        fetch: async () => wanResponses.shift()!,
      });
      const wanCtx = {
        jobId: randomUUID(),
        upstreamId: 'wan-1',
        input: {
          modelId: wan.route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Bamboo mist', resolution: '720p', duration: 5 },
        },
        route: wan.route,
        deployment: wan.deployment,
      };
      expect((await wanAdapter.poll(wanCtx)).progress?.providerPhase).toBe('queued');
      expect((await wanAdapter.poll(wanCtx)).progress?.providerPhase).toBe('processing');

      const qwen = routeFixture('alibaba-model-studio-ap-southeast-1/alibaba-qwen-image-3.0-pro');
      const qwenResponses = [
        jsonResponse({ output: { task_status: 'PENDING' } }),
        jsonResponse({ output: { task_status: 'RUNNING' } }),
      ];
      const qwenAdapter = createQwenImageAdapter({
        env: {
          ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
          ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
        },
        fetch: async () => qwenResponses.shift()!,
      });
      const qwenCtx = {
        jobId: randomUUID(),
        upstreamId: 'qwen-1',
        input: {
          modelId: qwen.route.modelId,
          operation: 'text-to-image' as const,
          input: { prompt: 'Porcelain bowl', resolution: '1K' },
        },
        route: qwen.route,
        deployment: qwen.deployment,
      };
      expect((await qwenAdapter.poll(qwenCtx)).progress?.providerPhase).toBe('queued');
      expect((await qwenAdapter.poll(qwenCtx)).progress?.providerPhase).toBe('processing');
    }
  });

  it('invalidates status revision whenever providerPhase, queuePosition, or cancellationState changes', () => {
    const base: JobStatusRow = {
      id: '11111111-1111-4111-8111-111111111111',
      status: 'running',
      delivery_status: 'pending',
      cancellation_state: 'none',
      cancellation_requested_at: null,
      route_id: 'fal-undisclosed/minimax-h3-max',
      deployment_id: 'fal-undisclosed',
      created_at: '2026-12-01T12:00:00.000Z',
      updated_at: '2026-12-01T12:00:00.000Z',
      reserved_micros: 100_000,
      settled_micros: null,
      execution_progress: {
        phase: 'running',
        percent: null,
        source: 'provider',
        observedAt: '2026-12-01T12:00:01.000Z',
        providerPhase: 'queued',
        queuePosition: 4,
      },
    };
    const r1 = projectJobStatus(base);
    const r2 = projectJobStatus({
      ...base,
      execution_progress: { ...(base.execution_progress as object), queuePosition: 1 },
    });
    const r3 = projectJobStatus({
      ...base,
      execution_progress: {
        ...(base.execution_progress as object),
        providerPhase: 'processing',
        queuePosition: null,
      },
    });
    const r4 = projectJobStatus({
      ...base,
      cancellation_state: 'requested',
      cancellation_requested_at: '2026-12-01T12:00:02.000Z',
    });
    expect(new Set([r1.revision, r2.revision, r3.revision, r4.revision]).size).toBe(4);
    expect(r4.cancellationState).toBe('requested');
    expect(r4.cancellationRequestedAt).toBe('2026-12-01T12:00:02.000Z');
  });
});

describe('WS 2.2 — Bounded SSE Status Stream, Proxy, and MCP Progress Notifications', () => {
  const jobId = '11111111-1111-4111-8111-111111111111';
  const workspaceId = 'ws-sse';
  const mediaSecret = 'b'.repeat(64);
  const publicOrigin = 'https://opengen.example';

  function createSseFixture(
    initialRow: JobStatusRow,
    options: { sseMaxDurationMs?: number; sseHeartbeatIntervalMs?: number } = {},
  ) {
    let currentRow = initialRow;
    let keyActive = true;
    let queryCount = 0;
    let getJobCount = 0;
    let onQueryHook: ((count: number) => void | Promise<void>) | undefined;
    let onGetJobHook: ((count: number) => void) | undefined;
    const statusStore = new JobStatusStore(
      {
        query: async (_sql, params) => {
          if (params[0] === workspaceId && params[1] === jobId) {
            queryCount += 1;
            await onQueryHook?.(queryCount);
            return { rows: [currentRow] };
          }
          return { rows: [] };
        },
      },
      { pollIntervalMs: 50 },
    );

    const { token: mediaToken, expiresAt } = createMediaCapabilityToken({
      key: `outputs/${jobId}/55555555-5555-4555-8555-555555555555.png`,
      mediaType: 'image/png',
      secret: mediaSecret,
      expiresInSeconds: 600,
    });
    const buildJob = (): Job => ({
      id: jobId,
      workspaceId,
      status: currentRow.status,
      deliveryStatus: (currentRow.delivery_status as Job['deliveryStatus']) ?? 'pending',
      cancellationState: (currentRow.cancellation_state as Job['cancellationState']) ?? 'none',
      cancellationRequestedAt:
        typeof currentRow.cancellation_requested_at === 'string'
          ? currentRow.cancellation_requested_at
          : null,
      progress: projectJobStatus(currentRow).progress,
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic cup', resolution: '1K', quality: 'low' },
        billing: 'managed',
      },
      routeId: currentRow.route_id,
      deploymentId: currentRow.deployment_id,
      upstreamId: null,
      outputs:
        currentRow.status === 'succeeded' && currentRow.delivery_status === 'available'
          ? [
              {
                url: `${publicOrigin}/media/${mediaToken}`,
                mediaType: 'image/png',
                fidelity: 'unverified',
                expiresAt,
              },
            ]
          : [],
      error: null,
      createdAt: String(currentRow.created_at),
      updatedAt: String(currentRow.updated_at),
      reservedMicros: Number(currentRow.reserved_micros),
      settledMicros: currentRow.settled_micros === null ? null : Number(currentRow.settled_micros),
      attemptCount: 1,
    });

    const engine: EngineLike = {
      accounts: {
        authenticate: async (token: string) => {
          if (token === 'valid-token' && keyActive) {
            return { workspaceId, scopes: ['read', 'generate'], keyId: 'key-1' };
          }
          if (token === 'generate-only') {
            return { workspaceId, scopes: ['generate'], keyId: 'key-2' };
          }
          if (token === 'foreign-token') {
            return { workspaceId: 'ws-other', scopes: ['read', 'generate'], keyId: 'key-3' };
          }
          return null;
        },
      } as EngineLike['accounts'],
      jobStatus: statusStore,
      getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
      submit: async () => buildJob(),
      getJob: async (ws, id) => {
        if (ws !== workspaceId || id !== jobId) return null;
        getJobCount += 1;
        onGetJobHook?.(getJobCount);
        return buildJob();
      },
      listJobs: async () => [buildJob()],
      cancel: async () => buildJob(),
      getBalance: async () => ({ availableMicros: 1_000_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };

    return {
      engine,
      setRow(next: Partial<JobStatusRow>) {
        currentRow = { ...currentRow, ...next };
      },
      setOnQuery(hook?: (count: number) => void | Promise<void>) {
        queryCount = 0;
        onQueryHook = hook;
      },
      setOnGetJob(hook?: (count: number) => void) {
        getJobCount = 0;
        onGetJobHook = hook;
      },
      revokeKey() {
        keyActive = false;
      },
      async start() {
        const app = await buildApp({
          engine,
          publicUrl: publicOrigin,
          env: { OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
          ...options,
        });
        apps.push(app);
        const address = await app.listen({ port: 0, host: '127.0.0.1' });
        return { app, address };
      },
    };
  }

  const baseRow: JobStatusRow = {
    id: jobId,
    status: 'running',
    delivery_status: 'pending',
    cancellation_state: 'none',
    cancellation_requested_at: null,
    route_id: 'openai-undisclosed/openai-gpt-image-2',
    deployment_id: 'openai-undisclosed',
    created_at: '2026-12-01T12:00:00.000Z',
    updated_at: '2026-12-01T12:00:00.000Z',
    reserved_micros: 30_710,
    settled_micros: null,
    execution_progress: {
      phase: 'running',
      percent: null,
      source: 'provider',
      observedAt: '2026-12-01T12:00:01.000Z',
      providerPhase: 'queued',
      queuePosition: 3,
    },
  };

  it('rejects unauthenticated, under-scoped, foreign, and malformed SSE requests with HTTP JSON errors', async () => {
    const f = createSseFixture(baseRow);
    const { address } = await f.start();

    const unauth = await fetch(`${address}/v1/generations/${jobId}/events`);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('content-type')).toContain('application/json');

    const noRead = await fetch(`${address}/v1/generations/${jobId}/events`, {
      headers: { Authorization: 'Bearer generate-only' },
    });
    expect(noRead.status).toBe(403);

    const foreign = await fetch(`${address}/v1/generations/${jobId}/events`, {
      headers: { Authorization: 'Bearer foreign-token' },
    });
    expect(foreign.status).toBe(404);

    const badEventId = await fetch(`${address}/v1/generations/${jobId}/events`, {
      headers: { Authorization: 'Bearer valid-token', 'Last-Event-ID': 'not-a-sha256' },
    });
    expect(badEventId.status).toBe(400);
  });

  it('streams status transitions until terminal non-pending delivery and respects Last-Event-ID', async () => {
    const f = createSseFixture(baseRow);
    const { address } = await f.start();
    const initialRev = projectJobStatus(baseRow).revision;

    // Deterministically advance row state on each store read:
    // #1 (pre-hijack initial read): baseRow (matches Last-Event-ID -> skipped)
    // #2: processing
    // #3: succeeded + delivery pending (must NOT emit done yet)
    // #4: succeeded + delivery available -> emits status + done
    f.setOnQuery((count) => {
      if (count === 2) {
        f.setRow({
          updated_at: '2026-12-01T12:00:02.000Z',
          execution_progress: {
            phase: 'running',
            percent: null,
            source: 'provider',
            observedAt: '2026-12-01T12:00:02.000Z',
            providerPhase: 'processing',
            queuePosition: null,
          },
        });
      } else if (count === 3) {
        f.setRow({
          status: 'succeeded',
          delivery_status: 'pending',
          updated_at: '2026-12-01T12:00:03.000Z',
        });
      } else if (count === 4) {
        f.setRow({
          status: 'succeeded',
          delivery_status: 'available',
          settled_micros: 5_980,
          updated_at: '2026-12-01T12:00:04.000Z',
        });
      }
    });

    // Last-Event-ID matches initialRev (taking precedence over a different afterRevision query),
    // so initialRev is skipped and we receive processing -> succeeded(pending) -> succeeded(available) + done.
    const response = await fetch(
      `${address}/v1/generations/${jobId}/events?afterRevision=${'0'.repeat(64)}`,
      {
        headers: {
          Authorization: 'Bearer valid-token',
          'Last-Event-ID': initialRev,
        },
      },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(response.headers.get('cache-control')).toContain('no-store');

    const frames = parseSseFrames(await response.text());
    const statusFrames = frames.filter((frame) => frame.event === 'status');
    const doneFrames = frames.filter((frame) => frame.event === 'done');
    expect(statusFrames).toHaveLength(3);
    expect(statusFrames.every((frame) => frame.id !== initialRev)).toBe(true);
    expect(JSON.parse(statusFrames[0]!.data!).progress?.providerPhase).toBe('processing');
    expect(JSON.parse(statusFrames[1]!.data!)).toMatchObject({
      status: 'succeeded',
      deliveryStatus: 'pending',
    });
    expect(doneFrames).toHaveLength(1);
    const donePayload = JSON.parse(doneFrames[0]!.data!);
    expect(donePayload).toMatchObject({
      id: jobId,
      status: 'succeeded',
      deliveryStatus: 'available',
      settledMicros: 5_980,
    });
  });

  it('terminates HEAD /v1/generations/:id/events immediately with SSE headers and empty body', async () => {
    const f = createSseFixture(baseRow);
    const { address } = await f.start();

    const startedAt = Date.now();
    const response = await fetch(`${address}/v1/generations/${jobId}/events`, {
      method: 'HEAD',
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('vary')).toContain('Authorization');
    expect(await response.text()).toBe('');
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });

  it('emits heartbeats while idle and closes cleanly with event: reconnect + retry: 1000 at stream bound', async () => {
    const f = createSseFixture(baseRow, {
      sseMaxDurationMs: 320,
      sseHeartbeatIntervalMs: 80,
    });
    const { address } = await f.start();

    const response = await fetch(`${address}/v1/generations/${jobId}/events`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(response.status).toBe(200);
    const frames = parseSseFrames(await response.text());
    expect(frames.some((frame) => frame.event === 'status')).toBe(true);
    expect(frames.some((frame) => frame.comment === 'heartbeat')).toBe(true);
    const reconnect = frames.find((frame) => frame.event === 'reconnect');
    expect(reconnect).toBeDefined();
    expect(reconnect?.retry).toBe('1000');
    expect(JSON.parse(reconnect!.data!)).toEqual({
      afterRevision: projectJobStatus(baseRow).revision,
    });
  });

  it('aborts a stalled status read at the SSE route deadline and emits event: reconnect instead of overshooting', async () => {
    const f = createSseFixture(baseRow, {
      sseMaxDurationMs: 180,
      sseHeartbeatIntervalMs: 1_000,
    });
    const { address } = await f.start();
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    f.setOnQuery((count) => {
      if (count === 2) {
        // Simulate a slow DB status read that would otherwise block 5s past the 180ms stream bound.
        return new Promise<void>((resolve) => {
          stallTimer = setTimeout(resolve, 5_000);
          stallTimer.unref?.();
        });
      }
      return undefined;
    });

    const startedAt = Date.now();
    try {
      const response = await fetch(`${address}/v1/generations/${jobId}/events`, {
        headers: { Authorization: 'Bearer valid-token' },
      });
      expect(response.status).toBe(200);
      const frames = parseSseFrames(await response.text());
      expect(Date.now() - startedAt).toBeLessThan(1_500);
      expect(frames.some((frame) => frame.event === 'status')).toBe(true);
      expect(frames.some((frame) => frame.event === 'error')).toBe(false);
      const reconnect = frames.find((frame) => frame.event === 'reconnect');
      expect(reconnect).toBeDefined();
      expect(reconnect?.retry).toBe('1000');
      expect(JSON.parse(reconnect!.data!)).toEqual({
        afterRevision: projectJobStatus(baseRow).revision,
      });
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
    }
  });

  it('terminates the SSE stream with event: error immediately when credentials are revoked mid-stream', async () => {
    const f = createSseFixture(baseRow, {
      sseMaxDurationMs: 5_000,
      sseHeartbeatIntervalMs: 1_000,
    });
    const { address } = await f.start();

    // Query #1 succeeds pre-hijack (returning initial status frame); query #2 runs inside the stream loop
    // and revokes the key so post-query re-authorization fails immediately with unauthorized.
    f.setOnQuery((count) => {
      if (count === 2) f.revokeKey();
    });

    const response = await fetch(`${address}/v1/generations/${jobId}/events`, {
      headers: { Authorization: 'Bearer valid-token' },
    });
    expect(response.status).toBe(200);
    const frames = parseSseFrames(await response.text());
    expect(frames.some((frame) => frame.event === 'status')).toBe(true);
    const errorFrame = frames.find((frame) => frame.event === 'error');
    expect(errorFrame).toBeDefined();
    expect(JSON.parse(errorFrame!.data!)).toMatchObject({
      error: { code: 'unauthorized' },
    });
  });

  it('registers SSE events in registered-http and forwards Last-Event-ID, X-Accel-Buffering: no, and client disconnect in Vercel proxy', async () => {
    const eventsPath = `/v1/generations/${jobId}/events`;
    expect(registeredBackendPath(eventsPath, 'GET')).toBe(true);
    expect(registeredBackendPath(eventsPath, 'HEAD')).toBe(true);
    expect(registeredBackendPath(eventsPath, 'POST')).toBe(false);

    let capturedHeaders: Headers | undefined;
    const rev = 'a'.repeat(64);
    const forward = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.example' },
      transport: async () => undefined,
      request: async (_url, init) => {
        capturedHeaders = new Headers(init?.headers);
        const body = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(`id: ${rev}\nevent: status\ndata: {"ok":true}\n\n`));
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
            controller.close();
          },
        });
        return new Response(body, {
          status: 200,
          headers: {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'private, no-store, no-transform',
          },
        });
      },
    });

    const proxied = await forward(
      new Request(`https://opengen.dev${eventsPath}`, {
        method: 'GET',
        headers: {
          Authorization: 'Bearer valid-token',
          'Last-Event-ID': rev,
          Accept: 'text/event-stream',
        },
      }),
      eventsPath,
    );
    expect(proxied.status).toBe(200);
    expect(capturedHeaders?.get('last-event-id')).toBe(rev);
    expect(proxied.headers.get('content-type')).toContain('text/event-stream');
    expect(proxied.headers.get('x-accel-buffering')).toBe('no');
    expect(proxied.headers.get('cache-control')).toContain('no-store');
    expect(await proxied.text()).toContain(': heartbeat');

    // Client disconnect must abort the upstream fetch signal so backend SSE/MCP streams terminate immediately.
    let upstreamSignal: AbortSignal | undefined;
    let notifyUpstreamStarted!: () => void;
    const upstreamStarted = new Promise<void>((resolve) => {
      notifyUpstreamStarted = resolve;
    });
    const abortForward = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.example' },
      transport: async () => undefined,
      request: async (_url, init) => {
        upstreamSignal = init?.signal ?? undefined;
        notifyUpstreamStarted();
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        });
      },
    });
    const clientAbort = new AbortController();
    const pendingForward = abortForward(
      new Request(`https://opengen.dev${eventsPath}`, {
        method: 'GET',
        headers: { Authorization: 'Bearer valid-token', Accept: 'text/event-stream' },
        signal: clientAbort.signal,
      }),
      eventsPath,
    );
    await upstreamStarted;
    expect(upstreamSignal).toBeDefined();
    expect(upstreamSignal!.aborted).toBe(false);
    clientAbort.abort();
    expect(upstreamSignal!.aborted).toBe(true);
    await pendingForward;
  });

  it('keeps JSON default for MCP clients without progressToken or with q=0 and streams notifications/progress over SSE with private headers when requested', async () => {
    const f = createSseFixture(baseRow);
    const { address } = await f.start();

    // 1. Default JSON client (no _meta.progressToken) -> application/json response!
    const jsonRes = await fetch(`${address}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'job_get',
          arguments: { id: jobId, waitMs: 0 },
        },
      }),
    });
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    expect(jsonRes.headers.get('cache-control')).toContain('no-store');
    expect(jsonRes.headers.get('vary')).toContain('Authorization');
    const jsonRpcBody = await jsonRes.json();
    expect(jsonRpcBody.result.structuredContent.id).toBe(jobId);

    // 1b. Client explicitly rejecting SSE with q=0 must stay on application/json even with _meta.progressToken.
    const qZeroRes = await fetch(`${address}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream;q=0',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'job_get',
          arguments: { id: jobId, afterRevision: '0'.repeat(64), waitMs: 0 },
          _meta: { progressToken: 'q-zero-token' },
        },
      }),
    });
    expect(qZeroRes.status).toBe(200);
    expect(qZeroRes.headers.get('content-type')).toContain('application/json');
    expect(qZeroRes.headers.get('cache-control')).toContain('no-store');
    expect(qZeroRes.headers.get('vary')).toContain('Authorization');
    await qZeroRes.body?.cancel();

    // 2. Client with Accept: text/event-stream + _meta.progressToken on job_get(waitMs) -> SSE with notifications/progress!
    f.setOnQuery((count) => {
      if (count === 2) {
        f.setRow({
          updated_at: '2026-12-01T12:00:02.000Z',
          execution_progress: {
            phase: 'running',
            percent: null,
            source: 'provider',
            observedAt: '2026-12-01T12:00:02.000Z',
            providerPhase: 'processing',
            queuePosition: null,
          },
        });
      } else if (count === 3) {
        f.setRow({
          status: 'succeeded',
          delivery_status: 'available',
          settled_micros: 5_980,
          updated_at: '2026-12-01T12:00:03.000Z',
        });
      }
    });

    const sseWaitRes = await fetch(`${address}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'job_get',
          arguments: { id: jobId, waitMs: 5_000 },
          _meta: { progressToken: 'wait-progress-token' },
        },
      }),
    });
    expect(sseWaitRes.status).toBe(200);
    expect(sseWaitRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseWaitRes.headers.get('x-accel-buffering')).toBe('no');
    expect(sseWaitRes.headers.get('cache-control')).toBe('private, no-store, no-transform');
    expect(sseWaitRes.headers.get('vary')).toContain('Authorization');
    const waitFrames = parseSseFrames(await sseWaitRes.text())
      .filter((frame) => frame.data)
      .map((frame) => JSON.parse(frame.data!));
    const progressNotes = waitFrames.filter((msg) => msg.method === 'notifications/progress');
    expect(progressNotes).toHaveLength(3);
    expect(progressNotes[0].params.progressToken).toBe('wait-progress-token');
    expect(
      progressNotes.some((n) => String(n.params.message).includes('providerPhase=queued')),
    ).toBe(true);
    expect(
      progressNotes.some((n) => String(n.params.message).includes('providerPhase=processing')),
    ).toBe(true);
    expect(
      progressNotes.some((n) => String(n.params.message).includes('deliveryStatus=available')),
    ).toBe(true);
    const finalWaitResponse = waitFrames.find((msg) => msg.id === 2);
    expect(finalWaitResponse?.result?.structuredContent).toMatchObject({
      id: jobId,
      status: 'succeeded',
      deliveryStatus: 'available',
    });

    // 3. Official MCP SDK client with onprogress on generate(waitMs) -> receives progress notifications + inline preview!
    f.setRow({ ...baseRow });
    f.setOnQuery((count) => {
      if (count === 2) {
        f.setRow({
          status: 'succeeded',
          delivery_status: 'available',
          settled_micros: 5_980,
          updated_at: '2026-12-01T12:00:05.000Z',
        });
      }
    });

    const client = new Client({ name: 'phase2-test-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${address}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer valid-token' } },
    });
    await client.connect(transport);
    try {
      const observedProgress: Array<{ progress: number; message?: string }> = [];
      const genResult = await client.callTool(
        {
          name: 'generate',
          arguments: {
            modelId: 'openai/gpt-image-2',
            operation: 'text-to-image',
            input: { prompt: 'Studio ceramic cup', resolution: '1K', quality: 'low' },
            idempotencyKey: 'mcp-sse-gen-1',
            waitMs: 5_000,
          },
        },
        undefined,
        {
          onprogress: (p) => {
            observedProgress.push({ progress: p.progress, message: p.message });
          },
        },
      );
      expect(observedProgress).toHaveLength(2);
      expect(observedProgress[0]!.progress).toBe(1);
      expect(observedProgress[1]!.progress).toBe(2);
      expect(observedProgress.some((p) => p.message?.includes('deliveryStatus=available'))).toBe(
        true,
      );
      expect(genResult.isError).not.toBe(true);
      expect(
        (genResult._meta as { openGenPreview?: { media: unknown[] } })?.openGenPreview?.media,
      ).toHaveLength(1);
    } finally {
      await client.close();
    }

    // 4. generate-only key (no read scope -> fallback getJob polling loop) still emits notifications/progress over SSE!
    f.setRow({ ...baseRow });
    f.setOnQuery(undefined);
    f.setOnGetJob((count) => {
      if (count === 1) {
        f.setRow({
          updated_at: '2026-12-01T12:00:06.000Z',
          execution_progress: {
            phase: 'running',
            percent: null,
            source: 'provider',
            observedAt: '2026-12-01T12:00:06.000Z',
            providerPhase: 'processing',
            queuePosition: null,
          },
        });
      } else if (count === 2) {
        f.setRow({
          status: 'succeeded',
          delivery_status: 'available',
          settled_micros: 5_980,
          updated_at: '2026-12-01T12:00:07.000Z',
        });
      }
    });
    const genOnlySseRes = await fetch(`${address}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer generate-only',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'generate',
          arguments: {
            modelId: 'openai/gpt-image-2',
            operation: 'text-to-image',
            input: { prompt: 'Studio ceramic cup', resolution: '1K', quality: 'low' },
            idempotencyKey: 'mcp-sse-gen-only-1',
            waitMs: 5_000,
          },
          _meta: { progressToken: 'gen-only-progress' },
        },
      }),
    });
    expect(genOnlySseRes.status).toBe(200);
    expect(genOnlySseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(genOnlySseRes.headers.get('cache-control')).toBe('private, no-store, no-transform');
    expect(genOnlySseRes.headers.get('vary')).toContain('Authorization');
    const genOnlyFrames = parseSseFrames(await genOnlySseRes.text())
      .filter((frame) => frame.data)
      .map((frame) => JSON.parse(frame.data!));
    const genOnlyNotes = genOnlyFrames.filter((msg) => msg.method === 'notifications/progress');
    expect(genOnlyNotes).toHaveLength(3);
    expect(genOnlyNotes[0].params.progressToken).toBe('gen-only-progress');
    expect(
      genOnlyNotes.some((n) => String(n.params.message).includes('providerPhase=queued')),
    ).toBe(true);
    expect(
      genOnlyNotes.some((n) => String(n.params.message).includes('providerPhase=processing')),
    ).toBe(true);
    expect(
      genOnlyNotes.some((n) => String(n.params.message).includes('deliveryStatus=available')),
    ).toBe(true);
    const genOnlyFinal = genOnlyFrames.find((msg) => msg.id === 4);
    expect(genOnlyFinal?.result?.structuredContent).toMatchObject({
      status: 'succeeded',
      deliveryStatus: 'available',
    });
  });
});

describe('WS 2.3 — Upstream Provider Cancellation (Adapters, Engine, Credits, HTTP 200/202/409)', () => {
  it('dispatches provider cancel endpoints accurately for fal and Replicate, and omits destructive cancel on Runway', async () => {
    // fal PUT https://queue.fal.run/{owner}/{app}/requests/{id}/cancel
    {
      const { route, deployment } = routeFixture('fal-undisclosed/minimax-h3-max');
      const calls: Array<{ url: string; method?: string; auth?: string | null }> = [];
      const responses = [
        jsonResponse({ status: 'CANCELLATION_REQUESTED' }, 202),
        jsonResponse({ status: 'ALREADY_COMPLETED' }, 400),
      ];
      const adapter = createFalAdapter({
        env: { FAL_KEY: 'fal-cancel-key' },
        fetch: async (url, init) => {
          calls.push({
            url: String(url),
            method: init?.method,
            auth: new Headers(init?.headers).get('authorization'),
          });
          return responses.shift()!;
        },
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'req-999',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Rain', resolution: '768p', duration: 6 },
        },
        route,
        deployment,
      };
      expect(await adapter.cancel!(ctx)).toEqual({
        status: 'requested',
        nonBillableConfirmed: false,
      });
      expect(calls[0]).toEqual({
        url: 'https://queue.fal.run/minimax/h3-max/requests/req-999/cancel',
        method: 'PUT',
        auth: 'Key fal-cancel-key',
      });
      expect(await adapter.cancel!(ctx)).toEqual({
        status: 'already_terminal',
        nonBillableConfirmed: false,
      });
    }

    // Replicate POST https://api.replicate.com/v1/predictions/{id}/cancel
    {
      const { route, deployment } = routeFixture('replicate-undisclosed/bytedance-seedance-2.5');
      const calls: Array<{ url: string; method?: string; auth?: string | null }> = [];
      const responses = [
        jsonResponse({ id: 'pred-1', status: 'canceled' }, 200),
        jsonResponse({ id: 'pred-1', status: 'processing' }, 200),
        jsonResponse({ id: 'pred-1', status: 'succeeded' }, 200),
      ];
      const adapter = createReplicateAdapter({
        env: { REPLICATE_API_TOKEN: 'r8_cancel' },
        fetch: async (url, init) => {
          calls.push({
            url: String(url),
            method: init?.method,
            auth: new Headers(init?.headers).get('authorization'),
          });
          return responses.shift()!;
        },
      });
      const ctx = {
        jobId: randomUUID(),
        upstreamId: 'pred-1',
        input: {
          modelId: route.modelId,
          operation: 'text-to-video' as const,
          input: { prompt: 'Rain', resolution: '720p', duration: 5 },
        },
        route,
        deployment,
      };
      expect(await adapter.cancel!(ctx)).toEqual({
        status: 'confirmed_cancelled',
        nonBillableConfirmed: false,
      });
      expect(calls[0]).toEqual({
        url: 'https://api.replicate.com/v1/predictions/pred-1/cancel',
        method: 'POST',
        auth: 'Bearer r8_cancel',
      });
      expect(await adapter.cancel!(ctx)).toEqual({
        status: 'requested',
        nonBillableConfirmed: false,
      });
      expect(await adapter.cancel!(ctx)).toEqual({
        status: 'already_terminal',
        nonBillableConfirmed: false,
      });
    }

    // Runway intentionally omits upstream cancel because DELETE /v1/tasks/{id} deletes completed
    // tasks without refunding charges.
    {
      const adapter = createRunwayAdapter({
        env: { RUNWAYML_API_SECRET: 'rw-cancel' },
        fetch: vi.fn<typeof fetch>(),
      });
      expect(adapter.cancel).toBeUndefined();
    }
  });

  async function setupEngineFixture(options: {
    supportsCancel?: boolean;
    cancelImpl?: ProviderAdapter['cancel'];
    pollImpl?: ProviderAdapter['poll'];
    submitImpl?: ProviderAdapter['submit'];
  }) {
    const db = await isolatedEngineDatabase(sharedDatabaseUrl!, 'phase2_cancel');
    isolatedDatabases.push(db);
    const suffix = randomUUID();
    const routeId = `fixture/${suffix}/video`;
    const deploymentId = `fixture/${suffix}/region`;
    const source = { url: 'https://example.com/provider-docs', checkedAt: '2026-12-01' };
    const testCatalog: Catalog = {
      providers: [{ id: 'fixture', name: 'Fixture provider', website: source.url }],
      deployments: [
        {
          id: deploymentId,
          providerId: 'fixture',
          name: 'Fixture region',
          endpointRegion: 'ap-southeast-1',
          scope: 'regional',
          processingRegions: null,
          storageRegions: null,
          endpointTemplate: null,
          credentialEnv: null,
          source,
        },
      ],
      models: [
        {
          id: 'fixture/video',
          name: 'Fixture Video',
          creator: 'Fixture',
          authorProviderIds: ['fixture'],
          familyId: 'fixture',
          modality: 'video',
          aliases: [],
          openness: 'closed',
          license: 'Commercial',
          source,
          description: 'Fixture video model',
        },
      ],
      routes: [
        {
          id: routeId,
          modelId: 'fixture/video',
          deploymentId,
          upstreamModelId: 'fixture-v1',
          operations: ['text-to-video'],
          resolutions: ['720p'],
          durations: [5],
          fidelity: 'unknown',
          adapter: 'fal',
          status: 'documented',
          rates: [{ resolution: '720p', unit: 'output-second', usdMicros: 20 }],
          pricingSource: source,
          source,
        },
      ],
    };

    const adapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: () => true,
      submit: options.submitImpl ?? (async () => ({ upstreamId: `up-${randomUUID()}` })),
      poll: options.pollImpl ?? (async () => ({ status: 'running' })),
      ...(options.supportsCancel !== false && options.cancelImpl
        ? { cancel: options.cancelImpl }
        : {}),
    };

    const storage = privateStorageFixture();
    const delivery = {
      download: async () => privateInputBytesFixture('video/mp4').bytes,
    };
    const engine = db.bind(
      createEngine({
        databaseUrl: db.databaseUrl,
        catalog: testCatalog,
        adapters: [adapter],
        storage,
        delivery,
        pollIntervalMs: 0,
        planGeneration: (req) => ({
          modelId: req.modelId,
          operation: req.operation,
          selectedRouteId: routeId,
          estimateOnly: true,
          notices: [],
          candidates: [
            {
              routeId,
              deploymentId,
              providerId: 'fixture',
              endpointRegion: 'ap-southeast-1',
              scope: 'regional',
              estimatedCostMicros: 100,
              currency: 'USD',
              executable: true,
              reason: null,
              source,
              notices: [],
            },
          ],
        }),
      }),
    );
    engines.push(engine);
    await engine.initialize();
    const workspaceId = `ws-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 1_000);
    const input: GenerateInput = {
      modelId: 'fixture/video',
      operation: 'text-to-video',
      input: { prompt: 'Snowy forest', resolution: '720p', duration: 5 },
      billing: 'managed',
    };
    const app = await buildApp({
      engine,
      apiToken: 'phase2-token',
      workspaceId,
    });
    apps.push(app);
    return { engine, app, workspaceId, input, routeId };
  }

  it('cancels locally queued job synchronously with HTTP 200 and immediate credit release', async () => {
    const cancelSpy = vi.fn(async () => ({
      status: 'requested' as const,
      nonBillableConfirmed: false,
    }));
    const { engine, app, workspaceId, input } = await setupEngineFixture({
      cancelImpl: cancelSpy,
    });

    const submitted = await engine.submit({ workspaceId, idempotencyKey: 'q-1', input });
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 900,
      reservedMicros: 100,
    });

    const res = await app.inject({
      method: 'POST',
      url: `/v1/generations/${submitted.id}/cancel`,
      headers: { Authorization: 'Bearer phase2-token' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      id: submitted.id,
      status: 'cancelled',
      cancellationState: 'confirmed',
      settledMicros: 0,
    });
    expect(body.cancellationRequestedAt).toEqual(expect.any(String));
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 1_000,
      reservedMicros: 0,
    });
  });

  it('requests upstream cancel on running job with HTTP 202, holds credits until poll confirms non-billable cancellation, and records mr_attempts', async () => {
    const cancelContexts: Array<{ upstreamId: string; providerConnectionId?: string | null }> = [];
    let pollStep = 0;
    const { engine, app, workspaceId, input } = await setupEngineFixture({
      cancelImpl: async (ctx) => {
        cancelContexts.push({
          upstreamId: ctx.upstreamId,
          providerConnectionId: ctx.providerConnectionId,
        });
        return { status: 'requested', nonBillableConfirmed: false };
      },
      pollImpl: async () => {
        pollStep += 1;
        if (pollStep === 1) {
          return {
            status: 'running',
            progress: {
              phase: 'running',
              percent: null,
              source: 'provider',
              observedAt: new Date().toISOString(),
              providerPhase: 'processing',
              queuePosition: null,
            },
          };
        }
        return {
          status: 'cancelled',
          billedCostMicros: 0,
          supplierCostMicros: 0,
        };
      },
    });

    const submitted = await engine.submit({ workspaceId, idempotencyKey: 'run-cancel-1', input });
    // Submit to provider -> running with persisted upstreamId
    expect(await engine.workOnce()).toBe(true);
    const running = await engine.getJob(workspaceId, submitted.id);
    expect(running?.status).toBe('running');
    expect(running?.cancellationState).toBe('none');
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 900,
      reservedMicros: 100,
    });

    // POST /cancel returns HTTP 202 and holds credits
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${submitted.id}/cancel`,
      headers: { Authorization: 'Bearer phase2-token' },
    });
    expect(cancelRes.statusCode).toBe(202);
    expect(cancelRes.json()).toMatchObject({
      id: submitted.id,
      status: 'running',
      cancellationState: 'requested',
      settledMicros: null,
    });
    expect(cancelRes.json().cancellationRequestedAt).toEqual(expect.any(String));
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 900,
      reservedMicros: 100,
    });

    // Idempotent repeat cancel still returns HTTP 202
    const repeatRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${submitted.id}/cancel`,
      headers: { Authorization: 'Bearer phase2-token' },
    });
    expect(repeatRes.statusCode).toBe(202);

    // Worker tick 1: dispatches adapter.cancel() with frozen credential identity, polls still running -> credits STILL held!
    expect(await engine.workOnce()).toBe(true);
    expect(cancelContexts).toHaveLength(1);
    expect(cancelContexts[0]!.providerConnectionId).toBeTruthy();
    const attemptRow = (
      await engine.pool.query(
        'SELECT cancel_requested_at, cancel_attempt_count, cancel_response_status FROM mr_attempts WHERE job_id=$1 AND number=1',
        [submitted.id],
      )
    ).rows[0];
    expect(attemptRow.cancel_requested_at).not.toBeNull();
    expect(attemptRow.cancel_attempt_count).toBe(1);
    expect(attemptRow.cancel_response_status).toBe('requested');
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 900,
      reservedMicros: 100,
    });

    // Worker tick 2: does NOT re-call adapter.cancel(), polls confirmed cancelled with billedCostMicros=0 -> hold released!
    expect(await engine.workOnce()).toBe(true);
    expect(cancelContexts).toHaveLength(1);
    const finished = await engine.getJob(workspaceId, submitted.id);
    expect(finished).toMatchObject({
      status: 'cancelled',
      cancellationState: 'confirmed',
      settledMicros: 0,
    });
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 1_000,
      reservedMicros: 0,
    });
  });

  it('keeps reserved credits held when upstream confirms cancellation without verified zero billing (opaque provider)', async () => {
    const { engine, app, workspaceId, input } = await setupEngineFixture({
      cancelImpl: async () => ({ status: 'confirmed_cancelled', nonBillableConfirmed: false }),
      pollImpl: async () => ({
        status: 'cancelled',
        billedCostMicros: null,
        error: 'Provider cancelled task; billing requires reconciliation.',
      }),
    });

    const submitted = await engine.submit({ workspaceId, idempotencyKey: 'opaque-cancel', input });
    expect(await engine.workOnce()).toBe(true);

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${submitted.id}/cancel`,
      headers: { Authorization: 'Bearer phase2-token' },
    });
    expect(cancelRes.statusCode).toBe(202);

    // Worker dispatches cancel + polls cancelled with billedCostMicros: null -> credits STAY HELD!
    expect(await engine.workOnce()).toBe(true);
    const job = await engine.getJob(workspaceId, submitted.id);
    expect(job).toMatchObject({
      status: 'cancelled',
      cancellationState: 'confirmed',
      settledMicros: null,
    });
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 900,
      reservedMicros: 100,
    });
  });

  it('marks cancellationState rejected when upstream finishes succeeded before cancel takes effect', async () => {
    const { engine, app, workspaceId, input } = await setupEngineFixture({
      cancelImpl: async () => ({ status: 'already_terminal', nonBillableConfirmed: false }),
      pollImpl: async () => ({
        status: 'succeeded',
        billedCostMicros: 100,
        outputs: [
          {
            url: 'https://provider.example/output.mp4',
            mediaType: 'video/mp4',
            fidelity: 'unverified',
          },
        ],
      }),
    });

    const submitted = await engine.submit({ workspaceId, idempotencyKey: 'raced-cancel', input });
    expect(await engine.workOnce()).toBe(true);

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${submitted.id}/cancel`,
      headers: { Authorization: 'Bearer phase2-token' },
    });
    expect(cancelRes.statusCode).toBe(202);

    expect(await engine.workOnce()).toBe(true);
    const job = await engine.getJob(workspaceId, submitted.id);
    expect(job).toMatchObject({
      status: 'succeeded',
      cancellationState: 'rejected',
      settledMicros: 100,
    });
  });

  it('returns HTTP 409 for submission-unknown and unsupported adapters without releasing credits', async () => {
    // Unsupported adapter (no cancel method) while running -> 409
    {
      const { engine, app, workspaceId, input } = await setupEngineFixture({
        supportsCancel: false,
      });
      const submitted = await engine.submit({ workspaceId, idempotencyKey: 'no-cancel', input });
      expect(await engine.workOnce()).toBe(true);

      const res = await app.inject({
        method: 'POST',
        url: `/v1/generations/${submitted.id}/cancel`,
        headers: { Authorization: 'Bearer phase2-token' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('cancellation_unconfirmed');
      expect(await engine.getBalance(workspaceId)).toMatchObject({
        availableMicros: 900,
        reservedMicros: 100,
      });
    }

    // submission-unknown -> 409 even when adapter supports cancel
    {
      const { engine, app, workspaceId, input } = await setupEngineFixture({
        submitImpl: async () => {
          throw new Error('Socket closed mid-submit');
        },
        cancelImpl: async () => ({ status: 'requested', nonBillableConfirmed: false }),
      });
      const submitted = await engine.submit({ workspaceId, idempotencyKey: 'sub-unk', input });
      expect(await engine.workOnce()).toBe(true);
      expect((await engine.getJob(workspaceId, submitted.id))?.status).toBe('submission-unknown');

      const res = await app.inject({
        method: 'POST',
        url: `/v1/generations/${submitted.id}/cancel`,
        headers: { Authorization: 'Bearer phase2-token' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('cancellation_unconfirmed');
      expect(await engine.getBalance(workspaceId)).toMatchObject({
        availableMicros: 900,
        reservedMicros: 100,
      });
    }
  });

  it('cancels locally queued Runway jobs at HTTP 200 and refuses running Runway cancel with HTTP 409 without issuing destructive DELETE', async () => {
    const db = await isolatedEngineDatabase(sharedDatabaseUrl!, 'phase2_runway_cancel');
    isolatedDatabases.push(db);
    const { route, deployment } = routeFixture('runway-undisclosed/kling-kling-4.0');
    const runwayCalls: Array<{ method: string; url: string }> = [];

    const runwayAdapter = createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-e2e-secret' },
      fetch: async (url, init) => {
        const method = init?.method ?? 'GET';
        const urlStr = String(url);
        runwayCalls.push({ method, url: urlStr });
        if (method === 'POST' && urlStr.endsWith('/v1/text_to_video')) {
          return jsonResponse({ id: 'rw-task-1' }, 200);
        }
        if (method === 'GET' && urlStr.endsWith('/v1/tasks/rw-task-1')) {
          return jsonResponse(
            {
              id: 'rw-task-1',
              status: 'SUCCEEDED',
              output: ['https://cdn.example/runway-paid-video.mp4'],
            },
            200,
          );
        }
        throw new Error(`Unexpected Runway request ${method} ${urlStr}`);
      },
    });

    const storage = privateStorageFixture();
    const delivery = {
      download: async () => privateInputBytesFixture('video/mp4').bytes,
    };
    const engine = db.bind(
      createEngine({
        databaseUrl: db.databaseUrl,
        catalog,
        adapters: [runwayAdapter],
        storage,
        delivery,
        pollIntervalMs: 0,
      }),
    );
    engines.push(engine);
    await engine.initialize();

    const workspaceId = `ws-runway-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 5_000_000);
    const app = await buildApp({
      engine,
      apiToken: 'runway-token',
      workspaceId,
    });
    apps.push(app);

    const runwayInput: GenerateInput = {
      modelId: route.modelId,
      routeId: route.id,
      operation: 'text-to-video',
      input: { prompt: 'Ocean waves at dusk', resolution: '720p', duration: 5 },
      billing: 'managed',
    };

    // 1. Locally queued Runway job cancels cleanly at HTTP 200 with immediate credit release and zero upstream calls.
    const queuedJob = await engine.submit({
      workspaceId,
      idempotencyKey: 'rw-cancel-queued',
      input: runwayInput,
    });
    const queuedCancelRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${queuedJob.id}/cancel`,
      headers: { Authorization: 'Bearer runway-token' },
    });
    expect(queuedCancelRes.statusCode).toBe(200);
    expect(queuedCancelRes.json()).toMatchObject({
      status: 'cancelled',
      cancellationState: 'confirmed',
      settledMicros: 0,
    });
    expect(runwayCalls).toHaveLength(0);
    expect(await engine.getBalance(workspaceId)).toMatchObject({
      availableMicros: 5_000_000,
      reservedMicros: 0,
    });

    // 2. Running Runway job refuses upstream cancel with HTTP 409, issues NO DELETE, preserves credits hold,
    // and completes cleanly when polled so a paid video is never destroyed.
    const runningJob = await engine.submit({
      workspaceId,
      idempotencyKey: 'rw-cancel-running',
      input: runwayInput,
    });
    const balanceAfterSubmit = await engine.getBalance(workspaceId);
    expect(balanceAfterSubmit.reservedMicros).toBeGreaterThan(0);

    expect(await engine.workOnce()).toBe(true);
    expect((await engine.getJob(workspaceId, runningJob.id))?.status).toBe('running');

    const runningCancelRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${runningJob.id}/cancel`,
      headers: { Authorization: 'Bearer runway-token' },
    });
    expect(runningCancelRes.statusCode).toBe(409);
    expect(runningCancelRes.json().error.code).toBe('cancellation_unconfirmed');
    expect(runwayCalls.some((call) => call.method === 'DELETE')).toBe(false);
    expect(await engine.getBalance(workspaceId)).toEqual(balanceAfterSubmit);

    // Subsequent poll completes the Runway task normally and private delivery stores its video intact.
    expect(await engine.workOnce()).toBe(true);
    expect(await engine.recoverDeliveryOnce()).toBe(true);
    expect(runwayCalls.some((call) => call.method === 'DELETE')).toBe(false);
    expect(runwayCalls[0]).toEqual({
      method: 'POST',
      url: 'https://api.dev.runwayml.com/v1/text_to_video',
    });
    expect(
      runwayCalls
        .slice(1)
        .every(
          (call) =>
            call.method === 'GET' && call.url === 'https://api.dev.runwayml.com/v1/tasks/rw-task-1',
        ),
    ).toBe(true);
    const completed = await engine.getJob(workspaceId, runningJob.id);
    expect(completed).toMatchObject({
      status: 'succeeded',
      deliveryStatus: 'available',
      cancellationState: 'none',
    });
    expect(completed?.outputs).toHaveLength(1);
    expect(deployment.providerId).toBe('runway');
  });
});
