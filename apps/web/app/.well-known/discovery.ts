import {
  catalog,
  listCollections,
  listedModels,
  listedSeries,
  modelProviders,
} from '@media-router/catalog';
import { generationOperations } from '@media-router/contracts/generation';
import { webEdition } from '@opengen/web-edition';
import webPackage from '../../package.json';
import { siteOrigin } from '../origin';

export const WELL_KNOWN_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600';
export const WELL_KNOWN_ALLOW_METHODS = 'GET, HEAD, OPTIONS';
export const WELL_KNOWN_ALLOW_HEADERS = 'Accept, Content-Type, MCP-Protocol-Version';

export const MCP_SERVER_CARD_SCHEMA_URL =
  'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';

export const API_CATALOG_CONTENT_TYPE =
  'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"';

export const GLAMA_CONNECTOR_SCHEMA_URL = 'https://glama.ai/mcp/schemas/connector.json';
export const GLAMA_SERVER_SCHEMA_URL = 'https://glama.ai/mcp/schemas/server.json';
export const DEFAULT_GLAMA_MAINTAINERS = ['lxa2b'] as const;

export const OPENGEN_REPOSITORY_URL = 'https://github.com/atomstobits/opengen';

/**
 * MCP protocol versions served natively by `/mcp` and `/mcp/readonly`
 * (dual-era modern stateless `2026-07-28` + legacy Streamable HTTP `2025-11-25`..`2024-10-07`).
 */
export const MCP_PROTOCOL_VERSIONS = [
  '2026-07-28',
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
  '2024-10-07',
] as const;

export interface McpToolSummary {
  name: string;
  title: string;
  description: string;
  access: 'public' | 'read' | 'generate';
  endpoints: readonly ('/mcp' | '/mcp/readonly')[];
}

