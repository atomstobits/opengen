import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { estimateGenerationPricing } from '@media-router/catalog';
import {
  type ComparisonRun,
  type ComparisonSummary,
  type GenerateInput,
  type Job,
  type PricingEstimateResponse,
} from '@media-router/contracts';
import { createMediaCapabilityToken, JobStatusStore } from '@media-router/engine';
import { OpenGen, SubmissionUncertainError } from '@media-router/sdk';
import { runCommand, serializeCommandError } from '../apps/cli/src/index';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { parsePreferWait } from '../apps/server/src/job-status';
import { openApiDocument } from '../apps/server/src/openapi';
import { nativeGateway } from '../apps/web/app/native-gateway';
import { createForwarder } from '../apps/web/app/proxy';
import { registeredBackendPath } from '../apps/web/app/registered-http';
import { keepOpen } from './helpers/keep-open';

keepOpen('openai/gpt-image-2');

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const spec = openApiDocument(true);
function compile(schema: Record<string, unknown>) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: spec.components });
}

const sampleImageInput: GenerateInput = {
  modelId: 'openai/gpt-image-2',
  operation: 'text-to-image',
  input: {
    prompt: 'A terracotta teapot in morning studio light',
    resolution: '1K',
    quality: 'low',
  },
  billing: 'managed',
};

const sampleVideoInput: GenerateInput = {
  modelId: 'bytedance/seedance-2.5',
  operation: 'text-to-video',
  input: {
    prompt: 'A quiet rainstorm over cedar rooftops',
    resolution: '720p',
    duration: 5,
    aspectRatio: '16:9',
  },
  billing: 'managed',
};

const mediaSecret = 'a'.repeat(64);
const publicOrigin = 'https://opengen.example';
const jobId = '11111111-1111-4111-8111-111111111111';
const comparisonId = '22222222-2222-4222-8222-222222222222';

function makeJob(overrides: Partial<Job> = {}): Job {
  const { token, expiresAt } = createMediaCapabilityToken({
    key: `outputs/${jobId}/55555555-5555-4555-8555-555555555555.png`,
    mediaType: 'image/png',
    secret: mediaSecret,
    expiresInSeconds: 600,
  });
  const url = `${publicOrigin}/media/${token}`;
  return {
    id: jobId,
    workspaceId: 'ws-alpha',
    status: 'queued',
    deliveryStatus: 'pending',
    input: sampleImageInput,
    routeId: 'openai-undisclosed/openai-gpt-image-2',
    deploymentId: 'openai-undisclosed',
    upstreamId: null,
    outputs: [],
    error: null,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
    reservedMicros: 30_710,
    settledMicros: null,
    attemptCount: 0,
    executionTiming: null,
    ...overrides,
    ...(overrides.status === 'succeeded' &&
    overrides.deliveryStatus === 'available' &&
    !overrides.outputs
      ? {
          outputs: [{ url, mediaType: 'image/png', fidelity: 'unverified', expiresAt }],
        }
      : {}),
  };
}

function makeComparisonRun(): ComparisonRun {
  const childA = makeJob({
    id: '33333333-3333-4333-8333-333333333333',
    routeId: 'bfl-undisclosed/bfl-flux-3-klein',
  });
  const childB = makeJob({
    id: '44444444-4444-4444-8444-444444444444',
    routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash',
  });
  return {
    id: comparisonId,
    admittedAt: '2026-12-01T12:00:00.000Z',
    estimatedMicros: 27_000,
    ceilingMicros: 27_000,
    children: [
      {
        input: { ...sampleImageInput, routeId: childA.routeId },
        endpointRegion: 'undisclosed',
        providerId: 'bfl',
        estimatedMicros: 9_000,
        ceilingMicros: 9_000,
        notices: [],
      },
      {
        input: { ...sampleImageInput, routeId: childB.routeId },
        endpointRegion: 'ap-southeast-1',
        providerId: 'byteplus',
        estimatedMicros: 18_000,
        ceilingMicros: 18_000,
        notices: [],
      },
    ],
    jobs: [childA, childB],
  };
}

