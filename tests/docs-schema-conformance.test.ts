import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import Fastify from 'fastify';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import {
  catalog,
  generationProfiles,
  getModelRoutes,
  getSeriesForModel,
  modelSeries,
  planGeneration,
} from '@media-router/catalog';
import { resolveCatalogRoute, sortOperations, type Operation } from '@media-router/contracts';
import {
  generationOperations,
  generationWebhookEvents,
  validateRouteInput,
} from '@media-router/contracts/generation';
import type { PricingEstimateResponse } from '@media-router/contracts/pricing';
import {
  DOC_PAGES,
  buildModelConnectGuide,
  getDocBySlug,
  getGuideBySlug,
  getGuideForOperation,
  getSupportedModelsForOperation,
  renderDocPageMarkdown,
  renderModelConnectMarkdown,
  searchDocPages,
} from '@media-router/docs';
import {
  createWebhookKeyRing,
  DIRECT_UPLOAD_MAX_BYTES,
  generateWebhookSigningKey,
  INLINE_UPLOAD_MAX_BYTES,
  JobStatusStore,
  JSON_BASE64_UPLOAD_MAX_BYTES,
  projectJobStatus,
  signAdHocWebhook,
  verifyAdHocWebhookSignature,
  type JobStatusRow,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { isJobReadyForSyncReturn, registerJobStatus } from '../apps/server/src/job-status';
import { DOC_TOPICS, searchOpenGenDocs } from '../apps/server/src/mcp-docs';
import { callSchema } from '../apps/server/src/operations';
import { openApiDocument } from '../apps/server/src/openapi';
import {
  buildCurlSnippet,
  buildPythonSnippet,
  buildTypeScriptSnippet,
  parseOpenApiDocument,
} from '../apps/web/app/docs/api/snippets';
import {
  assetKeySchema,
  assetUploadSchema,
  registerOwnedAssetRoutes,
} from '../apps/server/src/owned-assets';
import { help as cliHelp } from '../apps/cli/src/index';
import { KNOWN_STATIC_WEB_ROUTES, renderSeriesMarkdown } from '../apps/web/app/agentic-markdown';
import { keepOpen } from './helpers/keep-open';

keepOpen();

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const canonicalOrigin = 'https://opengen.dev';

const inputKey = 'inputs/fixture/00000000-0000-4000-8000-000000000001.png';
const maxUploadBytes = 100 * 1024 * 1024;
const specification = openApiDocument();
type Schema = Record<string, unknown>;
type DocumentedOperation = {
  responses: Record<string, { content: Record<string, { schema: Schema }> }>;
  requestBody: {
    content: Record<string, { schema: Schema; encoding?: Record<string, { contentType: string }> }>;
  };
};

function documentedOperation(path: string, method: string): DocumentedOperation {
  return specification.paths[path]![method] as DocumentedOperation;
}

function compile(schema: Schema) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: specification.components });
}

describe('published raw HTTP schemas', () => {
  it('removes legacy OpenAI compatibility and multipart asset routes from public OpenAPI', () => {
    for (const removed of [
      '/v1/images/generations',
      '/v1/images/edits',
      '/v1/videos',
      '/v1/videos/{id}',
      '/v1/videos/{id}/content',
      '/v1/assets/multipart',
      '/v1/assets/multipart/part',
      '/v1/assets/multipart/complete',
      '/v1/assets/multipart/abort',
      '/v1/assets/upload',
      '/v1/assets/import',
      '/v1/assets/reuse',
      '/v1/assets/list',
      '/v1/webhooks',
      '/v1/webhooks/{id}',
      '/v1/webhook-deliveries',
      '/v1/operations',
      '/v1/catalog/search',
      '/v1/companies',
      '/v1/companies/{company}',
      '/v1/providers',
      '/v1/series',
      '/v1/deployments',
    ]) {
      expect(specification.paths).not.toHaveProperty(removed);
    }
    const fullSpecification = openApiDocument({ surface: 'all' });
    expect(fullSpecification.paths).not.toHaveProperty('/v1/companies');
    expect(fullSpecification.paths).not.toHaveProperty('/v1/companies/{company}');
  });

  it('documents expand=schemas and optional generationProfiles on ModelSummary while keeping ModelDetail required', () => {
    const modelsOp = specification.paths['/v1/models']!.get as {
      parameters: Array<{ name: string; in: string; required?: boolean; schema?: Schema }>;
      responses: Record<string, { content: Record<string, { schema: Schema }> }>;
    };
    expect(modelsOp.parameters).toContainEqual(
      expect.objectContaining({
        name: 'expand',
        in: 'query',
        required: false,
        schema: expect.objectContaining({ enum: ['schemas'] }),
      }),
    );
    const summarySchema = specification.components.schemas.ModelSummary as {
      properties: Record<string, Schema>;
      required: string[];
    };
    expect(summarySchema.properties).toHaveProperty('generationProfiles');
    expect(summarySchema.required).not.toContain('generationProfiles');
    const catalogModelSchema = specification.components.schemas.CatalogModel as {
      properties: Record<string, Schema>;
      required: string[];
    };
    expect(catalogModelSchema.required).toContain('generationProfiles');
    expect(
      (
        specification.components.schemas.ModelDetail as {
          properties: { model: { $ref: string } };
        }
      ).properties.model,
    ).toEqual({ $ref: '#/components/schemas/CatalogModel' });
  });

  it('documents DELETE /v1/assets optional ?key= query param and optional JSON request body', () => {
    const deleteOp = specification.paths['/v1/assets']!.delete as {
      parameters?: Array<{ name: string; in: string; required?: boolean; schema?: Schema }>;
      requestBody?: { required?: boolean; content: Record<string, { schema: Schema }> };
    };
    expect(deleteOp.parameters).toContainEqual(
      expect.objectContaining({ name: 'key', in: 'query', required: false }),
    );
    expect(deleteOp.requestBody?.required).toBe(false);
    expect(deleteOp.requestBody?.content['application/json']?.schema).toBeDefined();
  });

  it.each([
    ['minimum bytes', { mediaType: 'image/png', size: 1 }, true],
    ['maximum bytes', { mediaType: 'image/png', size: maxUploadBytes }, true],
    ['zero bytes', { mediaType: 'image/png', size: 0 }, false],
    ['oversized file', { mediaType: 'image/png', size: maxUploadBytes + 1 }, false],
    ['fractional bytes', { mediaType: 'image/png', size: 1.5 }, false],
    ['empty media type', { mediaType: '', size: 1 }, false],
    ['maximum media type length', { mediaType: 'a'.repeat(100), size: 1 }, true],
    ['oversized media type', { mediaType: 'a'.repeat(101), size: 1 }, false],
    ['unregistered field', { mediaType: 'image/png', size: 1, workspaceId: 'foreign' }, false],
  ])('gives assets.create presign the handler bounds for %s', (_name, input, valid) => {
    expect(assetUploadSchema.safeParse(input).success).toBe(valid);
    expect(callSchema.safeParse({ operationId: 'assets.create', input }).success).toBe(valid);
  });

  it.each(['assets.complete', 'assets.delete'] as const)(
    'gives %s the same nonempty key contract as its handler',
    (operationId) => {
      for (const [key, valid] of [
        ['', false],
        [inputKey, true],
        ['a'.repeat(300), true],
        ['a'.repeat(301), false],
      ] as const) {
        expect(assetKeySchema.safeParse({ key }).success, `handler: ${key.length}`).toBe(valid);
        expect(
          callSchema.safeParse({ operationId, input: { key } }).success,
          `operation: ${key.length}`,
        ).toBe(valid);
      }
    },
  );

  const assetResponses = [
    {
      name: 'asset delete via JSON body',
      path: '/v1/assets',
      method: 'delete',
      url: '/v1/assets',
      payload: { key: inputKey },
      service: 'delete',
      result: { state: 'deleted', inUse: true },
      missing: { state: 'deleted' },
      malformed: { state: 'deleted', inUse: 'true' },
    },
    {
      name: 'asset delete via ?key= query',
      path: '/v1/assets',
      method: 'delete',
      url: `/v1/assets?key=${encodeURIComponent(inputKey)}`,
      payload: undefined,
      service: 'delete',
      result: { state: 'deleted', inUse: false },
      missing: { state: 'deleted' },
      malformed: { state: 'deleted', inUse: 'false' },
    },
  ] as const;

  it.each(assetResponses)(
    'describes the actual $name result and rejects incomplete or mistyped results',
    async (contract) => {
      const app = Fastify();
      const service = vi.fn(async () => contract.result);
      registerOwnedAssetRoutes(app, {
        assets: { [contract.service]: service } as never,
        authenticate: async () => ({ workspaceId: 'fixture', scopes: ['read', 'generate'] }),
      });
      try {
        const response = await app.inject({
          method: contract.method.toUpperCase() as 'GET' | 'POST' | 'DELETE',
          url: contract.url,
          ...(contract.payload === undefined ? {} : { payload: contract.payload }),
        });
        expect(response.statusCode).toBe(200);
        expect(service).toHaveBeenCalledOnce();
        const schema = documentedOperation(contract.path, contract.method).responses['200']!
          .content['application/json']!.schema;
        const validate = compile(schema);
        expect(validate(response.json()), JSON.stringify(validate.errors)).toBe(true);
        expect(validate(contract.missing), 'missing required response facts').toBe(false);
        expect(validate(contract.malformed), 'mistyped response facts').toBe(false);
      } finally {
        await app.close();
      }
    },
  );

  it('publishes nullable bounded progress on the full private Job response', () => {
    const properties = specification.components.schemas.Job.properties as Record<string, Schema>;
    expect(properties.progress).toBeDefined();
    const validate = compile(properties.progress!);
    const progress = {
      phase: 'running',
      percent: null,
      observedAt: '2026-11-04T00:00:00.000Z',
      source: 'provider',
    };
    expect(validate(null)).toBe(true);
    expect(validate(progress), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...progress, percent: 101 })).toBe(false);
    expect(validate({ ...progress, percent: -1 })).toBe(false);
    expect(validate({ ...progress, phase: 'invented' })).toBe(false);
  });

  it('publishes field-addressed recovery decisions on the full private Job response', () => {
    const properties = specification.components.schemas.Job.properties as Record<string, Schema>;
    expect(properties.structuredError).toBeDefined();
    const validate = compile(properties.structuredError!);
    const error = {
      code: 'provider_invalid_input',
      category: 'invalid_input',
      reason: 'unsupported_duration',
      billingStatus: 'not_charged',
      message: 'The requested duration is not supported on this route.',
      retryable: false,
      recovery: 'edit_request',
      field: 'input.duration',
    };
    expect(validate(null)).toBe(true);
    expect(validate(error), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...error, recovery: 'regenerate' })).toBe(false);
    expect(validate({ ...error, retryable: 'yes' })).toBe(false);
    expect(validate({ ...error, category: 'invented' })).toBe(false);
    expect(validate({ ...error, reason: 'invented_reason' })).toBe(false);
    expect(validate({ ...error, billingStatus: 'refunded' })).toBe(false);
  });

  it('documents the status backpressure response using the common safe error envelope', () => {
    expect(
      documentedOperation('/v1/generations/{id}/status', 'get').responses['429'],
    ).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
    });
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasEndpointMention(corpus: string, method: string, path: string): boolean {
  const pattern = new RegExp(
    `\\b${method.toUpperCase()}\\s+(?:https?:\\/\\/[^\\s/]+|\\{\\{ORIGIN\\}\\})?${escapeRegExp(path)}(?=$|[\\s\`'")\\],;?&#|]|\\.(?=\\s|$))`,
  );
  return pattern.test(corpus);
}

