import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { catalog, listCollections, modelProviders, modelSeries } from '@media-router/catalog';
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
  WELL_KNOWN_CACHE_CONTROL,
  buildGlamaDocument,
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
  GET as agentCardGet,
  HEAD as agentCardHead,
  OPTIONS as agentCardOptions,
  dynamic as agentCardDynamic,
} from '../apps/web/app/.well-known/agent-card.json/route';
import {
  GET as agentLegacyGet,
  HEAD as agentLegacyHead,
  OPTIONS as agentLegacyOptions,
  dynamic as agentLegacyDynamic,
} from '../apps/web/app/.well-known/agent.json/route';
import {
  GET as mcpPointerGet,
  HEAD as mcpPointerHead,
  OPTIONS as mcpPointerOptions,
  dynamic as mcpPointerDynamic,
} from '../apps/web/app/.well-known/mcp.json/route';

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
    expect(agentCardDynamic).toBe('force-dynamic');
    expect(agentLegacyDynamic).toBe('force-dynamic');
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
        path: '/.well-known/agent-card.json',
        get: agentCardGet,
        head: agentCardHead,
        options: agentCardOptions,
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

    // Legacy /.well-known/agent.json redirects permanently (308) to /.well-known/agent-card.json.
    for (const res of [agentLegacyGet(), agentLegacyHead()]) {
      expect(res.status).toBe(308);
      expect(res.headers.get('location')).toBe('https://opengen.dev/.well-known/agent-card.json');
      expect(res.headers.get('link')).toBe(
        '<https://opengen.dev/.well-known/agent-card.json>; rel="canonical"',
      );
      expectPublicCacheAndCorsHeaders(res);
      expect(await res.text()).toBe('');
    }
    const legacyOpt = agentLegacyOptions();
    expect(legacyOpt.status).toBe(204);
    expectPublicCacheAndCorsHeaders(legacyOpt);
  });

  it('serves SEP-1649/2127 /.well-known/mcp/server-card.json in exact parity with live Fastify MCP and catalog', async () => {
    const app = await buildApp({
      publicUrl: 'https://opengen.dev',
      apiToken: 'discovery-parity-token',
      env: { NODE_ENV: 'test' },
    });
    try {
      const card = (await serverCardGet().json()) as {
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

      const health = (await app.inject({ method: 'GET', url: '/health' })).json() as {
        version: string;
      };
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
        models: catalog.models.length,
        series: modelSeries.length,
        routes: catalog.routes.length,
        activeRoutes: catalog.routes.filter((route) => route.status !== 'retired').length,
        servingProviders: catalog.providers.length,
        modelProviders: modelProviders.length,
        collections: listCollections().length,
        operations: [...generationOperations],
        modalities: [...new Set(catalog.models.map((m) => m.modality))].sort(),
      });
      expect(card.description).toContain(`${catalog.models.length} exact models`);
      expect(card.description).toContain(`${catalog.routes.length} documented regional routes`);
      expect(card.description).toContain(`${catalog.providers.length} serving providers`);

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
          .filter((tool) => tool.endpoints.includes('https://opengen.dev/mcp/readonly'))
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

  it('serves spec-compliant A2A /.well-known/agent-card.json and compact /.well-known/mcp.json', async () => {
    const agentCard = (await agentCardGet().json()) as {
      name: string;
      description: string;
      version: string;
      url: string;
      iconUrl: string;
      documentationUrl: string;
      provider: { organization: string; url: string };
      supportedInterfaces: Array<{ url: string; protocolBinding: string; protocolVersion: string }>;
      capabilities: {
        streaming: boolean;
        pushNotifications: boolean;
        stateTransitionHistory: boolean;
      };
      securitySchemes: Record<string, unknown>;
      defaultInputModes: string[];
      defaultOutputModes: string[];
      skills: Array<{
        id: string;
        name: string;
        description: string;
        tags: string[];
        examples: string[];
        inputModes: string[];
        outputModes: string[];
      }>;
    };

    expect(agentCard.name).toBe('OpenGen');
    expect(agentCard.url).toBe('https://opengen.dev/mcp');
    expect(agentCard.documentationUrl).toBe('https://opengen.dev/docs/mcp');
    expect(agentCard.provider).toEqual({ organization: 'OpenGen', url: 'https://opengen.dev' });
    expect(agentCard.supportedInterfaces.map((item) => item.url)).toEqual([
      'https://opengen.dev/mcp',
      'https://opengen.dev/mcp/readonly',
      'https://opengen.dev/v1',
    ]);
    expect(agentCard.capabilities).toEqual({
      streaming: true,
      pushNotifications: true,
      stateTransitionHistory: false,
    });
    expect(agentCard.defaultInputModes.length).toBeGreaterThan(0);
    expect(agentCard.defaultOutputModes.length).toBeGreaterThan(0);
    expect(agentCard.skills.length).toBeGreaterThanOrEqual(3);
    expect(agentCard.securitySchemes).toHaveProperty('oauth2');
    expect(agentCard.securitySchemes).toHaveProperty('bearerAuth');
    expect(agentCard.description).toContain('https://opengen.dev/llms.txt');

    const pointer = (await mcpPointerGet().json()) as {
      name: string;
      serverCard: string;
      documentationUrl: string;
      llmsTxtUrl: string;
      endpoints: { mcp: string; readonly: string };
      remotes: Array<{ type: string; url: string }>;
      links: Record<string, string>;
    };
    expect(pointer.name).toBe('dev.opengen/opengen');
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
  });

  it('derives every URL and namespace from siteOrigin() without hardcoding opengen.dev or leaking EE details', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://media.example.com');
    expect(buildServerNamespace('https://media.example.com')).toBe('com.example.media/opengen');
    expect(buildServerNamespace('http://127.0.0.1:4320')).toBe('opengen');
    expect(buildServerNamespace('http://localhost:4320')).toBe('opengen');

    const payloads = await Promise.all([
      serverCardGet().text(),
      apiCatalogGet().text(),
      glamaGet().text(),
      agentCardGet().text(),
      mcpPointerGet().text(),
    ]);

    for (const raw of payloads) {
      expect(raw).not.toContain('opengen.dev');
      expect(raw).not.toMatch(/stripe|posthog|@opengen\/ee/i);
    }
    expect(payloads[0]).toContain('https://media.example.com/mcp');
    expect(payloads[0]).toContain('"name": "com.example.media/opengen"');
    expect(payloads[1]).toContain('https://media.example.com/openapi.json');
    expect(payloads[3]).toContain('https://media.example.com/docs/mcp');
    expect(payloads[4]).toContain('https://media.example.com/llms.txt');

    const redirect = agentLegacyGet();
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get('location')).toBe(
      'https://media.example.com/.well-known/agent-card.json',
    );
  });

  it('keeps all /.well-known/* manifest paths unblocked by proxy matcher and crawlable in robots.txt', () => {
    const paths = [
      '/.well-known/mcp/server-card.json',
      '/.well-known/api-catalog',
      '/.well-known/glama.json',
      '/.well-known/agent-card.json',
      '/.well-known/agent.json',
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
