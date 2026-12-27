import Ajv2020 from 'ajv/dist/2020.js';
import { listedModels } from '@media-router/catalog';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../apps/server/src/app';
import { openApiDocument } from '../apps/server/src/openapi';
import { callSchema } from '../apps/server/src/operations';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
const input = {
  modelId: 'alibaba/wan-3.0',
  operation: 'text-to-video',
  input: { prompt: 'A red kite in the wind', resolution: '720p', duration: 10 },
};
async function setup() {
  const app = await buildApp({ apiToken: 'test-only-not-a-production-token' });
  apps.push(app);
  return app;
}

describe('public catalog API', () => {
  it('retires redundant discovery endpoints while preserving /v1/models search, /v1/routes, and /v1/pricing', async () => {
    const app = await setup();
    for (const removed of [
      '/v1/catalog/search',
      '/v1/companies',
      '/v1/companies/minimax',
      '/v1/companies/no-such-company',
      '/v1/model-providers',
      '/v1/providers',
      '/v1/providers/minimax',
      '/v1/series',
      '/v1/series/minimax/h3',
      '/v1/deployments',
      '/v1/operations',
    ]) {
      expect((await app.inject({ url: removed })).statusCode, removed).toBe(404);
    }
    const minimaxModels = (await app.inject({ url: '/v1/models?providerId=minimax' })).json().data;
    expect(
      minimaxModels.find((model: { id: string }) => model.id === 'minimax/h3-max'),
    ).toMatchObject({
      name: 'MiniMax H3 Max',
      creator: 'MiniMax',
    });
    expect(minimaxModels.some((model: { id: string }) => model.id === 'fal/h3-max')).toBe(false);
  });
  it('publishes only the focused Developer API in public /openapi.json and validates /v1/models and /v1/routes', async () => {
    const app = await setup();
    const spec = openApiDocument();
    const fullSpec = openApiDocument({ surface: 'all' });
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    const compile = (schema: Record<string, unknown>) =>
      ajv.compile({ ...schema, components: spec.components });

    const publicOps = Object.values(spec.paths).flatMap((item) =>
      Object.keys(item as Record<string, unknown>).filter((method) =>
        ['get', 'post', 'put', 'patch', 'delete'].includes(method),
      ),
    );
    expect(publicOps).toHaveLength(39);
    expect(spec.paths).not.toHaveProperty('/v1/companies');
    expect(spec.paths).not.toHaveProperty('/v1/companies/{company}');
    expect(fullSpec.paths).not.toHaveProperty('/v1/companies');
    expect(fullSpec.paths).not.toHaveProperty('/v1/companies/{company}');
    expect(spec.paths).not.toHaveProperty('/v1/providers/{provider}');
    expect(spec.paths).not.toHaveProperty('/v1/series/{provider}/{slug}');
    expect(spec.paths).not.toHaveProperty('/v1/session');
    expect(spec.paths).not.toHaveProperty('/v1/keys');
    expect(spec.paths).not.toHaveProperty('/v1/members');

    const modelsGet = spec.paths['/v1/models']!.get as {
      parameters: Array<{ name: string; in: string; required?: boolean; schema?: unknown }>;
      responses: {
        '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
      };
    };
    expect(modelsGet.parameters).toContainEqual(
      expect.objectContaining({
        name: 'expand',
        in: 'query',
        required: false,
        schema: expect.objectContaining({ enum: ['schemas'] }),
      }),
    );
    const validateModels = compile(modelsGet.responses['200'].content['application/json'].schema);
    const defaultRes = await app.inject({ url: '/v1/models' });
    expect(defaultRes.statusCode).toBe(200);
    expect(Buffer.byteLength(defaultRes.body, 'utf8')).toBeLessThan(65_000);
    const defaultPayload = defaultRes.json();
    expect(validateModels(defaultPayload), JSON.stringify(validateModels.errors)).toBe(true);
    expect(
      defaultPayload.data.every(
        (model: Record<string, unknown>) => !('generationProfiles' in model),
      ),
    ).toBe(true);

    const expandedRes = await app.inject({ url: '/v1/models?expand=schemas' });
    expect(expandedRes.statusCode).toBe(200);
    const expandedPayload = expandedRes.json();
    expect(validateModels(expandedPayload), JSON.stringify(validateModels.errors)).toBe(true);
    expect(
      expandedPayload.data.every(
        (model: { generationProfiles?: unknown[] }) =>
          Array.isArray(model.generationProfiles) && model.generationProfiles.length > 0,
      ),
    ).toBe(true);
    expect((await app.inject({ url: '/v1/models?expand=unknown' })).statusCode).toBe(400);

    const modelsPayload = (await app.inject({ url: '/v1/models?q=h3+max' })).json();
    expect(validateModels(modelsPayload), JSON.stringify(validateModels.errors)).toBe(true);
    expect(modelsPayload.data.some((m: { id: string }) => m.id === 'minimax/h3-max')).toBe(true);
    expect(
      modelsPayload.data.every((m: Record<string, unknown>) => !('generationProfiles' in m)),
    ).toBe(true);

    const expandedFiltered = (
      await app.inject({ url: '/v1/models?q=h3+max&expand=schemas' })
    ).json();
    expect(validateModels(expandedFiltered), JSON.stringify(validateModels.errors)).toBe(true);
    expect(
      expandedFiltered.data.find((m: { id: string }) => m.id === 'minimax/h3-max')
        ?.generationProfiles.length,
    ).toBeGreaterThan(0);

    const routesGet = spec.paths['/v1/routes']!.get as {
      responses: {
        '200': { content: { 'application/json': { schema: Record<string, unknown> } } };
      };
    };
    const validateRoutes = compile(routesGet.responses['200'].content['application/json'].schema);
    const routesPayload = (await app.inject({ url: '/v1/routes?modelId=minimax%2Fh3-max' })).json();
    expect(validateRoutes(routesPayload), JSON.stringify(validateRoutes.errors)).toBe(true);
  });
  it('keeps regional Wan 3.0 routes separate and preserves all H3 series models in /v1/models', async () => {
    const app = await setup();
    const wanRoutes = (await app.inject({ url: '/v1/routes?modelId=alibaba%2Fwan-3.0' })).json()
      .data;
    const wanPrimeRoutes = (
      await app.inject({ url: '/v1/routes?modelId=alibaba%2Fwan-3.0-prime' })
    ).json().data;
    expect(wanRoutes).toHaveLength(11);
    expect(wanPrimeRoutes).toHaveLength(11);
    const h3Models = (await app.inject({ url: '/v1/models?q=h3' })).json().data;
    expect(h3Models.some((model: { id: string }) => model.id === 'minimax/h3-max')).toBe(true);
    expect(h3Models.some((model: { id: string }) => model.id === 'pika/h3-flex')).toBe(true);
  });
  it('lists one H3 Max variant while retaining independent provider routes', async () => {
    const app = await setup();
    const models = (await app.inject({ url: '/v1/models' })).json().data;
    expect(models).toHaveLength(listedModels().length);
    expect(models.filter((model: { id: string }) => model.id === 'minimax/h3-max')).toHaveLength(1);
    expect(models.some((model: { id: string }) => model.id === 'fal/h3-max')).toBe(false);
    const routes = (await app.inject({ url: '/v1/routes?modelId=minimax%2Fh3-max' })).json().data;
    expect(routes).toHaveLength(4);
    expect(routes[0]?.id).toBe('minimax-undisclosed/minimax-h3-max');
    expect(
      (await app.inject({ url: '/v1/routes?modelId=bytedance%2Fseedance-2.5' })).json().data[0]?.id,
    ).toBe('byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5');
    expect(new Set(routes.map((route: { deploymentId: string }) => route.deploymentId))).toEqual(
      new Set([
        'minimax-undisclosed',
        'fal-undisclosed',
        'runway-undisclosed',
        'atlascloud-undisclosed',
      ]),
    );
    expect(routes.every((route: { modelId: string }) => route.modelId === 'minimax/h3-max')).toBe(
      true,
    );
    expect(
      routes.find((route: { id: string }) => route.id === 'fal-undisclosed/minimax-h3-max'),
    ).toMatchObject({
      id: 'fal-undisclosed/minimax-h3-max',
      upstreamModelId: 'minimax/h3-max',
      upstreamEndpoints: {
        'text-to-video': 'minimax/h3-max/text-to-video',
        'image-to-video': 'minimax/h3-max/image-to-video',
        'reference-to-video': 'minimax/h3-max/reference-to-video',
      },
    });
  });
  it('returns independent regional routes and honest empty observations', async () => {
    const app = await setup();
    const result = (await app.inject({ url: '/v1/routes?modelId=alibaba%2Fwan-3.0' })).json();
    expect(result.data).toHaveLength(11);
    const metrics = (await app.inject({ url: '/v1/metrics' })).json();
    expect(
      metrics.data.every(
        (m: { technicalSuccessRate: unknown; sampleCount: number }) =>
          m.sampleCount === 0 && m.technicalSuccessRate === null,
      ),
    ).toBe(true);
    expect(metrics.data[0]).toMatchObject({
      p50CompletionMs: null,
      p75CompletionMs: null,
      p90CompletionMs: null,
      p95CompletionMs: null,
      p99CompletionMs: null,
    });
  });
  it('does not expose standalone quote endpoints', async () => {
    const app = await setup();
    expect(
      (await app.inject({ method: 'POST', url: '/v1/quotes', payload: input })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: '/v1/quotes/batch', payload: [input] })).statusCode,
    ).toBe(404);
  });
  it('requires authentication and an idempotency key before mutation', async () => {
    const app = await setup();
    expect(
      (await app.inject({ method: 'POST', url: '/v1/generations', payload: input })).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/generations',
          headers: { authorization: 'Bearer test-only-not-a-production-token' },
          payload: input,
        })
      ).statusCode,
    ).toBe(400);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: {
        authorization: 'Bearer test-only-not-a-production-token',
        'idempotency-key': 'stable',
      },
      payload: input,
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('database_not_configured');
  });
  it('rejects unknown request fields and invalid inputs rather than silently discarding them', async () => {
    const app = await setup();
    const headers = {
      authorization: 'Bearer test-only-not-a-production-token',
      'idempotency-key': 'stable',
    };
    const unknownField = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers,
      payload: { ...input, providerBaseUrl: 'http://localhost' },
    });
    expect(unknownField.statusCode).toBe(400);
    const negativeDuration = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers,
      payload: { ...input, input: { ...input.input, duration: -1 } },
    });
    expect(negativeDuration.statusCode).toBe(400);
  });
});

