import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import {
  catalog,
  listCollections,
  listedModels,
  listedSeries,
  modelProviders,
  modelSeries,
} from '@media-router/catalog';
import { generationOperations } from '@media-router/contracts/generation';
import { buildApp } from '../apps/server/src/app.js';
import nextConfig from '../apps/web/next.config';
import { config as proxyConfig } from '../apps/web/proxy';
import robots from '../apps/web/app/robots';
import {
  API_CATALOG_CONTENT_TYPE,
  DEFAULT_GLAMA_MAINTAINERS,
  GLAMA_CONNECTOR_SCHEMA_URL,
  GLAMA_SERVER_SCHEMA_URL,
  MCP_SERVER_CARD_SCHEMA_URL,
  WELL_KNOWN_CACHE_CONTROL,
  buildGlamaDocument,
  buildMcpServerCard,
  buildServerNamespace,
} from '../apps/web/app/.well-known/discovery';
import {
  GET as serverCardGet,
  HEAD as serverCardHead,
  OPTIONS as serverCardOptions,
  dynamic as serverCardDynamic,
} from '../apps/web/app/.well-known/mcp/server-card.json/route';
import {
  GET as apiCatalogGet,
  HEAD as apiCatalogHead,
  OPTIONS as apiCatalogOptions,
  dynamic as apiCatalogDynamic,
} from '../apps/web/app/.well-known/api-catalog/route';
import {
  GET as glamaGet,
  HEAD as glamaHead,
  OPTIONS as glamaOptions,
  dynamic as glamaDynamic,
} from '../apps/web/app/.well-known/glama.json/route';
import {
  GET as mcpGlamaGet,
  HEAD as mcpGlamaHead,
  OPTIONS as mcpGlamaOptions,
  dynamic as mcpGlamaDynamic,
} from '../apps/web/app/mcp/.well-known/glama.json/route';
import {
  GET as mcpReadonlyGlamaGet,
  HEAD as mcpReadonlyGlamaHead,
  OPTIONS as mcpReadonlyGlamaOptions,
  dynamic as mcpReadonlyGlamaDynamic,
} from '../apps/web/app/mcp/readonly/.well-known/glama.json/route';
import {
  GET as mcpPointerGet,
  HEAD as mcpPointerHead,
  OPTIONS as mcpPointerOptions,
  dynamic as mcpPointerDynamic,
} from '../apps/web/app/.well-known/mcp.json/route';

/**
 * Exact upstream SEP-2127 ServerCard JSON Schema (Draft 2020-12) from
 * https://github.com/modelcontextprotocol/ext-server-card/blob/main/schema.json
 */
