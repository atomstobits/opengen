import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import { openApiDocument } from '../apps/server/src/openapi';
import { callSchema, operationTargets } from '../apps/server/src/operations';
import { keyScopes, type AccountStore, type EventStore } from '@media-router/engine';

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
const input = {
  modelId: 'alibaba/wan-3.0',
  operation: 'text-to-video',
  input: { prompt: 'A quiet sea.', resolution: '720p', duration: 5 },
};
const id = 'acb44a4c-3cc8-4c24-a44c-8c78829d585d';
async function appFixture() {
  const writes: unknown[] = [];
  const accounts = {
    authenticate: async () => ({ workspaceId: 'customer', scopes: [...keyScopes] }),
    putConnection: async (...args: unknown[]) => {
      writes.push(args);
    },
  } as unknown as AccountStore;
  const events = {
    configureAlerts: async (...args: unknown[]) => {
      writes.push(args);
      return { enabled: true };
    },
    getAlertSettings: async () => ({ enabled: false }),
  } as unknown as EventStore;
  const engine: EngineLike = {
    accounts,
    events,
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('Read-only tests must not submit a generation.');
    },
    getJob: async () => null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('No job to cancel.');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
    ensureWorkspace: async () => {
      writes.push('operator-create');
      return {};
    },
    creditWorkspace: async () => {
      writes.push('operator-credit');
      return {};
    },
  };
  const app = await buildApp({
    engine,
    apiToken: 'fixture-operator',
    resolvePublicEndpoint: async (hostname) => {
      if (hostname === 'private-ws.example.invalid') return [{ address: '127.0.0.1', family: 4 }];
      if (hostname === 'metadata-ws.example.invalid')
        return [{ address: '169.254.169.254', family: 4 }];
      if (hostname === 'mixed-ws.example.invalid')
        return [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.5', family: 4 },
        ];
      return [{ address: '93.184.216.34', family: 4 }];
    },
  });
  apps.push(app);
  return { app, writes };
}
async function mcp(app: Awaited<ReturnType<typeof buildApp>>, token?: string) {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const client = new Client({ name: 'operation-coverage-test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
      requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
    }),
  );
  return client;
}
const data = (result: Awaited<ReturnType<Client['callTool']>>) =>
  JSON.parse((result.content as { text: string }[])[0]!.text);