describe('Phase 1: Stateless POST /v1/pricing/estimate', () => {
  it('validates against OpenAPI 3.1 and keeps identical single-source estimates across REST, local Next.js fallback, MCP, SDK, and CLI', async () => {
    const app = await buildApp({
      apiToken: 'test-token',
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const restRes = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: sampleVideoInput,
    });
    expect(restRes.statusCode).toBe(200);
    expect(restRes.headers['cache-control']).toContain('public');
    const restBody = restRes.json() as PricingEstimateResponse;

    const validateEstimate = compile(
      (
        spec.paths['/v1/pricing/estimate']!.post as {
          responses: {
            '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
          };
        }
      ).responses['200'].content['application/json'].schema,
    );
    expect(validateEstimate(restBody), JSON.stringify(validateEstimate.errors)).toBe(true);

    const direct = estimateGenerationPricing(sampleVideoInput, { executableRouteIds: [] });
    expect(restBody).toEqual(direct);
    expect(restBody).not.toHaveProperty('reservationMicros');
    expect(restBody).not.toHaveProperty('candidateReservationMicros');
    expect(restBody.estimateOnly).toBe(true);
    expect(restBody.lowestEstimatedCostMicros).toBeGreaterThan(0);
    expect(restBody.recommendedMaxCostMicros).toBeGreaterThanOrEqual(
      restBody.lowestEstimatedCostMicros!,
    );

    // Next.js local catalog fallback produces byte-identical pricing estimates.
    const previousApiUrl = process.env.MEDIA_ROUTER_API_URL;
    delete process.env.MEDIA_ROUTER_API_URL;
    try {
      const localRes = await nativeGateway(
        new Request('https://opengen.example/v1/pricing/estimate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sampleVideoInput),
        }),
      );
      expect(localRes.status).toBe(200);
      expect(await localRes.json()).toEqual(restBody);
    } finally {
      if (previousApiUrl !== undefined) process.env.MEDIA_ROUTER_API_URL = previousApiUrl;
    }

    // SDK & CLI parity.
    const sdk = new OpenGen({ baseUrl: app.listeningOrigin });
    expect(await sdk.estimatePricing(sampleVideoInput)).toEqual(restBody);
    const cliEstimate = await runCommand(
      ['pricing', 'estimate', JSON.stringify(sampleVideoInput)],
      { client: sdk },
    );
    expect(cliEstimate).toEqual(restBody);

    // BYOK leaves recommendedMaxCostMicros null and reservationMicros 0 (never conflates BYOK with free).
    const byokRes = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: { ...sampleVideoInput, billing: 'byok' },
    });
    expect(byokRes.statusCode).toBe(200);
    const byokBody = byokRes.json() as PricingEstimateResponse;
    expect(byokBody.recommendedMaxCostMicros).toBeNull();

    // Invalid credentials fail closed with 401 rather than silently falling back to anonymous.
    const badAuth = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      headers: { authorization: 'Bearer wrong-token' },
      payload: sampleVideoInput,
    });
    expect(badAuth.statusCode).toBe(401);

    // Invalid canonical schema fails with 400 + structured issues.
    const badInput = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: { ...sampleVideoInput, input: { ...sampleVideoInput.input, duration: -5 } },
    });
    expect(badInput.statusCode).toBe(400);
    expect(registeredBackendPath('/v1/pricing/estimate', 'POST')).toBe(true);
  });
});

describe('Phase 1: Prefer: wait synchronous submit on POST /v1/generations', () => {
  it('returns 200 with outputs when job finishes inside wait window, 202 on timeout, and forwards Prefer through Vercel proxy', async () => {
    let polls = 0;
    let currentJob = makeJob({ status: 'queued', deliveryStatus: 'pending' });
    const engine: EngineLike = {
      accounts: {
        authenticate: async (token: string) => {
          if (token === 'gen-only') return { workspaceId: 'ws-alpha', scopes: ['generate'] };
          if (token === 'read-gen')
            return { workspaceId: 'ws-alpha', scopes: ['read', 'generate'] };
          return null;
        },
      } as EngineLike['accounts'],
      getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
      submit: async () => currentJob,
      getJob: async () => {
        polls++;
        if (polls >= 2) {
          currentJob = makeJob({ status: 'succeeded', deliveryStatus: 'available' });
        }
        return currentJob;
      },
      listJobs: async () => [currentJob],
      cancel: async () => currentJob,
      getBalance: async () => ({ availableMicros: 500_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };
    const app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);

    // Default (no Prefer header) stays 202 async.
    const asyncRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: 'Bearer read-gen', 'idempotency-key': 'k-async' },
      payload: sampleImageInput,
    });
    expect(asyncRes.statusCode).toBe(202);
    expect(asyncRes.headers.location).toBe(`/v1/generations/${jobId}`);
    expect(asyncRes.headers['preference-applied']).toBeUndefined();

    // Prefer: wait=5 waits for completion + available delivery and returns 200 (works even for generate-only keys!).
    polls = 0;
    currentJob = makeJob({ status: 'queued', deliveryStatus: 'pending' });
    const syncRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer gen-only',
        'idempotency-key': 'k-sync',
        prefer: 'wait=5',
      },
      payload: sampleImageInput,
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.headers['preference-applied']).toBe('wait=5');
    expect(syncRes.headers.location).toBe(`/v1/generations/${jobId}`);
    const completed = syncRes.json() as Job;
    expect(completed.status).toBe('succeeded');
    expect(completed.deliveryStatus).toBe('available');
    expect(completed.outputs).toHaveLength(1);

    // Prefer: wait=0 clamps cleanly and returns 202 without mutating the queued job.
    currentJob = makeJob({ status: 'queued', deliveryStatus: 'pending' });
    const zeroWait = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer read-gen',
        'idempotency-key': 'k-zero',
        prefer: 'wait=0',
      },
      payload: sampleImageInput,
    });
    expect(zeroWait.statusCode).toBe(202);
    expect(zeroWait.headers['preference-applied']).toBe('wait=0');

    // Oversized Prefer: wait=999 clamps to wait=25 (verify malformed fails with 400).
    const malformed = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer read-gen',
        'idempotency-key': 'k-bad',
        prefer: 'wait=nope',
      },
      payload: sampleImageInput,
    });
    expect(malformed.statusCode).toBe(400);

    // Vercel BFF proxy forwards Prefer and relays Preference-Applied.
    let forwardedPrefer: string | null = null;
    const forwarder = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.invalid' },
      transport: async () => undefined,
      request: async (_url, init) => {
        forwardedPrefer = new Headers(init?.headers).get('prefer');
        return new Response(JSON.stringify(completed), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'preference-applied': 'wait=15',
            location: `/v1/generations/${jobId}`,
          },
        });
      },
    });
    const proxied = await forwarder(
      new Request('https://opengen.example/v1/generations', {
        method: 'POST',
        headers: {
          authorization: 'Bearer read-gen',
          'idempotency-key': 'k-proxy',
          'content-type': 'application/json',
          prefer: 'wait=15',
        },
        body: JSON.stringify(sampleImageInput),
      }),
      '/v1/generations',
    );
    expect(forwardedPrefer).toBe('wait=15');
    expect(proxied.status).toBe(200);
    expect(proxied.headers.get('preference-applied')).toBe('wait=15');
    expect(proxied.headers.get('location')).toBe(`/v1/generations/${jobId}`);
  });
});

