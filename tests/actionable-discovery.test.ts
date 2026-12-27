import { afterEach, describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  catalog,
  closestModelIds,
  listedModels,
  listedSeries,
  generationProfiles,
  planGeneration as quote,
  searchCatalog,
} from '@media-router/catalog';
import { parseGenerationRequest } from '@media-router/contracts/generation';
import { buildApp } from '../apps/server/src/app';
import { localCatalog } from '../apps/web/app/native-gateway';
import { OpenGen } from '@media-router/sdk';
import { openApiDocument } from '../apps/server/src/openapi';

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
async function fixture() {
  const app = await buildApp({ env: { NODE_ENV: 'test' } });
  apps.push(app);
  return app;
}
const data = (result: Awaited<ReturnType<Client['callTool']>>) =>
  JSON.parse((result.content as { text: string }[])[0]!.text);

describe('actionable, compact catalog discovery', () => {
  it('composes operation/role/provider/region filters without hiding comparison-only models', () => {
    const filters = {
      modality: 'video' as const,
      operation: 'image-to-video' as const,
      inputRole: 'firstFrame' as const,
      providerId: 'alibaba',
      region: 'eu-central-1',
    };
    const found = searchCatalog('', filters);
    expect(found.map((model) => model.id).sort()).toEqual([
      'alibaba/happy-horse-1.1',
      'alibaba/wan-3.0',
      'alibaba/wan-3.0-prime',
    ]);
    expect(
      searchCatalog('', { ...filters, region: 'ap-southeast-1' })
        .map((model) => model.id)
        .sort(),
    ).toEqual([
      'alibaba/happy-horse-1.1',
      'alibaba/happy-wan',
      'alibaba/happy-wan-prime',
      'alibaba/wan-3.0',
      'alibaba/wan-3.0-prime',
    ]);
    expect(
      searchCatalog('', { ...filters, region: 'cn-hongkong' })
        .map((model) => model.id)
        .sort(),
    ).toEqual(['alibaba/wan-3.0', 'alibaba/wan-3.0-prime']);
    expect(searchCatalog('', { ...filters, providerId: 'byteplus' })).toEqual([]);
    expect(searchCatalog('', { ...filters, inputRole: 'references.audio' })).toEqual([]);
    expect(searchCatalog('qwen image 2.1').map((model) => model.id)).toContain('qwen/image-2.1');
    expect(searchCatalog('image to video', { modality: 'image' })).toEqual([]);
    expect(searchCatalog('', { operation: 'text-to-video', inputRole: 'firstFrame' })).toEqual([]);
    expect(
      searchCatalog('', { operation: 'reference-to-video', inputRole: 'references.audio' }).length,
    ).toBeGreaterThan(0);
  });
  it('registers all model-operation generation profiles across image, video, audio, 3D, and world catalogs', () => {
    const total = catalog.models.reduce(
      (sum, model) => sum + generationProfiles(model.id).length,
      0,
    );
    expect(total).toBe(232);
  });
  it.each(['video', 'image', 'audio', '3d', 'world'] as const)(
    'derives valid request templates for every registered %s model operation',
    (modality) => {
      const ajv = new Ajv2020({ strict: false });
      addFormats(ajv);
      let count = 0;
      for (const model of catalog.models.filter((entry) => entry.modality === modality))
        for (const profile of generationProfiles(model.id)) {
          count++;
          const { examples } = profile;
          expect(parseGenerationRequest(examples.request)).toEqual(examples.request);
          const validate = ajv.compile(profile.inputSchema!);
          expect(
            validate(examples.request.input),
            `${model.id}/${profile.operation}: ${ajv.errorsText(validate.errors)}`,
          ).toBe(true);
          expect(examples.generate).toEqual({
            operationId: 'media.generate',
            input: examples.request,
            idempotencyKey: 'REPLACE_WITH_SAVED_IDEMPOTENCY_KEY',
          });
          expect(examples.request.billing).toBe('managed');
          expect(JSON.stringify(examples)).not.toContain('https://');
          expect(examples.notices.join(' ')).toContain(
            'authorizing a separate billable submission',
          );
          if (profile.operation === 'image-to-video')
            expect(examples.placeholders.length).toBeGreaterThan(0);
          if (catalog.routes.some((r) => r.modelId === model.id && r.status !== 'retired')) {
            const result = quote(examples.request);
            expect(result.selectedRouteId).toBeNull();
            expect(result.candidates.every((candidate) => candidate.executable === false)).toBe(
              true,
            );
          }
        }
      expect(count).toBeGreaterThan(0);
    },
  );
  it('preserves REST/local-fallback/SDK/MCP filter and schema-example parity', async () => {
    const app = await fixture();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const filters = {
      operation: 'image-to-video' as const,
      inputRole: 'firstFrame' as const,
      providerId: 'alibaba',
      region: 'eu-central-1',
      modality: 'video' as const,
    };
    const path = '/v1/models?' + new URLSearchParams(filters).toString();
    const expandedPath =
      '/v1/models?' + new URLSearchParams({ ...filters, expand: 'schemas' }).toString();
    const expected = searchCatalog('', filters);
    const expectedWithProfiles = expected.map((model) => ({
      ...model,
      generationProfiles: generationProfiles(model.id),
    }));
    expect((await app.inject({ url: path })).json()).toEqual({ data: expected });
    expect(await localCatalog(new Request('https://opengen.example' + path))!.json()).toEqual({
      data: expected,
    });
    expect(
      await new OpenGen({ baseUrl: app.listeningOrigin }).search('', undefined, filters),
    ).toEqual(expected);
    expect((await app.inject({ url: expandedPath })).json()).toEqual({
      data: expectedWithProfiles,
    });
    expect(
      await localCatalog(new Request('https://opengen.example' + expandedPath))!.json(),
    ).toEqual({
      data: expectedWithProfiles,
    });
    expect(
      await new OpenGen({ baseUrl: app.listeningOrigin }).search('', undefined, {
        ...filters,
        expand: 'schemas',
      }),
    ).toEqual(expectedWithProfiles);
    const client = new Client({ name: 'fixture-discovery', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin)));
      // MCP returns the same matches in the same order, as short rows without the long fields.
      const found = await client.callTool({ name: 'find_models', arguments: filters });
      const rows = (found.structuredContent as { models: Array<{ id: string; name: string }> })
        .models;
      expect(rows.map(({ id, name }) => ({ id, name }))).toEqual(
        expected.map(({ id, name }) => ({ id, name })),
      );
      const tools = (await client.listTools()).tools;
      expect(tools.find((tool) => tool.name === 'quote')).toBeUndefined();
      expect(tools.find((tool) => tool.name === 'call')).toBeUndefined();
      expect(tools.find((tool) => tool.name === 'call_read')).toBeUndefined();
      for (const name of [
        'find_models',
        'get_model',
        'estimate_cost',
        'job_get',
        'jobs_list',
        'assets_list',
        'balance',
      ])
        expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
        });
      expect(tools.find((tool) => tool.name === 'generate')?.annotations?.readOnlyHint).toBe(false);
      const compactInspected = await client.callTool({
        name: 'get_model',
        arguments: { id: 'minimax/h3-max' },
      });
      const compactData = compactInspected.structuredContent as {
        detail: string;
        model: { generationProfiles: unknown[] };
        routes: Array<{ deploymentId: string }>;
        pricing: unknown[];
      };
      expect(compactData.detail).toBe('compact');
      expect((compactInspected.content as { text: string }[])[0]!.text).toContain('MiniMax H3 Max');
      expect(compactData.model.generationProfiles).toHaveLength(3);
      expect(compactData.pricing.length).toBe(compactData.routes.length);

      const inspected = await client.callTool({
        name: 'get_model',
        arguments: { id: 'minimax/h3-max', detail: 'full' },
      });
      const exact = data(inspected);
      expect(inspected.structuredContent).toEqual(exact);
      expect(exact.generationProfiles).toBeUndefined();
      expect(exact.model.generationProfiles).toHaveLength(3);
      expect(exact.pricing.length).toBe(exact.routes.length);
      const ids = [
        ...new Set(exact.routes.map((route: { deploymentId: string }) => route.deploymentId)),
      ];
      expect(exact.deployments.map((deployment: { id: string }) => deployment.id).sort()).toEqual(
        ids.sort(),
      );
      expect(exact.deployments.length).toBeLessThan(catalog.deployments.length);
      const collision = data(
        await client.callTool({
          name: 'get_model',
          arguments: { id: 'minimax/h3', detail: 'full' },
        }),
      );
      expect(collision.model).toBeUndefined();
      expect(collision.models.some((model: { id: string }) => model.id === 'minimax/h3')).toBe(
        true,
      );
    } finally {
      await client.close();
    }
  });
  it.each([
    ['/v1/models?limit=2', 2],
    ['/v1/models?limit=3&modality=audio&expand=schemas', 3],
    ['/v1/models?limit=999', listedModels().length],
  ])('shortens the model list on %s', async (path, count) => {
    const response = await (await fixture()).inject({ url: path });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toHaveLength(count);
    const fallback = localCatalog(new Request('https://opengen.example' + path))!;
    expect(await fallback.json()).toEqual(response.json());
  });

  it('accepts expand=schemas for one model, which always has its schemas', async () => {
    const app = await fixture();
    const path = '/v1/models/bytedance/seedance-2.6';
    const plain = await app.inject({ url: path });
    const expanded = await app.inject({ url: `${path}?expand=schemas` });
    expect(expanded.statusCode).toBe(200);
    expect(expanded.json()).toEqual(plain.json());
    const fallback = localCatalog(new Request(`https://opengen.example${path}?expand=schemas`))!;
    expect(fallback.status).toBe(200);
  });

  it.each([
    [
      '/v1/pricing?model=kling/kling-4.0',
      'Unknown query parameter: "model". Accepted: modelId, routeId, providerId, endpointRegion, modality, operation.',
    ],
    ['/v1/routes?limit=5', 'Unknown query parameter: "limit". Accepted: modelId, operation.'],
    [
      '/v1/models/kling/kling-4.0?fields=id&detail=full',
      'Unknown query parameters: "fields", "detail". Accepted: operation, expand.',
    ],
    ['/v1/models?limit=all', 'Query parameter "limit": Pass a whole number from 1 to 999.'],
    // What a caller sent is repeated only when it looks like a parameter name.
    ['/v1/routes?%3Cb%3E=1', 'Unknown query parameter. Accepted: modelId, operation.'],
  ])('says what is wrong with %s', async (path, message) => {
    const response = await (await fixture()).inject({ url: path });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: { code: 'invalid_input', message } });
    const fallback = localCatalog(new Request('https://opengen.example' + path))!;
    expect(fallback.status).toBe(400);
    expect(await fallback.json()).toEqual(response.json());
  });

  it.each([
    // The address of a model page can name a group of models.
    ['openai/gpt-image-2.6', ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare']],
    ['kling/kling-4.5', ['kling/kling-4.5-preview']],
    ['minimax/speech-2.8', ['minimax/speech-2.8-hd', 'minimax/speech-2.8-turbo']],
    // Only the letter case or the spelling differs, so nothing else is close.
    ['Google/Nano-Banana-3', ['google/nano-banana-3']],
    ['Nano Banana 3', ['google/nano-banana-3']],
  ])('names the exact model IDs when an estimate asks for %s', async (modelId, ids) => {
    const response = await (
      await fixture()
    ).inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: { modelId, operation: 'text-to-image', input: { prompt: 'A mug' } },
    });
    expect(response.statusCode).toBe(400);
    const { hint, example } = response.json().error;
    expect(hint).toBe(
      `No model has this exact ID. Closest: ${ids.join(', ')}. Inspect one with get_model({ id }).`,
    );
    expect(example.modelId).toBe(ids[0]);
  });

  it('names the exact model IDs when a page address is not one', async () => {
    const path = '/v1/models/openai/gpt-image-2.6';
    const response = await (await fixture()).inject({ url: path });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.message).toBe(
      'Model "openai/gpt-image-2.6" was not found. Closest: openai/gpt-image-2.6-sunburst, openai/gpt-image-2.6-flare.',
    );
    const fallback = localCatalog(new Request('https://opengen.example' + path))!;
    expect(await fallback.json()).toEqual(response.json());
  });

  it('leads from every model page address to exact models of that series', () => {
    for (const { id, modelIds } of listedSeries())
      if (!catalog.models.some((model) => model.id === id))
        expect(modelIds, id).toContain(closestModelIds(id)[0]);
  });

  // The last part is the name of a job or a general word, or the maker has no such model.
  it.each([
    'nobody/nothing',
    'google/image',
    'fal-ai/kling-video/v3/pro/image-to-video',
    'elevenlabs/eleven-v4/text-to-speech',
  ])('points to the search when no model is close to %s', async (modelId) => {
    const response = await (
      await fixture()
    ).inject({
      method: 'POST',
      url: '/v1/pricing/estimate',
      payload: {
        modelId,
        operation: 'text-to-image',
        input: { prompt: 'A mug' },
      },
    });
    expect(response.json().error.hint).toContain('Call find_models then get_model({ id }) first');
  });

  it('rejects invalid filters identically in REST/fallback and documents every filter', async () => {
    const app = await fixture();
    for (const query of [
      'operation=unknown',
      'inputRole=rawUrl',
      'modality=hologram',
      'expand=unknown',
      'expand=schemas&expand=schemas',
      'operation=text-to-image&operation=image-to-video',
      'url=https://other.example',
      'limit=0',
      'limit=all',
    ]) {
      const path = '/v1/models?' + query;
      const response = await app.inject({ url: path });
      const fallback = localCatalog(new Request('https://opengen.example' + path))!;
      expect(response.statusCode).toBe(400);
      expect(fallback.status).toBe(400);
      expect(await fallback.json()).toEqual(response.json());
    }
    const spec = openApiDocument();
    const parameters = spec.paths['/v1/models']!.get!.parameters as { name: string }[];
    expect(parameters.map((parameter) => parameter.name)).toEqual(
      expect.arrayContaining([
        'q',
        'expand',
        'modality',
        'providerId',
        'region',
        'operation',
        'inputRole',
        'collection',
      ]),
    );
  });
});
