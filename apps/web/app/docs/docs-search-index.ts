import { catalog, getModelRoutes, listedModels, seriesHref } from '@media-router/catalog';
import { lifecycleLabel } from '@media-router/contracts/route-helpers';
import { DOC_PAGES, type DocSection, type DocsSearchItem } from '@media-router/docs';
import { siteOrigin } from '../seo';
import { buildBaselineEndpoints, endpointAnchor } from './api/baseline';
import { agentClients } from './clients/clients';
import { connectActions } from './clients/connect-actions';

const SECTION_LABELS: Record<DocSection, string> = {
  'getting-started': 'Getting Started',
  concepts: 'Core Concepts',
  guides: 'Guides',
  reference: 'Reference',
};

export const MCP_TOOLS: readonly {
  name: string;
  summary: string;
  keywords: readonly string[];
  access: string;
}[] = [
  {
    name: 'find_models',
    summary: 'Find models by task, provider or region, or browse a collection.',
    keywords: ['mcp', 'catalog', 'models', 'collections', 'search', 'readonly', 'public'],
    access: 'MCP Tool · Public Read-Only',
  },
  {
    name: 'get_model',
    summary:
      'Inspect one exact model, series, or route in a single call with canonical schemas, regional routes, privacy disclosures, and pricing.',
    keywords: ['mcp', 'schema', 'model', 'routes', 'pricing', 'privacy', 'readonly', 'public'],
    access: 'MCP Tool · Public Read-Only',
  },
  {
    name: 'estimate_cost',
    summary: 'Check the cost and available routes for an exact request. No credits are reserved.',
    keywords: ['mcp', 'estimate', 'cost', 'pricing', 'dry-run', 'readonly', 'public'],
    access: 'MCP Tool · Public Read-Only',
  },
  {
    name: 'search_docs',
    summary:
      'Search OpenGen API, MCP, webhook verification, upload, pricing, recovery, and CLI documentation. Public on /mcp/readonly.',
    keywords: ['mcp', 'docs', 'documentation', 'search', 'readonly', 'public'],
    access: 'MCP Tool · Public Read-Only',
  },
  {
    name: 'balance',
    summary: 'Read the authenticated workspace available and reserved USD credit balance.',
    keywords: ['mcp', 'balance', 'credit', 'billing', 'workspace', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'analytics',
    summary:
      'Read bounded workspace usage, spend (settledMicros, heldMicros), and per-model/route reliability and latency cohorts.',
    keywords: ['mcp', 'analytics', 'spend', 'latency', 'usage', 'p50', 'p95', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'job_get',
    summary:
      'Check job status, recover an uncertain submission or refresh a private download link.',
    keywords: ['mcp', 'job', 'status', 'poll', 'recover', 'idempotency', 'outputs', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'job_preview',
    summary:
      'Render or refresh the interactive inline MCP App preview card once for an existing generation job ID.',
    keywords: [
      'mcp',
      'job',
      'preview',
      'card',
      'video',
      'image',
      'audio',
      '3d',
      'glb',
      'play',
      'readonly',
    ],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'jobs_list',
    summary:
      'List recent private generation jobs in the authenticated workspace with cursor pagination and filters.',
    keywords: ['mcp', 'jobs', 'generations', 'history', 'list', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'assets_list',
    summary:
      'List private workspace-owned uploaded or imported input assets with cursor pagination.',
    keywords: ['mcp', 'assets', 'uploads', 'media', 'list', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'media_task_get',
    summary: 'Check a media utility task and refresh its private download links.',
    keywords: ['mcp', 'media', 'task', 'status', 'poll', 'video', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'generate',
    summary:
      'Submit one billable image, video, audio, or 3D generation with an explicit idempotencyKey and spend cap.',
    keywords: [
      'mcp',
      'generate',
      'create',
      'image',
      'video',
      'audio',
      '3d',
      'glb',
      'idempotency',
      'billable',
    ],
    access: 'MCP Tool · Write',
  },
  {
    name: 'world_session_create',
    summary:
      'Create a bounded real-time interactive world session with deferred upstream start and a Playground handoff link.',
    keywords: ['mcp', 'world', 'session', 'genie', 'webrtc', 'interactive', 'create', 'billable'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'world_session_get',
    summary: 'Inspect one private world session by ID or recover it by idempotencyKey.',
    keywords: ['mcp', 'world', 'session', 'status', 'recover', 'idempotency', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'world_session_list',
    summary: 'List recent private workspace world sessions with cursor pagination and filters.',
    keywords: ['mcp', 'world', 'sessions', 'history', 'list', 'readonly'],
    access: 'MCP Tool · Read-Only',
  },
  {
    name: 'world_session_end',
    summary: 'End an active or creating world session immediately to stop billing.',
    keywords: ['mcp', 'world', 'session', 'end', 'stop', 'cancel', 'billing'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'job_cancel',
    summary: 'Request cancellation of an in-flight generation job.',
    keywords: ['mcp', 'cancel', 'job', 'stop', 'abort'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'purge_job_outputs',
    summary:
      'Permanently purge archived private output media bytes for a terminal job while preserving job metadata and billing history.',
    keywords: ['mcp', 'purge', 'delete', 'outputs', 'privacy', 'retention'],
    access: 'MCP Tool · Destructive',
  },
  {
    name: 'upload_asset',
    summary:
      'Upload, import by public HTTPS URL, reuse a prior job output, prepare/complete a presigned PUT (up to 100 MiB), or send <= 64 KiB inline base64.',
    keywords: ['mcp', 'upload', 'asset', 'presign', 'import', 'media', 'input'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'upload_attachment',
    summary: 'Save a chat attachment to the workspace and get a reusable asset key.',
    keywords: ['mcp', 'attachment', 'upload', 'chat', 'chatgpt', 'claude', 'asset'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'delete_asset',
    summary:
      'Delete (tombstone) a workspace-owned input asset key, immediately blocking new admissions while preserving active job pins.',
    keywords: ['mcp', 'delete', 'asset', 'remove', 'tombstone'],
    access: 'MCP Tool · Destructive',
  },
  {
    name: 'inspect_video',
    summary:
      'Analyze a private workspace video for dimensions, codecs, shots, a contact sheet, beats and a transcript.',
    keywords: ['mcp', 'media', 'inspect', 'video', 'shots', 'transcript', 'reverse video'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'prepare_video_clip',
    summary: 'Trim a clip, extract a frame or audio, normalize audio or remove a background.',
    keywords: ['mcp', 'media', 'trim', 'clip', 'frame', 'audio', 'background'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'render_composition',
    summary: 'Assemble clips, audio tracks and overlays into a private MP4.',
    keywords: ['mcp', 'media', 'render', 'timeline', 'composition', 'captions', 'mp4'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'diff_video',
    summary: 'Compare a candidate video with a reference video, with metrics and a contact sheet.',
    keywords: ['mcp', 'media', 'compare', 'diff', 'video', 'ssim', 'psnr'],
    access: 'MCP Tool · Write',
  },
  {
    name: 'check_blender_script',
    summary:
      'Try a Blender script for free before its render: pictures, measured notes and what to repair.',
    keywords: ['mcp', 'media', 'blender', 'script', 'bpy', 'check', 'preview', '3d'],
    access: 'MCP Tool · Write',
  },
];

export function buildDocsSearchIndex(): DocsSearchItem[] {
  const cleanOrigin = siteOrigin().replace(/\/$/, '');
  const items: DocsSearchItem[] = [
    {
      id: 'hub:/docs',
      kind: 'doc',
      title: 'Documentation Hub',
      path: '/docs',
      section: 'Getting Started',
      summary:
        'Start with raw HTTP quickstart, interactive API explorer, MCP & client guides, operation walkthroughs, and self-hosting docs.',
      keywords: ['docs', 'home', 'hub', 'quickstart', 'overview', 'reference'],
    },
    {
      id: 'hub:/docs/api',
      kind: 'api',
      title: 'Interactive OpenAPI 3.1 Reference',
      path: '/docs/api',
      section: 'Reference',
      summary:
        'Browse all 39 public REST API endpoints across 8 groups with schemas, parameters, and cURL, TypeScript, and Python examples.',
      keywords: ['openapi', 'swagger', 'rest', 'api', 'endpoints', 'reference', 'http'],
    },
    {
      id: 'hub:/docs/clients',
      kind: 'client',
      title: 'Connect an Agent, CLI & API',
      path: '/docs/clients',
      section: 'Agent Clients',
      summary:
        'A button, command or address for every assistant, with dated evidence of which ones we tested.',
      keywords: [
        ...['agents', 'clients', 'mcp', 'oauth', 'cli', 'setup', 'connectors', 'vscode'],
        ...connectActions(cleanOrigin).map(({ name }) => name),
      ],
    },
  ];

  for (const [title, path, summary, aliases] of [
    [
      '429',
      '/docs/errors#429',
      'Rate limited. Check Retry-After before retrying a read.',
      'rate limits rate_limited',
    ],
    [
      'maxCostMicros',
      '/docs/pricing-and-analytics#what-do-the-estimate-and-spending-limit-mean',
      'Set a spending limit in micro-USD.',
      'recommendedMaxCostMicros spending cap',
    ],
    [
      'Compare providers',
      '/docs/pricing-and-analytics#compare',
      'Compare image, video and speech prices for the same input.',
      'cheapest video pricing provider pricing',
    ],
    [
      'API key',
      '/docs/authentication',
      'Get a workspace key and choose scopes.',
      'api keys access',
    ],
    [
      'Insufficient credits',
      '/docs/errors#http-status-codes-and-api-error-codes',
      'Check the workspace balance and approved spending limit.',
      '402 insufficient_balance budget_exceeded',
    ],
    [
      'Migration guides',
      '/docs/faq#how-do-i-migrate-an-existing-integration',
      'Prepare to move from fal.ai, Replicate or OpenRouter.',
      'migrate fal replicate openrouter',
    ],
  ] as const)
    items.push({
      id: 'answer:' + title,
      kind: 'doc',
      title,
      path,
      summary,
      section: 'Quick answers',
      keywords: [aliases],
    });
  for (const page of DOC_PAGES) {
    const isGuide = page.frontmatter.section === 'guides';
    items.push({
      id: `doc:${page.frontmatter.path}`,
      kind: isGuide ? 'guide' : 'doc',
      title: page.frontmatter.h1,
      path: page.frontmatter.path,
      section: SECTION_LABELS[page.frontmatter.section] ?? 'Docs',
      summary: page.frontmatter.summary.replaceAll('{{ORIGIN}}', cleanOrigin),
      keywords: [
        ...page.frontmatter.keywords,
        ...new Set(page.bodyMarkdown.toLowerCase().match(/[a-z0-9_][a-z0-9_.-]{2,}/g) ?? []),
        page.frontmatter.slug,
        page.frontmatter.mcpTopic,
        ...(page.frontmatter.supportedOperation ? [page.frontmatter.supportedOperation] : []),
        ...page.headings.map((heading) => heading.text),
      ],
    });
  }

  for (const client of agentClients) {
    items.push({
      id: `client:${client.slug}`,
      kind: 'client',
      title: `${client.name} setup`,
      path: `/docs/clients/${client.slug}`,
      section: `Agent Clients · ${client.kind}`,
      summary: client.summary,
      keywords: [
        client.slug,
        client.name,
        client.kind,
        client.approach,
        ...(client.verification ? [client.verification.badge, client.verification.cardLabel] : []),
      ],
    });
  }

  for (const endpoint of buildBaselineEndpoints()) {
    const anchor = endpointAnchor(endpoint);
    items.push({
      id: `api:${endpoint.id}`,
      kind: 'api',
      title: `${endpoint.method} ${endpoint.path}`,
      path: `/docs/api#${anchor}`,
      section: `REST API · ${endpoint.tags.join(', ')}`,
      summary: endpoint.summary,
      keywords: [
        endpoint.method,
        endpoint.path,
        ...(endpoint.operationId ? [endpoint.operationId] : []),
        ...endpoint.tags,
        endpoint.publicAccess ? 'public' : 'authenticated',
      ],
    });
  }

  for (const tool of MCP_TOOLS) {
    items.push({
      id: `mcp:${tool.name}`,
      kind: 'mcp',
      title: tool.name,
      path: '/docs/mcp#' + tool.name,
      section: tool.access,
      summary: tool.summary,
      keywords: [tool.name, ...tool.keywords],
    });
  }

  for (const model of listedModels()) {
    const routes = getModelRoutes(model.id, catalog);
    const operations = Array.from(new Set(routes.flatMap((route) => route.operations)));
    const href = seriesHref(model.id) ?? '/models';
    items.push({
      id: `model:${model.id}`,
      kind: 'model',
      title: model.name,
      path: href,
      section: [
        `Model · ${model.creator} (${model.modality})`,
        ...(model.lifecycle ? [lifecycleLabel(model.lifecycle)] : []),
      ].join(' · '),
      summary: model.description,
      keywords: [
        model.id,
        model.creator,
        model.modality,
        model.openness,
        ...model.aliases,
        ...operations,
      ],
    });
  }

  return items;
}
