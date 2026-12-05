import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComparisonJob, ComparisonRun, ComparisonSummary } from '@media-router/contracts';
import { createEngine } from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import {
  comparisonCreateRequestSchema,
  comparisonLookupQuerySchema,
} from '../apps/server/src/comparison';
import { callSchema, operationTargets } from '../apps/server/src/operations';
import { openApiDocument } from '../apps/server/src/openapi';

const publicSpecification = openApiDocument();
const specification = openApiDocument({ surface: 'all' });
const id = '00000000-0000-4000-8000-000000000001';
const idempotencyKey = 'cmp-0001';
const routeIds: [string, string] = ['fixture/first-route', 'fixture/second-route'];
const prompt = 'A synthetic stone sculpture.';
const firstChild = {
  input: {
    modelId: 'xai/grok-imagine-image-2.0',
    operation: 'text-to-image' as const,
    input: { prompt, count: 1 },
    billing: 'managed' as const,
    routeId: routeIds[0],
    routing: { fallback: false },
    maxCostMicros: 1000,
  },
  endpointRegion: 'undisclosed',
  providerId: 'fixture',
  estimatedMicros: 1000,
  ceilingMicros: 1000,
  notices: [],
};
const childJob: ComparisonJob = {
  id: '00000000-0000-4000-8000-000000000002',
  workspaceId: 'fixture',
  status: 'queued',
  input: firstChild.input,
  routeId: routeIds[0],
  deploymentId: 'fixture',
  upstreamId: null,
  outputs: [],
  error: null,
  createdAt: '2026-11-06T12:00:00.000Z',
  updatedAt: '2026-11-06T12:00:00.000Z',
  reservedMicros: 1000,
  settledMicros: null,
  attemptCount: 0,
  executionTiming: null,
};
const secondChild = {
  ...firstChild,
  input: {
    ...firstChild.input,
    modelId: 'bytedance/seedream-5.0-pro',
    routeId: routeIds[1],
  },
};
const admitted: ComparisonRun = {
  id,
  admittedAt: '2026-11-06T12:01:00.000Z',
  children: [firstChild, secondChild],
  estimatedMicros: 2000,
  ceilingMicros: 2000,
  jobs: [
    childJob,
    {
      ...childJob,
      id: '00000000-0000-4000-8000-000000000003',
      input: secondChild.input,
      routeId: routeIds[1],
    },
  ],
};
const summary: ComparisonSummary = { id, admittedAt: admitted.admittedAt, routeIds };
type Schema = Record<string, unknown>;
type DocumentedOperation = {
  operationId: string;
  security: Record<string, string[]>[];
  requestBody?: { content: Record<string, { schema: Schema }> };
  parameters?: { name?: string; $ref?: string; schema?: Schema }[];
  responses: Record<string, { content: Record<string, { schema: Schema }> }>;
};
function operation(path: string, method: string): DocumentedOperation {
  return specification.paths[path]![method] as DocumentedOperation;
}
function compile(schema: Schema) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: specification.components });
}
const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
async function fixture() {
  const submitComparison = vi.fn(async () => admitted);
  const lookupComparison = vi.fn(async (workspaceId: string, key: string) =>
    workspaceId === 'fixture' && key === idempotencyKey ? admitted : null,
  );
  const getComparison = vi.fn(async (workspaceId: string, savedId: string) =>
    workspaceId === 'fixture' && savedId === id ? admitted : null,
  );
  const listComparisons = vi.fn(async () => [summary]);
  const engine: EngineLike = {
    accounts: {
      authenticate: async (token: string) => ({
        workspaceId: token === 'foreign' ? 'foreign' : 'fixture',
        scopes: token === 'generate-only' ? ['generate'] : ['read'],
      }),
    } as EngineLike['accounts'],
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('Documentation fixtures must not submit a generation.');
    },
    getJob: async () => null,
    listJobs: async () => [],
    cancel: async () => null,
    getBalance: async () => ({}),
    routeMetrics: async () => [],
    submitComparison,
    lookupComparison,
    getComparison,
    listComparisons,
  };
  const app = await buildApp({ engine });
  apps.push(app);
  return { app, submitComparison, lookupComparison, getComparison, listComparisons };
}