describe('MCP shares the catalog contract', () => {
  it('discovers and compares regional routes through a real Streamable HTTP client', async () => {
    const app = await setup();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin)));
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
        'analytics',
        'assets_list',
        'balance',
        'check_blender_script',
        'delete_asset',
        'diff_video',
        'estimate_cost',
        'find_models',
        'generate',
        'get_model',
        'inspect_video',
        'job_cancel',
        'job_get',
        'job_preview',
        'jobs_list',
        'media_task_get',
        'prepare_video_clip',
        'purge_job_outputs',
        'render_composition',
        'search_docs',
        'upload_asset',
        'upload_attachment',
        'world_session_create',
        'world_session_end',
        'world_session_get',
        'world_session_list',
      ]);
      const entry = await client.callTool({ name: 'get_model', arguments: { id: 'minimax/h3' } });
      const detail = entry.structuredContent as {
        company: { id: string };
        models: unknown[];
        routes: Array<{ modelId: string }>;
      };
      expect(detail.company.id).toBe('minimax');
      expect(detail.models).toHaveLength(6);
      expect(
        detail.routes.some((route: { modelId: string }) => route.modelId === 'pika/h3-flex'),
      ).toBe(true);
      const aliasEntry = await client.callTool({
        name: 'get_model',
        arguments: { id: 'fal-undisclosed/bytedance/seedance-2.5/image-to-video' },
      });
      const aliasDetail = aliasEntry.structuredContent as {
        route: { id: string };
        resolvedFromAlias: unknown;
      };
      expect(aliasDetail.route.id).toBe('fal-undisclosed/bytedance-seedance-2.5');
      expect(aliasDetail.resolvedFromAlias).toEqual({
        id: 'fal-undisclosed/bytedance/seedance-2.5/image-to-video',
        routeId: 'fal-undisclosed/bytedance-seedance-2.5',
        operation: 'image-to-video',
      });
    } finally {
      await client.close();
    }
  });
});