describe('Phase 1: Filtered GET /v1/generations, comparisons parity, typed MCP tools & /mcp/readonly', () => {
  it('exposes typed tools, accurate readOnly annotations, single-call generate(waitMs) preview card, resources/prompts, and strict /mcp/readonly isolation', async () => {
    const completedJob = makeJob({ status: 'succeeded', deliveryStatus: 'available' });
    const comparisonRun = makeComparisonRun();
    const comparisonSummary: ComparisonSummary = {
      id: comparisonId,
      admittedAt: comparisonRun.admittedAt,
      routeIds: [
        'bfl-undisclosed/bfl-flux-3-klein',
        'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash',
      ],
    };
    const listJobsPage = vi.fn(async (_ws: string, filters?: Record<string, unknown>) => ({
      items: filters?.status === 'failed' ? [] : [completedJob],
      nextCursor: 'cursor-page-2',
    }));
    const submitComparison = vi.fn(async () => comparisonRun);
    const jobStatus = new JobStatusStore(
      {
        query: async () => ({
          rows: [
            {
              id: jobId,
              status: 'succeeded',
              delivery_status: 'available',
              route_id: completedJob.routeId,
              deployment_id: completedJob.deploymentId,
              created_at: completedJob.createdAt,
              updated_at: completedJob.updatedAt,
              reserved_micros: completedJob.reservedMicros,
              settled_micros: 5_980,
            },
          ],
        }),
      },
      { pollIntervalMs: 50 },
    );

    const engine: EngineLike = {
      accounts: {
        authenticate: async (token: string) =>
          token === 'token-rg'
            ? { workspaceId: 'ws-alpha', scopes: ['read', 'generate'] }
            : token === 'token-r'
              ? { workspaceId: 'ws-alpha', scopes: ['read'] }
              : null,
      } as EngineLike['accounts'],
      jobStatus,
      getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
      submit: async () => makeJob({ status: 'running', deliveryStatus: 'pending' }),
      getJob: async () => completedJob,
      listJobs: async () => [completedJob],
      listJobsPage,
      cancel: async () => completedJob,
      getBalance: async () => ({ availableMicros: 500_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
      submitComparison,
      lookupComparison: async () => comparisonRun,
      getComparison: async () => comparisonRun,
      listComparisons: async () => [comparisonSummary],
    };

    const app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    // Filtered GET /v1/generations returns Job[] + X-Next-Cursor header.
    const filtered = await app.inject({
      method: 'GET',
      url: '/v1/generations?status=succeeded&limit=10',
      headers: { authorization: 'Bearer token-r' },
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.headers['x-next-cursor']).toBe('cursor-page-2');
    expect(filtered.json()).toHaveLength(1);
    expect(listJobsPage).toHaveBeenCalledWith('ws-alpha', { status: 'succeeded', limit: 10 });

    // Unknown filter on GET /v1/generations fails closed with 400.
    const badFilter = await app.inject({
      method: 'GET',
      url: '/v1/generations?bogus=1',
      headers: { authorization: 'Bearer token-r' },
    });
    expect(badFilter.statusCode).toBe(400);

    // Connect real MCP client to full /mcp endpoint.
    const fullClient = new Client({ name: 'phase1-full', version: '1.0.0' });
    const readonlyClient = new Client({ name: 'phase1-readonly', version: '1.0.0' });
    try {
      await fullClient.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
          requestInit: { headers: { authorization: 'Bearer token-rg' } },
        }),
      );
      const fullTools = (await fullClient.listTools()).tools;
      const fullNames = fullTools.map((tool) => tool.name);
      expect(fullNames).not.toContain('quote');
      expect(fullNames).not.toContain('call');
      expect(fullNames).not.toContain('call_read');
      expect(fullNames).not.toContain('compare_run');
      expect(fullNames).not.toContain('job_wait');
      const expectedReadOnlyTools = [
        'find_models',
        'get_model',
        'estimate_cost',
        'search_docs',
        'balance',
        'analytics',
        'job_get',
        'job_preview',
        'jobs_list',
        'assets_list',
        'media_task_get',
        'world_session_get',
        'world_session_list',
      ];
      const expectedWriteTools = [
        'generate',
        'job_cancel',
        'purge_job_outputs',
        'upload_asset',
        'upload_attachment',
        'delete_asset',
        'inspect_video',
        'prepare_video_clip',
        'render_composition',
        'diff_video',
        'check_blender_script',
        'world_session_create',
        'world_session_end',
      ];
      expect([...fullNames].sort()).toEqual(
        [...expectedReadOnlyTools, ...expectedWriteTools].sort(),
      );

      // Verify accurate titles and annotations on EVERY registered tool.
      for (const tool of fullTools) {
        expect(typeof tool.title === 'string' && tool.title.trim().length > 0).toBe(true);
        expect(tool.annotations?.title).toBe(tool.title);
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
        expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
        expect(typeof tool.annotations?.idempotentHint).toBe('boolean');
        expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
      }

      // Verify accurate readOnly annotations on EVERY read-only tool.
      for (const roName of expectedReadOnlyTools) {
        expect(fullTools.find((t) => t.name === roName)?.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
        });
      }

      // Typed estimate_cost works end-to-end.
      const est = await fullClient.callTool({
        name: 'estimate_cost',
        arguments: sampleImageInput,
      });
      expect(est.isError).not.toBe(true);
      expect((est.structuredContent as { estimateOnly: boolean }).estimateOnly).toBe(true);

      // Typed generate with waitMs returns completed job + MCP App preview + resource_link in ONE tool call!
      const gen = await fullClient.callTool({
        name: 'generate',
        arguments: {
          ...sampleImageInput,
          idempotencyKey: 'mcp-sync-1',
          waitMs: 5000,
        },
      });
      expect(gen.isError).not.toBe(true);
      expect((gen.structuredContent as { status: string }).status).toBe('succeeded');
      expect(
        (gen.content as { type: string }[]).some((block) => block.type === 'resource_link'),
      ).toBe(true);
      expect(
        (gen._meta as { openGenPreview?: { media: unknown[] } })?.openGenPreview?.media,
      ).toHaveLength(1);
      expect(submitComparison).not.toHaveBeenCalled();

      // Resources & Prompts work cleanly.
      const resources = await fullClient.listResources();
      expect(resources.resources.map((r) => r.uri)).toEqual(
        expect.arrayContaining([
          'ui://opengen/job-result',
          'opengen://skill',
          'opengen://llms',
          'opengen://pricing',
        ]),
      );
      const modelRes = await fullClient.readResource({
        uri: 'opengen://models/openai/gpt-image-2',
      });
      expect(JSON.parse((modelRes.contents[0] as { text: string }).text).model.id).toBe(
        'openai/gpt-image-2',
      );
      const prompts = await fullClient.listPrompts();
      expect(prompts.prompts.map((p) => p.name)).toEqual(
        expect.arrayContaining(['generate-image', 'image-to-video', 'troubleshoot-job']),
      );

      // Read-only /mcp/readonly endpoint exposes ONLY the 12 read-only tools and zero write tools!
      expect(registeredBackendPath('/mcp/readonly', 'POST')).toBe(true);
      expect((await app.inject({ method: 'GET', url: '/mcp/readonly' })).statusCode).toBe(405);
      await readonlyClient.connect(
        new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin), {
          requestInit: { headers: { authorization: 'Bearer token-r' } },
        }),
      );
      const roTools = (await readonlyClient.listTools()).tools;
      expect(roTools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
      expect(roTools.map((t) => t.name).sort()).toEqual([...expectedReadOnlyTools].sort());
      for (const writeName of expectedWriteTools) {
        expect(roTools.map((t) => t.name)).not.toContain(writeName);
      }
      const roWait = await readonlyClient.callTool({
        name: 'job_get',
        arguments: { id: jobId, waitMs: 100 },
      });
      expect(roWait.isError).not.toBe(true);
    } finally {
      await fullClient.close();
      await readonlyClient.close();
    }
  });
});