describe('machine-readable REST contract', () => {
  it('documents actual body/path separation, paid headers and typed job responses', async () => {
    const publicSpec = openApiDocument();
    const spec = openApiDocument({ surface: 'all' });
    const connection = spec.paths['/v1/connections/{deploymentId}']!.put as {
      parameters: { name: string; in: string }[];
      requestBody: {
        content: {
          'application/json': {
            schema: { properties: Record<string, unknown>; required: string[] };
          };
        };
      };
    };
    const schema = connection.requestBody.content['application/json'].schema;
    expect(schema.properties).not.toHaveProperty('deploymentId');
    expect(schema.required).not.toContain('deploymentId');
    expect(connection.parameters).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'deploymentId', in: 'path' })]),
    );
    const { app, writes } = await appFixture();
    const response = await app.inject({
      method: 'PUT',
      url: '/v1/connections/fal-undisclosed',
      headers: { authorization: 'Bearer fixture-customer' },
      payload: { apiKey: 'fixture-private-provider' },
    });
    expect(response.statusCode).toBe(200);
    expect(writes[0]).toEqual([
      'customer',
      'fal-undisclosed',
      { apiKey: 'fixture-private-provider' },
    ]);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/v1/connections/fal-undisclosed',
          headers: { authorization: 'Bearer fixture-customer' },
          payload: {
            apiKey: 'fixture-private-provider',
            endpoint: 'https://custom.example.invalid/v1',
          },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/v1/connections/alibaba-model-studio-ap-southeast-1',
          headers: { authorization: 'Bearer fixture-customer' },
          payload: { apiKey: 'fixture-private-provider' },
        })
      ).statusCode,
    ).toBe(400);
    for (const blocked of [
      'http://127.0.0.1/api/v1',
      'https://private-ws.example.invalid/api/v1',
      'https://metadata-ws.example.invalid/api/v1',
      'https://mixed-ws.example.invalid/api/v1',
    ]) {
      expect(
        (
          await app.inject({
            method: 'PUT',
            url: '/v1/connections/alibaba-model-studio-ap-southeast-1',
            headers: { authorization: 'Bearer fixture-customer' },
            payload: {
              apiKey: 'fixture-private-provider',
              endpoint: blocked,
            },
          })
        ).statusCode,
      ).toBe(400);
    }
    const alibabaResponse = await app.inject({
      method: 'PUT',
      url: '/v1/connections/alibaba-model-studio-ap-southeast-1',
      headers: { authorization: 'Bearer fixture-customer' },
      payload: {
        apiKey: 'fixture-private-provider',
        endpoint: 'https://fixture-ws.example.invalid/api/v1/',
      },
    });
    expect(alibabaResponse.statusCode).toBe(200);
    expect(writes[1]).toEqual([
      'customer',
      'alibaba-model-studio-ap-southeast-1',
      {
        apiKey: 'fixture-private-provider',
        endpoint: 'https://fixture-ws.example.invalid/api/v1',
      },
    ]);
    expect(
      (publicSpec.paths['/v1/generations']!.post as { parameters: unknown[] }).parameters,
    ).toContainEqual({
      $ref: '#/components/parameters/IdempotencyKey',
    });
    expect(publicSpec.components.parameters.IdempotencyKey).toMatchObject({
      required: true,
      in: 'header',
      name: 'Idempotency-Key',
    });
    expect(
      (publicSpec.paths['/v1/generations']!.post as { responses: Record<string, unknown> })
        .responses['202'],
    ).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/Job' } } },
    });
    expect(publicSpec.paths).not.toHaveProperty('/v1/quotes');
    expect(publicSpec.paths).not.toHaveProperty('/v1/quotes/batch');
    expect(publicSpec.paths).not.toHaveProperty('/v1/catalog/search');
    expect(publicSpec.paths).not.toHaveProperty('/v1/images/generations');
    expect(publicSpec.paths).not.toHaveProperty('/v1/videos');
    expect(publicSpec.paths).not.toHaveProperty('/v1/videos/{id}/content');
    expect(publicSpec.paths).not.toHaveProperty('/v1/companies');
    expect(publicSpec.paths).not.toHaveProperty('/v1/companies/{company}');
    expect(spec.paths).not.toHaveProperty('/v1/companies');
    expect(spec.paths).not.toHaveProperty('/v1/companies/{company}');
    expect(publicSpec.paths).not.toHaveProperty('/v1/workspaces/{id}/credits');
    expect(publicSpec.paths).toHaveProperty('/v1/models');
    expect(
      callSchema.safeParse({ operationId: 'models.list', input: { expand: 'schemas' } }).success,
    ).toBe(true);
    expect(
      callSchema.safeParse({ operationId: 'models.list', input: { expand: 'unknown' } }).success,
    ).toBe(false);
    expect(callSchema.safeParse({ operationId: 'companies.list', input: {} }).success).toBe(false);
    expect(
      callSchema.safeParse({ operationId: 'companies.get', input: { company: 'minimax' } }).success,
    ).toBe(false);
    expect(spec.paths).toHaveProperty('/v1/workspaces/{id}/credits');
    expect(
      (spec.paths['/v1/workspaces/{id}/credits']!.post as Record<string, unknown>)[
        'x-opengen-operator-only'
      ],
    ).toBe(true);
  });
  it('covers every registered business endpoint in full OpenAPI and resolves all local response references', () => {
    const spec = openApiDocument({ billing: true, surface: 'all' });
    for (const target of Object.values(operationTargets))
      expect(spec.paths[target.path.replace(/:([a-zA-Z]+)/g, '{$1}')]).toHaveProperty(
        target.method.toLowerCase(),
      );
    const scan = (node: unknown, doc: Record<string, unknown>): void => {
      if (!node || typeof node !== 'object') return;
      if ('$ref' in node) {
        const reference = (node as { $ref: string }).$ref;
        expect(reference.startsWith('#/components/')).toBe(true);
        let resolved: unknown = doc;
        for (const part of reference.slice(2).split('/'))
          resolved = (resolved as Record<string, unknown>)[part];
        expect(resolved).toBeDefined();
      }
      for (const value of Object.values(node)) scan(value, doc);
    };
    scan(spec, spec as unknown as Record<string, unknown>);
    const publicSpec = openApiDocument();
    scan(publicSpec, publicSpec as unknown as Record<string, unknown>);
  });
});