/** The core tools, which every gateway has. */
export const MCP_TOOLS: readonly McpToolSummary[] = [
  {
    name: 'find_models',
    title: 'Find Media Models',
    description:
      'Search exact catalog variants or inspect curated factual image, video, audio, 3D, and world collections.',
    access: 'public',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'get_model',
    title: 'Inspect Model Schema & Pricing',
    description:
      'Inspect one exact model, alias, series, or route with effective schemas, regional privacy disclosures, and published pricing.',
    access: 'public',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'estimate_cost',
    title: 'Estimate Generation Cost',
    description:
      'Stateless dry-run single or batch (1-20) cost estimation and route eligibility check without spending.',
    access: 'public',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'search_docs',
    title: 'Search OpenGen Documentation',
    description:
      'Search OpenGen API, MCP, pricing, assets, webhooks, recovery, analytics, and privacy documentation.',
    access: 'public',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'balance',
    title: 'Check Workspace Balance',
    description: 'Read available and reserved workspace credit and funding status.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'job_get',
    title: 'Get or Wait for Generation Job',
    description:
      'Inspect, long-poll, or recover a private generation job by ID or idempotency key and refresh signed delivery URLs.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'job_preview',
    title: 'Preview Generation Job',
    description:
      'Render or refresh an interactive inline MCP App preview card for an existing workspace job.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'jobs_list',
    title: 'List Generation Jobs',
    description: 'List private workspace generation jobs newest-first with cursor pagination.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'assets_list',
    title: 'List Workspace Assets',
    description: 'List private workspace-owned uploaded or imported media assets.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'analytics',
    title: 'Get Workspace Usage Analytics',
    description:
      'Read bounded workspace usage, spend attribution, and per-route latency and reliability cohorts.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'media_task_get',
    title: 'Get Media Task Status',
    description:
      'Poll or retrieve a workspace-private media utility task and refresh private download links.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'world_session_get',
    title: 'Get or Recover World Session',
    description:
      'Read customer-safe status, deadline, playgroundUrl, and settlement for a workspace world session by ID or idempotencyKey.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'world_session_list',
    title: 'List World Sessions',
    description:
      'List recent workspace-private interactive world sessions newest-first with cursor pagination.',
    access: 'read',
    endpoints: ['/mcp/readonly', '/mcp'],
  },
  {
    name: 'generate',
    title: 'Submit Media Generation',
    description:
      'Submit one idempotent image, video, audio, or 3D generation job with explicit routing and spend bounds.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'job_cancel',
    title: 'Cancel Generation Job',
    description: 'Cancel a queued job or request upstream cancellation for a running job.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'upload_asset',
    title: 'Upload or Import Workspace Asset',
    description:
      'Ingest private workspace input media via HTTPS URL, prior job output, presigned PUT, or inline base64.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'upload_attachment',
    title: 'Import Chat Attachment',
    description:
      'Import a hosted-chat file attachment into private workspace storage without sending file bytes through LLM tokens.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'delete_asset',
    title: 'Delete Workspace Asset',
    description: 'Tombstone and delete a workspace-owned input asset key.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'purge_job_outputs',
    title: 'Purge Job Output Media',
    description:
      'Permanently delete archived output media bytes for a terminal settled generation job.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'inspect_video',
    title: 'Inspect Video Structure',
    description:
      'Analyze a workspace-owned private video for dimensions, codecs, shots, contact sheet, beats, and transcript.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'prepare_video_clip',
    title: 'Prepare Video or Audio Clip',
    description:
      'Trim clips, extract keyframes or audio stems, normalize audio, or remove backgrounds server-side.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'render_composition',
    title: 'Render Video Composition',
    description:
      'Assemble clips, audio tracks, and overlays into a private MP4 via timeline or headless HTML/CSS composition.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'diff_video',
    title: 'Diff Reference vs Candidate Video',
    description:
      'Compare a candidate video against a reference video with duration delta, SSIM/PSNR metrics, and a comparison sheet.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'check_blender_script',
    title: 'Check Blender Script',
    description:
      'Try a Blender script for free before paying for its render: pictures of the video, measured notes, and the line and the fix when it fails.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'world_session_create',
    title: 'Create Interactive World Session',
    description:
      'Create a bounded interactive world session in deferred-start status with a maxDurationSeconds wallet hold and clickable playgroundUrl.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
  {
    name: 'world_session_end',
    title: 'End Interactive World Session',
    description:
      'Stop an active or creating interactive world session immediately to halt upstream billing and release unused hold.',
    access: 'generate',
    endpoints: ['/mcp'],
  },
];

/** Every tool of this gateway: the core ones and those its edition adds. */
export const mcpTools = (): readonly McpToolSummary[] => [
  ...MCP_TOOLS,
  ...(webEdition.extraMcpTools ?? []),
];

export const MCP_RESOURCES = [
  {
    uri: 'ui://opengen/job-result',
    name: 'Private generation result',
    mimeType: 'text/html;profile=mcp-app',
    description: 'Sandboxed interactive MCP App preview card for workspace generation results.',
  },
  {
    uri: 'opengen://skill',
    name: 'OpenGen agent skill guide',
    mimeType: 'text/markdown',
    description: 'Safe discovery, cost estimation, upload, submit, and resume workflow guide.',
  },
  {
    uriTemplate: 'opengen://skills/{slug}',
    name: 'OpenGen workflow skills',
    mimeType: 'text/markdown',
    description: 'Installable OpenGen core and workflow feature skills.',
  },
  {
    uri: 'opengen://llms',
    name: 'OpenGen LLM index',
    mimeType: 'text/plain',
    description: 'Compact endpoint and discovery index (/llms.txt).',
  },
  {
    uri: 'opengen://pricing',
    name: 'OpenGen published route pricing',
    mimeType: 'application/json',
    description: 'Full canonical published route pricing table from @media-router/catalog.',
  },
  {
    uriTemplate: 'opengen://models/{provider}/{model}',
    name: 'OpenGen model schema and pricing',
    mimeType: 'application/json',
    description:
      'Effective canonical generation schemas, regional routes, and published pricing for one exact model.',
  },
] as const;

export const MCP_PROMPTS = [
  {
    name: 'generate-image',
    title: 'Generate an image safely',
    description:
      'Inspect model schema and pricing, check stateless cost estimate, confirm spend, and generate with single-call wait.',
  },
  {
    name: 'image-to-video',
    title: 'Animate an image into video',
    description:
      'Upload or reuse a private reference image, estimate cost, submit video generation, and follow via job_get.',
  },
  {
    name: 'troubleshoot-job',
    title: 'Diagnose an existing generation job',
    description: 'Inspect a job, check balance, and recover links without risking duplicate spend.',
  },
  {
    name: 'reverse-video',
    title: 'Reverse-engineer and recreate a video',
    description:
      'Ingest a reference video URL or upload, break it down into a shot-by-shot OpenGen generation plan, run a batch cost estimate, and generate with explicit spend approval.',
  },
  {
    name: 'blender-video',
    title: 'Make a video with a Blender script',
    description:
      'Write a Blender script, check it for free with pictures of the result, agree on the GPU price, then render the video.',
  },
] as const;

const GLAMA_CLAIM_RE = /^glama_claim_[A-Za-z0-9_-]{32}$/;
const GITHUB_HANDLE_RE = /^(?!.*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const SERVER_NAMESPACE_PREFIX_RE = /^[a-zA-Z0-9.-]+$/;

export function serviceVersion(): string {
  return webPackage.version;
}

/**
 * Returns a SEP-2127 reverse-DNS server name (`<namespace>/opengen`) matching
 * `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$` for every valid HTTP(S) origin including loopback.
 */
export function buildServerNamespace(origin: string): string {
  const hostname = new URL(origin).hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    /^\d+(?:\.\d+){3}$/.test(hostname) ||
    hostname.includes(':')
  ) {
    return 'localhost/opengen';
  }
  const labels = hostname.split('.').filter(Boolean);
  if (labels.length < 2) return 'localhost/opengen';
  const reversed = labels.reverse().join('.');
  if (!SERVER_NAMESPACE_PREFIX_RE.test(reversed) || reversed.length > 190) {
    return 'localhost/opengen';
  }
  return `${reversed}/opengen`;
}

export function getCatalogCoverage() {
  const models = listedModels();
  const modalities = [...new Set(models.map((model) => model.modality))].sort();
  return {
    models: models.length,
    series: listedSeries().length,
    routes: catalog.routes.length,
    activeRoutes: catalog.routes.filter((route) => route.status !== 'retired').length,
    servingProviders: catalog.providers.length,
    modelProviders: modelProviders.length,
    collections: listCollections().length,
    operations: [...generationOperations],
    modalities,
  };
}

/**
 * Builds a concise dynamic gateway summary strictly within the SEP-2127
 * ServerCard `description` limit (`maxLength: 100`).
 */
export function buildGatewayDescription(coverage: ReturnType<typeof getCatalogCoverage>): string {
  const candidate = `Open-source media generation API & MCP (${coverage.models} models, ${coverage.activeRoutes} routes, ${coverage.servingProviders} providers).`;
  if (candidate.length <= 100) return candidate;
  return `Open-source media generation API & MCP (${coverage.models} models, ${coverage.activeRoutes} routes).`;
}

export function buildWellKnownHeaders(
  contentType: string,
  extra?: Record<string, string>,
): Headers {
  return new Headers({
    'Content-Type': contentType,
    'Cache-Control': WELL_KNOWN_CACHE_CONTROL,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': WELL_KNOWN_ALLOW_METHODS,
    'Access-Control-Allow-Headers': WELL_KNOWN_ALLOW_HEADERS,
    'X-Content-Type-Options': 'nosniff',
    ...(extra ?? {}),
  });
}

export function wellKnownJsonResponse(
  payload: unknown,
  method: 'GET' | 'HEAD',
  options?: {
    contentType?: string;
    extraHeaders?: Record<string, string>;
  },
): Response {
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  const headers = buildWellKnownHeaders(
    options?.contentType ?? 'application/json; charset=utf-8',
    options?.extraHeaders,
  );
  if (method === 'HEAD') {
    headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
    return new Response(null, { status: 200, headers });
  }
  return new Response(body, { status: 200, headers });
}

export function wellKnownOptionsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': WELL_KNOWN_ALLOW_METHODS,
      'Access-Control-Allow-Headers': WELL_KNOWN_ALLOW_HEADERS,
      'Access-Control-Max-Age': '600',
      'Cache-Control': WELL_KNOWN_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function buildMcpServerCard(origin = siteOrigin()) {
  const version = serviceVersion();
  const coverage = getCatalogCoverage();
  const tools = mcpTools();
  const publicToolsCount = tools.filter((tool) => tool.access === 'public').length;
  const readonlyToolsCount = tools.filter((tool) =>
    tool.endpoints.some((endpoint) => endpoint === '/mcp/readonly'),
  ).length;

  return {
    $schema: MCP_SERVER_CARD_SCHEMA_URL,
    version,
    protocolVersion: MCP_PROTOCOL_VERSIONS[0],
    supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
    name: buildServerNamespace(origin),
    title: 'OpenGen',
    description: buildGatewayDescription(coverage),
    serverInfo: {
      name: 'opengen',
      title: 'OpenGen MCP Server',
      version,
    },
    websiteUrl: `${origin}/docs/mcp`,
    documentationUrl: `${origin}/docs/mcp`,
    repository: {
      source: 'github',
      url: OPENGEN_REPOSITORY_URL,
    },
    icons: [
      {
        src: `${origin}/brand/opengen-mark-on-light.png`,
        mimeType: 'image/png',
        sizes: ['512x512'],
        theme: 'light',
      },
      {
        src: `${origin}/brand/opengen-mark-on-dark.png`,
        mimeType: 'image/png',
        sizes: ['512x512'],
        theme: 'dark',
      },
    ],
    transport: {
      type: 'streamable-http',
      endpoint: `${origin}/mcp`,
      supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
    },
    remotes: [
      {
        type: 'streamable-http',
        url: `${origin}/mcp`,
        supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
        extensionsInfo: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: ['text/html;profile=mcp-app'],
          },
        },
        authentication: {
          required: true,
          schemes: ['oauth2', 'bearer'],
          oauthProtectedResource: `${origin}/.well-known/oauth-protected-resource/mcp`,
          oauthAuthorizationServer: `${origin}/.well-known/oauth-authorization-server`,
          scopes: ['read', 'generate'],
        },
        toolCount: tools.length,
      },
      {
        type: 'streamable-http',
        url: `${origin}/mcp/readonly`,
        supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
        extensionsInfo: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: ['text/html;profile=mcp-app'],
          },
        },
        authentication: {
          required: false,
          schemes: ['none', 'oauth2', 'bearer'],
          oauthProtectedResource: `${origin}/.well-known/oauth-protected-resource/mcp/readonly`,
          oauthAuthorizationServer: `${origin}/.well-known/oauth-authorization-server`,
          scopes: ['read'],
        },
        toolCount: readonlyToolsCount,
        publicToolCount: publicToolsCount,
      },
    ],
    authentication: {
      required: false,
      schemes: ['oauth2', 'bearer'],
      oauth2: {
        authorizationServerMetadata: `${origin}/.well-known/oauth-authorization-server`,
        protectedResourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp`,
        readonlyProtectedResourceMetadata: `${origin}/.well-known/oauth-protected-resource/mcp/readonly`,
        dynamicClientRegistration: true,
        pkce: ['S256'],
        scopes: ['read', 'generate'],
      },
      bearer: {
        header: 'Authorization',
        scheme: 'Bearer',
        docsUrl: `${origin}/docs/authentication`,
      },
    },
    capabilities: {
      tools: { listChanged: false },
      resources: { listChanged: false },
      prompts: { listChanged: false },
      extensions: {
        'io.modelcontextprotocol/ui': {
          mimeTypes: ['text/html;profile=mcp-app'],
        },
      },
    },
    catalog: coverage,
    tools: tools.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      access: tool.access,
      endpoints: tool.endpoints.map((endpoint) => `${origin}${endpoint}`),
    })),
    resources: MCP_RESOURCES.map((resource) => ({ ...resource })),
    prompts: MCP_PROMPTS.map((prompt) => ({ ...prompt })),
    discovery: {
      mcpPointer: `${origin}/.well-known/mcp.json`,
      apiCatalog: `${origin}/.well-known/api-catalog`,
      openapi: `${origin}/openapi.json`,
      llmsTxt: `${origin}/llms.txt`,
      skill: `${origin}/skill.md`,
    },
  };
}

export function buildMcpPointerDocument(origin = siteOrigin()) {
  const version = serviceVersion();
  const coverage = getCatalogCoverage();

  return {
    name: buildServerNamespace(origin),
    title: 'OpenGen',
    version,
    protocolVersion: MCP_PROTOCOL_VERSIONS[0],
    supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
    description: buildGatewayDescription(coverage),
    serverCard: `${origin}/.well-known/mcp/server-card.json`,
    websiteUrl: `${origin}/docs/mcp`,
    documentationUrl: `${origin}/docs/mcp`,
    llmsTxtUrl: `${origin}/llms.txt`,
    transport: {
      type: 'streamable-http',
      endpoint: `${origin}/mcp`,
    },
    endpoints: {
      mcp: `${origin}/mcp`,
      readonly: `${origin}/mcp/readonly`,
    },
    remotes: [
      {
        type: 'streamable-http',
        url: `${origin}/mcp`,
        supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
        authentication: 'oauth2',
      },
      {
        type: 'streamable-http',
        url: `${origin}/mcp/readonly`,
        supportedProtocolVersions: [...MCP_PROTOCOL_VERSIONS],
        authentication: 'optional',
      },
    ],
    oauth: {
      authorizationServer: `${origin}/.well-known/oauth-authorization-server`,
      protectedResource: `${origin}/.well-known/oauth-protected-resource/mcp`,
      readonlyProtectedResource: `${origin}/.well-known/oauth-protected-resource/mcp/readonly`,
    },
    capabilities: {
      tools: { listChanged: false },
      resources: { listChanged: false },
      prompts: { listChanged: false },
    },
    catalog: {
      models: coverage.models,
      routes: coverage.routes,
      servingProviders: coverage.servingProviders,
      operations: coverage.operations.length,
    },
    links: {
      serverCard: `${origin}/.well-known/mcp/server-card.json`,
      docs: `${origin}/docs/mcp`,
      llms: `${origin}/llms.txt`,
      openapi: `${origin}/openapi.json`,
      apiCatalog: `${origin}/.well-known/api-catalog`,
      skill: `${origin}/skill.md`,
    },
  };
}

export function buildApiCatalogDocument(origin = siteOrigin()) {
  return {
    linkset: [
      {
        anchor: `${origin}/v1`,
        'service-desc': [
          {
            href: `${origin}/openapi.json`,
            type: 'application/openapi+json',
          },
        ],
        'service-doc': [
          {
            href: `${origin}/docs/api`,
            type: 'text/html',
          },
          {
            href: `${origin}/docs/api.md`,
            type: 'text/markdown',
          },
        ],
        status: [
          {
            href: `${origin}/health`,
            type: 'application/json',
          },
        ],
      },
      {
        anchor: `${origin}/mcp`,
        'service-desc': [
          {
            href: `${origin}/.well-known/mcp/server-card.json`,
            type: 'application/json',
          },
        ],
        'service-doc': [
          {
            href: `${origin}/docs/mcp`,
            type: 'text/html',
          },
          {
            href: `${origin}/docs/mcp.md`,
            type: 'text/markdown',
          },
        ],
        'service-meta': [
          {
            href: `${origin}/.well-known/oauth-protected-resource/mcp`,
            type: 'application/json',
          },
        ],
        status: [
          {
            href: `${origin}/health`,
            type: 'application/json',
          },
        ],
      },
      {
        anchor: `${origin}/mcp/readonly`,
        'service-desc': [
          {
            href: `${origin}/.well-known/mcp/server-card.json`,
            type: 'application/json',
          },
        ],
        'service-doc': [
          {
            href: `${origin}/docs/mcp`,
            type: 'text/html',
          },
          {
            href: `${origin}/docs/mcp.md`,
            type: 'text/markdown',
          },
        ],
        'service-meta': [
          {
            href: `${origin}/.well-known/oauth-protected-resource/mcp/readonly`,
            type: 'application/json',
          },
        ],
        status: [
          {
            href: `${origin}/health`,
            type: 'application/json',
          },
        ],
      },
    ],
  };
}

export type GlamaDocument =
  | {
      $schema: typeof GLAMA_CONNECTOR_SCHEMA_URL;
      claim: string | string[];
    }
  | {
      $schema: typeof GLAMA_CONNECTOR_SCHEMA_URL;
      maintainers: Array<{ email: string }>;
    }
  | {
      $schema: typeof GLAMA_SERVER_SCHEMA_URL;
      maintainers: string[];
    };

function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * Builds `/.well-known/glama.json` in strict compliance with Glama's live JSON Schemas:
 * - When `OPENGEN_GLAMA_CLAIM` carries 1..20 opaque `glama_claim_...` tokens, emits
 *   `$schema: connector.json` with `claim` (Glama's current domain verification flow).
 * - Otherwise, when `OPENGEN_GLAMA_MAINTAINERS` explicitly supplies operator email(s),
 *   emits `$schema: connector.json` with legacy `maintainers: [{ email }]` objects.
 * - Otherwise, emits `$schema: server.json` with public GitHub maintainer handle(s)
 *   (configured via `OPENGEN_GLAMA_MAINTAINERS` or defaulting to `["lxa2b"]`), matching
 *   the repository root `glama.json` without exposing personal emails or secrets.
 */
export function buildGlamaDocument(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GlamaDocument {
  const claims = parseCsvList(env.OPENGEN_GLAMA_CLAIM)
    .filter((token) => GLAMA_CLAIM_RE.test(token))
    .slice(0, 20);
  if (claims.length === 1) {
    return {
      $schema: GLAMA_CONNECTOR_SCHEMA_URL,
      claim: claims[0]!,
    };
  }
  if (claims.length > 1) {
    return {
      $schema: GLAMA_CONNECTOR_SCHEMA_URL,
      claim: claims,
    };
  }

  const rawMaintainers = parseCsvList(env.OPENGEN_GLAMA_MAINTAINERS);
  if (rawMaintainers.length > 0) {
    const validEmails = rawMaintainers.filter(
      (value) => value.length <= 254 && EMAIL_RE.test(value),
    );
    if (validEmails.length === rawMaintainers.length) {
      const normalizedEmails = [...new Set(validEmails.map((email) => email.toLowerCase()))];
      return {
        $schema: GLAMA_CONNECTOR_SCHEMA_URL,
        maintainers: normalizedEmails.map((email) => ({ email })),
      };
    }
    const validHandles = rawMaintainers.filter((value) => GITHUB_HANDLE_RE.test(value));
    if (validHandles.length > 0) {
      return {
        $schema: GLAMA_SERVER_SCHEMA_URL,
        maintainers: validHandles,
      };
    }
  }

  return {
    $schema: GLAMA_SERVER_SCHEMA_URL,
    maintainers: [...DEFAULT_GLAMA_MAINTAINERS],
  };
}