const SEP_2127_SERVER_CARD_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $ref: '#/$defs/ServerCard',
  $defs: {
    Icon: {
      type: 'object',
      required: ['src'],
      properties: {
        mimeType: { type: 'string' },
        sizes: { type: 'array', items: { type: 'string' } },
        src: { type: 'string', format: 'uri' },
        theme: { type: 'string', enum: ['dark', 'light'] },
      },
    },
    Input: {
      type: 'object',
      properties: {
        choices: { type: 'array', items: { type: 'string' } },
        default: { type: 'string' },
        description: { type: 'string' },
        format: { type: 'string', enum: ['boolean', 'filepath', 'number', 'string'] },
        isRequired: { type: 'boolean' },
        isSecret: { type: 'boolean' },
        placeholder: { type: 'string' },
        value: { type: 'string' },
      },
    },
    JSONObject: {
      type: 'object',
      additionalProperties: { $ref: '#/$defs/JSONValue' },
    },
    JSONValue: {
      anyOf: [
        { $ref: '#/$defs/JSONObject' },
        { type: 'array', items: { $ref: '#/$defs/JSONValue' } },
        { type: ['string', 'integer', 'boolean'] },
      ],
    },
    KeyValueInput: {
      type: 'object',
      required: ['name'],
      properties: {
        choices: { type: 'array', items: { type: 'string' } },
        default: { type: 'string' },
        description: { type: 'string' },
        format: { type: 'string', enum: ['boolean', 'filepath', 'number', 'string'] },
        isRequired: { type: 'boolean' },
        isSecret: { type: 'boolean' },
        name: { type: 'string' },
        placeholder: { type: 'string' },
        value: { type: 'string' },
        variables: { type: 'object', additionalProperties: { $ref: '#/$defs/Input' } },
      },
    },
    MetaObject: {
      type: 'object',
      additionalProperties: {},
    },
    Remote: {
      type: 'object',
      required: ['type', 'url'],
      properties: {
        extensionsInfo: {
          type: 'object',
          additionalProperties: { $ref: '#/$defs/JSONObject' },
        },
        headers: { type: 'array', items: { $ref: '#/$defs/KeyValueInput' } },
        supportedProtocolVersions: { type: 'array', items: { type: 'string' } },
        type: { type: 'string', enum: ['sse', 'streamable-http'] },
        url: {
          type: 'string',
          pattern: '^(https?://[^\\s]+|\\{[a-zA-Z_][a-zA-Z0-9_]*\\}[^\\s]*)$',
        },
        variables: { type: 'object', additionalProperties: { $ref: '#/$defs/Input' } },
      },
    },
    Repository: {
      type: 'object',
      required: ['source', 'url'],
      properties: {
        id: { type: 'string' },
        source: { type: 'string' },
        subfolder: { type: 'string' },
        url: { type: 'string', format: 'uri' },
      },
    },
    ServerCard: {
      type: 'object',
      required: ['$schema', 'description', 'name', 'version'],
      properties: {
        $schema: {
          type: 'string',
          format: 'uri',
          pattern:
            '^https://static\\.modelcontextprotocol\\.io/schemas/v1/server-card\\.schema\\.json$',
        },
        _meta: { $ref: '#/$defs/MetaObject' },
        description: { type: 'string', minLength: 1, maxLength: 100 },
        icons: { type: 'array', items: { $ref: '#/$defs/Icon' } },
        name: {
          type: 'string',
          minLength: 3,
          maxLength: 200,
          pattern: '^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$',
        },
        remotes: { type: 'array', items: { $ref: '#/$defs/Remote' } },
        repository: { $ref: '#/$defs/Repository' },
        title: { type: 'string', minLength: 1, maxLength: 100 },
        version: { type: 'string', maxLength: 255 },
        websiteUrl: { type: 'string', format: 'uri' },
      },
    },
  },
} as const;

/** Exact live Glama JSON Schemas (https://glama.ai/mcp/schemas/{connector,server}.json). */
const GLAMA_CONNECTOR_SCHEMA = {
  type: 'object',
  anyOf: [{ required: ['claim'] }, { required: ['maintainers'] }],
  properties: {
    claim: {
      oneOf: [
        { type: 'string', pattern: '^glama_claim_[A-Za-z0-9_-]{32}$' },
        {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          uniqueItems: true,
          items: { type: 'string', pattern: '^glama_claim_[A-Za-z0-9_-]{32}$' },
        },
      ],
    },
    maintainers: {
      type: 'array',
      minItems: 1,
      uniqueItems: true,
      items: {
        type: 'object',
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email' },
        },
      },
    },
  },
} as const;

const GLAMA_SERVER_SCHEMA = {
  type: 'object',
  required: ['maintainers'],
  properties: {
    maintainers: {
      type: 'array',
      uniqueItems: true,
      items: { type: 'string' },
    },
  },
} as const;

const ajv2020 = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv2020);
const validateSep2127ServerCard = ajv2020.compile(SEP_2127_SERVER_CARD_SCHEMA);

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validateGlamaConnector = ajv.compile(GLAMA_CONNECTOR_SCHEMA);
const validateGlamaServer = ajv.compile(GLAMA_SERVER_SCHEMA);

function expectPublicCacheAndCorsHeaders(response: Response, expectedContentType?: string) {
  expect(response.headers.get('cache-control')).toBe(WELL_KNOWN_CACHE_CONTROL);
  expect(response.headers.get('access-control-allow-origin')).toBe('*');
  expect(response.headers.get('access-control-allow-credentials')).toBeNull();
  expect(response.headers.get('access-control-allow-methods')).toBe('GET, HEAD, OPTIONS');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  if (expectedContentType) {
    expect(response.headers.get('content-type')).toBe(expectedContentType);
  }
}