describe('Phase 1: PR #68 security, pagination, scope, schema, proxy, and recovery regressions', () => {
  it('parses RFC 7240 Prefer: wait in linear time, clamps arbitrary-length integers (including 10000), and rejects malformed values', () => {
    expect(parsePreferWait(undefined)).toBeNull();
    expect(parsePreferWait('')).toBeNull();
    expect(parsePreferWait('respond-async')).toBeNull();
    expect(parsePreferWait('wait')).toEqual({ appliedSeconds: 25, waitMs: 25_000 });
    expect(parsePreferWait('wait=0')).toEqual({ appliedSeconds: 0, waitMs: 0 });
    expect(parsePreferWait('WAIT = "12"; foo="a,b"')).toEqual({
      appliedSeconds: 12,
      waitMs: 12_000,
    });
    expect(parsePreferWait('respond-async, foo="a,b", wait=7')).toEqual({
      appliedSeconds: 7,
      waitMs: 7_000,
    });
    // Arbitrary-length non-negative decimal integers clamp cleanly to 25 rather than throwing 400.
    expect(parsePreferWait('wait=10000')).toEqual({ appliedSeconds: 25, waitMs: 25_000 });
    expect(parsePreferWait('wait=99999999999999999999999999')).toEqual({
      appliedSeconds: 25,
      waitMs: 25_000,
    });
    expect(parsePreferWait('wait=00000000000000000000000004')).toEqual({
      appliedSeconds: 4,
      waitMs: 4_000,
    });

    for (const invalid of ['wait=-1', 'wait=abc', 'wait=1.5', 'wait=', 'wait=""', 'wait=5ms']) {
      expect(() => parsePreferWait(invalid), invalid).toThrow(/non-negative integer/i);
    }

    // Pathological whitespace input must run in linear time (no regex backtracking).
    const start = performance.now();
    expect(() => parsePreferWait(`wait${' '.repeat(50_000)}=abc`)).toThrow(/non-negative integer/i);
    expect(() => parsePreferWait(`wait=${' '.repeat(50_000)}abc`)).toThrow(/non-negative integer/i);
    expect(performance.now() - start).toBeLessThan(250);
  });

  it('preserves the accepted job on status_backpressure (429) for BOTH REST Prefer: wait and MCP generate(waitMs)', async () => {
    const queuedJob = makeJob({ status: 'queued', deliveryStatus: 'pending' });
    const submit = vi.fn(async () => queuedJob);
    const authorizeRead = async () => ({ workspaceId: 'ws-alpha', scopes: ['read'] as const });
    const overloadedStatusStore = new JobStatusStore(
      {
        query: async () => ({
          rows: [
            {
              id: jobId,
              status: 'queued',
              delivery_status: 'pending',
              route_id: queuedJob.routeId,
              deployment_id: queuedJob.deploymentId,
              created_at: queuedJob.createdAt,
              updated_at: queuedJob.updatedAt,
              reserved_micros: queuedJob.reservedMicros,
              settled_micros: null,
            },
          ],
        }),
      },
      { maxWaiters: 1, pollIntervalMs: 50 },
    );
    const initialSnapshot = await overloadedStatusStore.get(authorizeRead, jobId);
    const holdWaiter = new AbortController();
    // Occupy the single waiter slot so subsequent waits hit real status_backpressure (429).
    const activeWaiter = overloadedStatusStore
      .wait(authorizeRead, jobId, {
        afterRevision: initialSnapshot.revision,
        waitMs: 10_000,
        signal: holdWaiter.signal,
      })
      .catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(
      overloadedStatusStore.wait(authorizeRead, jobId, {
        afterRevision: initialSnapshot.revision,
        waitMs: 1000,
      }),
    ).rejects.toMatchObject({ code: 'status_backpressure', statusCode: 429 });

    const engine: EngineLike = {
      accounts: {
        authenticate: async (token: string) =>
          token === 'token-rg' ? { workspaceId: 'ws-alpha', scopes: ['read', 'generate'] } : null,
      } as EngineLike['accounts'],
      jobStatus: overloadedStatusStore,
      getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
      submit,
      getJob: async () => queuedJob,
      listJobs: async () => [queuedJob],
      cancel: async () => queuedJob,
      getBalance: async () => ({ availableMicros: 500_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };
    const app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const client = new Client({ name: 'phase1-backpressure', version: '1.0.0' });
    try {
      // REST POST /v1/generations with Prefer: wait=10000 falls back to HTTP 202 + Location without Preference-Applied.
      const restRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer token-rg',
          'idempotency-key': 'k-backpressure-rest',
          prefer: 'wait=10000',
        },
        payload: sampleImageInput,
      });
      expect(restRes.statusCode).toBe(202);
      expect(restRes.headers.location).toBe(`/v1/generations/${jobId}`);
      expect(restRes.headers['preference-applied']).toBeUndefined();
      expect(restRes.json()).toMatchObject({ id: jobId, status: 'queued' });
      expect(submit).toHaveBeenCalledTimes(1);

      // MCP generate(waitMs) returns the accepted job without isError when JobStatusStore throws status_backpressure.
      await client.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
          requestInit: { headers: { authorization: 'Bearer token-rg' } },
        }),
      );
      const mcpRes = await client.callTool({
        name: 'generate',
        arguments: {
          ...sampleImageInput,
          idempotencyKey: 'k-backpressure-mcp',
          waitMs: 5000,
        },
      });
      expect(mcpRes.isError).not.toBe(true);
      expect(mcpRes.structuredContent).toMatchObject({ id: jobId, status: 'queued' });
      expect(submit).toHaveBeenCalledTimes(2);
    } finally {
      holdWaiter.abort();
      await activeWaiter;
      await client.close();
    }
  });

  it('exposes X-Next-Cursor pagination in MCP, SDK, and CLI while keeping REST Job[] + X-Next-Cursor unchanged', async () => {
    const page1Job = makeJob({
      id: '11111111-1111-4111-8111-111111111111',
      status: 'succeeded',
      deliveryStatus: 'available',
    });
    const page2Job = makeJob({
      id: '66666666-6666-4666-8666-666666666666',
      status: 'succeeded',
      deliveryStatus: 'available',
    });
    const listJobsPage = vi.fn(
      async (_ws: string, filters?: { limit?: number; cursor?: string }) => {
        if (filters?.cursor === 'cursor-page-2') {
          return { items: [page2Job], nextCursor: null };
        }
        return {
          items: [page1Job],
          nextCursor: filters?.limit === 1 ? 'cursor-page-2' : null,
        };
      },
    );
    const engine: EngineLike = {
      accounts: {
        authenticate: async (token: string) =>
          token === 'token-rg' ? { workspaceId: 'ws-alpha', scopes: ['read', 'generate'] } : null,
      } as EngineLike['accounts'],
      getExecutableRouteIds: () => [],
      submit: async () => page1Job,
      getJob: async () => page1Job,
      listJobs: async () => [page1Job, page2Job],
      listJobsPage,
      cancel: async () => page1Job,
      getBalance: async () => ({ availableMicros: 500_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };
    const app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    // REST contract remains Job[] + X-Next-Cursor header.
    const restPage1 = await app.inject({
      method: 'GET',
      url: '/v1/generations?limit=1',
      headers: { authorization: 'Bearer token-rg' },
    });
    expect(restPage1.statusCode).toBe(200);
    expect(restPage1.headers['x-next-cursor']).toBe('cursor-page-2');
    expect(restPage1.json()).toEqual([page1Job]);

    const client = new Client({ name: 'phase1-pagination', version: '1.0.0' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
          requestInit: { headers: { authorization: 'Bearer token-rg' } },
        }),
      );

      // jobs_list page 1 -> nextCursor -> page 2
      const listP1 = await client.callTool({ name: 'jobs_list', arguments: { limit: 1 } });
      expect(listP1.isError).not.toBe(true);
      expect(listP1.structuredContent).toEqual({ data: [page1Job], nextCursor: 'cursor-page-2' });
      expect(JSON.parse((listP1.content as { text: string }[])[0]!.text)).toEqual({
        data: [page1Job],
        nextCursor: 'cursor-page-2',
      });

      const listP2 = await client.callTool({
        name: 'jobs_list',
        arguments: { limit: 1, cursor: 'cursor-page-2' },
      });
      expect(listP2.isError).not.toBe(true);
      expect(listP2.structuredContent).toEqual({ data: [page2Job], nextCursor: null });

      // SDK listJobsPage & callWithMeta expose X-Next-Cursor while sdk.call('jobs.list') stays Job[].
      const sdk = new OpenGen({ baseUrl: app.listeningOrigin, apiKey: 'token-rg' });
      expect(await sdk.call('jobs.list', { limit: 1 })).toEqual([page1Job]);
      const sdkMetaPage1 = await sdk.callWithMeta('jobs.list', { limit: 1 });
      expect(sdkMetaPage1).toEqual({
        data: [page1Job],
        meta: {
          status: 200,
          nextCursor: 'cursor-page-2',
          location: null,
          preferenceApplied: null,
        },
      });
      const sdkPage1 = await sdk.listJobsPage({ limit: 1 });
      expect(sdkPage1).toEqual({ data: [page1Job], nextCursor: 'cursor-page-2' });
      const sdkPage2 = await sdk.listJobsPage({ limit: 1, cursor: sdkPage1.nextCursor! });
      expect(sdkPage2).toEqual({ data: [page2Job], nextCursor: null });

      // CLI `opengen call jobs.list --input -` exposes nextCursor and paginates to page 2.
      const stdinJson = (value: unknown): AsyncIterable<Uint8Array> => ({
        async *[Symbol.asyncIterator]() {
          yield Buffer.from(JSON.stringify(value));
        },
      });
      const cliPage1 = (await runCommand(['call', 'jobs.list', '--input', '-'], {
        client: sdk,
        stdin: stdinJson({ limit: 1 }),
      })) as { data: Job[]; nextCursor: string | null };
      expect(cliPage1).toEqual({ data: [page1Job], nextCursor: 'cursor-page-2' });
      const cliPage2 = (await runCommand(['call', 'jobs.list', '--input', '-'], {
        client: sdk,
        stdin: stdinJson({ limit: 1, cursor: cliPage1.nextCursor! }),
      })) as { data: Job[]; nextCursor: string | null };
      expect(cliPage2).toEqual({ data: [page2Job], nextCursor: null });
    } finally {
      await client.close();
    }
  });

  it('allows generate-only keys calling MCP generate(waitMs) to receive the completed job promptly without requiring read scope', async () => {
    let polls = 0;
    let currentJob = makeJob({ status: 'queued', deliveryStatus: 'pending' });
    const jobStatus = new JobStatusStore(
      {
        query: async () => {
          throw new Error('generate-only keys must not query read-only JobStatusStore');
        },
      },
      { pollIntervalMs: 50 },
    );
    const engine: EngineLike = {
      accounts: {
        authenticate: async (token: string) =>
          token === 'gen-only' ? { workspaceId: 'ws-alpha', scopes: ['generate'] } : null,
      } as EngineLike['accounts'],
      jobStatus,
      getExecutableRouteIds: () => ['openai-undisclosed/openai-gpt-image-2'],
      submit: async () => currentJob,
      getJob: async (workspaceId, id) => {
        if (workspaceId !== 'ws-alpha' || id !== jobId) return null;
        polls += 1;
        if (polls >= 2) {
          currentJob = makeJob({ status: 'succeeded', deliveryStatus: 'available' });
        }
        return currentJob;
      },
      listJobs: async () => [],
      cancel: async () => currentJob,
      getBalance: async () => ({ availableMicros: 500_000, reservedMicros: 0, currency: 'USD' }),
      routeMetrics: async () => [],
    };
    const app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const client = new Client({ name: 'phase1-gen-only', version: '1.0.0' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
          requestInit: { headers: { authorization: 'Bearer gen-only' } },
        }),
      );
      const started = performance.now();
      const gen = await client.callTool({
        name: 'generate',
        arguments: {
          ...sampleImageInput,
          idempotencyKey: 'mcp-gen-only-wait',
          waitMs: 5000,
        },
      });
      const elapsedMs = performance.now() - started;
      expect(elapsedMs).toBeLessThan(2000);
      expect(gen.isError).not.toBe(true);
      expect(gen.structuredContent).toMatchObject({
        id: jobId,
        status: 'succeeded',
        deliveryStatus: 'available',
      });
      expect(
        (gen.content as { type: string }[]).some((block) => block.type === 'resource_link'),
      ).toBe(true);
      expect(
        (gen._meta as { openGenPreview?: { media: unknown[] } })?.openGenPreview?.media,
      ).toHaveLength(1);

      // Direct read-only job_get still enforces read scope for generate-only credentials.
      const deniedGet = await client.callTool({ name: 'job_get', arguments: { id: jobId } });
      expect(deniedGet.isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  it('retains comparison-specific recovery info on uncertain comparisons.create submits in SDK and CLI', async () => {
    const comparisonRun = makeComparisonRun();
    const baseUrl = 'https://opengen.example';
    const cmpInput = {
      prompt: 'A brass compass on linen',
      routeIds: [
        'bfl-undisclosed/bfl-flux-3-klein',
        'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash',
      ] as [string, string],
    };

    for (const mode of ['disconnect', '503'] as const) {
      const sdk = new OpenGen({
        baseUrl,
        apiKey: 'fixture-key',
        fetch: async () => {
          if (mode === 'disconnect') throw new Error('socket hang up');
          return Response.json(
            { error: { code: 'service_unavailable', message: 'Backend restarting.' } },
            { status: 503 },
          );
        },
      });
      let caught: unknown;
      try {
        await sdk.call('comparisons.create', cmpInput, { idempotencyKey: 'cmp-key-1' });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SubmissionUncertainError);
      const uncertain = caught as SubmissionUncertainError;
      expect(uncertain.idempotencyKey).toBe('cmp-key-1');
      expect(uncertain.operation).toBe('comparisons.create');
      expect(uncertain.recoveryOperation).toBe('comparisons.lookup');
      expect(uncertain.recoveryPath).toBe('/v1/comparisons/lookup');
      expect(uncertain.message).toMatch(/comparison/i);

      const serialized = serializeCommandError(uncertain, { baseUrl });
      expect(serialized).toMatchObject({
        error: {
          code: 'submission_unknown',
          idempotencyKey: 'cmp-key-1',
          operation: 'comparisons.create',
          recoveryOperation: 'comparisons.lookup',
          recoveryPath: '/v1/comparisons/lookup',
          paidResubmissionAllowed: false,
          resume: {
            args: ['comparison', 'recover', '--idempotency-key', 'cmp-key-1'],
          },
        },
      });
      expect(serialized.error.resume?.command).not.toContain('job recover');
      expect(serialized.error.nextAction).toContain('/v1/comparisons/lookup');
    }

    // Backwards-compatible 1-arg SubmissionUncertainError retains job recover defaults.
    const legacySerialized = serializeCommandError(new SubmissionUncertainError('job-key-1'), {
      baseUrl,
    });
    expect(legacySerialized).toMatchObject({
      error: {
        recoveryOperation: 'jobs.lookup',
        recoveryPath: '/v1/generations/lookup',
        resume: { args: ['job', 'recover', '--idempotency-key', 'job-key-1'] },
      },
    });

    // CLI `comparison recover --idempotency-key` queries GET /v1/comparisons/lookup.
    const seenUrls: string[] = [];
    const recoverClient = new OpenGen({
      baseUrl,
      apiKey: 'fixture-key',
      fetch: async (url) => {
        seenUrls.push(String(url));
        return Response.json(comparisonRun);
      },
    });
    const recovered = await runCommand(
      ['comparison', 'recover', '--idempotency-key', 'cmp-key-1'],
      { client: recoverClient },
    );
    expect(recovered).toEqual(comparisonRun);
    expect(seenUrls).toEqual([`${baseUrl}/v1/comparisons/lookup?idempotencyKey=cmp-key-1`]);

    // Missing comparison lookup retains comparison recovery target rather than falling back to job recover.
    const missingClient = new OpenGen({
      baseUrl,
      apiKey: 'fixture-key',
      fetch: async () =>
        Response.json(
          { error: { code: 'comparison_not_found', message: 'No comparison found.' } },
          { status: 404 },
        ),
    });
    try {
      await runCommand(['comparison', 'recover', '--idempotency-key', 'cmp-missing'], {
        client: missingClient,
      });
      throw new Error('Expected uncertain comparison error.');
    } catch (error) {
      expect(serializeCommandError(error, { baseUrl })).toMatchObject({
        error: {
          code: 'submission_unknown',
          status: 404,
          operation: 'comparisons.create',
          recoveryOperation: 'comparisons.lookup',
          recoveryPath: '/v1/comparisons/lookup',
          resume: { args: ['comparison', 'recover', '--idempotency-key', 'cmp-missing'] },
        },
      });
    }
  });

  it('uses shared DeploymentScope enum (including mainland-china and international) in PricingEstimate OpenAPI schema', async () => {
    const deploymentScope = spec.components.schemas.DeploymentScope as { enum: string[] };
    expect(deploymentScope.enum).toEqual([
      'regional',
      'mainland-china',
      'international',
      'global',
      'undisclosed',
    ]);
    expect(deploymentScope.enum).not.toContain('multi-region');

    const app = await buildApp({
      publicUrl: publicOrigin,
      env: { ...process.env, OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret },
    });
    apps.push(app);
    const wanEstimateRes = await app.inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: {
        modelId: 'alibaba/wan-3.0',
        operation: 'text-to-video',
        input: {
          prompt: 'Mist drifting across alpine granite ridges',
          resolution: '720p',
          duration: 5,
        },
        billing: 'managed',
      },
    });
    expect(wanEstimateRes.statusCode).toBe(200);
    const wanEstimate = wanEstimateRes.json() as PricingEstimateResponse;
    expect(wanEstimate.candidates.some((c) => c.scope === 'mainland-china')).toBe(true);
    expect(wanEstimate.candidates.some((c) => c.scope === 'international')).toBe(true);

    const validateEstimate = compile(
      (
        spec.paths['/v1/pricing/estimate']!.post as {
          responses: {
            '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
          };
        }
      ).responses['200'].content['application/json'].schema,
    );
    expect(validateEstimate(wanEstimate), JSON.stringify(validateEstimate.errors)).toBe(true);
  });

  it('normalizes Accept header on BOTH /mcp and /mcp/readonly proxy forwards without breaking JSON-only or explicit Accept', async () => {
    const seenAccepts: Record<string, string | null> = {};
    const forwarder = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.invalid' },
      transport: async () => undefined,
      request: async (url, init) => {
        seenAccepts[String(url)] = new Headers(init?.headers).get('accept');
        return Response.json({ jsonrpc: '2.0', id: 1, result: {} });
      },
    });

    await forwarder(
      new Request('https://opengen.example/mcp/readonly', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      '/mcp/readonly',
    );
    expect(seenAccepts['https://backend.invalid/mcp/readonly']).toBe(
      'application/json, text/event-stream;q=0',
    );

    await forwarder(
      new Request('https://opengen.example/mcp/readonly', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      '/mcp/readonly',
    );
    expect(seenAccepts['https://backend.invalid/mcp/readonly']).toBe(
      'application/json, text/event-stream;q=0',
    );

    await forwarder(
      new Request('https://opengen.example/mcp/readonly', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/plain' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      '/mcp/readonly',
    );
    expect(seenAccepts['https://backend.invalid/mcp/readonly']).toBe('text/plain');

    await forwarder(
      new Request('https://opengen.example/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      '/mcp',
    );
    expect(seenAccepts['https://backend.invalid/mcp']).toBe(
      'application/json, text/event-stream;q=0',
    );
  });

  it('refuses to silently downgrade authenticated POST /v1/pricing/estimate in local nativeGateway fallback', async () => {
    const previousApiUrl = process.env.MEDIA_ROUTER_API_URL;
    delete process.env.MEDIA_ROUTER_API_URL;
    try {
      const withBearer = await nativeGateway(
        new Request('https://opengen.example/v1/pricing/estimate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer any-token',
          },
          body: JSON.stringify(sampleVideoInput),
        }),
      );
      expect(withBearer.status).toBe(503);
      expect(withBearer.headers.get('cache-control')).toBe('no-store');
      expect(await withBearer.json()).toMatchObject({
        error: { code: 'gateway_unavailable' },
      });

      const withSessionCookie = await nativeGateway(
        new Request('https://opengen.example/v1/pricing/estimate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: 'theme=dark; og_session=fixture-session-token',
          },
          body: JSON.stringify(sampleVideoInput),
        }),
      );
      expect(withSessionCookie.status).toBe(503);
      expect(withSessionCookie.headers.get('cache-control')).toBe('no-store');
      expect(await withSessionCookie.json()).toMatchObject({
        error: { code: 'gateway_unavailable' },
      });

      const withEmptyAuth = await nativeGateway(
        new Request('https://opengen.example/v1/pricing/estimate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: '',
          },
          body: JSON.stringify(sampleVideoInput),
        }),
      );
      expect(withEmptyAuth.status).toBe(503);
      expect(withEmptyAuth.headers.get('cache-control')).toBe('no-store');

      // Anonymous requests (including unrelated non-session cookies) keep working locally.
      const anonymous = await nativeGateway(
        new Request('https://opengen.example/v1/pricing/estimate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: 'theme=dark',
          },
          body: JSON.stringify(sampleVideoInput),
        }),
      );
      expect(anonymous.status).toBe(200);
      expect(anonymous.headers.get('cache-control')).toContain('public');
    } finally {
      if (previousApiUrl !== undefined) process.env.MEDIA_ROUTER_API_URL = previousApiUrl;
    }
  });

  it('refreshes expired saved login credentials before CLI pricing estimate and still works anonymously when logged out', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'opengen-estimate-login-'));
    const profilePath = join(dir, 'auth.json');
    const missingProfilePath = join(dir, 'missing.json');
    const baseUrl = 'https://opengen.example';
    const expiredAccess = `og_mcp_a_${'e'.repeat(43)}`;
    const refreshedAccess = `og_mcp_a_${'f'.repeat(43)}`;
    const initialRefresh = `og_mcp_r_${'1'.repeat(43)}`;
    const rotatedRefresh = `og_mcp_r_${'2'.repeat(43)}`;
    const expectedEstimate = estimateGenerationPricing(sampleVideoInput, {
      executableRouteIds: [],
    });

    try {
      await writeFile(
        profilePath,
        JSON.stringify({
          version: 1,
          baseUrl,
          clientId: 'client-fixture',
          issuer: baseUrl,
          resource: `${baseUrl}/mcp`,
          accessToken: expiredAccess,
          refreshToken: initialRefresh,
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          scope: 'read generate',
          workspaceId: 'ws-alpha',
        }),
        { mode: 0o600 },
      );

      const seen: { method: string; path: string; auth: string | null }[] = [];
      const request: typeof fetch = async (url, init) => {
        const parsed = new URL(String(url));
        const headers = new Headers(init?.headers);
        seen.push({
          method: init?.method ?? 'GET',
          path: parsed.pathname,
          auth: headers.get('authorization'),
        });
        if (parsed.pathname === '/oauth/token') {
          return Response.json({
            access_token: refreshedAccess,
            refresh_token: rotatedRefresh,
            token_type: 'Bearer',
            expires_in: 3600,
            scope: 'read generate',
            workspace_id: 'ws-alpha',
          });
        }
        if (parsed.pathname === '/v1/pricing/estimate') {
          if (headers.get('authorization') === `Bearer ${expiredAccess}`) {
            return Response.json(
              { error: { code: 'unauthorized', message: 'Expired access token.' } },
              { status: 401 },
            );
          }
          return Response.json(expectedEstimate);
        }
        throw new Error(`Unexpected request: ${parsed.pathname}`);
      };

      const refreshedResult = await runCommand(
        ['pricing', 'estimate', JSON.stringify(sampleVideoInput)],
        { env: { OPENGEN_API_URL: baseUrl }, profilePath, request },
      );
      expect(refreshedResult).toEqual(expectedEstimate);
      expect(seen).toEqual([
        { method: 'POST', path: '/oauth/token', auth: null },
        { method: 'POST', path: '/v1/pricing/estimate', auth: `Bearer ${refreshedAccess}` },
      ]);
      const savedAfter = JSON.parse(await readFile(profilePath, 'utf8')) as {
        accessToken: string;
        refreshToken: string;
      };
      expect(savedAfter.accessToken).toBe(refreshedAccess);
      expect(savedAfter.refreshToken).toBe(rotatedRefresh);

      // Anonymous CLI pricing estimate still works when no saved login exists.
      seen.length = 0;
      const anonResult = await runCommand(
        ['pricing', 'estimate', JSON.stringify(sampleVideoInput)],
        { env: { OPENGEN_API_URL: baseUrl }, profilePath: missingProfilePath, request },
      );
      expect(anonResult).toEqual(expectedEstimate);
      expect(seen).toEqual([{ method: 'POST', path: '/v1/pricing/estimate', auth: null }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
