import { operationTargets, type OperationId } from '@media-router/contracts';
import type { ExplorerEndpoint, HttpMethod } from './snippets';

export const API_TAG_ORDER = [
  'models',
  'pricing',
  'generations',
  'assets',
  'media',
  'webhooks',
  'account',
] as const;

export const API_TAG_LABELS: Record<string, string> = {
  models: 'Models & Catalog',
  pricing: 'Pricing & Estimates',
  generations: 'Generations & Jobs',
  assets: 'Private Assets',
  media: 'Media Processing',
  webhooks: 'Webhooks',
  account: 'Account & Health',
};

export function endpointAnchor(endpoint: {
  operationId?: string;
  method: string;
  path: string;
}): string {
  if (endpoint.operationId) {
    return endpoint.operationId.replace(/[^a-zA-Z0-9._-]+/g, '-');
  }
  return `${endpoint.method.toLowerCase()}-${endpoint.path
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`;
}

const PUBLIC_DEVELOPER_OPERATIONS: readonly OperationId[] = [
  'models.list',
  'models.get',
  'models.schema',
  'collections.list',
  'collections.get',
  'routes.list',
  'pricing.list',
  'pricing.estimate',
  'pricing.estimateBatch',
  'media.generate',
  'jobs.list',
  'jobs.lookup',
  'jobs.get',
  'jobs.status',
  'jobs.cancel',
  'jobs.purgeOutputs',
  'assets.create',
  'assets.complete',
  'assets.get',
  'assets.delete',
  'media.inspect',
  'media.prepareClip',
  'media.render',
  'media.diff',
  'media.lookupTask',
  'media.getTask',
  'balance.get',
  'analytics.get',
];

const OPERATION_SUMMARIES: Partial<Record<OperationId, string>> = {
  'models.list': 'List and search exact model variants (compact default; ?expand=schemas)',
  'models.get': 'Inspect one exact model, its schemas, regional routes, and published pricing',
  'models.schema': 'Read canonical JSON input schema and limits for a model and operation',
  'collections.list': 'List curated capability collections across image, video, and audio',
  'collections.get': 'Inspect one capability collection and its member variants',
  'routes.list': 'List regional serving routes with privacy and residency disclosures',
  'pricing.list': 'List source-linked published micro-USD tariffs per route',
  'pricing.estimate': 'Estimate generation cost and route eligibility without reserving credit',
  'pricing.estimateBatch':
    'Estimate aggregate cost and route eligibility for 1–20 generation requests without reserving credit',
  'media.generate': 'Submit a billable generation once with an Idempotency-Key',
  'jobs.list': 'List recent private generation jobs in the authenticated workspace',
  'jobs.lookup': 'Recover an admitted job by its original Idempotency-Key',
  'jobs.get': 'Read full job details and refresh temporary private output download links',
  'jobs.status': 'Poll or long-poll compact job status (?afterRevision, ?waitMs)',
  'jobs.cancel': 'Request cancellation of an in-flight generation job',
  'jobs.purgeOutputs': 'Permanently purge archived output media bytes for a terminal job',
  'assets.create': 'Upload, import by HTTPS URL, reuse a job output, or prepare a presigned PUT',
  'assets.complete': 'Finalize a presigned single-PUT input asset upload',
  'assets.get': 'List workspace-owned input assets or inspect one asset by key',
  'assets.delete': 'Tombstone a workspace-owned input asset (?key= or JSON { key })',
  'media.inspect': 'Inspect a private video for shots, contact sheet, beats, and transcript',
  'media.prepareClip': 'Trim, extract frame or audio, or normalize audio',
  'media.render': 'Assemble and composite clips, audio, and HTML/CSS/SVG overlays into MP4',
  'media.diff': 'Compare a candidate video against a reference video with SSIM/PSNR and diff sheet',
  'media.lookupTask':
    'Recover an admitted private media utility task by its original Idempotency-Key',
  'media.getTask':
    'Read or wait for a private media utility task and refresh output download links',
  'balance.get': 'Inspect available and reserved workspace credit in micro-USD',
  'analytics.get': 'Read bounded workspace spend, usage, and latency/reliability cohorts',
};

const PUBLIC_OPERATIONS = new Set<string>([
  'models.list',
  'models.get',
  'models.schema',
  'collections.list',
  'collections.get',
  'routes.list',
  'pricing.list',
  'pricing.estimate',
  'pricing.estimateBatch',
]);

const IDEMPOTENT_OPERATIONS = new Set<string>([
  'media.generate',
  'media.inspect',
  'media.prepareClip',
  'media.render',
  'media.diff',
]);
const OPTIONAL_IDEMPOTENT_OPERATIONS = new Set<string>(['assets.create']);

const BODYLESS_OPERATIONS = new Set<string>(['jobs.cancel']);