beforeEach(() => {
  vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev');
  vi.stubEnv('OPENGEN_GLAMA_CLAIM', '');
  vi.stubEnv('OPENGEN_GLAMA_MAINTAINERS', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/.well-known/* discovery manifests', () => {
  it('marks all 6 well-known routes force-dynamic so runtime OPENGEN_PUBLIC_URL and env overrides always apply', () => {
    expect(serverCardDynamic).toBe('force-dynamic');
    expect(apiCatalogDynamic).toBe('force-dynamic');
    expect(glamaDynamic).toBe('force-dynamic');
    expect(mcpGlamaDynamic).toBe('force-dynamic');
    expect(mcpReadonlyGlamaDynamic).toBe('force-dynamic');
    expect(mcpPointerDynamic).toBe('force-dynamic');
  });

  it('supports GET, HEAD (matching Content-Length, empty body), and 204 OPTIONS across all 6 endpoints', async () => {
    const jsonEndpoints = [
      {
        path: '/.well-known/mcp/server-card.json',
        get: serverCardGet,
        head: serverCardHead,
        options: serverCardOptions,
        contentType: 'application/json; charset=utf-8',
      },
      {
        path: '/.well-known/api-catalog',
        get: apiCatalogGet,
        head: apiCatalogHead,
        options: apiCatalogOptions,
        contentType: API_CATALOG_CONTENT_TYPE,
      },
      {
        path: '/.well-known/glama.json',
        get: glamaGet,
        head: glamaHead,
        options: glamaOptions,
        contentType: 'application/json; charset=utf-8',
      },
      {
        path: '/mcp/.well-known/glama.json',
        get: mcpGlamaGet,
        head: mcpGlamaHead,
        options: mcpGlamaOptions,
        contentType: 'application/json; charset=utf-8',
      },
      {
        path: '/mcp/readonly/.well-known/glama.json',
        get: mcpReadonlyGlamaGet,
        head: mcpReadonlyGlamaHead,
        options: mcpReadonlyGlamaOptions,
        contentType: 'application/json; charset=utf-8',
      },
      {
        path: '/.well-known/mcp.json',
        get: mcpPointerGet,
        head: mcpPointerHead,
        options: mcpPointerOptions,
        contentType: 'application/json; charset=utf-8',
      },
    ];

    for (const endpoint of jsonEndpoints) {
      const getRes = endpoint.get();
      expect(getRes.status, `${endpoint.path} GET`).toBe(200);
      expectPublicCacheAndCorsHeaders(getRes, endpoint.contentType);
      const rawBody = await getRes.text();
      expect(() => JSON.parse(rawBody), `${endpoint.path} valid JSON`).not.toThrow();

      const headRes = endpoint.head();
      expect(headRes.status, `${endpoint.path} HEAD`).toBe(200);
      expectPublicCacheAndCorsHeaders(headRes, endpoint.contentType);
      expect(await headRes.text(), `${endpoint.path} HEAD body empty`).toBe('');
      expect(headRes.headers.get('content-length'), `${endpoint.path} HEAD Content-Length`).toBe(
        String(new TextEncoder().encode(rawBody).byteLength),
      );

      const optRes = endpoint.options();
      expect(optRes.status, `${endpoint.path} OPTIONS`).toBe(204);
      expectPublicCacheAndCorsHeaders(optRes);
      expect(optRes.headers.get('access-control-max-age')).toBe('600');
      expect(await optRes.text()).toBe('');
    }
  });

  it('validates /.well-known/mcp/server-card.json against the upstream SEP-2127 schema across canonical, custom, and loopback origins', () => {
    for (const origin of [
      'https://opengen.dev',
      'https://media.example.com',
      'http://127.0.0.1:4320',
      'http://localhost:4320',
      'http://[::1]:4320',
    ]) {
      const card = buildMcpServerCard(origin);
      expect(
        validateSep2127ServerCard(card),
        `${origin} SEP-2127 validation errors: ${JSON.stringify(validateSep2127ServerCard.errors)}`,
      ).toBe(true);
      expect(card.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
      expect(card.description.length).toBeGreaterThan(0);
      expect(card.description.length).toBeLessThanOrEqual(100);
      expect(card.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    }
  });

  it('serves SEP-2127/1649 /.well-known/mcp/server-card.json in exact parity with live Fastify MCP and catalog', async () => {
    const app = await buildApp({
      publicUrl: 'https://opengen.dev',
      apiToken: 'discovery-parity-token',
      env: { NODE_ENV: 'test' },
    });
    try {
      const card = (await serverCardGet().json()) as {
        $schema: string;
        version: string;
        protocolVersion: string;
        supportedProtocolVersions: string[];
        name: string;
        title: string;
        description: string;
        serverInfo: { name: string; title: string; version: string };
        websiteUrl: string;
        repository: { source: string; url: string };
        transport: { type: string; endpoint: string; supportedProtocolVersions: string[] };
        remotes: Array<{
          type: string;
          url: string;
          supportedProtocolVersions: string[];
          authentication: {
            required: boolean;
            oauthProtectedResource: string;
            oauthAuthorizationServer: string;
            scopes: string[];
          };
          toolCount: number;
          publicToolCount?: number;
        }>;
        authentication: {
          oauth2: {
            authorizationServerMetadata: string;
            protectedResourceMetadata: string;
            readonlyProtectedResourceMetadata: string;
            dynamicClientRegistration: boolean;
            pkce: string[];
            scopes: string[];
          };
        };
        capabilities: {
          tools: { listChanged: boolean };
          resources: { listChanged: boolean };
          prompts: { listChanged: boolean };
          extensions: Record<string, unknown>;
        };
        catalog: {
          models: number;
          series: number;
          routes: number;
          activeRoutes: number;
          servingProviders: number;
          modelProviders: number;
          collections: number;
          operations: string[];
          modalities: string[];
        };
        tools: Array<{
          name: string;
          title: string;
          access: string;
          endpoints: string[];
        }>;
        resources: Array<{ uri?: string; uriTemplate?: string; name: string; mimeType: string }>;
        prompts: Array<{ name: string; title: string }>;
      };

      expect(
        validateSep2127ServerCard(card),
        JSON.stringify(validateSep2127ServerCard.errors),
      ).toBe(true);

      const health = (await app.inject({ method: 'GET', url: '/health' })).json() as {
        version: string;
      };
      expect(card.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
      expect(card.version).toBe(health.version);
      expect(card.serverInfo).toEqual({
        name: 'opengen',
        title: 'OpenGen MCP Server',
        version: health.version,
      });
      expect(card.name).toBe('dev.opengen/opengen');
      expect(card.websiteUrl).toBe('https://opengen.dev/docs/mcp');
      expect(card.repository).toEqual({
        source: 'github',
        url: 'https://github.com/atomstobits/opengen',
      });

      const expectedProtocols = [
        '2026-07-28',
        ...SUPPORTED_PROTOCOL_VERSIONS.filter((version) => version !== '2026-07-28'),
      ];
      expect(card.protocolVersion).toBe('2026-07-28');
      expect(card.supportedProtocolVersions).toEqual(expectedProtocols);
      expect(card.transport).toEqual({
        type: 'streamable-http',
        endpoint: 'https://opengen.dev/mcp',
        supportedProtocolVersions: expectedProtocols,
      });
      expect(card.remotes.map((r) => r.url)).toEqual([
        'https://opengen.dev/mcp',
        'https://opengen.dev/mcp/readonly',
      ]);

      // Verify OAuth discovery URLs actually exist on the live server.
      for (const metaUrl of [
        card.authentication.oauth2.authorizationServerMetadata,
        card.authentication.oauth2.protectedResourceMetadata,
        card.authentication.oauth2.readonlyProtectedResourceMetadata,
      ]) {
        const res = await app.inject({ method: 'GET', url: new URL(metaUrl).pathname });
        expect(res.statusCode, `live OAuth metadata ${metaUrl}`).toBe(200);
      }

      // Live catalog counts (no stale hardcoded numbers).
      expect(card.catalog).toEqual({
        models: listedModels().length,
        series: listedSeries().length,
        routes: catalog.routes.length,
        activeRoutes: catalog.routes.filter((route) => route.status !== 'retired').length,
        servingProviders: catalog.providers.length,
        modelProviders: modelProviders.length,
        collections: listCollections().length,
        operations: [...generationOperations],
        modalities: [...new Set(listedModels().map((m) => m.modality))].sort(),
      });
      expect(card.description).toContain(`${card.catalog.models} models`);
      expect(card.description).toContain(`${card.catalog.activeRoutes} routes`);
      expect(card.description.length).toBeLessThanOrEqual(100);

      // Live MCP tools, resources, resource templates, and prompts parity.
      const rpcCall = async (
        url: '/mcp' | '/mcp/readonly',
        method: string,
        authorization?: string,
      ) => {
        const res = await app.inject({
          method: 'POST',
          url,
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            ...(authorization ? { authorization } : {}),
          },
          payload: { jsonrpc: '2.0', id: 1, method, params: {} },
        });
        expect(res.statusCode, `${url} ${method}`).toBe(200);
        return res.json() as { result: Record<string, unknown> };
      };

      const liveFullTools = (await rpcCall('/mcp', 'tools/list')).result.tools as Array<{
        name: string;
        title?: string;
      }>;
      const livePublicReadonlyTools = (await rpcCall('/mcp/readonly', 'tools/list')).result
        .tools as Array<{ name: string }>;
      const liveAuthReadonlyTools = (
        await rpcCall('/mcp/readonly', 'tools/list', 'Bearer discovery-parity-token')
      ).result.tools as Array<{ name: string }>;

      expect(card.tools.map((tool) => tool.name)).toEqual(liveFullTools.map((tool) => tool.name));
      expect(card.tools.map((tool) => tool.title)).toEqual(liveFullTools.map((tool) => tool.title));
      expect(
        card.tools.filter((tool) => tool.access === 'public').map((tool) => tool.name),
      ).toEqual(livePublicReadonlyTools.map((tool) => tool.name));
      expect(
        card.tools
          .filter((tool) =>
            tool.endpoints.some((endpoint) => endpoint === 'https://opengen.dev/mcp/readonly'),
          )
          .map((tool) => tool.name),
      ).toEqual(liveAuthReadonlyTools.map((tool) => tool.name));
      expect(card.remotes[0]!.toolCount).toBe(liveFullTools.length);
      expect(card.remotes[1]!.toolCount).toBe(liveAuthReadonlyTools.length);
      expect(card.remotes[1]!.publicToolCount).toBe(livePublicReadonlyTools.length);

      const liveResources = (await rpcCall('/mcp', 'resources/list')).result.resources as Array<{
        uri: string;
      }>;
      const liveTemplates = (await rpcCall('/mcp', 'resources/templates/list')).result
        .resourceTemplates as Array<{ uriTemplate: string }>;
      const livePrompts = (await rpcCall('/mcp', 'prompts/list')).result.prompts as Array<{
        name: string;
      }>;

      const cardStaticUris = card.resources.filter((r) => r.uri).map((r) => r.uri);
      const cardTemplateUris = card.resources
        .filter((r) => r.uriTemplate)
        .map((r) => r.uriTemplate);

      for (const uri of cardStaticUris) {
        expect(
          liveResources.some((r) => r.uri === uri),
          `live MCP resources/list must include ${uri}`,
        ).toBe(true);
      }
      expect(cardTemplateUris.sort()).toEqual(liveTemplates.map((t) => t.uriTemplate).sort());
      expect(card.prompts.map((p) => p.name)).toEqual(livePrompts.map((p) => p.name));
    } finally {
      await app.close();
    }
  });

  it('serves RFC 9727 /.well-known/api-catalog with valid application/linkset+json arrays', async () => {
    const res = apiCatalogGet();
    expect(res.headers.get('content-type')).toBe(
      'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    );
    const body = (await res.json()) as {
      linkset: Array<Record<string, unknown>>;
    };
    expect(Array.isArray(body.linkset)).toBe(true);
    expect(body.linkset.map((item) => item.anchor)).toEqual([
      'https://opengen.dev/v1',
      'https://opengen.dev/mcp',
      'https://opengen.dev/mcp/readonly',
    ]);

    // RFC 9264 §4.2.4 requires every link-relation value to be an array of target objects.
    for (const entry of body.linkset) {
      expect(typeof entry.anchor).toBe('string');
      for (const [key, value] of Object.entries(entry)) {
        if (key === 'anchor') continue;
        expect(Array.isArray(value), `${entry.anchor} -> ${key} must be an array`).toBe(true);
        for (const target of value as Array<{ href?: unknown; type?: unknown }>) {
          expect(typeof target.href).toBe('string');
          expect(String(target.href).startsWith('https://opengen.dev/')).toBe(true);
          expect(typeof target.type).toBe('string');
        }
      }
    }

    const v1Entry = body.linkset[0]!;
    expect(v1Entry['service-desc']).toEqual([
      { href: 'https://opengen.dev/openapi.json', type: 'application/openapi+json' },
    ]);
    expect(v1Entry['service-doc']).toEqual(
      expect.arrayContaining([{ href: 'https://opengen.dev/docs/api', type: 'text/html' }]),
    );
    expect(v1Entry.status).toEqual([
      { href: 'https://opengen.dev/health', type: 'application/json' },
    ]);

    const mcpEntry = body.linkset[1]!;
    expect(mcpEntry['service-desc']).toEqual([
      {
        href: 'https://opengen.dev/.well-known/mcp/server-card.json',
        type: 'application/json',
      },
    ]);
    expect(mcpEntry['service-meta']).toEqual([
      {
        href: 'https://opengen.dev/.well-known/oauth-protected-resource/mcp',
        type: 'application/json',
      },
    ]);
  });

  it('validates /.well-known/glama.json against Glama live connector.json and server.json schemas across all env modes', async () => {
    // 1. Default (no claim, no override): valid server.json with public GitHub handle and zero emails.
    const defaultBody = (await glamaGet().json()) as Record<string, unknown>;
    expect(defaultBody).toEqual({
      $schema: GLAMA_SERVER_SCHEMA_URL,
      maintainers: [...DEFAULT_GLAMA_MAINTAINERS],
    });
    expect(await mcpGlamaGet().json()).toEqual(defaultBody);
    expect(await mcpReadonlyGlamaGet().json()).toEqual(defaultBody);
    expect(validateGlamaServer(defaultBody), JSON.stringify(validateGlamaServer.errors)).toBe(true);
    expect(JSON.stringify(defaultBody)).not.toContain('@');

    // 2. Single opaque claim token -> connector.json schema with string claim.
    const claimA = `glama_claim_${'a'.repeat(32)}`;
    const claimB = `glama_claim_${'b'.repeat(32)}`;
    const singleClaim = buildGlamaDocument({ OPENGEN_GLAMA_CLAIM: claimA });
    expect(singleClaim).toEqual({
      $schema: GLAMA_CONNECTOR_SCHEMA_URL,
      claim: claimA,
    });
    expect(validateGlamaConnector(singleClaim), JSON.stringify(validateGlamaConnector.errors)).toBe(
      true,
    );

    // 3. Multiple claim tokens (deduped, invalid tokens ignored) -> connector.json schema with array claim.
    const multiClaim = buildGlamaDocument({
      OPENGEN_GLAMA_CLAIM: `${claimA}, not-a-claim, ${claimB}, ${claimA}`,
    });
    expect(multiClaim).toEqual({
      $schema: GLAMA_CONNECTOR_SCHEMA_URL,
      claim: [claimA, claimB],
    });
    expect(validateGlamaConnector(multiClaim), JSON.stringify(validateGlamaConnector.errors)).toBe(
      true,
    );

    // 4. Custom GitHub handles via OPENGEN_GLAMA_MAINTAINERS -> server.json schema.
    vi.stubEnv('OPENGEN_GLAMA_MAINTAINERS', 'octocat, atomstobits-bot, octocat');
    const customHandles = (await glamaGet().json()) as Record<string, unknown>;
    expect(customHandles).toEqual({
      $schema: GLAMA_SERVER_SCHEMA_URL,
      maintainers: ['octocat', 'atomstobits-bot'],
    });
    expect(await mcpGlamaGet().json()).toEqual(customHandles);
    expect(await mcpReadonlyGlamaGet().json()).toEqual(customHandles);
    expect(validateGlamaServer(customHandles), JSON.stringify(validateGlamaServer.errors)).toBe(
      true,
    );

    // 5. Explicit email maintainer override -> connector.json legacy schema with case-deduped { email } objects.
    const emailMaintainer = buildGlamaDocument({
      OPENGEN_GLAMA_MAINTAINERS: 'Ops@Example.com, ops@example.com, security@example.com',
    });
    expect(emailMaintainer).toEqual({
      $schema: GLAMA_CONNECTOR_SCHEMA_URL,
      maintainers: [{ email: 'ops@example.com' }, { email: 'security@example.com' }],
    });
    expect(
      validateGlamaConnector(emailMaintainer),
      JSON.stringify(validateGlamaConnector.errors),
    ).toBe(true);

    // 6. Malformed claim token never leaks into output and falls back safely.
    const badClaim = buildGlamaDocument({ OPENGEN_GLAMA_CLAIM: 'glama_claim_short' });
    expect(badClaim).toEqual({
      $schema: GLAMA_SERVER_SCHEMA_URL,
      maintainers: [...DEFAULT_GLAMA_MAINTAINERS],
    });
  });

  it('serves compact /.well-known/mcp.json pointing cleanly to MCP endpoints, server card, docs, and llms.txt', async () => {
    const pointer = (await mcpPointerGet().json()) as {
      name: string;
      description: string;
      serverCard: string;
      documentationUrl: string;
      llmsTxtUrl: string;
      endpoints: { mcp: string; readonly: string };
      remotes: Array<{ type: string; url: string }>;
      links: Record<string, string>;
    };
    expect(pointer.name).toBe('dev.opengen/opengen');
    expect(pointer.description.length).toBeLessThanOrEqual(100);
    expect(pointer.serverCard).toBe('https://opengen.dev/.well-known/mcp/server-card.json');
    expect(pointer.documentationUrl).toBe('https://opengen.dev/docs/mcp');
    expect(pointer.llmsTxtUrl).toBe('https://opengen.dev/llms.txt');
    expect(pointer.endpoints).toEqual({
      mcp: 'https://opengen.dev/mcp',
      readonly: 'https://opengen.dev/mcp/readonly',
    });
    expect(pointer.remotes.map((r) => r.url)).toEqual([
      'https://opengen.dev/mcp',
      'https://opengen.dev/mcp/readonly',
    ]);
    expect(pointer.links.llms).toBe('https://opengen.dev/llms.txt');
    expect(pointer.links.apiCatalog).toBe('https://opengen.dev/.well-known/api-catalog');
    expect(pointer.links).not.toHaveProperty('agentCard');
  });

  it('derives every URL and namespace from siteOrigin() without hardcoding opengen.dev or leaking EE details', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://media.example.com');
    expect(buildServerNamespace('https://media.example.com')).toBe('com.example.media/opengen');
    expect(buildServerNamespace('http://127.0.0.1:4320')).toBe('localhost/opengen');
    expect(buildServerNamespace('http://localhost:4320')).toBe('localhost/opengen');
    expect(buildServerNamespace('http://[::1]:4320')).toBe('localhost/opengen');

    const payloads = await Promise.all([
      serverCardGet().text(),
      apiCatalogGet().text(),
      glamaGet().text(),
      mcpGlamaGet().text(),
      mcpReadonlyGlamaGet().text(),
      mcpPointerGet().text(),
    ]);

    for (const raw of payloads) {
      expect(raw).not.toContain('opengen.dev');
      expect(raw).not.toMatch(/stripe|posthog|@opengen\/ee/i);
    }
    expect(payloads[0]).toContain('https://media.example.com/mcp');
    expect(payloads[0]).toContain('"name": "com.example.media/opengen"');
    expect(payloads[1]).toContain('https://media.example.com/openapi.json');
    expect(payloads[5]).toContain('https://media.example.com/llms.txt');
  });

  it('keeps all /.well-known/* manifest paths unblocked by proxy matcher and crawlable in robots.txt', () => {
    const paths = [
      '/.well-known/mcp/server-card.json',
      '/.well-known/api-catalog',
      '/.well-known/glama.json',
      '/mcp/.well-known/glama.json',
      '/mcp/readonly/.well-known/glama.json',
      '/.well-known/mcp.json',
    ];

    for (const path of paths) {
      expect(
        unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url: path }),
        `proxy matcher must skip ${path}`,
      ).toBe(false);
    }

    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('OPENGEN_NOINDEX', 'false');
    const robotRules = robots().rules;
    const disallow = Array.isArray(robotRules)
      ? robotRules.flatMap((rule) => (Array.isArray(rule.disallow) ? rule.disallow : []))
      : Array.isArray(robotRules.disallow)
        ? robotRules.disallow
        : [];
    for (const path of paths) {
      expect(
        disallow.some((prefix) => typeof prefix === 'string' && path.startsWith(prefix)),
        `robots.txt must not disallow ${path}`,
      ).toBe(false);
    }
  });
});