function hasToolMention(text: string, toolName: string): boolean {
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(toolName)}(?:$|[^A-Za-z0-9_])`);
  return pattern.test(text);
}

async function listMarkdownFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listMarkdownFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

describe('API, MCP, catalog, and single-source docs conformance', () => {
  it('documents 100% of public OpenAPI endpoints across @media-router/docs', () => {
    const endpoints: Array<{ method: string; path: string; tags: string[] }> = [];
    const tags = new Set<string>();
    for (const [path, pathItem] of Object.entries(specification.paths)) {
      for (const [method, operation] of Object.entries(pathItem as Record<string, unknown>)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
        const opTags = Array.isArray((operation as { tags?: unknown }).tags)
          ? ((operation as { tags: string[] }).tags ?? [])
          : [];
        for (const tag of opTags) tags.add(tag);
        endpoints.push({ method, path, tags: opTags });
      }
    }
    expect(endpoints).toHaveLength(39);
    expect(tags.size).toBe(8);
    expect(DOC_PAGES.length).toBeGreaterThanOrEqual(35);

    const corpus = DOC_PAGES.map((page) => renderDocPageMarkdown(page, canonicalOrigin)).join(
      '\n\n',
    );
    for (const { method, path } of endpoints) {
      expect(
        hasEndpointMention(corpus, method, path),
        `Public OpenAPI endpoint ${method.toUpperCase()} ${path} must be documented in @media-router/docs`,
      ).toBe(true);
    }
  });

  it('documents 100% of live /mcp (26) and /mcp/readonly (4 public unauth / 13 read-auth) tools in /docs/mcp and docs/agent/SKILL.md', async () => {
    const app = await buildApp({
      publicUrl: canonicalOrigin,
      apiToken: 'conformance-read-token',
      env: { NODE_ENV: 'test' },
    });
    try {
      const listTools = async (url: '/mcp' | '/mcp/readonly', authorization?: string) => {
        const res = await app.inject({
          method: 'POST',
          url,
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            ...(authorization ? { authorization } : {}),
          },
          payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        });
        expect(res.statusCode, `${url} tools/list status`).toBe(200);
        const body = res.json() as {
          result?: {
            tools?: Array<{
              name: string;
              title?: string;
              annotations?: {
                title?: string;
                readOnlyHint?: boolean;
                destructiveHint?: boolean;
                idempotentHint?: boolean;
                openWorldHint?: boolean;
              };
            }>;
          };
        };
        const tools = body.result?.tools ?? [];
        for (const tool of tools) {
          expect(
            typeof tool.title === 'string' && tool.title.trim().length > 0,
            `${url} tool "${tool.name}" must declare a non-empty MCP title`,
          ).toBe(true);
          expect(
            tool.annotations?.title,
            `${url} tool "${tool.name}" annotations.title must match top-level title`,
          ).toBe(tool.title);
          expect(
            typeof tool.annotations?.readOnlyHint,
            `${url} tool "${tool.name}" must declare boolean readOnlyHint`,
          ).toBe('boolean');
          expect(
            typeof tool.annotations?.destructiveHint,
            `${url} tool "${tool.name}" must declare boolean destructiveHint`,
          ).toBe('boolean');
          expect(
            typeof tool.annotations?.idempotentHint,
            `${url} tool "${tool.name}" must declare boolean idempotentHint`,
          ).toBe('boolean');
          expect(
            typeof tool.annotations?.openWorldHint,
            `${url} tool "${tool.name}" must declare boolean openWorldHint`,
          ).toBe('boolean');
        }
        return tools.map((tool) => tool.name);
      };

      const fullTools = await listTools('/mcp');
      const unauthReadonlyTools = await listTools('/mcp/readonly');
      const authReadonlyTools = await listTools('/mcp/readonly', 'Bearer conformance-read-token');
      expect(fullTools).toHaveLength(26);
      expect(fullTools).toEqual(
        expect.arrayContaining([
          'world_session_create',
          'world_session_get',
          'world_session_list',
          'world_session_end',
        ]),
      );
      expect(unauthReadonlyTools.sort()).toEqual([
        'estimate_cost',
        'find_models',
        'get_model',
        'search_docs',
      ]);
      expect(authReadonlyTools).toHaveLength(13);
      expect(authReadonlyTools).toEqual(
        expect.arrayContaining(['world_session_get', 'world_session_list']),
      );
      for (const roTool of authReadonlyTools) {
        expect(fullTools).toContain(roTool);
      }

      const mcpDoc = getDocBySlug('mcp');
      expect(mcpDoc, '/docs/mcp page must exist').toBeDefined();
      expect(mcpDoc!.frontmatter.path).toBe('/docs/mcp');
      const mcpDocMarkdown = renderDocPageMarkdown(mcpDoc!, canonicalOrigin);
      const skillMarkdown = await readFile(resolve(repoRoot, 'docs/agent/SKILL.md'), 'utf8');

      for (const toolName of fullTools) {
        expect(
          hasToolMention(mcpDocMarkdown, toolName),
          `MCP tool "${toolName}" must be documented in /docs/mcp`,
        ).toBe(true);
        expect(
          hasToolMention(skillMarkdown, toolName),
          `MCP tool "${toolName}" must be documented in docs/agent/SKILL.md`,
        ).toBe(true);
      }
      expect(mcpDocMarkdown).toContain('/mcp/readonly');
      expect(skillMarkdown).toContain('/mcp/readonly');
    } finally {
      await app.close();
    }
  });

  it('provides a /docs/guides/<operation> guide with live @media-router/catalog Supported Models links for every generationOperation', () => {
    expect(generationOperations).toHaveLength(24);
    const catalogById = new Map(catalog.models.map((model) => [model.id, model]));

    for (const operation of generationOperations) {
      const guide = getGuideForOperation(operation);
      expect(guide, `Missing guide for operation "${operation}"`).toBeDefined();
      expect(guide!.frontmatter.path).toBe(`/docs/guides/${operation}`);
      expect(guide!.frontmatter.supportedOperation).toBe(operation);
      expect(getGuideBySlug(operation)?.frontmatter.path).toBe(`/docs/guides/${operation}`);

      const supported = getSupportedModelsForOperation(operation);
      expect(
        supported.length,
        `Operation "${operation}" must have at least one supported catalog model`,
      ).toBeGreaterThan(0);

      const supportedIds = new Set(supported.map((entry) => entry.modelId));
      for (const model of catalog.models) {
        const hasProfile = generationProfiles(model.id).some(
          (profile) => profile.operation === operation,
        );
        const hasRoute = catalog.routes.some(
          (route) =>
            route.modelId === model.id &&
            route.status !== 'retired' &&
            route.operations.includes(operation),
        );
        if (hasProfile && hasRoute) {
          expect(
            supportedIds.has(model.id),
            `Catalog model "${model.id}" supports "${operation}" and must appear in getSupportedModelsForOperation`,
          ).toBe(true);
        }
      }

      const rendered = renderDocPageMarkdown(guide!, canonicalOrigin);
      expect(rendered).toContain('## Supported Models');
      for (const item of supported) {
        expect(
          catalogById.has(item.modelId),
          `Supported model "${item.modelId}" must exist in @media-router/catalog`,
        ).toBe(true);
        const series = getSeriesForModel(item.modelId);
        expect(series, `Model "${item.modelId}" must belong to a catalog series`).toBeDefined();
        const expectedBase =
          series!.modelIds.length === 1
            ? `/${series!.id}?operation=${operation}`
            : `/${series!.id}?variant=${encodeURIComponent(item.modelId)}&operation=${operation}`;
        expect(item.seriesPath).toBe(
          `${expectedBase}#variant-${item.modelId.replaceAll('/', '-')}`,
        );
        expect(item.lowestPriceLabel.toLowerCase()).not.toMatch(/^\$0(?:\.0+)?$|^free$/);
        expect(
          rendered,
          `Rendered /docs/guides/${operation} must link supported model ${item.modelId} (${item.seriesPath})`,
        ).toContain(item.seriesPath);
      }
    }
  });

  it('requires every doc and guide to declare a non-empty agentPrompt rendered at the top of Markdown output', () => {
    expect(DOC_PAGES.length).toBeGreaterThanOrEqual(24);
    for (const page of DOC_PAGES) {
      const prompt = page.frontmatter.agentPrompt.trim();
      expect(
        prompt.length,
        `${page.frontmatter.path} must declare a non-empty agentPrompt`,
      ).toBeGreaterThanOrEqual(20);

      const rendered = renderDocPageMarkdown(page, canonicalOrigin);
      expect(rendered, `${page.frontmatter.path} Markdown must render ## Agent Prompt`).toContain(
        '## Agent Prompt',
      );
      const resolvedPrompt = prompt.replaceAll('{{ORIGIN}}', canonicalOrigin);
      for (const line of resolvedPrompt
        .split('\n')
        .map((part) => part.trim())
        .filter(Boolean)) {
        expect(
          rendered,
          `${page.frontmatter.path} Markdown must include agentPrompt line "${line}"`,
        ).toContain(line);
      }
    }
  });

  it('keeps /docs/webhooks, /docs/assets, and MCP search_docs aligned with real Ed25519 headers, webhook events, and upload caps', async () => {
    const key = generateWebhookSigningKey('conformance-kid');
    const ring = createWebhookKeyRing([key]);
    const rawBody = JSON.stringify({
      id: 'req-conformance-1',
      workspaceId: 'ws-conformance',
      event: 'generation.completed',
    });
    const nowSeconds = Math.floor(Date.now() / 1000);
    const signedHeaders = signAdHocWebhook(key, {
      requestId: 'req-conformance-1',
      workspaceId: 'ws-conformance',
      timestamp: String(nowSeconds),
      rawBody,
    });
    expect(signedHeaders['X-OpenGen-Webhook-Signature']).toMatch(/^[0-9a-f]{128}$/);
    expect(
      verifyAdHocWebhookSignature({
        headers: { ...signedHeaders },
        rawBody,
        jwks: ring.toJwks(),
        nowSeconds,
      }),
    ).toEqual({ ok: true, kid: 'conformance-kid' });

    const webhooksDoc = getDocBySlug('webhooks');
    expect(webhooksDoc, '/docs/webhooks page must exist').toBeDefined();
    expect(webhooksDoc!.frontmatter.path).toBe('/docs/webhooks');
    const webhooksMarkdown = renderDocPageMarkdown(webhooksDoc!, canonicalOrigin);

    expect(DOC_TOPICS).toContain('webhooks');
    const searchQuery = {
      query: 'webhook signature ed25519',
      topic: 'webhooks' as const,
      publicOrigin: canonicalOrigin,
    };
    const delegated = searchOpenGenDocs(searchQuery);
    expect(delegated).toEqual(searchDocPages(searchQuery));
    const searchWebhookDoc = delegated.docs.find(
      (entry) => entry.url === `${canonicalOrigin}/docs/webhooks`,
    );
    expect(
      searchWebhookDoc,
      'search_docs(webhooks) must return canonical /docs/webhooks',
    ).toBeDefined();
    expect(searchWebhookDoc!.agentPrompt.trim().length).toBeGreaterThan(0);

    for (const headerName of Object.keys(signedHeaders)) {
      expect(webhooksMarkdown, `/docs/webhooks missing ${headerName}`).toContain(headerName);
      expect(searchWebhookDoc!.content, `search_docs missing ${headerName}`).toContain(headerName);
    }
    for (const eventName of generationWebhookEvents) {
      expect(webhooksMarkdown, `/docs/webhooks missing ${eventName}`).toContain(eventName);
      expect(searchWebhookDoc!.content, `search_docs missing ${eventName}`).toContain(eventName);
    }
    for (const bogus of [
      'X-OpenGen-Webhook-Id',
      'X-OpenGen-Workspace-Id',
      'generation.succeeded',
    ]) {
      expect(webhooksMarkdown).not.toContain(bogus);
      expect(searchWebhookDoc!.content).not.toContain(bogus);
    }

    const assetsDoc = getDocBySlug('assets');
    expect(assetsDoc, '/docs/assets page must exist').toBeDefined();
    const assetsMarkdown = renderDocPageMarkdown(assetsDoc!, canonicalOrigin);
    const skillMarkdown = await readFile(resolve(repoRoot, 'docs/agent/SKILL.md'), 'utf8');
    const expectedCaps = [
      `${DIRECT_UPLOAD_MAX_BYTES / (1024 * 1024)} MiB`,
      `${JSON_BASE64_UPLOAD_MAX_BYTES / (1024 * 1024)} MiB`,
      `${INLINE_UPLOAD_MAX_BYTES / 1024} KiB`,
    ];
    for (const cap of expectedCaps) {
      expect(assetsMarkdown, `/docs/assets missing upload limit ${cap}`).toContain(cap);
      expect(skillMarkdown, `docs/agent/SKILL.md missing upload limit ${cap}`).toContain(cap);
    }

    // Verify live MCP /mcp/readonly search_docs delegates to @media-router/docs with zero auth.
    const app = await buildApp({
      publicUrl: canonicalOrigin,
      env: { NODE_ENV: 'test' },
    });
    try {
      const rpcRes = await app.inject({
        method: 'POST',
        url: '/mcp/readonly',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'search_docs',
            arguments: { query: 'webhook signature ed25519', topic: 'webhooks' },
          },
        },
      });
      expect(rpcRes.statusCode).toBe(200);
      const payload = rpcRes.json() as {
        result?: {
          isError?: boolean;
          structuredContent?: { docs?: Array<{ url: string; agentPrompt?: string }> };
        };
      };
      expect(payload.result?.isError).not.toBe(true);
      const liveDoc = payload.result?.structuredContent?.docs?.find(
        (entry) => entry.url === `${canonicalOrigin}/docs/webhooks`,
      );
      expect(liveDoc).toBeDefined();
      expect(liveDoc!.agentPrompt?.trim().length).toBeGreaterThan(0);

      // Every advertised MCP search_docs topic (including both pricing and analytics) must have searchable docs.
      for (const topic of DOC_TOPICS) {
        const res = searchOpenGenDocs({ query: '', topic, publicOrigin: canonicalOrigin });
        expect(
          res.totalMatches,
          `search_docs topic "${topic}" has zero matching docs`,
        ).toBeGreaterThan(0);
      }
      const pricingSearch = searchOpenGenDocs({
        query: 'pricing',
        topic: 'pricing',
        publicOrigin: canonicalOrigin,
      });
      expect(
        pricingSearch.docs.some(
          (entry) => entry.url === `${canonicalOrigin}/docs/pricing-and-analytics`,
        ),
        'search_docs(query="pricing", topic="pricing") must return /docs/pricing-and-analytics',
      ).toBe(true);
    } finally {
      await app.close();
    }
    const publicDoc = openApiDocument({ publicOnly: true, publicUrl: canonicalOrigin });
    const parsedExplorer = parseOpenApiDocument(publicDoc as unknown as Record<string, unknown>);
    expect(parsedExplorer).not.toBeNull();
    const byId = new Map(parsedExplorer!.endpoints.map((ep) => [ep.id, ep]));

    const schemaEp = byId.get('GET /v1/models/schema')!;
    expect(buildCurlSnippet(schemaEp, canonicalOrigin)).toContain(
      'modelId=openai/gpt-image-2.5-flare',
    );
    expect(buildCurlSnippet(schemaEp, canonicalOrigin)).toContain('operation=text-to-image');
    expect(buildTypeScriptSnippet(schemaEp, canonicalOrigin)).toContain(
      "modelId: 'openai/gpt-image-2.5-flare'",
    );
    expect(buildTypeScriptSnippet(schemaEp, canonicalOrigin)).toContain(
      "operation: 'text-to-image'",
    );
    expect(buildPythonSnippet(schemaEp, canonicalOrigin)).toContain(
      '"modelId": "openai/gpt-image-2.5-flare"',
    );
    expect(buildPythonSnippet(schemaEp, canonicalOrigin)).toContain('"operation": "text-to-image"');

    const lookupEp = byId.get('GET /v1/generations/lookup')!;
    expect(buildCurlSnippet(lookupEp, canonicalOrigin)).toContain(
      'idempotencyKey=$OPENGEN_IDEMPOTENCY_KEY',
    );
    expect(buildTypeScriptSnippet(lookupEp, canonicalOrigin)).toContain(
      'idempotencyKey: process.env.OPENGEN_IDEMPOTENCY_KEY!',
    );
    expect(buildPythonSnippet(lookupEp, canonicalOrigin)).toContain(
      '"idempotencyKey": os.environ["OPENGEN_IDEMPOTENCY_KEY"]',
    );

    const deleteAssetEp = byId.get('DELETE /v1/assets')!;
    expect(buildCurlSnippet(deleteAssetEp, canonicalOrigin)).toContain('key=$OPENGEN_ASSET_KEY');
    expect(buildTypeScriptSnippet(deleteAssetEp, canonicalOrigin)).toContain(
      'key: process.env.OPENGEN_ASSET_KEY!',
    );
    expect(buildPythonSnippet(deleteAssetEp, canonicalOrigin)).toContain(
      '"key": os.environ["OPENGEN_ASSET_KEY"]',
    );

    const estimateEp = byId.get('POST /v1/pricing/estimate')!;
    expect(buildTypeScriptSnippet(estimateEp, canonicalOrigin)).toContain(
      "const payload = JSON.parse(await readFile('request.json', 'utf8'));",
    );
    expect(buildPythonSnippet(estimateEp, canonicalOrigin)).toContain(
      'with open("request.json", "r", encoding="utf-8") as handle:',
    );
    expect(buildPythonSnippet(estimateEp, canonicalOrigin)).toContain(
      'payload = json.load(handle)',
    );

    const listModelsEp = byId.get('GET /v1/models')!;
    expect(buildTypeScriptSnippet(listModelsEp, canonicalOrigin)).not.toContain('request.json');
    expect(buildPythonSnippet(listModelsEp, canonicalOrigin)).not.toContain('request.json');
  });

  it('forbids stale /agents/ and non-/docs/ /guides/image-to-video links in SKILL.md, README.md, and packages/docs/content/', async () => {
    const staleAgentsPattern =
      /(?:(?:https?:\/\/opengen\.dev|\{\{ORIGIN\}\})\/agents(?=[/#?)\]`"'\s.,;]|$)|(?:\]\(|href=["'])\/agents(?=[/#?)\]"']|$)|(?<![A-Za-z0-9_.:/-])\/agents\/)/i;
    const staleGuidePattern = /(?<!\/docs)\/guides\/image-to-video\b/i;

    const contentDir = resolve(repoRoot, 'packages/docs/content');
    const contentFiles = await listMarkdownFiles(contentDir);
    expect(contentFiles.length).toBeGreaterThanOrEqual(24);

    const targets = [
      resolve(repoRoot, 'docs/agent/SKILL.md'),
      resolve(repoRoot, 'README.md'),
      ...contentFiles,
    ];
    for (const filePath of targets) {
      const text = await readFile(filePath, 'utf8');
      const rel = relative(repoRoot, filePath);
      expect(text, `Stale /agents link found in ${rel}`).not.toMatch(staleAgentsPattern);
      expect(text, `Stale non-/docs /guides/image-to-video link found in ${rel}`).not.toMatch(
        staleGuidePattern,
      );
    }
  });

  it('executes guide TypeScript and Python estimate-gated submission examples across eligible, unconfirmed, and ineligible branches', async () => {
    const gatedGuideSlugs = [
      'background-remove',
      'image-upscale',
      'text-to-speech',
      'image-edit',
      'reference-to-video',
      'video-edit',
      'video-extend',
    ] as const;

    const makeEstimate = (
      overrides: Partial<PricingEstimateResponse>,
    ): PricingEstimateResponse => ({
      modelId: 'openai/gpt-image-2',
      operation: 'image-edit',
      candidates: [],
      selectedRouteId: 'fixture/executable-route',
      estimateOnly: true,
      notices: [],
      lowestEstimatedCostMicros: 50000,
      recommendedMaxCostMicros: 50000,
      workspaceEligibility: {
        billingMode: 'managed',
        policyAllowed: true,
        sufficientBalance: true,
        hasActiveBillingHold: false,
        executableCandidateCount: 1,
        blockers: [],
      },
      ...overrides,
    });

    const scenarios: Array<{
      name: string;
      confirmSubmit: boolean;
      estimate: PricingEstimateResponse;
      expectSubmitted: boolean;
    }> = [
      {
        name: 'eligible-managed-confirmed',
        confirmSubmit: true,
        estimate: makeEstimate({}),
        expectSubmitted: true,
      },
      {
        name: 'eligible-managed-unconfirmed',
        confirmSubmit: false,
        estimate: makeEstimate({}),
        expectSubmitted: false,
      },
      {
        name: 'eligible-byok-confirmed',
        confirmSubmit: true,
        estimate: makeEstimate({
          workspaceEligibility: {
            billingMode: 'byok',
            policyAllowed: true,
            sufficientBalance: null,
            hasActiveBillingHold: false,
            executableCandidateCount: 1,
            blockers: [],
          },
        }),
        expectSubmitted: true,
      },
      {
        name: 'ineligible-no-executable-route',
        confirmSubmit: true,
        estimate: makeEstimate({
          selectedRouteId: null,
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: true,
            sufficientBalance: null,
            hasActiveBillingHold: false,
            executableCandidateCount: 0,
            blockers: [
              'No configured, compatible route with supported pricing can execute this request.',
            ],
          },
        }),
        expectSubmitted: false,
      },
      {
        name: 'ineligible-insufficient-balance',
        confirmSubmit: true,
        estimate: makeEstimate({
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: true,
            sufficientBalance: false,
            hasActiveBillingHold: false,
            executableCandidateCount: 1,
            blockers: ['Workspace available balance is below the estimated reservation.'],
          },
        }),
        expectSubmitted: false,
      },
      {
        name: 'ineligible-billing-hold',
        confirmSubmit: true,
        estimate: makeEstimate({
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: true,
            sufficientBalance: true,
            hasActiveBillingHold: true,
            executableCandidateCount: 1,
            blockers: ['Workspace has an active billing hold that blocks new generations.'],
          },
        }),
        expectSubmitted: false,
      },
      {
        name: 'ineligible-policy-denied',
        confirmSubmit: true,
        estimate: makeEstimate({
          selectedRouteId: null,
          workspaceEligibility: {
            billingMode: 'managed',
            policyAllowed: false,
            sufficientBalance: null,
            hasActiveBillingHold: false,
            executableCandidateCount: 0,
            blockers: ['Requested routing is outside the active key or workspace policy.'],
          },
        }),
        expectSubmitted: false,
      },
      {
        name: 'ineligible-missing-workspace-eligibility',
        confirmSubmit: true,
        estimate: makeEstimate({ workspaceEligibility: undefined }),
        expectSubmitted: false,
      },
    ];

    const scenarioByCase = new Map<string, (typeof scenarios)[number]>();
    const estimateCallsByCase = new Map<string, number>();
    const generationCallsByCase = new Map<
      string,
      Array<{ idempotencyKey: string | undefined; body: unknown }>
    >();

    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw ? (JSON.parse(raw) as unknown) : undefined;
        res.setHeader('Content-Type', 'application/json');
        const match = req.url?.match(/^\/case\/([^/]+)\/v1\/(pricing\/estimate|generations)$/);
        if (req.method === 'POST' && match) {
          const caseId = decodeURIComponent(match[1]!);
          const endpoint = match[2]!;
          const scenario = scenarioByCase.get(caseId);
          if (!scenario) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'unknown_case' }));
            return;
          }
          if (endpoint === 'pricing/estimate') {
            estimateCallsByCase.set(caseId, (estimateCallsByCase.get(caseId) ?? 0) + 1);
            res.end(JSON.stringify(scenario.estimate));
            return;
          }
          const header = req.headers['idempotency-key'];
          const list = generationCallsByCase.get(caseId) ?? [];
          list.push({
            idempotencyKey: typeof header === 'string' ? header : undefined,
            body,
          });
          generationCallsByCase.set(caseId, list);
          res.end(JSON.stringify({ id: 'job_test_1', status: 'queued', outputs: [] }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'not_found' }));
      });
    });

    const tmpRoot = await mkdtemp(join(tmpdir(), 'opengen-guide-exec-'));
    try {
      await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Extract TS and Python submission snippets for each gated guide.
      const guideSnippets = gatedGuideSlugs.map((slug) => {
        const page = getGuideBySlug(slug);
        expect(page, `Missing guide ${slug}`).toBeDefined();
        const tabs = page!.blocks.flatMap((block) =>
          block.type === 'code-tabs' ? block.tabs : [],
        );
        const tsTab = tabs.find(
          (tab) => tab.language === 'ts' && tab.code.includes('CONFIRM_SUBMIT'),
        );
        const pyTab = tabs.find(
          (tab) => tab.language === 'python' && tab.code.includes('CONFIRM_SUBMIT'),
        );
        expect(tsTab, `Missing gated TypeScript block in ${slug}`).toBeDefined();
        expect(pyTab, `Missing gated Python block in ${slug}`).toBeDefined();
        return { slug, tsCode: tsTab!.code, pyCode: pyTab!.code };
      });

      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
        ...args: string[]
      ) => (...values: unknown[]) => Promise<void>;

      // 1. Execute every TypeScript submission block against the live local HTTP server.
      for (const { slug, tsCode } of guideSnippets) {
        const withoutImports = tsCode
          .split('\n')
          .filter((line) => !line.startsWith('import '))
          .join('\n');
        const transpiled = ts.transpileModule(withoutImports, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
          },
        }).outputText;
        const runner = new AsyncFunction(
          '__ctx',
          `const { origin, auth, asset, reused, sourceAsset, frontKey, sideKey, randomUUID, writeFile, process, console } = __ctx;\n{\n${transpiled}\n}`,
        );

        for (const scenario of scenarios) {
          const caseId = `ts:${slug}:${scenario.name}`;
          const caseOrigin = `${baseUrl}/case/${encodeURIComponent(caseId)}`;
          scenarioByCase.set(caseId, scenario);
          const writtenFiles = new Map<string, string>();
          await runner({
            origin: caseOrigin,
            auth: {
              Authorization: 'Bearer og_test_key',
              'Content-Type': 'application/json',
            },
            asset: { assetKey: inputKey },
            reused: { assetKey: inputKey },
            sourceAsset: { assetKey: inputKey },
            frontKey: inputKey,
            sideKey: inputKey,
            randomUUID,
            writeFile: async (filePath: string, data: string) => {
              writtenFiles.set(filePath, data);
            },
            process: {
              env: {
                OPENGEN_API_URL: caseOrigin,
                OPENGEN_API_KEY: 'og_test_key',
                ...(scenario.confirmSubmit ? { CONFIRM_SUBMIT: '1' } : {}),
              },
            },
            console: { log: () => {} },
          });

          const estimates = estimateCallsByCase.get(caseId) ?? 0;
          const submits = generationCallsByCase.get(caseId) ?? [];
          expect(estimates, `TS ${slug} [${scenario.name}] estimate calls`).toBe(1);
          if (scenario.expectSubmitted) {
            expect(submits.length, `TS ${slug} [${scenario.name}] submit calls`).toBe(1);
            expect(submits[0]!.idempotencyKey).toBeTruthy();
            expect(writtenFiles.size, `TS ${slug} [${scenario.name}] persisted key`).toBe(1);
            const persisted = JSON.parse([...writtenFiles.values()][0]!) as {
              idempotencyKey: string;
            };
            expect(persisted.idempotencyKey).toBe(submits[0]!.idempotencyKey);
          } else {
            expect(submits.length, `TS ${slug} [${scenario.name}] submit calls`).toBe(0);
            expect(writtenFiles.size, `TS ${slug} [${scenario.name}] persisted key`).toBe(0);
          }
        }
      }

      // 2. Execute every Python submission block in one python3 invocation against the same local HTTP server.
      const httpxShim = `
import json, urllib.request

class Response:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body
    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}: {self._body}")
        return self
    def json(self):
        return json.loads(self._body)

class Client:
    def __init__(self, timeout=None):
        self.timeout = timeout
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def post(self, url, headers=None, json=None):
        import json as _json
        data = _json.dumps(json).encode("utf-8") if json is not None else b""
        hdrs = {"Content-Type": "application/json", **(headers or {})}
        req = urllib.request.Request(url, data=data, headers=hdrs, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout or 10) as resp:
            return Response(resp.status, resp.read().decode("utf-8"))
`;
      await writeFile(join(tmpRoot, 'httpx.py'), httpxShim, 'utf8');

      const pyCases: Array<{
        caseId: string;
        slug: string;
        scenarioName: string;
        expectSubmitted: boolean;
        confirmSubmit: boolean;
        cwd: string;
        origin: string;
        code: string;
      }> = [];
      for (const { slug, pyCode } of guideSnippets) {
        for (const scenario of scenarios) {
          const caseId = `py:${slug}:${scenario.name}`;
          const caseOrigin = `${baseUrl}/case/${encodeURIComponent(caseId)}`;
          scenarioByCase.set(caseId, scenario);
          const runDir = await mkdtemp(join(tmpRoot, `${slug}-${scenario.name}-`));
          pyCases.push({
            caseId,
            slug,
            scenarioName: scenario.name,
            expectSubmitted: scenario.expectSubmitted,
            confirmSubmit: scenario.confirmSubmit,
            cwd: runDir,
            origin: caseOrigin,
            code: pyCode.replaceAll('{{ORIGIN}}', caseOrigin),
          });
        }
      }

      const pyRunner = `
import json, os, sys
import httpx

with open(sys.argv[1], "r", encoding="utf-8") as f:
    cases = json.load(f)

for c in cases:
    os.chdir(c["cwd"])
    os.environ["OPENGEN_API_URL"] = c["origin"]
    os.environ["OPENGEN_API_KEY"] = "og_test_key"
    if c["confirmSubmit"]:
        os.environ["CONFIRM_SUBMIT"] = "1"
    else:
        os.environ.pop("CONFIRM_SUBMIT", None)
    ns = {
        "httpx": httpx,
        "origin": c["origin"],
        "auth": {"Authorization": "Bearer og_test_key"},
        "asset": {"assetKey": c["assetKey"]},
        "reused": {"assetKey": c["assetKey"]},
        "source_asset": {"assetKey": c["assetKey"]},
        "front_key": c["assetKey"],
        "side_key": c["assetKey"],
    }
    exec(compile(c["code"], c["slug"], "exec"), ns)
`;
      const pyRunnerPath = join(tmpRoot, 'run_snippets.py');
      const pyCasesPath = join(tmpRoot, 'cases.json');
      await writeFile(pyRunnerPath, pyRunner, 'utf8');
      await writeFile(
        pyCasesPath,
        JSON.stringify(pyCases.map((c) => ({ ...c, assetKey: inputKey }))),
        'utf8',
      );

      const execFileAsync = promisify(execFile);
      await execFileAsync('python3', [pyRunnerPath, pyCasesPath], {
        env: { ...process.env, PYTHONPATH: tmpRoot },
        timeout: 10000,
      });

      for (const c of pyCases) {
        const files = await readdir(c.cwd);
        const estimates = estimateCallsByCase.get(c.caseId) ?? 0;
        const submits = generationCallsByCase.get(c.caseId) ?? [];
        expect(estimates, `Python ${c.slug} [${c.scenarioName}] estimate calls`).toBe(1);
        if (c.expectSubmitted) {
          expect(submits.length, `Python ${c.slug} [${c.scenarioName}] submit calls`).toBe(1);
          expect(submits[0]!.idempotencyKey).toBeTruthy();
          expect(files.length, `Python ${c.slug} [${c.scenarioName}] persisted key`).toBe(1);
          const persisted = JSON.parse(await readFile(join(c.cwd, files[0]!), 'utf8')) as {
            idempotencyKey: string;
          };
          expect(persisted.idempotencyKey).toBe(submits[0]!.idempotencyKey);
        } else {
          expect(submits.length, `Python ${c.slug} [${c.scenarioName}] submit calls`).toBe(0);
          expect(files.length, `Python ${c.slug} [${c.scenarioName}] persisted key`).toBe(0);
        }
      }
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('uses only registered catalog routeId, modelId, and deploymentId values across all docs and guides', async () => {
    const validModelIds = new Set(
      catalog.models.flatMap((model) => [model.id, ...(model.aliases ?? [])]),
    );
    const validDeploymentIds = new Set(catalog.deployments.map((deployment) => deployment.id));
    const contentDir = resolve(repoRoot, 'packages/docs/content');
    const contentFiles = await listMarkdownFiles(contentDir);
    expect(contentFiles.length).toBeGreaterThanOrEqual(24);

    const isPlaceholderValue = (value: string) =>
      value.includes('<') ||
      value.includes('{') ||
      value.includes('...') ||
      value.includes('YOUR_') ||
      value === 'provider/model';

    let routeIdsChecked = 0;
    let modelIdsChecked = 0;
    for (const filePath of contentFiles) {
      const text = await readFile(filePath, 'utf8');
      const rel = relative(repoRoot, filePath);
      for (const match of text.matchAll(
        /(?:"routeId"|'routeId'|\brouteId)\s*:\s*["']([^"'\n]+)["']/g,
      )) {
        const routeId = match[1]!;
        if (isPlaceholderValue(routeId)) continue;
        routeIdsChecked += 1;
        expect(
          resolveCatalogRoute(catalog, routeId),
          `Unregistered routeId "${routeId}" in ${rel}`,
        ).toBeDefined();
      }
      for (const match of text.matchAll(
        /(?:"modelId"|'modelId'|\bmodelId)\s*:\s*["']([^"'\n]+)["']/g,
      )) {
        const modelId = match[1]!;
        if (isPlaceholderValue(modelId)) continue;
        modelIdsChecked += 1;
        expect(validModelIds.has(modelId), `Unregistered modelId "${modelId}" in ${rel}`).toBe(
          true,
        );
      }
      for (const match of text.matchAll(
        /(?:"deploymentId"|'deploymentId'|\bdeploymentId)\s*:\s*["']([^"'\n]+)["']/g,
      )) {
        const deploymentId = match[1]!;
        if (isPlaceholderValue(deploymentId)) continue;
        expect(
          validDeploymentIds.has(deploymentId),
          `Unregistered deploymentId "${deploymentId}" in ${rel}`,
        ).toBe(true);
      }
    }

    expect(routeIdsChecked).toBeGreaterThanOrEqual(20);
    expect(modelIdsChecked).toBeGreaterThanOrEqual(20);
  });

  it('executes the published webhooks-nextjs Route Handler with real signAdHocWebhook() and enforces mandatory workspace binding', async () => {
    const key = generateWebhookSigningKey('whk-doc-test');
    const ring = createWebhookKeyRing([key]);
    const jwksPayload = JSON.stringify(ring.toJwks());

    const jwksServer = createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/.well-known/webhook-jwks.json') {
        res.setHeader('Content-Type', 'application/json');
        res.end(jwksPayload);
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });

    const tmpDir = await mkdtemp(join(tmpdir(), 'opengen-wh-route-'));
    const prevApiUrl = process.env.OPENGEN_API_URL;
    const prevWorkspaceId = process.env.OPENGEN_WORKSPACE_ID;

    try {
      await new Promise<void>((resolveListen) => jwksServer.listen(0, '127.0.0.1', resolveListen));
      const { port } = jwksServer.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const page = getGuideBySlug('webhooks-nextjs');
      expect(page).toBeDefined();
      const routeBlock = page!.blocks.find(
        (b) =>
          b.type === 'code' && b.language === 'ts' && b.code.includes('export async function POST'),
      );
      expect(routeBlock && routeBlock.type === 'code').toBe(true);

      // Preserve the snippet's real `node:crypto` imports; replace only `'next/server'` with a tiny local shim.
      const transpiled = ts
        .transpileModule((routeBlock as { type: 'code'; code: string }).code, {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        })
        .outputText.replace("from 'next/server'", "from './next-server-shim.mjs'")
        .replace('from "next/server"', 'from "./next-server-shim.mjs"');

      await writeFile(
        join(tmpDir, 'next-server-shim.mjs'),
        'export const NextResponse = { json(body, init) { return { status: init?.status ?? 200, body }; } };\n',
        'utf8',
      );
      const routeFile = join(tmpDir, 'route.mjs');
      await writeFile(routeFile, transpiled, 'utf8');

      process.env.OPENGEN_API_URL = baseUrl;
      const mod = (await import(pathToFileURL(routeFile).href)) as {
        POST: (request: Request) => Promise<{ status: number; body: Record<string, unknown> }>;
      };
      const { POST } = mod;

      const makeSignedRequest = (workspaceId: string, deliveryId: string) => {
        const envelope = {
          id: deliveryId,
          jobId: '00000000-0000-4000-8000-000000000099',
          workspaceId,
          event: 'generation.completed',
          createdAt: '2026-12-02T12:00:00.000Z',
          data: { jobId: '00000000-0000-4000-8000-000000000099', status: 'succeeded' },
        };
        const rawBody = JSON.stringify(envelope);
        const signedHeaders = signAdHocWebhook(key, {
          requestId: deliveryId,
          workspaceId,
          rawBody,
          timestamp: String(Math.floor(Date.now() / 1000)),
        });
        return new Request(`${baseUrl}/api/webhooks/opengen`, {
          method: 'POST',
          headers: signedHeaders as unknown as Record<string, string>,
          body: rawBody,
        });
      };

      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        // 1. Unset OPENGEN_WORKSPACE_ID fails closed (500) even for a validly signed foreign delivery.
        delete process.env.OPENGEN_WORKSPACE_ID;
        const unconfiguredRes = await POST(
          makeSignedRequest('ws_foreign', '00000000-0000-4000-8000-000000000101'),
        );
        expect(unconfiguredRes.status).toBe(500);
        expect(unconfiguredRes.body.error).toBe('webhook_workspace_unconfigured');

        // 2. Configured OPENGEN_WORKSPACE_ID rejects validly signed foreign-workspace deliveries (403).
        process.env.OPENGEN_WORKSPACE_ID = 'ws_expected';
        const foreignRes = await POST(
          makeSignedRequest('ws_foreign', '00000000-0000-4000-8000-000000000102'),
        );
        expect(foreignRes.status).toBe(403);
        expect(foreignRes.body.error).toBe('unexpected_workspace');

        // 3. Matching-workspace validly signed delivery succeeds (200 { ok: true }) and deduplicates on replay.
        const matchingId = '00000000-0000-4000-8000-000000000103';
        const okRes = await POST(makeSignedRequest('ws_expected', matchingId));
        expect(okRes.status).toBe(200);
        expect(okRes.body).toEqual({ ok: true });

        const dupRes = await POST(makeSignedRequest('ws_expected', matchingId));
        expect(dupRes.status).toBe(200);
        expect(dupRes.body).toEqual({ ok: true, deduplicated: true });
      } finally {
        logSpy.mockRestore();
      }
    } finally {
      if (prevApiUrl === undefined) delete process.env.OPENGEN_API_URL;
      else process.env.OPENGEN_API_URL = prevApiUrl;
      if (prevWorkspaceId === undefined) delete process.env.OPENGEN_WORKSPACE_ID;
      else process.env.OPENGEN_WORKSPACE_ID = prevWorkspaceId;
      await new Promise<void>((resolveClose) => jwksServer.close(() => resolveClose()));
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes text-to-image.md TypeScript and Python model discovery snippets against the real /v1/models API', async () => {
    const app = await buildApp();
    const server = createServer(async (req, res) => {
      const injected = await app.inject({
        method: (req.method ?? 'GET') as 'GET',
        url: req.url ?? '/',
      });
      res.statusCode = injected.statusCode;
      for (const [header, value] of Object.entries(injected.headers)) {
        if (value !== undefined) res.setHeader(header, value);
      }
      res.end(injected.body);
    });

    const tmpRoot = await mkdtemp(join(tmpdir(), 'opengen-discover-'));
    try {
      await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const page = getGuideBySlug('text-to-image')!;
      const findDiscoveryTab = (language: string) =>
        page.blocks
          .flatMap((b) => (b.type === 'code-tabs' ? b.tabs : []))
          .find(
            (t) => t.language === language && t.code.includes('/v1/models?operation=text-to-image'),
          )!.code;

      const tsCode = findDiscoveryTab('ts').replaceAll('{{ORIGIN}}', baseUrl);
      const pyCode = page.blocks
        .flatMap((b) => (b.type === 'code-tabs' ? b.tabs : []))
        .find((t) => t.language === 'python' && t.code.includes('/v1/models'))!
        .code.replaceAll('{{ORIGIN}}', baseUrl);

      // 1. Execute TypeScript discovery snippet against real /v1/models and /v1/models/openai/gpt-image-2.
      const transpiledTs = ts.transpileModule(tsCode, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText;
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
        ...args: string[]
      ) => (...values: unknown[]) => Promise<void>;
      const tsLogged: unknown[][] = [];
      const runner = new AsyncFunction('process', 'console', transpiledTs);
      await runner(
        { env: { OPENGEN_API_URL: baseUrl } },
        { log: (...args: unknown[]) => tsLogged.push(args) },
      );
      expect(tsLogged.length).toBe(1);
      expect(typeof tsLogged[0]![0]).toBe('number');
      expect(tsLogged[0]![0] as number).toBeGreaterThan(0);
      expect(Array.isArray(tsLogged[0]![1])).toBe(true);
      expect((tsLogged[0]![1] as string[]).length).toBeGreaterThan(0);

      // 2. Execute Python discovery snippet against the same real /v1/models endpoints.
      const httpxShim = `
import json, urllib.parse, urllib.request

class Response:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body
    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}: {self._body}")
        return self
    def json(self):
        return json.loads(self._body)

class Client:
    def __init__(self, timeout=None):
        self.timeout = timeout
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def get(self, url, params=None):
        full = f"{url}?{urllib.parse.urlencode(params)}" if params else url
        with urllib.request.urlopen(full, timeout=self.timeout or 10) as resp:
            return Response(resp.status, resp.read().decode("utf-8"))
`;
      await writeFile(join(tmpRoot, 'httpx.py'), httpxShim, 'utf8');
      const scriptPath = join(tmpRoot, 'discover.py');
      await writeFile(scriptPath, pyCode, 'utf8');
      const execFileAsync = promisify(execFile);
      const { stdout } = await execFileAsync('python3', [scriptPath], {
        env: { ...process.env, PYTHONPATH: tmpRoot, OPENGEN_API_URL: baseUrl },
        timeout: 10000,
      });
      const pyMatch = stdout.trim().match(/^(\d+)\s+\[/);
      expect(pyMatch, `Unexpected Python discovery output: ${stdout}`).toBeTruthy();
      expect(Number(pyMatch![1])).toBe(tsLogged[0]![0]);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      await app.close();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('executes generations.md Python SSE reconnect and text-to-image/text-to-video polling loops across terminal and submission-unknown states', async () => {
    const rev1 = 'a'.repeat(64);
    const rev2 = 'b'.repeat(64);
    const rev3 = 'c'.repeat(64);
    const rev4 = 'd'.repeat(64);
    const rev5 = 'e'.repeat(64);
    const jobId = '00000000-0000-4000-8000-000000000777';

    const sseRequests: string[] = [];
    let sseDetailCalls = 0;

    type PollSnapshot = {
      id: string;
      status: string;
      deliveryStatus: string;
      revision: string;
    };
    const pollSequences = new Map<string, PollSnapshot[]>();
    const expectedPollsByCase = new Map<string, number>();
    const pollCounts = new Map<string, number>();
    const detailCounts = new Map<string, number>();

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (url.pathname === `/sse/v1/generations/${jobId}/events`) {
        sseRequests.push(url.searchParams.get('afterRevision') ?? '');
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        if (sseRequests.length === 1) {
          res.write(
            `id: ${rev1}\nevent: status\ndata: {"status":"running","revision":"${rev1}"}\n\n`,
          );
          res.write(`event: reconnect\nretry: 10\ndata: {"afterRevision":"${rev1}"}\n\n`);
          res.end();
        } else {
          res.write(
            `id: ${rev2}\nevent: done\ndata: {"status":"succeeded","deliveryStatus":"available","revision":"${rev2}"}\n\n`,
          );
          res.end();
        }
        return;
      }
      if (url.pathname === `/sse/v1/generations/${jobId}`) {
        sseDetailCalls += 1;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            id: jobId,
            status: 'succeeded',
            deliveryStatus: 'available',
            outputs: [{ url: 'https://opengen.dev/media/test.png' }],
          }),
        );
        return;
      }

      const pollMatch = url.pathname.match(
        /^\/poll\/([^/]+)\/v1\/generations\/([^/]+)(\/status)?$/,
      );
      if (req.method === 'POST' && url.pathname.endsWith('/v1/generations')) {
        const prefixMatch = url.pathname.match(/^\/poll\/([^/]+)\/v1\/generations$/);
        const caseId = prefixMatch ? decodeURIComponent(prefixMatch[1]!) : '';
        const seq = pollSequences.get(caseId) ?? [];
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(seq[0]));
        return;
      }
      if (req.method === 'GET' && pollMatch) {
        const caseId = decodeURIComponent(pollMatch[1]!);
        const requestedJobId = decodeURIComponent(pollMatch[2]!);
        const isStatus = Boolean(pollMatch[3]);
        if (requestedJobId !== jobId) {
          res.statusCode = 404;
          res.end('{}');
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        if (isStatus) {
          const count = (pollCounts.get(caseId) ?? 0) + 1;
          pollCounts.set(caseId, count);
          const seq = pollSequences.get(caseId) ?? [];
          const snap = seq[Math.min(count, seq.length - 1)]!;
          res.end(JSON.stringify({ job: snap }));
          return;
        }
        const expectedPolls = expectedPollsByCase.get(caseId) ?? 0;
        if ((pollCounts.get(caseId) ?? 0) < expectedPolls) {
          res.statusCode = 409;
          res.end(JSON.stringify({ error: 'premature_detail_fetch' }));
          return;
        }
        detailCounts.set(caseId, (detailCounts.get(caseId) ?? 0) + 1);
        const seq = pollSequences.get(caseId) ?? [];
        const finalSnap = seq[seq.length - 1]!;
        res.end(JSON.stringify({ ...finalSnap, outputs: [], settledMicros: null }));
        return;
      }

      res.statusCode = 404;
      res.end('{}');
    });

    const tmpRoot = await mkdtemp(join(tmpdir(), 'opengen-poll-sse-'));
    try {
      await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const pollCases: Array<{
        name: string;
        sequence: PollSnapshot[];
        expectedPolls: number;
      }> = [
        {
          name: 'full-lifecycle-until-available',
          sequence: [
            { id: jobId, status: 'queued', deliveryStatus: 'pending', revision: rev1 },
            { id: jobId, status: 'submitting', deliveryStatus: 'pending', revision: rev2 },
            { id: jobId, status: 'running', deliveryStatus: 'pending', revision: rev3 },
            { id: jobId, status: 'succeeded', deliveryStatus: 'pending', revision: rev4 },
            { id: jobId, status: 'succeeded', deliveryStatus: 'available', revision: rev5 },
          ],
          expectedPolls: 4,
        },
        {
          name: 'stops-on-submission-unknown-with-pending-delivery',
          sequence: [
            { id: jobId, status: 'queued', deliveryStatus: 'pending', revision: rev1 },
            { id: jobId, status: 'submission-unknown', deliveryStatus: 'pending', revision: rev2 },
          ],
          expectedPolls: 1,
        },
        {
          name: 'stops-on-failed-with-pending-delivery',
          sequence: [
            { id: jobId, status: 'queued', deliveryStatus: 'pending', revision: rev1 },
            { id: jobId, status: 'failed', deliveryStatus: 'pending', revision: rev2 },
          ],
          expectedPolls: 1,
        },
        {
          name: 'stops-on-cancelled-with-pending-delivery',
          sequence: [
            { id: jobId, status: 'queued', deliveryStatus: 'pending', revision: rev1 },
            { id: jobId, status: 'cancelled', deliveryStatus: 'pending', revision: rev2 },
          ],
          expectedPolls: 1,
        },
      ];

      const t2iPage = getGuideBySlug('text-to-image')!;
      const t2vPage = getGuideBySlug('text-to-video')!;
      const genPage = getDocBySlug('generations')!;

      const findTab = (page: typeof t2iPage, language: string, needle: string) =>
        page.blocks
          .flatMap((b) => (b.type === 'code-tabs' ? b.tabs : []))
          .find((t) => t.language === language && t.code.includes(needle))!.code;

      const t2iTs = findTab(t2iPage, 'ts', '/status?');
      const t2iPy = findTab(t2iPage, 'python', '/status');
      const t2vTs = findTab(t2vPage, 'ts', '/status?');
      const t2vPy = findTab(t2vPage, 'python', '/status');
      const ssePy = findTab(genPage, 'python', '/events');

      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
        ...args: string[]
      ) => (...values: unknown[]) => Promise<void>;

      // 1. Execute TypeScript polling loops for text-to-image and text-to-video across all 4 lifecycles.
      for (const [slug, code] of [
        ['text-to-image', t2iTs],
        ['text-to-video', t2vTs],
      ] as const) {
        const withoutImports = code
          .split('\n')
          .filter((line) => !line.startsWith('import '))
          .join('\n');
        const transpiled = ts.transpileModule(withoutImports, {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText;
        const runner = new AsyncFunction(
          '__ctx',
          `const { origin, job, t2vPayload, randomUUID, writeFile, process, console } = __ctx;\n{\n${transpiled}\n}`,
        );

        for (const pc of pollCases) {
          const caseId = `ts:${slug}:${pc.name}`;
          pollSequences.set(caseId, pc.sequence);
          expectedPollsByCase.set(caseId, pc.expectedPolls);
          const caseOrigin = `${baseUrl}/poll/${encodeURIComponent(caseId)}`;
          await runner({
            origin: caseOrigin,
            job: pc.sequence[0],
            t2vPayload: {
              modelId: 'alibaba/wan-3.0',
              operation: 'text-to-video',
              input: { prompt: 'x' },
            },
            randomUUID,
            writeFile: async () => {},
            process: { env: { OPENGEN_API_KEY: 'og_test_key' } },
            console: { log: () => {} },
          });
          expect(pollCounts.get(caseId) ?? 0, `TS ${slug} [${pc.name}] polls`).toBe(
            pc.expectedPolls,
          );
          expect(detailCounts.get(caseId) ?? 0, `TS ${slug} [${pc.name}] detail fetch`).toBe(1);
        }
      }

      // 2. Execute Python SSE reconnect snippet AND Python polling snippets in a single python3 process.
      const httpxShim = `
import json, urllib.parse, urllib.request

class Response:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body
    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}: {self._body}")
        return self
    def json(self):
        return json.loads(self._body)
    def iter_lines(self):
        for line in self._body.splitlines():
            yield line
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False

class Client:
    def __init__(self, base_url="", headers=None, timeout=None):
        self.base_url = base_url.rstrip("/")
        self.headers = headers or {}
        self.timeout = timeout
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def _url(self, url, params=None):
        full = url if url.startswith("http") else f"{self.base_url}{url}"
        if params:
            full = f"{full}?{urllib.parse.urlencode(params)}"
        return full
    def get(self, url, headers=None, params=None):
        req = urllib.request.Request(self._url(url, params), headers={**self.headers, **(headers or {})}, method="GET")
        with urllib.request.urlopen(req, timeout=self.timeout or 10) as resp:
            return Response(resp.status, resp.read().decode("utf-8"))
    def post(self, url, headers=None, json=None):
        import json as _json
        data = _json.dumps(json).encode("utf-8") if json is not None else b""
        hdrs = {"Content-Type": "application/json", **self.headers, **(headers or {})}
        req = urllib.request.Request(self._url(url), data=data, headers=hdrs, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout or 10) as resp:
            return Response(resp.status, resp.read().decode("utf-8"))
    def stream(self, method, url, headers=None, params=None):
        return self.get(url, headers=headers, params=params)
`;
      await writeFile(join(tmpRoot, 'httpx.py'), httpxShim, 'utf8');

      const pyCases: Array<{
        kind: 'sse' | 'poll';
        caseId: string;
        slug: string;
        name: string;
        cwd: string;
        origin: string;
        job?: PollSnapshot;
        code: string;
        expectedPolls?: number;
      }> = [
        {
          kind: 'sse',
          caseId: 'py:generations:sse-reconnect',
          slug: 'generations',
          name: 'sse-reconnect',
          cwd: await mkdtemp(join(tmpRoot, 'sse-')),
          origin: `${baseUrl}/sse`,
          code: ssePy.replaceAll('{{ORIGIN}}', `${baseUrl}/sse`),
        },
      ];

      for (const [slug, code] of [
        ['text-to-image', t2iPy],
        ['text-to-video', t2vPy],
      ] as const) {
        for (const pc of pollCases) {
          const caseId = `py:${slug}:${pc.name}`;
          pollSequences.set(caseId, pc.sequence);
          expectedPollsByCase.set(caseId, pc.expectedPolls);
          const caseOrigin = `${baseUrl}/poll/${encodeURIComponent(caseId)}`;
          pyCases.push({
            kind: 'poll',
            caseId,
            slug,
            name: pc.name,
            cwd: await mkdtemp(join(tmpRoot, `${slug}-${pc.name}-`)),
            origin: caseOrigin,
            job: pc.sequence[0],
            code: code.replaceAll('{{ORIGIN}}', caseOrigin),
            expectedPolls: pc.expectedPolls,
          });
        }
      }

      const pyRunner = `
import json, os, sys
import httpx

with open(sys.argv[1], "r", encoding="utf-8") as f:
    cases = json.load(f)

for c in cases:
    os.chdir(c["cwd"])
    os.environ["OPENGEN_API_URL"] = c["origin"]
    os.environ["OPENGEN_API_KEY"] = "og_test_key"
    ns = {
        "httpx": httpx,
        "os": os,
        "origin": c["origin"],
        "job_id": "${jobId}",
        "job": c.get("job"),
        "t2v_payload": {"modelId": "alibaba/wan-3.0", "operation": "text-to-video", "input": {"prompt": "x"}},
    }
    exec(compile(c["code"], c["slug"], "exec"), ns)
`;
      const pyRunnerPath = join(tmpRoot, 'run_poll_sse.py');
      const pyCasesPath = join(tmpRoot, 'poll_sse_cases.json');
      await writeFile(pyRunnerPath, pyRunner, 'utf8');
      await writeFile(pyCasesPath, JSON.stringify(pyCases), 'utf8');

      const execFileAsync = promisify(execFile);
      await execFileAsync('python3', [pyRunnerPath, pyCasesPath], {
        env: { ...process.env, PYTHONPATH: tmpRoot },
        timeout: 10000,
      });

      expect(sseRequests).toEqual(['', rev1]);
      expect(sseDetailCalls).toBe(1);
      for (const c of pyCases.filter((item) => item.kind === 'poll')) {
        expect(pollCounts.get(c.caseId) ?? 0, `Python ${c.slug} [${c.name}] polls`).toBe(
          c.expectedPolls,
        );
        expect(detailCounts.get(c.caseId) ?? 0, `Python ${c.slug} [${c.name}] detail fetch`).toBe(
          1,
        );
      }
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('Model page connect docs, agent instructions, and HTML/.md single-source consistency', () => {
  const validDocPaths = new Set<string>([
    ...DOC_PAGES.map((page) => page.frontmatter.path),
    ...KNOWN_STATIC_WEB_ROUTES,
  ]);
  const openApiPathRegexes = Object.keys(specification.paths).map((template) => {
    const escaped = template
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\\{[^}]+\\\}/g, '[^/?#]+');
    return new RegExp(`^${escaped}$`);
  });

  function assertOpenApiPath(rawPath: string, contextLabel: string) {
    const cleanPath = rawPath.split('?')[0]!;
    const matched = openApiPathRegexes.some((re) => re.test(cleanPath));
    expect(matched, `${contextLabel} references undocumented REST path ${cleanPath}`).toBe(true);
  }

  it('generates schema-valid connect guides, agent prompts, 5 code tabs, and bidirectional doc links for every catalog model and operation', async () => {
    const validateGenerate = compile(
      documentedOperation('/v1/generations', 'post').requestBody.content['application/json']!
        .schema,
    );
    const validateWorldSessionCreate = compile(
      documentedOperation('/v1/world-sessions', 'post').requestBody.content['application/json']!
        .schema,
    );
    const validateEstimate = compile(
      documentedOperation('/v1/pricing/estimate', 'post').requestBody.content['application/json']!
        .schema,
    );

    const mcpSource = await readFile(join(repoRoot, 'apps/server/src/mcp.ts'), 'utf8');
    const registeredMcpTools = new Set<string>(
      [...mcpSource.matchAll(/server\.registerTool\(\s*'([^']+)'/g)].map((match) => match[1]!),
    );
    expect(registeredMcpTools.size).toBeGreaterThanOrEqual(20);

    const tsSamplesByOp = new Map<Operation, string>();
    const pySamplesByOp = new Map<Operation, string>();

    let checkedPairs = 0;
    for (const model of catalog.models) {
      const series = getSeriesForModel(model.id);
      expect(series, `${model.id} must belong to a series`).toBeDefined();

      const activeRoutes = getModelRoutes(model.id, catalog).filter(
        (route) => route.status !== 'retired',
      );
      const activeOps = new Set(activeRoutes.flatMap((route) => route.operations));
      const profiles = generationProfiles(model.id);
      const callableProfiles =
        activeRoutes.length > 0
          ? profiles.filter((profile) => activeOps.has(profile.operation))
          : profiles;
      const operations = sortOperations(callableProfiles.map((profile) => profile.operation));
      expect(operations.length, `${model.id} must expose at least one operation`).toBeGreaterThan(
        0,
      );

      for (const operation of operations) {
        checkedPairs += 1;
        const guide = buildModelConnectGuide({
          modelId: model.id,
          operation,
          origin: canonicalOrigin,
          catalog,
        });

        expect(guide.modelId).toBe(model.id);
        expect(guide.operation).toBe(operation);
        expect(guide.seriesId).toBe(series!.id);
        expect(guide.seriesPath).toBe(`/${series!.id}`);
        expect(guide.guidePath).toBe(`/docs/guides/${operation}`);

        // Real schema + planner validation of sampleRequest
        const isWorldSession = operation === 'world-session';
        expect(
          callSchema.safeParse({
            operationId: isWorldSession ? 'worldSessions.create' : 'media.generate',
            input: guide.sampleRequest,
            idempotencyKey: 'conformance-model-connect-key',
          }).success,
          `${model.id} (${operation}) sampleRequest must satisfy callSchema`,
        ).toBe(true);
        if (isWorldSession) {
          expect(
            validateWorldSessionCreate(guide.sampleRequest),
            `${model.id} (${operation}) sampleRequest must satisfy OpenAPI POST /v1/world-sessions: ${JSON.stringify(validateWorldSessionCreate.errors)}`,
          ).toBe(true);
        } else {
          expect(
            validateGenerate(guide.sampleRequest),
            `${model.id} (${operation}) sampleRequest must satisfy OpenAPI POST /v1/generations: ${JSON.stringify(validateGenerate.errors)}`,
          ).toBe(true);
        }
        expect(
          validateEstimate(guide.sampleRequest),
          `${model.id} (${operation}) sampleRequest must satisfy OpenAPI POST /v1/pricing/estimate: ${JSON.stringify(validateEstimate.errors)}`,
        ).toBe(true);

        if (guide.hasActiveRoutes) {
          const plan = planGeneration(guide.sampleRequest);
          const validCandidates = plan.candidates.filter(
            (candidate) => candidate.issues.length === 0,
          );
          expect(
            validCandidates.length,
            `${model.id} (${operation}) sampleRequest must have >= 1 schema-valid route candidate`,
          ).toBeGreaterThan(0);
          const candidateRoute = activeRoutes.find(
            (route) => route.id === validCandidates[0]!.routeId,
          )!;
          expect(
            validateRouteInput(guide.sampleRequest, candidateRoute),
            `${model.id} (${operation}) sampleRequest must pass validateRouteInput`,
          ).toEqual([]);

          // Bidirectional consistency: Model Page -> Guide -> Supported Models -> Model Page
          const supportedModels = getSupportedModelsForOperation(operation, catalog);
          const matchingRow = supportedModels.find((row) => row.modelId === model.id);
          expect(
            matchingRow,
            `Guide /docs/guides/${operation} must list ${model.id} in Supported Models`,
          ).toBeDefined();
          const expectedBase =
            series!.modelIds.length === 1
              ? `/${series!.id}?operation=${operation}`
              : `/${series!.id}?variant=${encodeURIComponent(model.id)}&operation=${operation}`;
          expect(matchingRow!.seriesPath).toBe(
            `${expectedBase}#variant-${model.id.replaceAll('/', '-')}`,
          );
        }

        // Bidirectional operation guide exists in single-source DOC_PAGES
        const opGuide = getGuideForOperation(operation);
        expect(opGuide, `Missing operation guide for ${operation}`).toBeDefined();
        expect(guide.guidePath).toBe(opGuide!.frontmatter.path);

        // Every doc link & step doc backlink must resolve to a real docs/web route (no stale /agents or /guides/*)
        expect(guide.docLinks.length).toBeGreaterThanOrEqual(8);
        for (const link of guide.docLinks) {
          expect(
            validDocPaths.has(link.path),
            `${model.id} (${operation}) docLink ${link.path} must exist in DOC_PAGES or KNOWN_STATIC_WEB_ROUTES`,
          ).toBe(true);
          expect(link.path).not.toMatch(/^\/(?:agents|guides)(?:\/|$)/);
        }
        for (const step of guide.steps) {
          expect(
            validDocPaths.has(step.docPath),
            `${model.id} (${operation}) step docPath ${step.docPath} must exist`,
          ).toBe(true);
          if (step.mcpTool) {
            expect(
              registeredMcpTools.has(step.mcpTool),
              `${model.id} (${operation}) step MCP tool ${step.mcpTool} must exist in apps/server/src/mcp.ts`,
            ).toBe(true);
          }
        }

        // Actionable agentPrompt consistency checks
        expect(guide.agentPrompt).toContain(`${canonicalOrigin}/llms.txt`);
        expect(guide.agentPrompt).toContain(`"${model.id}" (${operation})`);
        expect(guide.agentPrompt).toContain(`${canonicalOrigin}${guide.markdownPath}`);
        expect(guide.agentPrompt).toContain(`${canonicalOrigin}${guide.guidePath}.md`);
        expect(guide.agentPrompt).toContain(`GET ${canonicalOrigin}${guide.apiDetailPath}`);
        expect(guide.agentPrompt).toContain('Idempotency-Key');
        expect(guide.agentPrompt).toContain('maxCostMicros');
        expect(guide.agentPrompt).toContain(`${canonicalOrigin}/mcp/readonly`);
        expect(guide.agentPrompt).toContain(`${canonicalOrigin}/docs/mcp.md`);
        expect(guide.agentPrompt).toContain(`${canonicalOrigin}/docs/clients.md`);
        if (guide.requiresAssetUpload) {
          expect(guide.agentPrompt).toContain(`POST ${canonicalOrigin}/v1/assets`);
          expect(guide.agentPrompt).toContain('upload_asset');
        } else {
          expect(guide.agentPrompt).not.toContain('REPLACE_WITH_OWNED_ASSET_KEY');
        }
        if (isWorldSession) {
          expect(guide.agentPrompt).toContain(`${canonicalOrigin}/v1/world-sessions`);
          expect(guide.agentPrompt).toContain('world_session_create');
        }

        // 5 code tabs: cURL, TypeScript, Python, MCP, CLI
        expect(guide.codeTabs.map((tab) => tab.label)).toEqual([
          'cURL',
          'TypeScript',
          'Python',
          'MCP',
          'CLI',
        ]);

        const curlTab = guide.codeTabs[0]!;
        const tsTab = guide.codeTabs[1]!;
        const pyTab = guide.codeTabs[2]!;
        const mcpTab = guide.codeTabs[3]!;
        const cliTab = guide.codeTabs[4]!;

        // Every /v1/... REST path in cURL, TypeScript, and Python must exist in live OpenAPI
        for (const tab of [curlTab, tsTab, pyTab]) {
          const normalizedCode = tab.code
            .replace(/\$\{encodeURIComponent\([^)]+\)\}/g, 'sample-id')
            .replace(/\$\{[^\n{}]+\}/g, 'sample-id')
            .replace(/\{(?:job|session)\['id'\]\}/g, 'sample-id');
          const extractedPaths = [...normalizedCode.matchAll(/\/v1\/[a-zA-Z0-9._/%-]+/g)].map(
            (match) => match[0]!,
          );
          expect(
            extractedPaths.length,
            `${model.id} (${operation}) ${tab.label} must cite /v1/* paths`,
          ).toBeGreaterThanOrEqual(4);
          for (const extracted of extractedPaths) {
            assertOpenApiPath(extracted, `${model.id} (${operation}) ${tab.label}`);
          }
          if (isWorldSession) {
            expect(
              extractedPaths,
              `${model.id} (${operation}) ${tab.label} must cite /v1/world-sessions`,
            ).toContain('/v1/world-sessions');
            expect(
              extractedPaths,
              `${model.id} (${operation}) ${tab.label} must cite /v1/world-sessions/{id}`,
            ).toContain('/v1/world-sessions/sample-id');
            expect(
              extractedPaths,
              `${model.id} (${operation}) ${tab.label} must cite /v1/world-sessions/{id}/end`,
            ).toContain('/v1/world-sessions/sample-id/end');
          } else {
            expect(
              extractedPaths,
              `${model.id} (${operation}) ${tab.label} must cite /v1/generations/{id}/status`,
            ).toContain('/v1/generations/sample-id/status');
            expect(
              extractedPaths,
              `${model.id} (${operation}) ${tab.label} must cite /v1/generations/{id}`,
            ).toContain('/v1/generations/sample-id');
          }
        }

        // Validate MCP JSON workflow against real apps/server/src/mcp.ts registered tools
        const mcpWorkflow = JSON.parse(mcpTab.code) as {
          endpoints: { readonly: string; authenticated: string };
          discover: { tool: string; arguments: Record<string, unknown> };
          estimate: { tool: string; arguments: Record<string, unknown> };
          upload?: { tool: string; arguments: Record<string, unknown> };
          uploadPut?: { method: string; url: string; note: string };
          uploadComplete?: { tool: string; arguments: Record<string, unknown> };
          generate?: { tool: string; arguments: Record<string, unknown> };
          poll?: { tool: string; arguments: Record<string, unknown> };
          createSession?: { tool: string; arguments: Record<string, unknown> };
          inspect?: { tool: string; arguments: Record<string, unknown> };
          end?: { tool: string; arguments: Record<string, unknown> };
        };
        expect(mcpWorkflow.endpoints.readonly).toBe(`${canonicalOrigin}/mcp/readonly`);
        expect(mcpWorkflow.endpoints.authenticated).toBe(`${canonicalOrigin}/mcp`);
        expect(mcpWorkflow.discover.tool).toBe('get_model');
        expect(mcpWorkflow.discover.arguments).toEqual({ id: model.id, operation, detail: 'full' });
        expect(mcpWorkflow.discover.arguments).not.toHaveProperty('modelId');
        expect(mcpWorkflow.estimate.tool).toBe('estimate_cost');
        if (isWorldSession) {
          expect(mcpWorkflow.createSession?.tool).toBe('world_session_create');
          expect(mcpWorkflow.inspect?.tool).toBe('world_session_get');
          expect(mcpWorkflow.end?.tool).toBe('world_session_end');
          expect(mcpWorkflow.generate).toBeUndefined();
          expect(mcpWorkflow.poll).toBeUndefined();
        } else {
          expect(mcpWorkflow.generate?.tool).toBe('generate');
          expect(mcpWorkflow.poll?.tool).toBe('job_get');
          expect(mcpWorkflow.createSession).toBeUndefined();
        }
        for (const step of [
          mcpWorkflow.discover,
          mcpWorkflow.estimate,
          mcpWorkflow.upload,
          mcpWorkflow.uploadComplete,
          mcpWorkflow.generate,
          mcpWorkflow.poll,
          mcpWorkflow.createSession,
          mcpWorkflow.inspect,
          mcpWorkflow.end,
        ]) {
          if (!step) continue;
          expect(
            registeredMcpTools.has(step.tool),
            `${model.id} (${operation}) MCP tool "${step.tool}" must be registered in apps/server/src/mcp.ts`,
          ).toBe(true);
        }
        if (guide.requiresAssetUpload) {
          expect(mcpWorkflow.upload?.tool).toBe('upload_asset');
          expect(mcpWorkflow.upload?.arguments.source).toBe('presign_prepare');
          expect(mcpWorkflow.uploadPut?.method).toBe('PUT');
          expect(mcpWorkflow.uploadComplete?.tool).toBe('upload_asset');
          expect(mcpWorkflow.uploadComplete?.arguments.source).toBe('presign_complete');
        } else {
          expect(mcpWorkflow.upload).toBeUndefined();
          expect(mcpWorkflow.uploadPut).toBeUndefined();
          expect(mcpWorkflow.uploadComplete).toBeUndefined();
        }

        // Validate CLI commands against real apps/cli/src/index.ts help registry
        const cliInvocations = [
          ...cliTab.code.matchAll(/^#?\s*opengen\s+([a-z-]+)(?:\s+([a-z-]+))?/gm),
        ];
        expect(cliInvocations.length).toBeGreaterThanOrEqual(5);
        for (const [, cmd, sub] of cliInvocations) {
          const phrase =
            sub &&
            !sub.startsWith('--') &&
            !sub.includes('/') &&
            !sub.startsWith('.') &&
            !sub.startsWith('"')
              ? `${cmd} ${sub}`
              : cmd!;
          expect(
            cliHelp,
            `${model.id} (${operation}) CLI command "opengen ${phrase}" must exist in apps/cli/src/index.ts help`,
          ).toContain(phrase);
        }

        if (!tsSamplesByOp.has(operation)) tsSamplesByOp.set(operation, tsTab.code);
        if (!pySamplesByOp.has(operation)) pySamplesByOp.set(operation, pyTab.code);
      }
    }

    expect(checkedPairs).toBeGreaterThanOrEqual(190);
    expect(tsSamplesByOp.size).toBe(generationOperations.length);
    expect(pySamplesByOp.size).toBe(generationOperations.length);

    // Compile-check representative TypeScript snippets across all operations
    for (const [op, code] of tsSamplesByOp) {
      const transpiled = ts.transpileModule(`export async function run() {\n${code}\n}\n`, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
        reportDiagnostics: true,
      });
      expect(
        transpiled.diagnostics ?? [],
        `Model-connect TypeScript snippet for ${op} must transpile cleanly`,
      ).toEqual([]);
      if (op === 'world-session') {
        expect(code, `TS snippet for ${op} must create via /v1/world-sessions`).toContain(
          '/v1/world-sessions',
        );
        expect(code, `TS snippet for ${op} must stop session via /end`).toContain('/end');
      } else {
        expect(code, `TS snippet for ${op} must wait for private delivery readiness`).toContain(
          "current.status === 'succeeded' && current.deliveryStatus === 'pending'",
        );
        expect(code, `TS snippet for ${op} must read JobStatusWaitResult.job`).toContain(
          'poll.job ?? poll',
        );
      }
      expect(
        code,
        `TS snippet for ${op} must not read nonexistent estimate.estimatedCostMicros`,
      ).not.toContain('estimate.estimatedCostMicros');
    }

    // Syntax-check representative Python snippets across all operations using real python3 ast.parse
    const pyCheckScript = `
import ast, json, sys
samples = json.loads(sys.stdin.read())
for op, code in samples.items():
    ast.parse(code, filename=f"model_connect_{op}.py")
`;
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = execFile(
        'python3',
        ['-c', pyCheckScript],
        { timeout: 10000 },
        (err, _stdout, stderr) => {
          if (err) rejectPromise(new Error(`Python AST check failed: ${stderr || err.message}`));
          else resolvePromise();
        },
      );
      child.stdin?.end(JSON.stringify(Object.fromEntries(pySamplesByOp)));
    });
    for (const [op, code] of pySamplesByOp) {
      if (op === 'world-session') {
        expect(code, `Python snippet for ${op} must create via /v1/world-sessions`).toContain(
          '/v1/world-sessions',
        );
        expect(code, `Python snippet for ${op} must stop session via /end`).toContain('/end');
      } else {
        expect(code, `Python snippet for ${op} must wait for private delivery readiness`).toContain(
          'current.get("status") == "succeeded" and current.get("deliveryStatus") == "pending"',
        );
        expect(code, `Python snippet for ${op} must read JobStatusWaitResult.job`).toContain(
          'snap.get("job", snap)',
        );
      }
      expect(
        code,
        `Python snippet for ${op} must not read nonexistent estimate.get("estimatedCostMicros")`,
      ).not.toContain('estimate.get("estimatedCostMicros")');
    }
  });

  it('executes generated model-connect cURL, TypeScript, and Python examples against real pricing and registerJobStatus/JobStatusStore handlers', async () => {
    const guide = buildModelConnectGuide({
      modelId: 'openai/gpt-image-2.5-flare',
      operation: 'text-to-image',
      origin: canonicalOrigin,
      catalog,
    });
    const curlCode = guide.codeTabs.find((tab) => tab.label === 'cURL')!.code;
    const tsCode = guide.codeTabs.find((tab) => tab.label === 'TypeScript')!.code;
    const pyCode = guide.codeTabs.find((tab) => tab.label === 'Python')!.code;

    // Fetch real model detail & PricingEstimateResponse from the live Fastify handlers.
    const catalogApp = await buildApp();
    let realModelDetail: unknown;
    let realPricedEstimate: PricingEstimateResponse;
    try {
      const [detailRes, estRes] = await Promise.all([
        catalogApp.inject({
          method: 'GET',
          url: '/v1/models/openai/gpt-image-2.5-flare?operation=text-to-image',
        }),
        catalogApp.inject({
          method: 'POST',
          url: '/v1/pricing/estimate',
          payload: guide.sampleRequest,
        }),
      ]);
      expect(detailRes.statusCode).toBe(200);
      expect(estRes.statusCode).toBe(200);
      realModelDetail = detailRes.json();
      realPricedEstimate = estRes.json() as PricingEstimateResponse;
    } finally {
      await catalogApp.close();
    }
    const realSelectedCandidate = realPricedEstimate.candidates.find(
      (candidate) => candidate.routeId === realPricedEstimate.selectedRouteId,
    );
    const realExpectedMicros =
      realSelectedCandidate?.estimatedCostMicros ?? realPricedEstimate.lowestEstimatedCostMicros;
    expect(typeof realExpectedMicros).toBe('number');
    expect(realPricedEstimate).not.toHaveProperty('estimatedCostMicros');

    type RowSpec = {
      status: JobStatusRow['status'];
      delivery_status: 'pending' | 'available' | 'partial' | 'failed' | 'expired' | 'unverified';
      settled_micros?: number | null;
    };

    type Scenario = {
      name: string;
      estimateResponse: PricingEstimateResponse;
      initial: RowSpec;
      transitions: RowSpec[];
      expectedEstimateLog: string;
      expectedStatusCalls: number;
    };

    const scenarios: Scenario[] = [
      {
        name: 'priced-waits-for-delivery-available',
        estimateResponse: realPricedEstimate,
        initial: { status: 'queued', delivery_status: 'pending' },
        transitions: [
          // Upstream succeeded, but private output archival is still pending — clients MUST keep polling.
          { status: 'succeeded', delivery_status: 'pending', settled_micros: null },
          // Private output archival finished (real DeliveryStatus: 'available').
          {
            status: 'succeeded',
            delivery_status: 'available',
            settled_micros: realExpectedMicros ?? 16_000,
          },
        ],
        expectedEstimateLog: String(realExpectedMicros),
        // Poll 1: immediate snapshot (no afterRevision -> queued/pending + rev1)
        // Poll 2: afterRevision=rev1 -> waits in real JobStatusStore until succeeded/pending + rev2
        // Poll 3: afterRevision=rev2 -> waits in real JobStatusStore until succeeded/available + rev3
        expectedStatusCalls: 3,
      },
      {
        name: 'unpriced-and-failed-delivery',
        estimateResponse: {
          ...realPricedEstimate,
          selectedRouteId: null,
          lowestEstimatedCostMicros: null,
          recommendedMaxCostMicros: null,
          eligible: false,
          candidates: [],
        },
        initial: { status: 'running', delivery_status: 'pending' },
        transitions: [{ status: 'succeeded', delivery_status: 'failed', settled_micros: null }],
        expectedEstimateLog: 'unknown',
        // Poll 1: immediate snapshot (running/pending + rev1)
        // Poll 2: afterRevision=rev1 -> succeeded/failed + rev2 (non-pending delivery exits loop)
        expectedStatusCalls: 2,
      },
      {
        name: 'submission-unknown-stops-without-hanging',
        estimateResponse: realPricedEstimate,
        initial: { status: 'submitting', delivery_status: 'pending' },
        transitions: [
          { status: 'submission-unknown', delivery_status: 'pending', settled_micros: null },
        ],
        expectedEstimateLog: String(realExpectedMicros),
        expectedStatusCalls: 2,
      },
    ];

    function makeRow(id: string, spec: RowSpec, stepIndex: number): JobStatusRow {
      const tsIso = new Date(Date.UTC(2026, 11, 2, 12, 0, stepIndex)).toISOString();
      return {
        id,
        status: spec.status,
        delivery_status: spec.delivery_status,
        cancellation_state: 'none',
        cancellation_requested_at: null,
        route_id: 'openai-undisclosed/openai-gpt-image-2.5-flare',
        deployment_id: 'openai-undisclosed',
        created_at: new Date(Date.UTC(2026, 11, 2, 12, 0, 0)).toISOString(),
        updated_at: tsIso,
        reserved_micros: realExpectedMicros ?? 16_000,
        settled_micros: spec.settled_micros ?? null,
        execution_progress: null,
        execution_error: null,
        execution_timings: null,
      };
    }

    // Cross-check scenario expectations directly against real projectJobStatus() + isJobReadyForSyncReturn().
    for (const scenario of scenarios) {
      const sampleId = randomUUID();
      expect(
        isJobReadyForSyncReturn(projectJobStatus(makeRow(sampleId, scenario.initial, 0))),
      ).toBe(false);
      for (let i = 0; i < scenario.transitions.length - 1; i += 1) {
        expect(
          isJobReadyForSyncReturn(
            projectJobStatus(makeRow(sampleId, scenario.transitions[i]!, i + 1)),
          ),
        ).toBe(false);
      }
      expect(
        isJobReadyForSyncReturn(
          projectJobStatus(
            makeRow(sampleId, scenario.transitions.at(-1)!, scenario.transitions.length),
          ),
        ),
      ).toBe(true);
    }

    type ActiveJobState = {
      scenario: Scenario;
      id: string;
      rows: JobStatusRow[];
      currentIndex: number;
      statusHttpCalls: number;
      afterRevisions: Array<string | undefined>;
      detailCalls: number;
    };

    const jobsById = new Map<string, ActiveJobState>();
    let activeScenarioForNextSubmit: Scenario = scenarios[0]!;
    let lastCreatedJob: ActiveJobState | null = null;

    // Real JobStatusStore backed by our controlled row transitions:
    // - On query #1 (initial snapshot, no afterRevision): returns rows[0] (currentIndex stays 0).
    // - When wait() polls with afterRevision matching rows[currentIndex].revision, advances currentIndex
    //   on the subsequent observation so real JobStatusStore.wait() observes the revision change!
    const queryCallsPerJob = new Map<string, number>();
    const statusStore = new JobStatusStore(
      {
        async query(_sql, parameters) {
          if (parameters[0] !== 'ws-conformance') return { rows: [] };
          const id = String(parameters[1] ?? '');
          const state = jobsById.get(id);
          if (!state) return { rows: [] };
          const seen = (queryCallsPerJob.get(id) ?? 0) + 1;
          queryCallsPerJob.set(id, seen);
          // Query 1: immediate snapshot (rows[0]).
          // Query 2 (inside wait for rev1): still rows[0], then Query 3 advances to rows[1] (succeeded/pending).
          // Query 4 (inside wait for rev2): still rows[1], then Query 5 advances to rows[2] (succeeded/available).
          if (seen >= 3 && seen % 2 === 1 && state.currentIndex < state.rows.length - 1) {
            state.currentIndex += 1;
          }
          return { rows: [state.rows[state.currentIndex]!] };
        },
      },
      { pollIntervalMs: 50 },
    );

    const statusApp = Fastify();
    statusApp.addHook('onRequest', async (request) => {
      const match = /^\/v1\/generations\/([^/]+)\/status$/.exec(
        new URL(request.url, 'http://127.0.0.1').pathname,
      );
      if (match) {
        const state = jobsById.get(match[1]!);
        if (state) {
          state.statusHttpCalls += 1;
          const q = new URL(request.url, 'http://127.0.0.1').searchParams;
          state.afterRevisions.push(q.get('afterRevision') ?? undefined);
        }
      }
    });

    await registerJobStatus(statusApp, {
      store: statusStore,
      authenticate: async (req) => {
        if (req.headers.authorization !== 'Bearer og_test_key') {
          throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
        }
        return {
          workspaceId: 'ws-conformance',
          scopes: ['read', 'generate'],
        } as unknown as Parameters<
          Parameters<typeof registerJobStatus>[1]['authenticate']
        >[0] extends never
          ? never
          : Awaited<ReturnType<Parameters<typeof registerJobStatus>[1]['authenticate']>>;
      },
    });

    statusApp.get('/v1/models/openai/gpt-image-2.5-flare', async () => realModelDetail);
    statusApp.post(
      '/v1/pricing/estimate',
      async () => activeScenarioForNextSubmit.estimateResponse,
    );
    statusApp.post('/v1/generations', async () => {
      const scenario = activeScenarioForNextSubmit;
      const id = randomUUID();
      const rows = [
        makeRow(id, scenario.initial, 0),
        ...scenario.transitions.map((spec, idx) => makeRow(id, spec, idx + 1)),
      ];
      const state: ActiveJobState = {
        scenario,
        id,
        rows,
        currentIndex: 0,
        statusHttpCalls: 0,
        afterRevisions: [],
        detailCalls: 0,
      };
      jobsById.set(id, state);
      lastCreatedJob = state;
      const initialView = projectJobStatus(rows[0]!);
      // Match real POST /v1/generations response shape (status + deliveryStatus; no revision yet)
      return {
        id,
        status: initialView.status,
        deliveryStatus: initialView.deliveryStatus,
        outputs: [],
      };
    });
    statusApp.get<{ Params: { id: string } }>('/v1/generations/:id', async (request, reply) => {
      const state = jobsById.get(request.params.id);
      if (!state) return reply.code(404).send({ error: 'not_found' });
      state.detailCalls += 1;
      const latest = projectJobStatus(state.rows[state.currentIndex]!);
      return {
        id: latest.id,
        status: latest.status,
        deliveryStatus: latest.deliveryStatus,
        outputs:
          latest.deliveryStatus === 'available'
            ? [{ url: 'https://opengen.dev/media/signed-token' }]
            : [],
      };
    });

    const address = await statusApp.listen({ host: '127.0.0.1', port: 0 });
    const tmpRoot = await mkdtemp(join(tmpdir(), 'opengen-model-connect-exec-'));

    try {
      // 1. Execute generated TypeScript snippet against the real Fastify handlers
      const jsBody = ts.transpileModule(`export async function run() {\n${tsCode}\n}\n`, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText;
      const modPath = join(tmpRoot, 'connect-ts.mjs');
      await writeFile(modPath, jsBody, 'utf8');
      const { run } = (await import(pathToFileURL(modPath).href)) as { run: () => Promise<void> };

      const prevEnv = {
        OPENGEN_API_URL: process.env.OPENGEN_API_URL,
        OPENGEN_API_KEY: process.env.OPENGEN_API_KEY,
        OPENGEN_IDEMPOTENCY_KEY: process.env.OPENGEN_IDEMPOTENCY_KEY,
      };
      try {
        for (const scenario of scenarios) {
          activeScenarioForNextSubmit = scenario;
          lastCreatedJob = null;
          const logs: string[] = [];
          const spy = vi.spyOn(console, 'log').mockImplementation((...args) => {
            logs.push(args.map((a) => String(a)).join(' '));
          });
          try {
            process.env.OPENGEN_API_URL = address;
            process.env.OPENGEN_API_KEY = 'og_test_key';
            process.env.OPENGEN_IDEMPOTENCY_KEY = `idem-ts-${scenario.name}`;
            await run();
          } finally {
            spy.mockRestore();
          }
          const created = lastCreatedJob!;
          expect(created).not.toBeNull();
          expect(created.statusHttpCalls, `TS ${scenario.name} /status calls`).toBe(
            scenario.expectedStatusCalls,
          );
          expect(created.afterRevisions[0], `TS ${scenario.name} first poll`).toBeUndefined();
          expect(
            created.afterRevisions
              .slice(1)
              .every((rev) => typeof rev === 'string' && /^[a-f0-9]{64}$/.test(rev)),
            `TS ${scenario.name} subsequent polls must carry real SHA-256 afterRevision`,
          ).toBe(true);
          expect(created.detailCalls, `TS ${scenario.name} detail fetch`).toBe(1);
          const estimateLine = logs.find((line) => line.includes('Estimate micros:')) ?? '';
          expect(estimateLine, `TS ${scenario.name} estimate log`).toContain(
            `Estimate micros: ${scenario.expectedEstimateLog}`,
          );
          expect(estimateLine).not.toContain('undefined');
        }
      } finally {
        for (const [k, v] of Object.entries(prevEnv)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }

      // 2. Execute generated Python snippet against the real Fastify handlers
      const httpxShim = `
import json, urllib.parse, urllib.request

class Response:
    def __init__(self, status_code, body):
        self.status_code = status_code
        self._body = body
    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}: {self._body}")
        return self
    def json(self):
        return json.loads(self._body)

class Client:
    def __init__(self, base_url="", headers=None, timeout=None):
        self.base_url = base_url.rstrip("/")
        self.headers = headers or {}
        self.timeout = timeout
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def _url(self, url, params=None):
        full = url if url.startswith("http") else f"{self.base_url}{url}"
        if params:
            sep = "&" if "?" in full else "?"
            full = f"{full}{sep}{urllib.parse.urlencode(params)}"
        return full
    def get(self, url, headers=None, params=None):
        req = urllib.request.Request(self._url(url, params), headers={**self.headers, **(headers or {})}, method="GET")
        with urllib.request.urlopen(req, timeout=self.timeout or 10) as resp:
            return Response(resp.status, resp.read().decode("utf-8"))
    def post(self, url, headers=None, json=None):
        import json as _json
        data = _json.dumps(json).encode("utf-8") if json is not None else b""
        hdrs = {"Content-Type": "application/json", **self.headers, **(headers or {})}
        req = urllib.request.Request(self._url(url), data=data, headers=hdrs, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout or 10) as resp:
            return Response(resp.status, resp.read().decode("utf-8"))
`;
      await writeFile(join(tmpRoot, 'httpx.py'), httpxShim, 'utf8');
      const pyCodePath = join(tmpRoot, 'snippet.py');
      await writeFile(pyCodePath, pyCode, 'utf8');
      const execFileAsync = promisify(execFile);

      for (const scenario of scenarios) {
        activeScenarioForNextSubmit = scenario;
        lastCreatedJob = null;
        const { stdout } = await execFileAsync('python3', [pyCodePath], {
          env: {
            ...process.env,
            PYTHONPATH: tmpRoot,
            OPENGEN_API_URL: address,
            OPENGEN_API_KEY: 'og_test_key',
            OPENGEN_IDEMPOTENCY_KEY: `idem-py-${scenario.name}`,
          },
          timeout: 15000,
        });
        const created = lastCreatedJob!;
        expect(created).not.toBeNull();
        expect(created.statusHttpCalls, `Python ${scenario.name} /status calls`).toBe(
          scenario.expectedStatusCalls,
        );
        expect(
          created.afterRevisions
            .slice(1)
            .every((rev) => typeof rev === 'string' && /^[a-f0-9]{64}$/.test(rev)),
          `Python ${scenario.name} subsequent polls must carry real SHA-256 afterRevision`,
        ).toBe(true);
        expect(created.detailCalls, `Python ${scenario.name} detail fetch`).toBe(1);
        expect(stdout, `Python ${scenario.name} estimate log`).toContain(
          `Estimate micros: ${scenario.expectedEstimateLog}`,
        );
        expect(stdout).not.toContain('Estimate micros: None');
      }

      // 3. Execute generated cURL snippet end-to-end against the real Fastify handlers
      const curlScriptPath = join(tmpRoot, 'connect-curl.sh');
      await writeFile(curlScriptPath, `set -euo pipefail\n${curlCode}\n`, 'utf8');
      for (const scenario of scenarios) {
        activeScenarioForNextSubmit = scenario;
        lastCreatedJob = null;
        const curlCwd = await mkdtemp(join(tmpRoot, `curl-${scenario.name}-`));
        const { stdout } = await execFileAsync('bash', [curlScriptPath], {
          cwd: curlCwd,
          env: {
            ...process.env,
            OPENGEN_API_URL: address,
            OPENGEN_API_KEY: 'og_test_key',
          },
          timeout: 15000,
        });
        const created = lastCreatedJob!;
        expect(created).not.toBeNull();
        expect(created.statusHttpCalls, `cURL ${scenario.name} /status calls`).toBe(
          scenario.expectedStatusCalls,
        );
        expect(
          created.afterRevisions
            .slice(1)
            .every((rev) => typeof rev === 'string' && /^[a-f0-9]{64}$/.test(rev)),
          `cURL ${scenario.name} subsequent polls must carry real SHA-256 afterRevision`,
        ).toBe(true);
        expect(created.detailCalls, `cURL ${scenario.name} detail fetch`).toBe(1);
        if (scenario.name === 'priced-waits-for-delivery-available') {
          expect(stdout).toContain('https://opengen.dev/media/signed-token');
        }
      }
    } finally {
      await statusApp.close();
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('keeps HTML model pages and /[provider]/[series].md strictly single-sourced via @media-router/docs', async () => {
    for (const series of modelSeries) {
      const firstModelId = series.modelIds[0]!;
      const guide = buildModelConnectGuide({
        modelId: firstModelId,
        origin: canonicalOrigin,
        catalog,
      });
      const md = renderSeriesMarkdown(series, canonicalOrigin);

      expect(md, `${series.id}.md must include exact single-source agentPrompt`).toContain(
        `## Agent Prompt\n\n\`\`\`text\n${guide.agentPrompt}\n\`\`\``,
      );
      expect(md, `${series.id}.md must include exact renderModelConnectMarkdown output`).toContain(
        renderModelConnectMarkdown(guide, canonicalOrigin),
      );
      for (const link of guide.docLinks) {
        expect(md, `${series.id}.md missing doc link ${link.path}`).toContain(
          `${canonicalOrigin}${link.path}`,
        );
      }
    }

    // Verify variant & operation query overrides produce matching single-source markdown
    const multiOpSeries = modelSeries.find((s) => s.id === 'openai/gpt-image-2')!;
    const editGuide = buildModelConnectGuide({
      modelId: 'openai/gpt-image-2',
      operation: 'image-edit',
      origin: canonicalOrigin,
      catalog,
    });
    const editMd = renderSeriesMarkdown(
      multiOpSeries,
      canonicalOrigin,
      'openai/gpt-image-2',
      undefined,
      'image-edit',
    );
    expect(editMd).toContain(editGuide.agentPrompt);
    expect(editMd).toContain(renderModelConnectMarkdown(editGuide, canonicalOrigin));
    expect(editMd).toContain('/v1/assets');

    // Verify models with 0 active serving routes report route status honestly without hiding schemas
    const unroutedGuide = buildModelConnectGuide({
      modelId: 'qwen/image-2.1',
      origin: canonicalOrigin,
      catalog,
    });
    expect(unroutedGuide.hasActiveRoutes).toBe(false);
    expect(unroutedGuide.routeCount).toBe(0);
    expect(unroutedGuide.agentPrompt).toContain('0 active serving routes');
    expect(renderModelConnectMarkdown(unroutedGuide, canonicalOrigin)).toContain(
      '0 active serving provider routes',
    );

    // Static anti-drift guard: HTML series pages & markdown twin must not hand-write duplicate prompts/snippets
    const [seriesPageSrc, seriesConnectSrc, seriesContentSrc, agenticMdSrc] = await Promise.all([
      readFile(join(repoRoot, 'apps/web/app/[provider]/[series]/page.tsx'), 'utf8'),
      readFile(join(repoRoot, 'apps/web/app/series-connect.tsx'), 'utf8'),
      readFile(join(repoRoot, 'apps/web/app/series-content.tsx'), 'utf8'),
      readFile(join(repoRoot, 'apps/web/app/agentic-markdown.ts'), 'utf8'),
    ]);

    expect(seriesPageSrc).toContain('buildModelConnectGuide');
    expect(seriesPageSrc).toContain('<SeriesConnectSection');
    expect(seriesConnectSrc).toContain('<AgentPromptBox');
    expect(seriesConnectSrc).toContain('markdownUrl={activeGuide.markdownPath}');
    expect(seriesConnectSrc).toContain('<CodeTabs');
    expect(seriesContentSrc).not.toContain('Set up OpenGen -');
    expect(seriesContentSrc).toContain('agentPromptByModel');
    expect(agenticMdSrc).toContain('buildModelConnectGuide');
    expect(agenticMdSrc).toContain('renderModelConnectMarkdown');
  });

  it('requires detail="full" on every guide and doc MCP get_model schema-inspection recipe', () => {
    let checkedBlocks = 0;
    let checkedGuides = 0;
    for (const page of DOC_PAGES) {
      if (page.frontmatter.supportedOperation) {
        checkedGuides += 1;
        expect(
          page.frontmatter.agentPrompt,
          `${page.frontmatter.path} agentPrompt must pass detail="full" for get_model schema inspection`,
        ).toMatch(/detail\s*[:=]\s*"full"/);
      }
      const codeBlocks = page.blocks.flatMap((block) =>
        block.type === 'code' ? [block] : block.type === 'code-tabs' ? block.tabs : [],
      );
      for (const block of codeBlocks) {
        if (block.language !== 'json' || !block.code.includes('"get_model"')) continue;
        const parsed = JSON.parse(block.code) as {
          tool?: string;
          arguments?: Record<string, unknown>;
        };
        if (parsed.tool !== 'get_model') continue;
        checkedBlocks += 1;
        expect(
          parsed.arguments?.detail,
          `${page.frontmatter.path} MCP get_model recipe must specify detail: "full"`,
        ).toBe('full');
      }
    }
    expect(checkedGuides).toBe(generationOperations.length);
    expect(checkedBlocks).toBeGreaterThanOrEqual(12);
  });

  it('counts live-verified and documented routes as the catalog does', async () => {
    const docs = 'packages/docs/content/docs';
    const [faq, models] = await Promise.all(
      ['faq.md', 'models-and-catalog.md'].map((file) =>
        readFile(join(repoRoot, docs, file), 'utf8'),
      ),
    );
    // A route that closes on a date keeps its evidence, and its place in these counts, until it is deleted.
    const count = (verified: boolean) => {
      const routes = catalog.routes.filter((route) => !!route.liveVerification === verified);
      const deployments = new Set(routes.map(({ deploymentId }) => deploymentId));
      const providers = catalog.deployments.filter(({ id }) => deployments.has(id));
      return [routes.length, new Set(providers.map(({ providerId }) => providerId)).size];
    };
    const [live, liveProviders] = count(true);
    const [documented, documentedProviders] = count(false);
    expect(faq).toContain(`\`${live}\` routes across \`${liveProviders}\` of the`);
    expect(faq).toMatch(
      new RegExp(`\`${documented}\` catalog routes .* across \`${documentedProviders}\` providers`),
    );
    expect(models).toContain(`**${live}** \`live-verified\``);
    expect(models).toContain(`**${documented}** \`documented\``);
  });
});