describe('HTTP-only private comparison documentation', () => {
  it.each([
    [{ prompt, routeIds }, true],
    [{ prompt, routeIds: [routeIds[0]] }, false],
    [{ prompt, routeIds: [...routeIds, 'fixture/third-route'] }, false],
    [{ prompt: '', routeIds }, false],
    [{ prompt: 'x'.repeat(32_001), routeIds }, false],
    [{ prompt, routeIds: ['', routeIds[1]] }, false],
    [{ prompt, routeIds, billing: 'byok' }, false],
  ])('reuses handler bounds for request %j', (input, valid) => {
    const validate = compile(
      operation('/v1/comparisons', 'post').requestBody!.content['application/json']!.schema,
    );
    expect(validate(input)).toBe(valid);
    expect(comparisonCreateRequestSchema.safeParse(input).success).toBe(valid);
  });

  it('keeps comparisons internal (omitted from public OpenAPI) and removes legacy quote/approve endpoints', async () => {
    expect(publicSpecification.paths).not.toHaveProperty('/v1/comparisons');
    expect(publicSpecification.paths).not.toHaveProperty('/v1/comparisons/{id}');
    expect(specification.paths).not.toHaveProperty('/v1/comparisons/quote');
    expect(specification.paths).not.toHaveProperty('/v1/comparisons/{id}/approve');
    expect(specification.components.schemas).not.toHaveProperty('ComparisonChildQuote');
    expect(specification.components.schemas).toHaveProperty('ComparisonChild');
    for (const [path, method, operationId] of [
      ['/v1/comparisons', 'post', 'comparisons.create'],
      ['/v1/comparisons', 'get', 'comparisons.list'],
      ['/v1/comparisons/lookup', 'get', 'comparisons.lookup'],
      ['/v1/comparisons/{id}', 'get', 'comparisons.get'],
    ] as const) {
      const documented = operation(path, method);
      expect(documented.operationId).toBe(operationId);
      expect(documented.security).toEqual([{ bearerAuth: [] }, { browserSession: [] }]);
      expect(Object.hasOwn(operationTargets, operationId)).toBe(true);
    }
    expect(
      callSchema.safeParse({
        operationId: 'comparisons.create',
        idempotencyKey,
        input: { prompt, routeIds },
      }).success,
    ).toBe(true);
    expect(callSchema.safeParse({ operationId: 'comparisons.list', input: {} }).success).toBe(true);
    expect(
      callSchema.safeParse({ operationId: 'comparisons.lookup', input: { idempotencyKey } })
        .success,
    ).toBe(true);
    expect(callSchema.safeParse({ operationId: 'comparisons.get', input: { id } }).success).toBe(
      true,
    );
    expect(operation('/v1/comparisons', 'post').parameters).toContainEqual({
      $ref: '#/components/parameters/IdempotencyKey',
    });
    expect(comparisonLookupQuerySchema.safeParse({ idempotencyKey }).success).toBe(true);
    expect(comparisonLookupQuerySchema.safeParse({ idempotencyKey: '' }).success).toBe(false);

    const { app } = await fixture();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/comparisons/quote',
          headers: { authorization: 'Bearer read-only' },
          payload: { prompt, routeIds },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/comparisons/${id}/approve`,
          headers: { authorization: 'Bearer generate-only' },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('documents the admitted run, retained child jobs and bounded private history', () => {
    const validateRun = compile(specification.components.schemas.ComparisonRun);
    expect(validateRun(admitted), JSON.stringify(validateRun.errors)).toBe(true);
    expect(validateRun({ ...admitted, jobs: [childJob] })).toBe(true);
    expect(validateRun({ ...admitted, admittedAt: null })).toBe(false);
    const output = {
      url: 'https://owned.invalid/synthetic-output.png',
      mediaType: 'image/png',
      fidelity: 'unverified',
    };
    const delivered = (outputIndex?: number) => ({
      ...admitted,
      jobs: [
        {
          ...childJob,
          status: 'succeeded',
          deliveryStatus: 'partial',
          outputs: [{ ...output, outputIndex }],
          outputEvidence: [{ index: 1, state: 'available', outputIndex: 0 }],
        },
      ],
    });
    expect(validateRun(delivered(1))).toBe(true);
    expect(validateRun(delivered())).toBe(true);
    expect(validateRun(delivered(-1))).toBe(false);
    expect(validateRun(delivered(20))).toBe(false);
    expect(validateRun(delivered(1.5))).toBe(false);
    expect(validateRun({ ...admitted, children: [firstChild] })).toBe(false);
    expect(validateRun({ ...admitted, ceilingMicros: -1 })).toBe(false);
    expect(validateRun({ ...admitted, jobs: [{ ...childJob, executionTiming: {} }] })).toBe(false);
    expect(
      validateRun({
        ...admitted,
        jobs: [{ ...childJob, executionTiming: { durationMs: 12, source: 'provider' } }],
      }),
    ).toBe(true);
    expect(validateRun({ ...admitted, jobs: [{ ...childJob, executionTiming: undefined }] })).toBe(
      false,
    );
    const validateList = compile(
      operation('/v1/comparisons', 'get').responses['200']!.content['application/json']!.schema,
    );
    expect(validateList({ data: [summary] })).toBe(true);
    expect(validateList({ data: [{ ...summary, routeIds: [routeIds[0]] }] })).toBe(false);
    expect(validateList({ data: Array.from({ length: 21 }, () => summary) })).toBe(false);
  });

  it('matches engine ID syntax without imposing a UUID version or variant', async () => {
    const validate = compile(operation('/v1/comparisons/{id}', 'get').parameters![0]!.schema!);
    const engine = createEngine({ databaseUrl: 'postgresql://fixture.invalid/unused' });
    const query = vi.spyOn(engine.pool, 'query').mockResolvedValue({ rows: [] } as never);
    try {
      for (const savedId of [id, 'ABCDEFAB-0000-0000-0000-ABCDEFABCDEF']) {
        expect(validate(savedId)).toBe(true);
        expect(await engine.getComparison('fixture', savedId)).toBeNull();
      }
      query.mockClear();
      expect(validate('malformed')).toBe(false);
      await expect(engine.getComparison('fixture', 'malformed')).rejects.toMatchObject({
        code: 'not_found',
        statusCode: 404,
      });
      expect(query).not.toHaveBeenCalled();
    } finally {
      await engine.close();
    }
  });

  it('matches synthetic list, lookup and retrieval responses behind read authentication', async () => {
    const { app, lookupComparison, getComparison, listComparisons, submitComparison } =
      await fixture();
    const headers = { authorization: 'Bearer read-only' };
    const validateRun = compile(
      operation('/v1/comparisons/{id}', 'get').responses['200']!.content['application/json']!
        .schema,
    );
    const listed = await app.inject({ url: '/v1/comparisons', headers });
    expect(listed.json()).toEqual({ data: [summary] });
    expect(listComparisons).toHaveBeenCalledWith('fixture');
    const lookedUp = await app.inject({
      url: `/v1/comparisons/lookup?idempotencyKey=${encodeURIComponent(idempotencyKey)}`,
      headers,
    });
    expect(lookedUp.statusCode).toBe(200);
    expect(validateRun(lookedUp.json()), JSON.stringify(validateRun.errors)).toBe(true);
    expect(lookupComparison).toHaveBeenCalledWith('fixture', idempotencyKey);
    expect(
      (
        await app.inject({
          url: `/v1/comparisons/lookup?idempotencyKey=${encodeURIComponent('missing-key')}`,
          headers,
        })
      ).statusCode,
    ).toBe(404);
    const retrieved = await app.inject({ url: `/v1/comparisons/${id}`, headers });
    expect(retrieved.statusCode).toBe(200);
    expect(validateRun(retrieved.json()), JSON.stringify(validateRun.errors)).toBe(true);
    expect(getComparison).toHaveBeenCalledWith('fixture', id);
    expect(
      (
        await app.inject({
          url: `/v1/comparisons/${id}`,
          headers: { authorization: 'Bearer foreign' },
        })
      ).statusCode,
    ).toBe(404);
    expect((await app.inject({ url: '/v1/comparisons' })).statusCode).toBe(401);
    expect(submitComparison).not.toHaveBeenCalled();
  });

  it.each([
    { method: 'GET' as const, url: '/v1/comparisons' },
    {
      method: 'GET' as const,
      url: `/v1/comparisons/lookup?idempotencyKey=${encodeURIComponent(idempotencyKey)}`,
    },
    { method: 'GET' as const, url: `/v1/comparisons/${id}` },
  ])('requires read scope for $method $url', async (request) => {
    const { app, lookupComparison, getComparison, listComparisons } = await fixture();
    const response = await app.inject({
      ...request,
      headers: { authorization: 'Bearer generate-only' },
    });
    expect(response.statusCode).toBe(403);
    expect(lookupComparison).not.toHaveBeenCalled();
    expect(getComparison).not.toHaveBeenCalled();
    expect(listComparisons).not.toHaveBeenCalled();
  });

  it('requires generate scope and Idempotency-Key to submit a comparison directly', async () => {
    const { app, submitComparison } = await fixture();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/comparisons',
          headers: {
            authorization: 'Bearer read-only',
            'idempotency-key': idempotencyKey,
          },
          payload: { prompt, routeIds },
        })
      ).statusCode,
    ).toBe(403);
    const generateHeaders = { authorization: 'Bearer generate-only' };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/comparisons',
          headers: generateHeaders,
          payload: { prompt, routeIds },
        })
      ).statusCode,
    ).toBe(400);
    expect(submitComparison).not.toHaveBeenCalled();
    const accepted = await app.inject({
      method: 'POST',
      url: '/v1/comparisons',
      headers: { ...generateHeaders, 'idempotency-key': idempotencyKey },
      payload: { prompt: `  ${prompt}  `, routeIds },
    });
    expect(accepted.statusCode).toBe(202);
    expect(submitComparison).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'fixture', scopes: ['generate'] }),
      { prompt, routeIds, idempotencyKey },
    );
    const validate = compile(
      operation('/v1/comparisons', 'post').responses['202']!.content['application/json']!.schema,
    );
    expect(validate(accepted.json()), JSON.stringify(validate.errors)).toBe(true);
  });
});