const BASELINE_QUERY_PARAMS: Partial<Record<OperationId, ExplorerEndpoint['parameters']>> = {
  'models.schema': [
    {
      name: 'modelId',
      in: 'query',
      required: true,
      schemaType: 'string',
      description: 'Exact catalog model ID (for example openai/gpt-image-2).',
    },
    {
      name: 'operation',
      in: 'query',
      required: true,
      schemaType: 'string',
      description: 'Generation operation supported by the model (for example text-to-image).',
    },
  ],
  'jobs.lookup': [
    {
      name: 'idempotencyKey',
      in: 'query',
      required: true,
      schemaType: 'string',
      description: 'Original Idempotency-Key persisted prior to submission.',
    },
  ],
  'media.lookupTask': [
    {
      name: 'idempotencyKey',
      in: 'query',
      required: true,
      schemaType: 'string',
      description: 'Original Idempotency-Key persisted prior to media task submission.',
    },
  ],
  'assets.delete': [
    {
      name: 'key',
      in: 'query',
      required: false,
      schemaType: 'string',
      description:
        'Owned workspace asset key to delete. Supply via ?key=<assetKey> or JSON body { "key": "<assetKey>" }.',
    },
  ],
};

function inferGroup(operationId: string): string {
  if (
    operationId.startsWith('models.') ||
    operationId.startsWith('collections.') ||
    operationId.startsWith('routes.')
  )
    return 'models';
  if (operationId.startsWith('pricing.')) return 'pricing';
  if (operationId === 'media.generate' || operationId.startsWith('jobs.')) return 'generations';
  if (operationId.startsWith('media.')) return 'media';
  if (operationId.startsWith('assets.')) return 'assets';
  if (operationId.startsWith('webhooks.')) return 'webhooks';
  return 'account';
}

export function buildBaselineEndpoints(): ExplorerEndpoint[] {
  const endpoints: ExplorerEndpoint[] = PUBLIC_DEVELOPER_OPERATIONS.map((operationId) => {
    const target = operationTargets[operationId] as { method: HttpMethod; path: string };
    const openApiPath = target.path.replace(/:([a-zA-Z]+)/g, '{$1}');
    const pathParams = [...openApiPath.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => ({
      name: match[1]!,
      in: 'path',
      required: true,
      schemaType: 'string',
    }));
    const requiresIdempotencyKey = IDEMPOTENT_OPERATIONS.has(operationId);
    const hasOptionalIdempotencyKey = OPTIONAL_IDEMPOTENT_OPERATIONS.has(operationId);
    const extraQueryParams = BASELINE_QUERY_PARAMS[operationId] ?? [];
    const parameters = [
      ...pathParams,
      ...extraQueryParams,
      ...(requiresIdempotencyKey
        ? [
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              schemaType: 'string',
              description:
                'Persist this key with the exact original request before submission; reuse only for that request.',
            },
          ]
        : hasOptionalIdempotencyKey
          ? [
              {
                name: 'Idempotency-Key',
                in: 'header',
                required: false,
                schemaType: 'string',
                description:
                  'Required when source is "url" or "job_output"; optional for direct upload or presign.',
              },
            ]
          : []),
    ];
    return {
      id: `${target.method} ${openApiPath}`,
      method: target.method,
      path: openApiPath,
      operationId,
      summary: OPERATION_SUMMARIES[operationId] ?? `Public API operation ${operationId}`,
      tags: [inferGroup(operationId)],
      publicAccess: PUBLIC_OPERATIONS.has(operationId),
      requiresIdempotencyKey,
      parameters,
      requestContentTypes:
        operationId === 'assets.create'
          ? ['multipart/form-data', 'application/json']
          : ['POST', 'PUT', 'PATCH'].includes(target.method) &&
              !BODYLESS_OPERATIONS.has(operationId)
            ? ['application/json']
            : [],
      responses: [],
    };
  });

  endpoints.push(
    {
      id: 'GET /v1/generations/{id}/events',
      method: 'GET',
      path: '/v1/generations/{id}/events',
      operationId: 'jobs.events',
      summary: 'Stream private job status updates via Server-Sent Events',
      tags: ['generations'],
      publicAccess: false,
      requiresIdempotencyKey: false,
      parameters: [{ name: 'id', in: 'path', required: true, schemaType: 'string (uuid)' }],
      requestContentTypes: [],
      responses: [],
    },
    {
      id: 'GET /.well-known/webhook-jwks.json',
      method: 'GET',
      path: '/.well-known/webhook-jwks.json',
      operationId: 'webhooks.jwks',
      summary: 'Read public Ed25519 verification keys for per-request ad-hoc webhooks',
      tags: ['webhooks'],
      publicAccess: true,
      requiresIdempotencyKey: false,
      parameters: [],
      requestContentTypes: [],
      responses: [],
    },
    {
      id: 'GET /health',
      method: 'GET',
      path: '/health',
      operationId: 'health',
      summary: 'Check gateway liveness',
      tags: ['account'],
      publicAccess: true,
      requiresIdempotencyKey: false,
      parameters: [],
      requestContentTypes: [],
      responses: [],
    },
  );

  return endpoints;
}