describe('MCP typed tools reuse native handlers', () => {
  it('authenticates a protected resource without adding read scope to a generate-only caller', async () => {
    let submissions = 0;
    const accounts = {
      authenticate: async () => ({ workspaceId: 'customer', scopes: ['generate'] }),
    } as unknown as AccountStore;
    const engine: EngineLike = {
      accounts,
      getExecutableRouteIds: () => [],
      submit: async () => {
        submissions++;
        return { id, status: 'queued' };
      },
      getJob: async () => null,
      listJobs: async () => [],
      cancel: async () => null,
      getBalance: async () => ({}),
      routeMetrics: async () => [],
    };
    const app = await buildApp({
      engine,
      publicUrl: 'https://gateway.example',
      env: {
        NODE_ENV: 'test',
        OIDC_ISSUER: 'https://issuer.example',
        OIDC_JWKS_URI: 'https://issuer.example/jwks',
        OIDC_API_AUDIENCE: 'https://gateway.example/mcp',
      },
    });
    apps.push(app);
    const client = await mcp(app, 'fixture-generate-only-key');
    try {
      const result = await client.callTool({
        name: 'generate',
        arguments: { ...input, idempotencyKey: 'persisted-key' },
      });
      expect(result.isError).not.toBe(true);
      expect(data(result)).toMatchObject({ id, status: 'queued' });
      expect(submissions).toBe(1);
      const denied = await client.callTool({
        name: 'jobs_list',
        arguments: {},
      });
      expect(denied.isError).toBe(true);
    } finally {
      await client.close();
    }
  });
  it('preserves model discovery filters without spending provider credit', async () => {
    const { app } = await appFixture();
    const client = await mcp(app);
    try {
      const model = await client.callTool({
        name: 'get_model',
        arguments: { id: 'minimax/h3-max' },
      });
      const modelData = model.structuredContent as { routes: Array<{ modelId: string }> };
      expect(modelData.routes.length).toBeGreaterThan(0);
      expect(
        modelData.routes.every((route: { modelId: string }) => route.modelId === 'minimax/h3-max'),
      ).toBe(true);
      const search = await client.callTool({
        name: 'find_models',
        arguments: { query: 'Kling 4.0' },
      });
      const { models } = search.structuredContent as { models: Array<{ name: string }> };
      expect(models.length).toBeGreaterThan(0);
      expect(models.every((model) => model.name.includes('Kling'))).toBe(true);
    } finally {
      await client.close();
    }
  });
  it('retires legacy workspace webhook CRUD routes while keeping alerts and operator funding isolated on REST', async () => {
    const { app, writes } = await appFixture();
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: `/v1/webhooks/${id}`,
          headers: { authorization: 'Bearer fixture-customer' },
          payload: { enabled: false },
        })
      ).statusCode,
    ).toBe(404);
    const settings = {
      enabled: true,
      lowBalanceMicros: 100,
      keyExpiryHours: 24,
      webhookFailures: true,
    };
    const alerts = await app.inject({
      method: 'PUT',
      url: '/v1/alerts/settings',
      headers: { authorization: 'Bearer fixture-customer' },
      payload: settings,
    });
    expect(alerts.statusCode).toBe(200);
    expect(writes[0]).toEqual(['customer', settings]);
    const funding = await app.inject({
      method: 'POST',
      url: '/v1/workspaces/customer/credits',
      headers: { authorization: 'Bearer fixture-customer' },
      payload: { amountMicros: 100, reference: 'operator-reference' },
    });
    expect(funding.statusCode).toBe(403);
    expect(writes).not.toContain('operator-credit');
  });
  it('exposes 26 explicit propertyNames-free MCP tool schemas, drops generic call/call_read, and enriches balance metadata', async () => {
    const { app } = await appFixture();
    const client = await mcp(app, 'fixture-customer');
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name).sort()).toEqual([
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
      for (const tool of listed.tools) {
        const serialized = JSON.stringify(tool.inputSchema);
        expect(serialized, `${tool.name} schema`).not.toContain('propertyNames');
        expect(serialized, `${tool.name} schema`).not.toContain('anyOf');
        expect(serialized, `${tool.name} schema`).not.toContain('oneOf');
        expect(serialized, `${tool.name} schema`).not.toContain('allOf');
      }

      // MCP balance adds workspaceId and $0 funding guidance without advertising Checkout top-ups when unconfigured.
      const balanceResult = await client.callTool({ name: 'balance', arguments: {} });
      expect(balanceResult.isError).not.toBe(true);
      const balanceText = (balanceResult.content as { text: string }[])[0]!.text;
      expect(balanceText).toMatch(/^Workspace balance: \$0\.00 available\./);
      const balancePayload = balanceResult.structuredContent as Record<string, unknown>;
      expect(balancePayload).toMatchObject({
        availableMicros: 0,
        reservedMicros: 0,
        currency: 'USD',
        workspaceId: 'customer',
        fundingRequired: true,
      });
      expect(balancePayload.nextAction).toContain('$0.00');
      expect(balancePayload.billingUrl).toBeUndefined();
      expect(balancePayload.minTopUpUsd).toBeUndefined();
      // Shared REST /v1/balance remains unchanged.
      const restBalance = await app.inject({
        url: '/v1/balance',
        headers: { authorization: 'Bearer fixture-customer' },
      });
      expect(restBalance.json()).toEqual({
        availableMicros: 0,
        reservedMicros: 0,
        currency: 'USD',
      });
    } finally {
      await client.close();
    }
  });
});
