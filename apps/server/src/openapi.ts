import { z } from 'zod';
import {
  jobErrorBillingStatuses,
  jobErrorReasons,
  worldSessionCreateRequestSchema,
  worldSessionEndReasons,
  worldSessionProtocols,
  worldSessionSignalRequestSchema,
  worldSessionStatuses,
} from '@media-router/contracts';
import { generationSchema } from './validation.js';
import {
  operationTargets,
  callSchema,
  publicOperationIds,
  idempotentOperationIds,
  operatorOperationIds,
} from './operations.js';
import { ledgerQuerySchema } from './operator.js';
import { sessionWorkspaceSchema } from './accounts.js';
import { comparisonCreateRequestSchema, comparisonLookupQuerySchema } from './comparison.js';
import {
  DIRECT_ASSET_UPLOAD_LIMIT_BYTES,
  JSON_BASE64_ASSET_UPLOAD_LIMIT_BYTES,
  assetBase64UploadSchema,
  assetImportSchema,
  assetKeySchema,
  assetListQuerySchema,
  assetReuseSchema,
  assetUploadSchema,
} from './owned-assets.js';
import {
  enabledExtensionOperations,
  mergeExtensionOpenApiSchemas,
  type ServerExtension,
} from './extensions.js';

export const publicDeveloperOperationIds = new Set<string>([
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
  'media.inspect',
  'media.prepareClip',
  'media.render',
  'media.diff',
  'media.checkScript',
  'media.lookupTask',
  'media.getTask',
  'jobs.list',
  'jobs.lookup',
  'jobs.get',
  'jobs.status',
  'jobs.cancel',
  'jobs.purgeOutputs',
  'worldSessions.create',
  'worldSessions.list',
  'worldSessions.lookup',
  'worldSessions.get',
  'worldSessions.signal',
  'worldSessions.heartbeat',
  'worldSessions.end',
  'assets.create',
  'assets.complete',
  'assets.get',
  'assets.delete',
  'balance.get',
  'analytics.get',
]);

function publicDeveloperTag(id: string): string {
  if (
    id === 'models.list' ||
    id === 'models.get' ||
    id === 'models.schema' ||
    id === 'collections.list' ||
    id === 'collections.get' ||
    id === 'routes.list'
  )
    return 'models';
  if (id === 'pricing.list' || id === 'pricing.estimate' || id === 'pricing.estimateBatch')
    return 'pricing';
  if (id === 'media.generate' || id.startsWith('jobs.')) return 'generations';
  if (id.startsWith('media.')) return 'media';
  if (id.startsWith('worldSessions.')) return 'world-sessions';
  if (id.startsWith('assets.')) return 'assets';
  if (id === 'balance.get' || id === 'analytics.get') return 'account';
  return id.split('.')[0]!;
}

type Schema = Record<string, unknown>;
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const array = (items: Schema) => ({ type: 'array', items });
const object = (
  properties: Record<string, Schema>,
  required: string[] = Object.keys(properties),
): Schema => ({ type: 'object', properties, required });
const string = { type: 'string' },
  integer = { type: 'integer' },
  money = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const nullableMoney = { ...money, type: ['integer', 'null'] };
const envelope = (items: Schema) => object({ data: array(items) });
const operationSummaries: Record<string, string> = {
  'catalog.list': 'Read the model and route catalog',
  'collections.list': 'List curated factual model collections',
  'collections.get': 'Inspect one curated model collection',
  'models.list': 'List and search exact model variants',
  'models.get': 'Inspect one exact model, its schemas, routes, privacy disclosures, and pricing',
  'models.schema': 'Inspect effective model inputs',
  'routes.list': 'List documented regional routes',
  'pricing.list': 'List published route pricing',
  'pricing.estimate': 'Estimate request cost and route eligibility without spending',
  'pricing.estimateBatch':
    'Estimate aggregate cost and route eligibility for 1–20 requests without spending',
  'media.generate': 'Submit one generation',
  'media.inspect': 'Inspect a private video for shots, contact sheet, beats, and transcript',
  'media.prepareClip': 'Trim, extract frame or audio, or normalize audio',
  'media.render': 'Assemble and composite clips, audio, and HTML/CSS/SVG overlays into MP4',
  'media.diff': 'Compare a candidate video against a reference video with SSIM/PSNR and diff sheet',
  'media.checkScript':
    'Try a Blender script without a render and get pictures, measured notes, and what to fix',
  'media.lookupTask': 'Recover a private media utility task by its idempotency key',
  'media.getTask':
    'Read or wait for a private media utility task and refresh output download links',
  'comparisons.list': 'List recent private admitted comparisons',
  'comparisons.create': 'Submit a private two-model image comparison',
  'comparisons.lookup': 'Recover a private comparison by its idempotency key',
  'comparisons.get': 'Read a private comparison and its original jobs',
  'assets.create':
    'Upload, import, reuse, or prepare a presigned PUT for a private workspace asset',
  'assets.complete': 'Complete a private presigned upload',
  'assets.get': 'List workspace assets or inspect one asset by key',
  'assets.delete': 'Delete an owned workspace asset',
  'jobs.list': 'List private generation jobs',
  'jobs.lookup': 'Recover a job by its idempotency key',
  'jobs.status': 'Wait for a private job status revision',
  'jobs.get': 'Read a private job and refresh delivery links',
  'jobs.cancel': 'Request cancellation of an existing job',
  'jobs.purgeOutputs': 'Purge archived output payloads for a generation',
  'worldSessions.create':
    'Create a bounded interactive world session with deferred upstream start and Idempotency-Key',
  'worldSessions.list': 'List recent private world sessions in the authenticated workspace',
  'worldSessions.lookup': 'Recover a world session by its original Idempotency-Key',
  'worldSessions.get': 'Inspect one private world session, status, deadline, and settlement',
  'worldSessions.signal':
    'Perform WebRTC ICE/SDP offer exchange or ephemeral token activation for a world session',
  'worldSessions.heartbeat':
    'Extend active world session liveness and sync server deadline countdown',
  'worldSessions.end':
    'End an active or creating world session immediately to stop billing and release unused hold',
  'balance.get': 'Read available and reserved workspace credit',
  'analytics.get': 'Read workspace usage, spend, and latency analytics',
  'doctor.get': 'Diagnose configured access and execution',
  'operator.workerDrain.get': 'Inspect worker drain state and in-flight work counts',
  'operator.workerDrain.set':
    'Pause or resume claiming new worker submissions for graceful deploys',
};
const balance = object({
  availableMicros: money,
  reservedMicros: money,
  currency: { const: 'USD' },
});
const jobProgress: Schema = {
  type: ['object', 'null'],
  properties: {
    phase: { enum: ['queued', 'submitting', 'running', 'delivery', 'complete'] },
    percent: { type: ['number', 'null'], minimum: 0, maximum: 100 },
    source: { enum: ['provider', 'gateway'] },
    observedAt: { type: 'string', format: 'date-time' },
    providerPhase: {
      enum: ['queued', 'processing', null],
      description:
        'Structured provider queue/execution phase when explicitly reported by the upstream provider; null when unknown.',
    },
    queuePosition: {
      type: ['integer', 'null'],
      minimum: 0,
      description:
        'Zero-based upstream queue position when explicitly reported by the provider while queued; null when unknown.',
    },
  },
  required: ['phase', 'percent', 'source', 'observedAt'],
  additionalProperties: false,
};
const cancellationStateSchema: Schema = {
  enum: ['none', 'requested', 'confirmed', 'rejected', 'unsupported'],
  description:
    'Lifecycle state of cancellation. Requested cancellation on a running provider task does not guarantee a refund until terminal billing is confirmed.',
};
const structuredJobError: Schema = {
  type: ['object', 'null'],
  properties: {
    code: string,
    category: { enum: ['invalid_input', 'policy', 'technical', 'unknown'] },
    reason: {
      enum: [...jobErrorReasons],
      description:
        'Canonical provider-agnostic OpenGen error reason (distinguishes managed route_unavailable from BYOK credential/quota errors and deduplicates upstream error codes).',
    },
    billingStatus: {
      enum: [...jobErrorBillingStatuses],
      description:
        'Charge impact derived from persisted job settlement and credit-hold state (not_charged, hold_pending, or charged), omitted when unknown. For BYOK jobs, byok_provider_billed indicates provider-account billing responsibility (derived from BYOK billing mode or a BYOK credential/quota error, not a provider settlement verdict).',
    },
    message: string,
    retryable: { type: 'boolean' },
    recovery: { enum: ['same_job', 'edit_request', 'operator', 'none'] },
    field: string,
    providerCode: string,
    alternativeRoute: {
      type: 'object',
      properties: {
        routeId: string,
        estimatedCostMicros: nullableMoney,
        recommendedMaxCostMicros: nullableMoney,
      },
      required: ['routeId', 'estimatedCostMicros', 'recommendedMaxCostMicros'],
      additionalProperties: false,
      description:
        'Cheapest healthy executable alternative route suggested when a verified zero-bill rate-limit, quota, availability, credential, timeout, or internal execution failure could not fail over automatically.',
    },
  },
  required: ['code', 'category', 'message', 'retryable', 'recovery'],
  additionalProperties: false,
};
const feeTermsProperties = {
  policyId: string,
  policyVersion: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  service: { enum: ['direct', 'smart'] },
  basisPoints: { type: 'integer', minimum: 0, maximum: 10_000 },
};
const generationFeeView = {
  oneOf: [
    object({ ...feeTermsProperties, costStatus: { const: 'pending' } }),
    object({
      ...feeTermsProperties,
      costStatus: { enum: ['verified', 'published-tariff', 'no-upstream-charge'] },
      providerCostMicros: money,
      customerProviderDebitMicros: money,
      nominalFeeMicros: money,
      collectedFeeMicros: money,
      waivedFeeMicros: money,
      operatorOverrunMicros: money,
      customerTotalMicros: money,
    }),
  ],
};
const job = object(
  {
    id: { type: 'string', format: 'uuid' },
    workspaceId: string,
    status: {
      enum: [
        'queued',
        'submitting',
        'running',
        'submission-unknown',
        'succeeded',
        'failed',
        'cancelled',
      ],
    },
    input: ref('GenerateInput'),
    routeId: string,
    deploymentId: string,
    upstreamId: {
      type: 'null',
      description: 'Provider task identifiers remain private recovery data.',
    },
    outputs: array(ref('OutputAsset')),
    error: { type: ['string', 'null'] },
    progress: jobProgress,
    structuredError: structuredJobError,
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    reservedMicros: money,
    settledMicros: nullableMoney,
    billing: generationFeeView,
    attemptCount: { type: 'integer', minimum: 0 },
    attribution: {
      type: ['object', 'null'],
      properties: {
        kind: { enum: ['api', 'browser', 'oauth', 'bootstrap', 'unknown'] },
        ...Object.fromEntries(
          ['keyId', 'membershipId', 'grantId', 'clientId'].map((name) => [
            name,
            { type: ['string', 'null'] },
          ]),
        ),
      },
      additionalProperties: false,
    },
    metadata: object(
      {
        project: { type: 'string', maxLength: 80 },
        tags: {
          type: 'object',
          maxProperties: 16,
          additionalProperties: { type: 'string', maxLength: 160 },
        },
      },
      [],
    ),
    outputEvidence: array({
      type: 'object',
      description:
        'Bounded private per-file inspection/conformance summary; not a model-origin or moderation guarantee. ' +
        'index identifies the original receipt slot; outputIndex points into the current customer outputs array or is null.',
    }),
    deliveryStatus: {
      enum: ['pending', 'available', 'partial', 'failed', 'expired', 'unverified'],
    },
    deliveryErrors: array(object({ index: integer, code: string })),
    outputsPurgedAt: { type: ['string', 'null'], format: 'date-time' },
    draftFinalizable: {
      type: 'boolean',
      description:
        'Customer-safe indicator that a provider draft token is recorded for draftJobId finalization (never exposes the raw provider draft token).',
    },
    cancellationState: cancellationStateSchema,
    cancellationRequestedAt: { type: ['string', 'null'], format: 'date-time' },
  },
  [
    'id',
    'workspaceId',
    'status',
    'input',
    'routeId',
    'deploymentId',
    'upstreamId',
    'outputs',
    'error',
    'createdAt',
    'updatedAt',
    'reservedMicros',
    'settledMicros',
    'attemptCount',
  ],
);
const compactStatus = object(
  {
    id: { type: 'string', format: 'uuid' },
    status: job.properties ? (job.properties as Record<string, Schema>).status! : string,
    deliveryStatus: {
      enum: ['pending', 'available', 'partial', 'failed', 'expired', 'unverified'],
    },
    cancellationState: cancellationStateSchema,
    cancellationRequestedAt: { type: ['string', 'null'], format: 'date-time' },
    routeId: string,
    deploymentId: string,
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    reservedMicros: money,
    settledMicros: nullableMoney,
    revision: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    progress: jobProgress,
    structuredError: structuredJobError,
    timings: {
      type: ['object', 'null'],
      properties: Object.fromEntries(
        ['queue', 'execution', 'delivery', 'endToEnd', 'firstPreview'].map((name) => [
          name,
          {
            type: ['object', 'null'],
            properties: {
              durationMs: { type: 'integer', minimum: 0 },
              source: { enum: ['provider', 'gateway'] },
              observedAt: { type: 'string', format: 'date-time' },
            },
            additionalProperties: false,
          },
        ]),
      ),
      additionalProperties: false,
    },
  },
  [
    'id',
    'status',
    'deliveryStatus',
    'routeId',
    'deploymentId',
    'createdAt',
    'updatedAt',
    'reservedMicros',
    'settledMicros',
    'revision',
    'progress',
    'structuredError',
    'timings',
  ],
);
const routeMetrics = object(
  {
    routeId: string,
    sampleCount: {
      type: 'integer',
      minimum: 0,
      description: 'Provider-attempt observations, distinct from final-job delivery.',
    },
    succeeded: { type: 'integer', minimum: 0 },
    failed: { type: 'integer', minimum: 0 },
    unresolved: { type: 'integer', minimum: 0 },
    unclassifiedFailures: { type: 'integer', minimum: 0 },
    technicalOutcomeCount: { type: 'integer', minimum: 0 },
    technicalSuccessRate: {
      type: ['number', 'null'],
      minimum: 0,
      maximum: 1,
      description:
        'Provider-attempt technical success only; excludes output delivery and overall job outcome.',
    },
    ...Object.fromEntries(
      [
        'p50CompletionMs',
        'p75CompletionMs',
        'p90CompletionMs',
        'p95CompletionMs',
        'p99CompletionMs',
      ].map((name) => [
        name,
        {
          type: ['number', 'null'],
          minimum: 0,
          description:
            'Observed successful provider-attempt completion latency, independent of delivery.',
        },
      ]),
    ),
    jobSampleCount: {
      type: 'integer',
      minimum: 0,
      description: 'Final-route jobs admitted within the window, separate from provider attempts.',
    },
    deliveryAvailableJobCount: {
      type: 'integer',
      minimum: 0,
      description: 'Upstream-succeeded jobs with all current owned output receipts available.',
    },
    deliveryFailedJobCount: {
      type: 'integer',
      minimum: 0,
      description: 'Upstream-succeeded jobs whose delivery is failed or expired.',
    },
    deliveryUnresolvedJobCount: {
      type: 'integer',
      minimum: 0,
      description:
        'Upstream-succeeded jobs not fully confirmed available, including pending, partial and legacy unverified delivery.',
    },
    endToEndSampleCount: {
      type: 'integer',
      minimum: 0,
      description:
        'Receipt-confirmed available delivery with a recorded finite nonnegative creation-to-delivery span.',
    },
    p50EndToEndMs: {
      type: ['number', 'null'],
      minimum: 0,
      description:
        'Job creation to recorded available owned delivery; null without qualified delivery timing. Provider completion is never substituted.',
    },
    p95EndToEndMs: {
      type: ['number', 'null'],
      minimum: 0,
      description:
        'Job creation to recorded available owned delivery; null without qualified delivery timing.',
    },
    trafficProvenance: {
      const: 'mixed-unclassified',
      description:
        'No trusted customer/internal/benchmark traffic-kind assignment is inferred from actor or project.',
    },
    configuration: object(
      {
        operation: string,
        resolution: string,
        duration: { oneOf: [{ type: 'number' }, { const: 'auto' }] },
      },
      ['operation'],
    ),
    window: string,
    benchmarkOrigin: {
      type: 'string',
      description: 'Configured measurement origin/region, not a benchmark-traffic classification.',
    },
  },
  [
    'routeId',
    'sampleCount',
    'succeeded',
    'failed',
    'unresolved',
    'unclassifiedFailures',
    'technicalSuccessRate',
    'p50CompletionMs',
    'p75CompletionMs',
    'p90CompletionMs',
    'p95CompletionMs',
    'p99CompletionMs',
    'window',
    'benchmarkOrigin',
  ],
);
const boolean = { type: 'boolean' };
const generationProfile = object({
  modelId: string,
  operation: z.toJSONSchema(generationSchema.shape.operation),
  modality: { enum: ['image', 'video', 'audio', '3d', 'world'] },
  commonArguments: array(string),
  modelSpecificArguments: array(string),
  defaults: ref('GenerationArguments'),
  capabilities: object(
    {
      resolutions: array(string),
      aspectRatios: array(string),
      duration: object({
        minimum: { type: 'number' },
        maximum: { type: 'number' },
        integer: boolean,
        auto: boolean,
      }),
      references: object(
        {
          types: array({ enum: ['image', 'video', 'audio', 'document', 'mesh'] }),
          maximum: {
            type: 'object',
            properties: Object.fromEntries(
              ['image', 'video', 'audio', 'document', 'mesh'].map((type) => [
                type,
                { type: 'integer', minimum: 0 },
              ]),
            ),
            additionalProperties: false,
          },
          totalMaximum: { type: 'integer', minimum: 0 },
        },
        ['types', 'maximum'],
      ),
      frames: object({
        first: boolean,
        last: boolean,
        lastOnly: boolean,
        keyframesMaximum: { type: 'integer', minimum: 0 },
        timed: boolean,
      }),
      frameReferenceMix: boolean,
      audio: { enum: ['switchable', 'always-on', 'unsupported', 'unverified'] },
      quality: array(string),
      countMaximum: { type: 'integer', minimum: 1 },
      geometryQuality: array({ enum: ['draft', 'standard', 'high', 'ultra'] }),
      topology: array({ enum: ['triangle', 'quad'] }),
      faceCount: object({
        minimum: { type: 'integer', minimum: 1 },
        maximum: { type: 'integer', minimum: 1 },
      }),
      texture: boolean,
      pbr: boolean,
      textureResolution: array({ enum: ['512', '1024', '2048', '4096', '8192'] }),
      symmetry: array({ enum: ['off', 'auto', 'on'] }),
      pose: array({ enum: ['default', 'a-pose', 't-pose'] }),
      session: ref('WorldSessionCapabilities'),
    },
    [
      'resolutions',
      'aspectRatios',
      'references',
      'frames',
      'frameReferenceMix',
      'audio',
      'countMaximum',
    ],
  ),
  promptRequired: boolean,
  promptMaximum: { type: ['integer', 'null'] },
  verification: { enum: ['documented', 'model-guided-partial', 'weights-only'] },
  sources: array(ref('Source')),
  notices: array(string),
  examples: object({
    request: ref('GenerateInput'),
    generate: object({
      operationId: { const: 'media.generate' },
      input: ref('GenerateInput'),
      idempotencyKey: string,
    }),
    cli: string,
    placeholders: array(string),
    notices: array(string),
  }),
  inputSchema: {
    type: 'object',
    additionalProperties: true,
    description:
      'JSON Schema for the native generation request input object. It narrows common and model-specific fields for this exact variant and operation. Route/provider restrictions may narrow it further; documented support is not live execution availability.',
  },
});
const replacements = {
  ...array(string),
  description: 'IDs of models in this catalog that do the same work, the closest first.',
};
const modelSummary = object(
  {
    id: string,
    name: string,
    creator: string,
    authorProviderIds: array(string),
    familyId: string,
    modality: { enum: ['image', 'video', 'audio', '3d', 'world'] },
    aliases: array(string),
    openness: { enum: ['closed', 'open-weights'] },
    license: string,
    source: ref('Source'),
    description: string,
    lifecycle: {
      ...object(
        {
          status: {
            enum: ['deprecated', 'retired'],
            description:
              'deprecated: the model still works. retired: no new job can start on it. The change happens at closesAt.',
          },
          shutdownOn: {
            type: 'string',
            format: 'date',
            description: 'The day the maker stops the model. Absent while there is no date.',
          },
          closesAt: {
            type: 'string',
            format: 'date-time',
            description:
              'From this moment no new job can start on any route of the model. Jobs from before it finish as usual.',
          },
          recommendation: {
            ...string,
            description: 'What the maker, or the only provider, says to use instead.',
          },
          replacements,
          source: ref('Source'),
        },
        ['status', 'recommendation', 'source'],
      ),
      description:
        'Present when the model is being withdrawn. A retired model is not in lists or searches, but can still be read by its ID.',
    },
    generationProfiles: array(ref('GenerationProfile')),
  },
  [
    'id',
    'name',
    'creator',
    'authorProviderIds',
    'familyId',
    'modality',
    'aliases',
    'openness',
    'license',
    'source',
    'description',
  ],
);
const catalogModel = object(
  {
    ...(modelSummary.properties as Record<string, Schema>),
    generationProfiles: array(ref('GenerationProfile')),
  },
  [...(modelSummary.required as string[]), 'generationProfiles'],
);

function responseSchema(id: string): Schema {
  if (id === 'operator.inspect')
    return {
      ...job,
      properties: {
        ...(job.properties as Record<string, Schema>),
        upstreamId: {
          type: ['string', 'null'],
          description: 'Installation operator only: original provider task identity.',
        },
      },
    };
  if (id === 'jobs.status')
    return object({
      job: compactStatus,
      changed: { type: 'boolean' },
      timedOut: { type: 'boolean' },
    });
  if (
    [
      'media.generate',
      'jobs.get',
      'jobs.lookup',
      'jobs.cancel',
      'operator.inspect',
      'operator.reconcile',
    ].includes(id)
  )
    return ref('Job');
  if (
    [
      'media.inspect',
      'media.prepareClip',
      'media.render',
      'media.diff',
      'media.checkScript',
      'media.lookupTask',
      'media.getTask',
    ].includes(id)
  )
    return ref('MediaTask');
  if (id === 'operator.workerDrain.get' || id === 'operator.workerDrain.set')
    return ref('WorkerDrainState');
  if (id === 'doctor.get') return ref('DoctorReport');
  if (id === 'jobs.list') return array(ref('Job'));
  if (['worldSessions.create', 'worldSessions.lookup', 'worldSessions.get'].includes(id))
    return ref('WorldSession');
  if (id === 'worldSessions.list') return ref('WorldSessionListPage');
  if (id === 'worldSessions.signal') return ref('WorldSessionSignalResponse');
  if (id === 'worldSessions.heartbeat') return ref('WorldSessionHeartbeatResponse');
  if (id === 'worldSessions.end') return ref('WorldSessionEndResponse');
  if (id === 'metrics.list') return envelope(routeMetrics);
  if (id === 'balance.get' || id === 'workspaces.create' || id === 'workspaces.credit')
    return ref('Balance');
  if (id === 'analytics.get' || id === 'activity.analytics') return ref('WorkspaceAnalytics');
  if (id === 'assets.complete') return ref('OwnedAsset');
  if (id === 'assets.get') return { oneOf: [ref('OwnedAsset'), ref('OwnedAssetListPage')] };
  if (id === 'assets.create') return { oneOf: [ref('OwnedAsset'), ref('PreparedUpload')] };
  if (id === 'jobs.purgeOutputs')
    return object({
      jobId: { type: 'string', format: 'uuid' },
      deliveryStatus: { const: 'expired' },
      outputsPurgedAt: { type: 'string', format: 'date-time' },
      deletedCount: { type: 'integer', minimum: 0 },
    });
  if (id === 'assets.delete')
    return object({ state: { const: 'deleted' }, inUse: { type: 'boolean' } });
  if (id === 'models.schema') return ref('GenerationProfile');
  if (id === 'models.list')
    return object(
      {
        data: array(ref('ModelSummary')),
        note: { ...string, description: 'How plain words such as "cheap video" were read.' },
        suggestion: {
          ...object(
            {
              kind: { enum: ['replacement', 'alternatives', 'outside-filters'] },
              message: string,
              source: object({ url: string, checkedAt: string }),
              models: array(ref('ModelSummary')),
            },
            ['kind', 'message', 'models'],
          ),
          description:
            'What to use instead when nothing matches. replacement: use these for the model you asked for, which is retired or not sold here. alternatives: other models. outside-filters: matches without your filters.',
        },
        offers: {
          ...array(
            object({ modelIds: array(string), modelCount: integer, note: string }, [
              'modelIds',
              'note',
            ]),
          ),
          description: 'Free generations and who gets them, for a search that asks what is free.',
        },
      },
      ['data'],
    );
  if (id === 'models.get') return ref('ModelDetail');
  if (id === 'pricing.list') return envelope(ref('RoutePricing'));
  if (id === 'pricing.estimate') return ref('PricingEstimate');
  if (id === 'pricing.estimateBatch') return ref('PricingEstimateBatch');
  if (id === 'comparisons.list')
    return object({ data: { ...array(ref('ComparisonSummary')), maxItems: 20 } });
  if (['comparisons.create', 'comparisons.lookup', 'comparisons.get'].includes(id))
    return ref('ComparisonRun');
  if (id === 'collections.list') return envelope(ref('CatalogCollectionSummary'));
  if (id === 'collections.get') return ref('CatalogCollectionDetail');
  if (id === 'routes.list') return envelope(ref('CatalogRoute'));
  if (id === 'catalog.list')
    return object({
      models: array(ref('CatalogModel')),
      providers: array({ type: 'object' }),
      modelProviders: array(ref('ModelProvider')),
      deployments: array({ type: 'object' }),
      routes: array(ref('CatalogRoute')),
      routeAliases: array(ref('RouteAlias')),
      companies: { ...array(ref('ModelProvider')), deprecated: true },
      series: array(ref('ModelSeries')),
    });
  if (id.endsWith('.list') || ['ledger.export', 'operator.reconciliations'].includes(id))
    return envelope({ type: 'object' });
  return { type: 'object' };
}

export interface OpenApiOptions {
  billing?: boolean;
  billingAvailable?: boolean;
  surface?: 'public' | 'all';
  publicOnly?: boolean;
  publicUrl?: string;
  extensions?: readonly ServerExtension[];
}

const OPENAPI_TAG_DESCRIPTIONS: Readonly<Record<string, string>> = {
  models:
    'Exact model variants, curated collections, regional routes, privacy disclosures, and effective JSON Schemas.',
  pricing: 'Published per-unit route pricing and stateless dry-run cost estimation.',
  generations:
    'Idempotent media generation admission, status polling, SSE events, cancellation, and output purging.',
  'world-sessions':
    'Bounded real-time interactive world sessions with deferred upstream start, WebRTC/ephemeral-token signaling, heartbeats, and server-enforced teardown.',
  assets: 'Workspace-private input media uploads, imports, reuse, listing, and deletion.',
  media:
    'Server-side video inspection, clip/audio preparation, headless timeline/HTML composition rendering, and diff verification.',
  webhooks: 'Public Ed25519 JWKS verification keys for per-request generation webhooks.',
  account: 'Workspace balance, usage analytics, and gateway liveness.',
  session: 'Browser session cookie transport and workspace selection.',
  comparisons: 'Private two-model image comparisons.',
  operator: 'Installation operator administration and reconciliation.',
};

export function openApiDocument(options: boolean | OpenApiOptions = false) {
  const billingAvailable =
    typeof options === 'boolean' ? options : Boolean(options.billing ?? options.billingAvailable);
  const surface = typeof options === 'boolean' ? 'public' : (options.surface ?? 'public');
  const extensions = typeof options === 'boolean' ? undefined : options.extensions;
  const publicOnly =
    typeof options === 'boolean'
      ? true
      : options.publicOnly !== undefined
        ? options.publicOnly
        : surface === 'public';
  let serverOrigin = 'https://opengen.dev';
  if (typeof options !== 'boolean' && options.publicUrl) {
    try {
      serverOrigin = new URL(options.publicUrl).origin;
    } catch {
      serverOrigin = 'https://opengen.dev';
    }
  }
  const paths: Record<string, Record<string, unknown>> = {};
  const standardRateLimitHeaders = {
    RateLimit: { $ref: '#/components/headers/RateLimit' },
    'RateLimit-Policy': { $ref: '#/components/headers/RateLimit-Policy' },
  };
  const versionLifecycleHeaders = {
    Deprecation: { $ref: '#/components/headers/Deprecation' },
    Sunset: { $ref: '#/components/headers/Sunset' },
  };
  const v1ResponseHeaders = {
    ...standardRateLimitHeaders,
    ...versionLifecycleHeaders,
  };
  const errorResponses = Object.fromEntries(
    Object.entries({
      400: 'Invalid or unsupported input.',
      401: 'No valid key or sign-in. The error links to sign-up, API keys and the docs.',
      402: 'Balance or request budget is insufficient.',
      403: 'Scope, origin or workspace policy denied.',
      404: 'Owned resource not found.',
      409: 'Idempotency conflict or operation unavailable in current state.',
      422: 'No compatible executable route or request cannot be fulfilled.',
      429: 'Backpressure or request limit; retry the same read or follow the admission error.',
      503: 'Required installation service is not configured.',
    }).map(([status, description]) => [
      status,
      {
        description,
        headers:
          status === '429'
            ? {
                'Retry-After': { $ref: '#/components/headers/Retry-After' },
                ...standardRateLimitHeaders,
              }
            : status === '401'
              ? {
                  'WWW-Authenticate': { $ref: '#/components/headers/WWW-Authenticate' },
                  ...standardRateLimitHeaders,
                }
              : { ...standardRateLimitHeaders },
        content: { 'application/json': { schema: ref('Error') } },
      },
    ]),
  );
  const coreEntries = Object.entries(operationTargets)
    .filter(
      ([id]) =>
        !id.startsWith('comparisons.') && (!publicOnly || publicDeveloperOperationIds.has(id)),
    )
    .map(([id, target]) => ({
      id,
      method: target.method,
      path: target.path,
      input:
        id === 'ledger.export'
          ? ledgerQuerySchema.extend({ format: z.enum(['json', 'csv']).default('csv') })
          : callSchema.options.find((option) => option.shape.operationId.value === id)!.shape.input,
      metadata: undefined as
        | { scope: string; financialEffects: boolean; readOnly: boolean; description: string }
        | undefined,
      summary: operationSummaries[id],
      successCode: [
        'keys.create',
        'policies.create',
        'workspaces.create',
        'worldSessions.create',
      ].includes(id)
        ? '201'
        : [
              'media.generate',
              'media.inspect',
              'media.prepareClip',
              'media.render',
              'media.diff',
              'media.checkScript',
            ].includes(id)
          ? '202'
          : '200',
      response: responseSchema(id),
    }));
  const extensionEntries = enabledExtensionOperations(extensions, billingAvailable)
    .filter((op) => !publicOnly || publicDeveloperOperationIds.has(op.operationId))
    .map((op) => ({
      id: op.operationId,
      method: op.method,
      path: op.path,
      input: op.openApiInputSchema ?? op.callInputSchema,
      metadata: op.metadata,
      summary: op.summary ?? operationSummaries[op.operationId],
      successCode: op.successCode ?? '200',
      response: op.responseSchema ?? responseSchema(op.operationId),
    }));
  for (const entry of [...coreEntries, ...extensionEntries]) {
    const { id, method, path: rawPath, input, metadata, summary, successCode, response } = entry;
    const inputJson = z.toJSONSchema(input, { io: 'input' }) as Schema;
    const pathFields = [...rawPath.matchAll(/:([a-zA-Z]+)/g)].map((match) => match[1]!);
    const properties = { ...(inputJson.properties as Record<string, Schema> | undefined) };
    const required = (inputJson.required as string[] | undefined) ?? [];
    const parameters: Schema[] = pathFields.map((name) => ({
      name,
      in: 'path',
      required: true,
      schema: properties[name] ?? string,
    }));
    for (const name of pathFields) delete properties[name];
    let body: Schema | undefined;
    const requestContent: Record<string, Schema> = {};
    if (id === 'assets.get') {
      const keyProps = (z.toJSONSchema(assetKeySchema, { io: 'input' }) as Schema)
        .properties as Record<string, Schema>;
      const listProps = (z.toJSONSchema(assetListQuerySchema, { io: 'input' }) as Schema)
        .properties as Record<string, Schema>;
      parameters.push({
        name: 'key',
        in: 'query',
        required: false,
        description:
          'When supplied, inspect this single workspace-owned asset key instead of listing assets (cannot be combined with list filters).',
        schema: keyProps.key!,
      });
      for (const [name, schema] of Object.entries(listProps)) {
        parameters.push({ name, in: 'query', required: false, schema });
      }
    } else if (id === 'assets.create') {
      body = {
        oneOf: [
          z.toJSONSchema(assetUploadSchema, { io: 'input' }),
          z.toJSONSchema(assetImportSchema, { io: 'input' }),
          z.toJSONSchema(assetReuseSchema, { io: 'input' }),
          z.toJSONSchema(assetBase64UploadSchema, { io: 'input' }),
        ],
      };
      requestContent['multipart/form-data'] = {
        schema: {
          ...object({
            file: {
              type: 'string',
              format: 'binary',
              description: `Single supported image, video, audio, PDF, or glTF binary (.glb / model/gltf-binary) file part up to ${DIRECT_ASSET_UPLOAD_LIMIT_BYTES} bytes (4 MiB).`,
            },
          }),
          additionalProperties: false,
        },
      };
      requestContent['application/json'] = { schema: body };
    } else if (id === 'assets.delete') {
      const keyProps = (z.toJSONSchema(assetKeySchema, { io: 'input' }) as Schema)
        .properties as Record<string, Schema>;
      parameters.push({
        name: 'key',
        in: 'query',
        required: false,
        description:
          'Owned workspace asset key to delete. Supply via ?key=<assetKey> query parameter or JSON body { "key": "<assetKey>" }; if both are supplied, they must match.',
        schema: keyProps.key!,
      });
      body = z.toJSONSchema(assetKeySchema, { io: 'input' }) as Schema;
      requestContent['application/json'] = { schema: body };
    } else if (id === 'worldSessions.create') {
      body = ref('WorldSessionCreateRequest');
      requestContent['application/json'] = { schema: body };
    } else if (id === 'worldSessions.signal') {
      body = ref('WorldSessionSignalRequest');
      requestContent['application/json'] = { schema: body };
    } else if (method === 'GET') {
      for (const [name, schema] of Object.entries(properties))
        parameters.push({
          name,
          in: 'query',
          required: required.includes(name),
          ...(id === 'models.list' && name === 'expand'
            ? {
                description:
                  'Optional response expansion. Omit for compact model summaries without embedded JSON Schemas; pass "schemas" to include full generationProfiles for each model.',
              }
            : id === 'models.get' && name === 'expand'
              ? {
                  description:
                    'Accepted so that the same query works here and on GET /v1/models. One model always includes its generationProfiles.',
                }
              : id === 'models.list' && name === 'limit'
                ? { description: 'Return at most this many models, from 1 to 999. Omit for all.' }
                : id === 'models.list' && name === 'sort'
                  ? {
                      description:
                        'price: lowest starting price first, in one group per media type and unit, because those prices do not compare. Omit for catalog order.',
                    }
                  : {}),
          schema,
        });
    } else if (inputJson.type === 'array') {
      body = inputJson;
      requestContent['application/json'] = { schema: body };
    } else if (Object.keys(properties).length) {
      body = {
        ...inputJson,
        properties,
        required: required.filter((name) => !pathFields.includes(name)),
      };
      requestContent['application/json'] = { schema: body };
    }
    if (id === 'assets.create') {
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: false,
        description:
          'Required (1–200 chars) for source="url" and source="job_output"; optional for multipart/form-data and source="base64" direct uploads.',
        schema: { type: 'string', minLength: 1, maxLength: 200 },
      });
    } else if (idempotentOperationIds.has(id)) {
      parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
    }
    if (
      [
        'media.generate',
        'media.inspect',
        'media.prepareClip',
        'media.render',
        'media.diff',
        'media.checkScript',
      ].includes(id)
    ) {
      parameters.push({
        name: 'Prefer',
        in: 'header',
        required: false,
        schema: { type: 'string', example: 'wait=20' },
        description:
          'Optional RFC 7240 Prefer: wait[=N] header (clamped to 0–25s). When the task finishes inside the wait window, returns HTTP 200 with the completed result; otherwise returns HTTP 202 with Location to poll.',
      });
    }
    const operatorOnly = operatorOperationIds.has(id);
    const responses: Record<string, unknown> = {
      ...errorResponses,
      [successCode]: {
        description:
          successCode === '202'
            ? 'Job accepted. Persist the returned ID and poll it.'
            : 'Successful response.',
        headers: { ...v1ResponseHeaders },
        content: { 'application/json': { schema: response } },
      },
    };
    if (id === 'media.generate') {
      responses['202'] = {
        description: 'Job accepted. Persist the returned ID and poll it.',
        headers: {
          ...v1ResponseHeaders,
          Location: { schema: string },
          'Preference-Applied': { schema: string },
        },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
      responses['200'] = {
        description:
          'Job completed within the requested Prefer: wait window (terminal with non-pending delivery).',
        headers: {
          ...v1ResponseHeaders,
          Location: { schema: string },
          'Preference-Applied': { schema: string },
        },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
    }
    if (
      [
        'media.inspect',
        'media.prepareClip',
        'media.render',
        'media.diff',
        'media.checkScript',
      ].includes(id)
    ) {
      responses['202'] = {
        description: 'Media task accepted. Poll GET /v1/media/tasks/{id} until terminal.',
        headers: {
          ...v1ResponseHeaders,
          Location: { schema: string },
          'Preference-Applied': { schema: string },
        },
        content: { 'application/json': { schema: ref('MediaTask') } },
      };
      responses['200'] = {
        description: 'Media task completed within the requested Prefer: wait window.',
        headers: {
          ...v1ResponseHeaders,
          Location: { schema: string },
          'Preference-Applied': { schema: string },
        },
        content: { 'application/json': { schema: ref('MediaTask') } },
      };
    }
    if (id === 'jobs.list') {
      responses['200'] = {
        description: 'Filtered, newest-first list of private generation jobs.',
        headers: {
          ...v1ResponseHeaders,
          'X-Next-Cursor': {
            description: 'Opaque cursor for fetching the next page when more results exist.',
            schema: string,
          },
        },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
    }
    if (id === 'worldSessions.create') {
      responses['201'] = {
        description:
          'Interactive world session reserved in creating state with deferred upstream start. Persist the returned ID and connect via POST /v1/world-sessions/{id}/signal or playgroundUrl.',
        headers: {
          ...v1ResponseHeaders,
          Location: { schema: string },
        },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
    }
    if (id === 'worldSessions.list') {
      responses['200'] = {
        description: 'Cursor-paginated list of private workspace world sessions.',
        headers: {
          ...v1ResponseHeaders,
          'X-Next-Cursor': {
            description: 'Opaque cursor for fetching the next page when more results exist.',
            schema: string,
          },
        },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
    }
    if (id === 'worldSessions.end') {
      responses['200'] = {
        description:
          'Unclaimed creating session cancelled immediately with full hold released, or already terminal session returned idempotently.',
        headers: { ...v1ResponseHeaders },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
      responses['202'] = {
        description:
          'Active upstream world session teardown initiated (status closing). Reserved credits settle against verified or observed active duration once teardown completes.',
        headers: { ...v1ResponseHeaders },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
    }
    if (id === 'jobs.cancel') {
      responses['200'] = {
        description:
          'Locally queued job cancelled immediately with hold released, or already terminal job returned idempotently.',
        headers: { ...v1ResponseHeaders },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
      responses['202'] = {
        description:
          'Upstream provider cancellation requested for a running job. Reserved credits remain held until polling confirms terminal non-billable cancellation.',
        headers: { ...v1ResponseHeaders },
        content: { 'application/json': { schema: responseSchema(id) } },
      };
    }
    if (id === 'assets.create') {
      responses['413'] = {
        description: `File exceeds the 4 MiB multipart (or ${JSON_BASE64_ASSET_UPLOAD_LIMIT_BYTES / (1024 * 1024)} MiB JSON base64) direct upload limit. Use POST /v1/assets with { mediaType, size } (presigned PUT) for files up to 100 MiB.`,
        headers: { ...standardRateLimitHeaders },
        content: { 'application/json': { schema: ref('Error') } },
      };
    }
    if (id === 'ledger.export')
      responses['200'] = {
        description: 'Private paginated accounting export. HTTP supports JSON or CSV.',
        headers: {
          ...v1ResponseHeaders,
          'X-Next-Cursor': { schema: string },
          'Content-Disposition': { schema: string },
        },
        content: {
          'application/json': { schema: envelope({ type: 'object' }) },
          'text/csv': { schema: string },
        },
      };
    const path = rawPath.replace(/:([a-zA-Z]+)/g, '{$1}');
    paths[path] ??= {};
    paths[path]![method.toLowerCase()] = {
      operationId: id,
      ...(metadata
        ? {
            description: metadata.description,
            'x-opengen-required-scope': metadata.scope,
            'x-opengen-financial-effects': metadata.financialEffects,
            'x-opengen-read-only': metadata.readOnly,
          }
        : {}),
      summary: summary ?? `${method} ${path}`,
      tags: [operatorOnly ? 'operator' : publicDeveloperTag(id)],
      ...(id === 'models.list'
        ? {
            description:
              'List and search exact model variants. By default returns compact model summaries without embedded generationProfiles (fetch full schemas per model via GET /v1/models/{provider}/{model} or GET /v1/models/schema, or pass ?expand=schemas to embed generationProfiles). Supports optional keyword search (q, or alias query) and filters by modality, providerId, region, familyId, operation, inputRole, and curated collection slug. Plain words such as "cheap video" work too, and note says how they were read. When nothing matches, suggestion names what to use instead. Pass limit to shorten the list; there are no pages.',
          }
        : id === 'models.get'
          ? {
              description:
                'Inspect one exact model variant (or alias) in a single call, returning its effective generation profiles, series membership, regional routes with privacy disclosures, published pricing, and referenced deployments. Pass optional operation to filter schemas, routes, and pricing.',
            }
          : id === 'models.schema'
            ? {
                description:
                  'Inspect canonical common and model-specific arguments, defaults, exact capability bounds, evidence sources and notices before submitting. Accepts query parameters modelId (or case-insensitive aliases modelid, model_id, id) and operation. The returned inputSchema describes the nested input object; generation still requires modelId and operation in the request envelope.',
              }
            : id === 'pricing.list'
              ? {
                  description:
                    'List published per-unit route rates, published provider tariffs, and pricing evidence sources directly from the canonical catalog. Matches /v1/routes for every exact variant and operation. Unknown prices remain omitted or null, never zero/free.',
                }
              : id === 'pricing.estimate'
                ? {
                    description:
                      'Stateless, side-effect-free dry-run cost estimator backed strictly by the canonical catalog and route planner. Validates the exact generation request, computes per-route estimatedCostMicros and recommendedMaxCostMicros without reserving credits or creating a quoteId, and includes workspaceEligibility when authenticated.',
                  }
                : id === 'pricing.estimateBatch'
                  ? {
                      description:
                        'Stateless, side-effect-free batch dry-run cost estimator for 1–20 generation requests (for example multi-shot video plans). Validates every request upfront, reuses single-request route planning, keeps unknown totals null (never zero), and checks aggregate managed spend against workspace balance when authenticated.',
                    }
                  : id === 'assets.create'
                    ? {
                        description: `Unified private asset upload endpoint (requires generate scope). Send multipart/form-data with a single "file" part (<= ${DIRECT_ASSET_UPLOAD_LIMIT_BYTES} bytes / 4 MiB) or JSON { source: "base64", mediaType, dataBase64 } (<= 3 MiB decoded) for single-step ready upload; JSON { source: "url", url, type } with Idempotency-Key for bounded public HTTPS import; JSON { source: "job_output", sourceJobId, outputIndex } with Idempotency-Key for owned output reuse; or JSON { mediaType, size } for a presigned single-PUT upload plan up to 100 MiB (finalized via POST /v1/assets/complete).`,
                      }
                    : id === 'assets.delete'
                      ? {
                          description:
                            'Tombstone and delete a workspace-owned asset (requires generate scope). Pass the asset key via ?key=<assetKey> query parameter or JSON body { "key": "<assetKey>" }; returns 400 if both are missing or if both are supplied with conflicting values.',
                        }
                      : id === 'analytics.get'
                        ? {
                            description:
                              'Bounded private workspace usage, spend (settledMicros, heldMicros, byKey, byTag), and per-model/route reliability and latency cohorts (p50Ms, p95Ms) over a date window of at most 31 days. Requires read scope.',
                          }
                        : id === 'media.generate'
                          ? {
                              description:
                                'Submit one idempotent image, video, audio, or 3D generation (requires generate scope and Idempotency-Key). Real-time interactive world sessions (operation="world-session") are rejected with 400 operation_requires_world_session and must use POST /v1/world-sessions.',
                            }
                          : id === 'worldSessions.create'
                            ? {
                                description:
                                  'Reserve a bounded real-time interactive world session with deferred upstream start (requires generate scope and Idempotency-Key). Locks the conservative upper-bound wallet hold and concurrency slot without starting upstream GPU/token spend until POST /v1/world-sessions/{id}/signal activates the session. Unclaimed sessions expire automatically at creatingExpiresAt and release 100% of the hold.',
                              }
                            : id === 'worldSessions.list'
                              ? {
                                  description:
                                    'List private workspace world sessions newest-first with cursor pagination and optional status, modelId, providerId, or project filters (requires read scope).',
                                }
                              : id === 'worldSessions.lookup'
                                ? {
                                    description:
                                      'Read-only recovery for a lost POST /v1/world-sessions response using the original Idempotency-Key (requires read scope).',
                                  }
                                : id === 'worldSessions.get'
                                  ? {
                                      description:
                                        'Inspect one private workspace world session, its lifecycle state, hard server deadline, playgroundUrl, and final settlement (requires read scope).',
                                    }
                                  : id === 'worldSessions.signal'
                                    ? {
                                        description:
                                          'Credential-safe signaling broker (requires generate scope). Exchanges ICE configuration or a non-trickle WebRTC SDP offer/answer for fal WMA routes, or activates / refreshes a single-session ephemeral token for Google Genie 4 without ever exposing upstream provider API keys.',
                                      }
                                    : id === 'worldSessions.heartbeat'
                                      ? {
                                          description:
                                            'Extend active world session liveness and return synchronized serverNow, deadlineAt, and remainingSeconds (requires generate scope). Missing heartbeats beyond heartbeatTimeoutSeconds trigger automatic server-side teardown and settlement.',
                                        }
                                      : id === 'worldSessions.end'
                                        ? {
                                            description:
                                              'Immediately stop an active or unclaimed creating world session (requires generate scope). Unclaimed creating sessions settle at 0 and release 100% of the hold; active sessions invoke upstream teardown and settle unused credit back to the workspace.',
                                          }
                                        : {}),
      security: publicOperationIds.has(id)
        ? []
        : operatorOnly
          ? [{ operatorToken: [] }]
          : [{ bearerAuth: [] }, { browserSession: [] }],
      ...(operatorOnly
        ? {
            'x-opengen-operator-only': true,
            description:
              id === 'operator.workerDrain.get' || id === 'operator.workerDrain.set'
                ? 'Installation operator only. Workspace API keys and external read/generate tokens cannot inspect or change worker drain state.'
                : 'Installation operator only. Workspace API keys and external read/generate tokens cannot fund balances.',
          }
        : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(body
        ? { requestBody: { required: id !== 'assets.delete', content: requestContent } }
        : {}),
      responses,
    };
  }
  if (!publicOnly) {
    const session = object(
      {
        authenticated: { type: 'boolean' },
        workspaceId: string,
        recoveryScope: string,
        membershipId: { type: 'string', format: 'uuid' },
        scopes: array(string),
        oidcEnabled: { type: 'boolean' },
        identity: object({ issuer: string, subject: string }),
        profile: object({ email: string, handle: string, avatarUrl: string }, []),
        role: { enum: ['admin', 'member'] },
        canSwitchWorkspace: { type: 'boolean' },
        isOperator: { type: 'boolean' },
        byokDeploymentIds: { type: 'array', items: string },
      },
      ['authenticated', 'oidcEnabled'],
    );
    paths['/v1/session'] = {
      get: {
        operationId: 'session.get',
        summary: 'Read the current browser session',
        tags: ['session'],
        security: [],
        responses: {
          200: {
            description: 'Current browser session state.',
            content: { 'application/json': { schema: session } },
          },
        },
      },
      post: {
        operationId: 'session.create',
        summary: 'Create a browser session from a workspace key',
        tags: ['session'],
        description: 'HTTP browser-session transport only.',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: object({
                token: { type: 'string', writeOnly: true, minLength: 1, maxLength: 512 },
              }),
            },
          },
        },
        responses: {
          ...errorResponses,
          200: {
            description: 'Opaque HttpOnly cookie session created.',
            headers: { 'Set-Cookie': { schema: string } },
            content: { 'application/json': { schema: session } },
          },
        },
      },
      delete: {
        operationId: 'session.delete',
        summary: 'End the current browser session',
        tags: ['session'],
        security: [{ browserSession: [] }],
        responses: {
          200: {
            description: 'Browser session ended.',
            content: { 'application/json': { schema: session } },
          },
        },
      },
    };
    paths['/v1/session/workspace'] = {
      post: {
        operationId: 'session.workspace',
        summary: 'Select a browser session workspace',
        tags: ['session'],
        description:
          'Switch a verified browser session to an accepted workspace. Cookie-session transport only.',
        security: [{ browserSession: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: z.toJSONSchema(sessionWorkspaceSchema, { io: 'input' }) },
          },
        },
        responses: {
          ...errorResponses,
          200: {
            description: 'Browser workspace selected.',
            content: { 'application/json': { schema: session } },
          },
        },
      },
    };
    const comparisonSecurity = [{ bearerAuth: [] }, { browserSession: [] }];
    const comparisonId = {
      name: 'id',
      in: 'path',
      required: true,
      schema: {
        type: 'string',
        pattern: '^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$',
      },
      description: 'Saved private comparison ID. A malformed or unavailable owned ID returns 404.',
    };
    paths['/v1/comparisons'] = {
      get: {
        operationId: 'comparisons.list',
        summary: 'List recent private admitted comparisons',
        tags: ['comparisons'],
        description:
          'Requires read scope. Returns at most 20 admitted comparisons in the current workspace, newest first.',
        security: comparisonSecurity,
        responses: {
          ...errorResponses,
          200: {
            description: 'Recent admitted comparison summaries.',
            content: {
              'application/json': {
                schema: object({ data: { ...array(ref('ComparisonSummary')), maxItems: 20 } }),
              },
            },
          },
        },
      },
      post: {
        operationId: 'comparisons.create',
        summary: 'Submit a private two-route image comparison',
        tags: ['comparisons'],
        description:
          'Requires generate scope and a caller-generated Idempotency-Key header. ' +
          'The prompt is trimmed before checking its bounds. Select two different exact routes with executable, known-priced text-to-image support. ' +
          'Both children use the shared prompt, managed billing, pinned routes and no fallback, and are admitted and reserved atomically. ' +
          'Reusing the same Idempotency-Key with the identical request recovers the original admitted comparison; changing the request conflicts.',
        security: comparisonSecurity,
        parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: z.toJSONSchema(comparisonCreateRequestSchema, { io: 'input' }),
            },
          },
        },
        responses: {
          ...errorResponses,
          202: {
            description: 'Original private comparison admission and child jobs.',
            content: { 'application/json': { schema: ref('ComparisonRun') } },
          },
        },
      },
    };
    paths['/v1/comparisons/lookup'] = {
      get: {
        operationId: 'comparisons.lookup',
        summary: 'Recover a private comparison by its idempotency key',
        tags: ['comparisons'],
        description:
          'Requires read scope. Read-only recovery for a lost POST /v1/comparisons response using the original Idempotency-Key. ' +
          'A 404 response is not proof that acceptance failed; keep recovery read-only or ask the operator to reconcile.',
        security: comparisonSecurity,
        parameters: [
          {
            name: 'idempotencyKey',
            in: 'query',
            required: true,
            schema: z.toJSONSchema(comparisonLookupQuerySchema.shape.idempotencyKey, {
              io: 'input',
            }),
          },
        ],
        responses: {
          ...errorResponses,
          200: {
            description: 'Original admitted private comparison and child jobs.',
            content: { 'application/json': { schema: ref('ComparisonRun') } },
          },
        },
      },
    };
    paths['/v1/comparisons/{id}'] = {
      get: {
        operationId: 'comparisons.get',
        summary: 'Read a private comparison and its original jobs',
        tags: ['comparisons'],
        description:
          'Requires read scope. Read the saved ID to check status and refresh retained private delivery links. ' +
          'Each admitted child keeps its own generation, delivery and settlement state.',
        security: comparisonSecurity,
        parameters: [comparisonId],
        responses: {
          ...errorResponses,
          200: {
            description: 'Private comparison and its retained original child jobs.',
            content: { 'application/json': { schema: ref('ComparisonRun') } },
          },
        },
      },
    };
  }
  paths['/.well-known/webhook-jwks.json'] = {
    get: {
      operationId: 'webhooks.jwks',
      summary: 'Read public Ed25519 verification keys for per-request ad-hoc webhooks',
      tags: ['webhooks'],
      description:
        'Unauthenticated public JWK Set publishing active and rotated Ed25519 (OKP / EdDSA) verification keys for verifying X-OpenGen-Webhook-Signature headers on per-request generation webhooks.',
      security: [],
      responses: {
        200: {
          description: 'Ed25519 JSON Web Key Set.',
          headers: {
            'Cache-Control': { schema: string },
            'Access-Control-Allow-Origin': { schema: string },
          },
          content: { 'application/json': { schema: ref('WebhookJwks') } },
        },
      },
    },
  };
  paths['/v1/generations/{id}/events'] = {
    get: {
      operationId: 'jobs.events',
      summary: 'Stream private job status updates via Server-Sent Events',
      tags: ['generations'],
      description:
        'Bounded Server-Sent Events (text/event-stream) stream backed by durable job status reads. ' +
        'Re-authorizes on every poll tick, emits status events keyed by revision (id: <revision>), ' +
        'sends : heartbeat comments every 10s, emits event: done on terminal non-pending delivery, ' +
        'and closes cleanly with event: reconnect and retry: 1000 at 50s for seamless EventSource reconnection via Last-Event-ID.',
      security: [{ bearerAuth: [] }, { browserSession: [] }],
      parameters: [
        {
          name: 'id',
          in: 'path',
          required: true,
          schema: { type: 'string', format: 'uuid' },
        },
        {
          name: 'afterRevision',
          in: 'query',
          required: false,
          schema: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          description: 'Optional 64-hex revision token to wait past.',
        },
        {
          name: 'Last-Event-ID',
          in: 'header',
          required: false,
          schema: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          description:
            'Standard EventSource reconnect cursor (takes precedence over afterRevision query parameter).',
        },
      ],
      responses: {
        ...errorResponses,
        200: {
          description:
            'SSE stream of status, done, reconnect, and error events with 10s heartbeats and 50s bounded connection window.',
          headers: {
            ...v1ResponseHeaders,
            'Cache-Control': { schema: string },
            'X-Accel-Buffering': { schema: { const: 'no' } },
          },
          content: {
            'text/event-stream': {
              schema: string,
            },
          },
        },
      },
    },
  };
  paths['/health'] = {
    get: {
      operationId: 'health',
      summary: 'Check gateway liveness',
      tags: ['account'],
      security: [],
      responses: {
        200: {
          description: 'Gateway liveness and configuration state.',
          headers: { ...standardRateLimitHeaders },
          content: {
            'application/json': {
              schema: object({
                status: { const: 'ok' },
                database: { type: 'boolean' },
                version: string,
              }),
            },
          },
        },
      },
    },
  };
  const usedTags = new Set<string>();
  for (const pathItem of Object.values(paths)) {
    for (const operation of Object.values(pathItem)) {
      if (
        operation &&
        typeof operation === 'object' &&
        'tags' in operation &&
        Array.isArray(operation.tags)
      ) {
        for (const tag of operation.tags) {
          if (typeof tag === 'string') usedTags.add(tag);
        }
      }
    }
  }
  const tagOrder = Object.keys(OPENAPI_TAG_DESCRIPTIONS);
  const tags = [...usedTags]
    .sort((a, b) => {
      const ai = tagOrder.indexOf(a);
      const bi = tagOrder.indexOf(b);
      if (ai !== -1 || bi !== -1) {
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      }
      return a.localeCompare(b);
    })
    .map((name) => ({
      name,
      ...(OPENAPI_TAG_DESCRIPTIONS[name] ? { description: OPENAPI_TAG_DESCRIPTIONS[name] } : {}),
    }));
  return {
    openapi: '3.1.0',
    info: {
      title: 'OpenGen API',
      version: '0.1.6',
      description:
        'Regional image, video, audio, 3D, and interactive world generation router. Public catalog discovery (GET /v1/models, GET /v1/pricing), stateless cost estimation (POST /v1/pricing/estimate), and zero-auth /mcp/readonly require no credentials or spend. Documented routes may not be executable; inspect route status, pricing, and privacy disclosures before submitting. Unknown provider acceptance must never trigger a blind paid retry. Non-OPTIONS responses on /v1, /v1/*, /openapi.json, and /health emit IETF RateLimit and RateLimit-Policy headers (plus Retry-After on 429). Scheduled endpoint or version retirements follow RFC 8594 / RFC 9745 (Deprecation, Sunset, and Link rel="successor-version" headers with a minimum 30-day advance notice window for non-security breaking removals); see /docs/versioning.',
      license: { name: 'Apache-2.0', identifier: 'Apache-2.0' },
    },
    servers: [
      {
        url: serverOrigin,
        description:
          serverOrigin === 'https://opengen.dev' ? 'OpenGen Production API' : 'OpenGen API',
      },
    ],
    tags,
    externalDocs: {
      description: 'API versioning, deprecation, and RFC 8594 Sunset policy',
      url: `${serverOrigin}/docs/versioning`,
    },
    paths,
    components: {
      headers: {
        RateLimit: {
          description:
            'IETF structured-field remaining quota and reset window in seconds for the active policy (e.g. "public-read";r=300;t=60).',
          schema: { type: 'string' },
        },
        'RateLimit-Policy': {
          description:
            'IETF structured-field quota and window specification for the active policy (e.g. "public-read";q=300;w=60).',
          schema: { type: 'string' },
        },
        'Retry-After': {
          description: 'Seconds to wait before retrying after a 429 Too Many Requests response.',
          schema: { type: 'integer', minimum: 0 },
        },
        'WWW-Authenticate': {
          description:
            'Sent with every 401. "Bearer" when no key was sent, and Bearer error="invalid_token" when the key sent was not accepted.',
          schema: { type: 'string' },
        },
        Deprecation: {
          description:
            'RFC 9745 / RFC 8594 deprecation indicator emitted only when an endpoint or route version is scheduled for deprecation (e.g. @<unix-timestamp> or true). Omitted on active /v1 endpoints.',
          schema: { type: 'string' },
        },
        Sunset: {
          description:
            'RFC 8594 HTTP-date indicating when a deprecated endpoint or route version is scheduled for removal, paired with Link rel="successor-version". Omitted on active /v1 endpoints.',
          schema: { type: 'string' },
        },
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          description:
            'Persist this key with the exact original input before submission. Reuse it only for that request to recover the same accepted job.',
          schema: { type: 'string', minLength: 1, maxLength: 200 },
        },
      },
      schemas: {
        GenerationArguments: z.toJSONSchema(generationSchema.shape.input),
        GenerationProfile: generationProfile,
        ModelSummary: modelSummary,
        CatalogModel: catalogModel,
        ModelProvider: object(
          {
            id: string,
            name: string,
            website: { type: 'string', format: 'uri' },
            description: string,
            parentProviderId: string,
            parentCompanyId: { ...string, deprecated: true },
          },
          ['id', 'name', 'website', 'description'],
        ),
        ModelSeries: object({
          id: string,
          providerId: string,
          companyId: { ...string, deprecated: true },
          name: string,
          description: string,
          modelIds: array(string),
        }),
        PrivacyEvidence: {
          ...object({
            source: { type: 'string', format: 'uri' },
            checkedAt: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            status: { enum: ['documented', 'live-verified'] },
          }),
          additionalProperties: false,
        },
        PublicPrivacyDisclosure: (() => {
          const fact = (valueSchema: Schema): Schema => ({
            ...object({
              value: { oneOf: [{ type: 'null' }, valueSchema] },
              evidence: { oneOf: [{ type: 'null' }, ref('PrivacyEvidence')] },
            }),
            additionalProperties: false,
          });
          return {
            ...object({
              providerId: string,
              deploymentId: string,
              endpointRegion: fact(string),
              inferenceScope: fact(string),
              processingRegions: fact(array(string)),
              storageRegions: fact(array(string)),
              payloadHistory: fact({ enum: ['disabled', 'enabled'] }),
              deploymentLogs: fact({ enum: ['disabled', 'enabled'] }),
              maxDataRetentionSeconds: fact({ type: 'integer', minimum: 0 }),
              zeroDataRetention: fact(boolean),
              controls: {
                ...object({
                  payloadHistoryOptOut: fact(boolean),
                  outputExpiryControl: fact(boolean),
                  privateOutputAcl: fact(boolean),
                }),
                additionalProperties: false,
              },
              notes: array(string),
            }),
            additionalProperties: false,
          };
        })(),
        CatalogRoute: {
          type: 'object',
          properties: {
            id: string,
            modelId: string,
            deploymentId: string,
            upstreamModelId: string,
            operations: array(z.toJSONSchema(generationSchema.shape.operation)),
            resolutions: array(string),
            durations: array({ type: 'number', exclusiveMinimum: 0 }),
            status: { enum: ['documented', 'live-verified', 'retired'] },
            retirement: {
              ...object(
                {
                  scope: {
                    enum: ['route', 'model'],
                    description:
                      'route: only this provider stops, so the model can stay on other routes. model: the whole model shuts down.',
                  },
                  removedOn: { type: 'string', format: 'date' },
                  closesAt: { type: 'string', format: 'date-time' },
                  recommendation: string,
                  replacements,
                  source: ref('Source'),
                },
                ['scope', 'removedOn', 'closesAt', 'recommendation', 'source'],
              ),
              description:
                'Present when this route ends on a known day. From closesAt the status is retired and no new job can start on it.',
            },
            rates: array(ref('Rate')),
            publishedPricing: ref('RoutePublishedPricing'),
            pricingSource: ref('Source'),
            source: ref('Source'),
            privacyDisclosure: ref('PublicPrivacyDisclosure'),
          },
          required: [
            'id',
            'modelId',
            'deploymentId',
            'upstreamModelId',
            'operations',
            'resolutions',
            'durations',
            'status',
            'rates',
            'pricingSource',
            'source',
          ],
          additionalProperties: true,
        },
        CatalogCollectionSummary: {
          ...object({
            slug: { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
            name: string,
            description: string,
            criteria: string,
            modalities: array({ enum: ['image', 'video', 'audio', '3d', 'world'] }),
            modelCount: { type: 'integer', minimum: 0 },
            modelIds: array(string),
          }),
          additionalProperties: false,
        },
        CatalogCollectionDetail: {
          ...object({
            slug: { type: 'string', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
            name: string,
            description: string,
            criteria: string,
            modalities: array({ enum: ['image', 'video', 'audio', '3d', 'world'] }),
            modelCount: { type: 'integer', minimum: 0 },
            modelIds: array(string),
            models: array(ref('CatalogModel')),
            series: array(ref('ModelSeries')),
            routes: array(ref('CatalogRoute')),
          }),
          additionalProperties: false,
        },
        GenerateInput: z.toJSONSchema(generationSchema),
        Job: job,
        WorldSessionCapabilities: {
          ...object(
            {
              maxDurationSeconds: { type: 'integer', minimum: 1, maximum: 3600 },
              defaultMaxDurationSeconds: { type: 'integer', minimum: 1, maximum: 3600 },
              minBillableSeconds: { type: 'integer', minimum: 0, maximum: 3600 },
              defaultHeartbeatTimeoutSeconds: { type: 'integer', minimum: 10, maximum: 300 },
              transports: array({ enum: ['webrtc', 'websocket'] }),
              controls: array({
                enum: ['keyboard', 'pointer', 'prompt-steering', 'camera', 'reset'],
              }),
              supportsSeedImage: boolean,
              audio: { enum: ['switchable', 'always-on', 'unsupported'] },
              fps: { type: 'integer', minimum: 1 },
            },
            [
              'maxDurationSeconds',
              'defaultMaxDurationSeconds',
              'minBillableSeconds',
              'defaultHeartbeatTimeoutSeconds',
              'transports',
              'controls',
              'supportsSeedImage',
              'audio',
            ],
          ),
          additionalProperties: false,
        },
        WorldSessionIceServer: {
          ...object(
            {
              urls: { oneOf: [string, array(string)] },
              username: string,
              credential: string,
            },
            ['urls'],
          ),
          additionalProperties: false,
        },
        WorldSession: object(
          {
            id: { type: 'string', format: 'uuid' },
            workspaceId: string,
            modelId: string,
            operation: { const: 'world-session' },
            routeId: string,
            deploymentId: string,
            status: { enum: [...worldSessionStatuses] },
            protocol: { enum: [...worldSessionProtocols] },
            maxDurationSeconds: { type: 'integer', minimum: 1, maximum: 3600 },
            minBillableSeconds: { type: 'integer', minimum: 0 },
            heartbeatTimeoutSeconds: { type: ['integer', 'null'], minimum: 10, maximum: 300 },
            creatingExpiresAt: { type: 'string', format: 'date-time' },
            activatedAt: { type: ['string', 'null'], format: 'date-time' },
            deadlineAt: { type: ['string', 'null'], format: 'date-time' },
            lastHeartbeatAt: { type: ['string', 'null'], format: 'date-time' },
            endedAt: { type: ['string', 'null'], format: 'date-time' },
            closedAt: { type: ['string', 'null'], format: 'date-time' },
            settledAt: { type: ['string', 'null'], format: 'date-time' },
            endReason: { enum: [...worldSessionEndReasons, null] },
            reservedMicros: money,
            settledMicros: nullableMoney,
            billing: generationFeeView,
            playgroundUrl: { type: 'string', format: 'uri' },
            capabilities: ref('WorldSessionCapabilities'),
            input: ref('GenerationArguments'),
            attribution: {
              type: ['object', 'null'],
              properties: {
                kind: { enum: ['api', 'browser', 'oauth', 'bootstrap', 'unknown'] },
                ...Object.fromEntries(
                  ['keyId', 'membershipId', 'grantId', 'clientId'].map((name) => [
                    name,
                    { type: ['string', 'null'] },
                  ]),
                ),
              },
              additionalProperties: false,
            },
            metadata: object(
              {
                project: { type: 'string', maxLength: 80 },
                tags: {
                  type: 'object',
                  maxProperties: 16,
                  additionalProperties: { type: 'string', maxLength: 160 },
                },
              },
              [],
            ),
            error: { type: ['string', 'null'] },
            structuredError: structuredJobError,
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
          [
            'id',
            'workspaceId',
            'modelId',
            'operation',
            'routeId',
            'deploymentId',
            'status',
            'protocol',
            'maxDurationSeconds',
            'minBillableSeconds',
            'heartbeatTimeoutSeconds',
            'creatingExpiresAt',
            'activatedAt',
            'deadlineAt',
            'lastHeartbeatAt',
            'endedAt',
            'closedAt',
            'settledAt',
            'endReason',
            'reservedMicros',
            'settledMicros',
            'input',
            'error',
            'createdAt',
            'updatedAt',
          ],
        ),
        WorldSessionCreateRequest: z.toJSONSchema(worldSessionCreateRequestSchema, { io: 'input' }),
        WorldSessionSignalRequest: z.toJSONSchema(worldSessionSignalRequestSchema, { io: 'input' }),
        WorldSessionSignalResponse: {
          oneOf: [
            object(
              {
                protocol: { const: 'fal-wma-webrtc-proxy' },
                action: { const: 'ice' },
                iceServers: array(ref('WorldSessionIceServer')),
                status: string,
              },
              ['protocol', 'action', 'iceServers'],
            ),
            object(
              {
                protocol: { const: 'fal-wma-webrtc-proxy' },
                action: { const: 'offer' },
                answerSdp: string,
                iceServers: array(ref('WorldSessionIceServer')),
                activatedAt: { type: 'string', format: 'date-time' },
                deadlineAt: { type: 'string', format: 'date-time' },
                heartbeatIntervalSeconds: { type: 'integer', minimum: 1 },
                configurePayload: { type: 'object', additionalProperties: true },
              },
              [
                'protocol',
                'action',
                'answerSdp',
                'activatedAt',
                'deadlineAt',
                'heartbeatIntervalSeconds',
              ],
            ),
            object(
              {
                protocol: { const: 'google-interactions-ws' },
                action: { const: 'activate' },
                relayMode: { const: 'server-metered' },
                relayPath: string,
                relayUrl: { type: 'string', format: 'uri' },
                relayToken: string,
                tokenExpiresAt: { type: 'string', format: 'date-time' },
                activatedAt: { type: 'string', format: 'date-time' },
                deadlineAt: { type: 'string', format: 'date-time' },
                heartbeatIntervalSeconds: { type: 'integer', minimum: 1 },
                steeringBudget: object(
                  {
                    maxSteeringInputTokens: { type: 'integer', minimum: 1 },
                    maxSteeringMessageBytes: { type: 'integer', minimum: 1 },
                    maxUserActionEvents: { type: 'integer', minimum: 1 },
                  },
                  ['maxSteeringInputTokens', 'maxSteeringMessageBytes', 'maxUserActionEvents'],
                ),
              },
              [
                'protocol',
                'action',
                'relayMode',
                'relayPath',
                'relayUrl',
                'relayToken',
                'tokenExpiresAt',
                'activatedAt',
                'deadlineAt',
                'heartbeatIntervalSeconds',
                'steeringBudget',
              ],
            ),
            object(
              {
                protocol: { enum: ['google-interactions-webrtc', 'google-interactions-ws'] },
                action: { enum: ['activate', 'refresh-token'] },
                relayMode: { const: 'byok-direct' },
                interactionId: string,
                ephemeralToken: string,
                tokenExpiresAt: { type: 'string', format: 'date-time' },
                activatedAt: { type: 'string', format: 'date-time' },
                deadlineAt: { type: 'string', format: 'date-time' },
                heartbeatIntervalSeconds: { type: 'integer', minimum: 1 },
                worldSetupPayload: object(
                  {
                    worldPrompt: string,
                    referenceImage: object(
                      {
                        mimeType: string,
                        data: string,
                      },
                      ['mimeType', 'data'],
                    ),
                  },
                  [],
                ),
              },
              [
                'protocol',
                'action',
                'relayMode',
                'interactionId',
                'ephemeralToken',
                'tokenExpiresAt',
                'activatedAt',
                'deadlineAt',
                'heartbeatIntervalSeconds',
              ],
            ),
          ],
        },
        WorldSessionHeartbeatResponse: object({
          id: { type: 'string', format: 'uuid' },
          status: { enum: [...worldSessionStatuses] },
          serverNow: { type: 'string', format: 'date-time' },
          deadlineAt: { type: ['string', 'null'], format: 'date-time' },
          remainingSeconds: { type: 'integer', minimum: 0 },
          heartbeatIntervalSeconds: { type: 'integer', minimum: 1 },
          alive: boolean,
        }),
        WorldSessionEndResponse: object({
          id: { type: 'string', format: 'uuid' },
          status: { enum: [...worldSessionStatuses] },
          endReason: { enum: [...worldSessionEndReasons, null] },
          endedAt: { type: ['string', 'null'], format: 'date-time' },
          settledMicros: nullableMoney,
          reservedMicros: money,
        }),
        WorldSessionListPage: object({
          items: array(ref('WorldSession')),
          nextCursor: { type: ['string', 'null'] },
        }),
        ComparisonChild: object({
          input: ref('GenerateInput'),
          endpointRegion: string,
          providerId: string,
          estimatedMicros: money,
          ceilingMicros: money,
          notices: array(string),
        }),
        ComparisonJob: {
          allOf: [
            ref('Job'),
            object({
              executionTiming: {
                type: ['object', 'null'],
                properties: {
                  durationMs: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
                  source: { enum: ['gateway', 'provider'] },
                },
                required: ['durationMs', 'source'],
                additionalProperties: false,
              },
            }),
          ],
        },
        ComparisonRun: object({
          id: { type: 'string', format: 'uuid' },
          admittedAt: { type: 'string', format: 'date-time' },
          children: { ...array(ref('ComparisonChild')), minItems: 2, maxItems: 2 },
          estimatedMicros: money,
          ceilingMicros: money,
          jobs: { ...array(ref('ComparisonJob')), maxItems: 2 },
        }),
        ComparisonSummary: object({
          id: { type: 'string', format: 'uuid' },
          admittedAt: { type: 'string', format: 'date-time' },
          routeIds: { ...array(string), minItems: 2, maxItems: 2 },
        }),
        DoctorReport: object(
          {
            authenticated: { const: true },
            authorized: {
              type: 'boolean',
              description:
                'Whether this credential has generate scope. Human request/payer approval is separately required.',
            },
            account: { type: ['object', 'null'], properties: { issuer: string, subject: string } },
            payingWorkspace: object({ id: string, name: { type: ['string', 'null'] } }),
            scopes: array(string),
            policy: { type: ['object', 'null'] },
            maxCostMicros: nullableMoney,
            balance: ref('Balance'),
            billingHold: { type: ['boolean', 'null'] },
            executionScope: object({
              profile: { enum: ['unrestricted', 'qualification-sg-v1'] },
              queuedConflicts: { ...integer, minimum: 0 },
              transitionBlocked: { type: 'boolean' },
            }),
            executableRoutes: object({
              managed: array(string),
              byok: array(string),
              evidence: { const: 'configuration-only' },
            }),
            blockers: array(object({ code: string, message: string, nextCommand: string })),
            nextBlocker: {
              type: ['object', 'null'],
              properties: { code: string, message: string, nextCommand: string },
            },
            nextCommand: string,
            notices: array(string),
          },
          [
            'authenticated',
            'authorized',
            'account',
            'payingWorkspace',
            'scopes',
            'policy',
            'maxCostMicros',
            'balance',
            'billingHold',
            'executableRoutes',
            'blockers',
            'nextBlocker',
            'nextCommand',
            'notices',
          ],
        ),
        Balance: balance,
        DeploymentScope: {
          enum: ['regional', 'mainland-china', 'international', 'global', 'undisclosed'],
        },
        AppliedRoutePromotion: object(
          {
            id: string,
            kind: { enum: ['free-generations', 'percent-discount'] },
            label: string,
            discountPercent: { type: 'number', minimum: 0, maximum: 100 },
            listCostMicros: money,
            effectiveCostMicros: money,
            discountMicros: money,
            freeUnits: { ...integer, minimum: 1 },
            remainingFreeUnits: { ...integer, minimum: 0 },
            quotaLimit: { ...integer, minimum: 1 },
          },
          [
            'id',
            'kind',
            'label',
            'discountPercent',
            'listCostMicros',
            'effectiveCostMicros',
            'discountMicros',
          ],
        ),
        PricingEstimate: object(
          {
            modelId: string,
            operation: z.toJSONSchema(generationSchema.shape.operation),
            selectedRouteId: { type: ['string', 'null'] },
            lowestEstimatedCostMicros: nullableMoney,
            recommendedMaxCostMicros: nullableMoney,
            appliedPromotion: ref('AppliedRoutePromotion'),
            estimateOnly: { const: true },
            notices: array(string),
            candidates: array(
              object(
                {
                  routeId: string,
                  deploymentId: string,
                  providerId: string,
                  endpointRegion: string,
                  scope: ref('DeploymentScope'),
                  operations: array(z.toJSONSchema(generationSchema.shape.operation)),
                  feature: ref('RouteFeature'),
                  estimatedCostMicros: nullableMoney,
                  promotion: ref('AppliedRoutePromotion'),
                  currency: { const: 'USD' },
                  executable: { type: 'boolean' },
                  reason: { type: ['string', 'null'] },
                  source: ref('Source'),
                  notices: array(string),
                  issues: array(object({ code: string, field: string, message: string })),
                },
                [
                  'routeId',
                  'deploymentId',
                  'providerId',
                  'endpointRegion',
                  'scope',
                  'estimatedCostMicros',
                  'currency',
                  'executable',
                  'reason',
                  'source',
                  'notices',
                ],
              ),
            ),
            workspaceEligibility: object({
              billingMode: { enum: ['managed', 'byok'] },
              policyAllowed: { type: 'boolean' },
              sufficientBalance: { type: ['boolean', 'null'] },
              hasActiveBillingHold: { type: 'boolean' },
              executableCandidateCount: { ...integer, minimum: 0 },
              blockers: array(string),
            }),
          },
          [
            'modelId',
            'operation',
            'selectedRouteId',
            'lowestEstimatedCostMicros',
            'recommendedMaxCostMicros',
            'estimateOnly',
            'notices',
            'candidates',
          ],
        ),
        PricingEstimateBatch: object(
          {
            estimateOnly: { const: true },
            currency: { const: 'USD' },
            count: { ...integer, minimum: 1, maximum: 20 },
            estimates: array(ref('PricingEstimate')),
            totalEstimatedCostMicros: nullableMoney,
            totalLowestEstimatedCostMicros: nullableMoney,
            totalRecommendedMaxCostMicros: nullableMoney,
            knownEstimatedCostMicros: money,
            knownRecommendedMaxCostMicros: money,
            unknownEstimateCount: { ...integer, minimum: 0 },
            unknownRecommendedMaxCount: { ...integer, minimum: 0 },
            workspaceEligibility: object({
              sufficientBalance: { type: ['boolean', 'null'] },
              hasActiveBillingHold: { type: 'boolean' },
              allPolicyAllowed: { type: 'boolean' },
              allExecutable: { type: 'boolean' },
              blockers: array(string),
            }),
          },
          [
            'estimateOnly',
            'currency',
            'count',
            'estimates',
            'totalEstimatedCostMicros',
            'totalLowestEstimatedCostMicros',
            'totalRecommendedMaxCostMicros',
            'knownEstimatedCostMicros',
            'knownRecommendedMaxCostMicros',
            'unknownEstimateCount',
            'unknownRecommendedMaxCount',
          ],
        ),
        MediaTaskOutputAsset: object(
          {
            kind: { enum: ['video', 'image', 'audio', 'contact-sheet', 'diff-sheet'] },
            label: string,
            mediaType: string,
            byteLength: { ...integer, minimum: 1 },
            sha256: string,
            width: { ...integer, minimum: 1 },
            height: { ...integer, minimum: 1 },
            durationSeconds: { type: 'number', minimum: 0 },
            assetKey: string,
            url: { type: 'string', format: 'uri' },
            downloadUrl: { type: 'string', format: 'uri' },
            expiresAt: { type: 'string', format: 'date-time' },
          },
          ['kind', 'mediaType', 'byteLength', 'sha256', 'url', 'expiresAt'],
        ),
        MediaTask: object(
          {
            id: { type: 'string', format: 'uuid' },
            workspaceId: string,
            kind: { enum: ['inspect', 'prepare-clip', 'render', 'diff', 'check-script'] },
            status: { enum: ['queued', 'running', 'succeeded', 'failed', 'cancelled'] },
            idempotencyKey: string,
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            completedAt: { type: ['string', 'null'], format: 'date-time' },
            result: { type: ['object', 'null'] },
            outputs: array(ref('MediaTaskOutputAsset')),
            error: {
              oneOf: [
                { type: 'null' },
                object({
                  code: string,
                  message: string,
                  retryable: { type: 'boolean' },
                }),
              ],
            },
            telemetry: object({
              wallMs: { type: ['integer', 'null'], minimum: 0 },
              outputSeconds: { type: ['number', 'null'], minimum: 0 },
              mode: { type: ['string', 'null'] },
              upstreamCostMicros: nullableMoney,
              billingMode: { const: 'included-utility' },
            }),
          },
          [
            'id',
            'workspaceId',
            'kind',
            'status',
            'idempotencyKey',
            'createdAt',
            'updatedAt',
            'completedAt',
            'result',
            'outputs',
            'error',
            'telemetry',
          ],
        ),
        ...mergeExtensionOpenApiSchemas(extensions),
        RouteAlias: {
          ...object(
            {
              id: string,
              routeId: string,
              operation: z.toJSONSchema(generationSchema.shape.operation),
            },
            ['id', 'routeId'],
          ),
          additionalProperties: false,
        },
        RouteFeature: {
          ...object(
            {
              id: string,
              label: string,
              summary: string,
            },
            ['id', 'label'],
          ),
          additionalProperties: false,
        },
        Source: object(
          { url: { type: 'string', format: 'uri' }, checkedAt: string, note: string },
          ['url', 'checkedAt'],
        ),
        Rate: {
          ...object(
            {
              resolution: string,
              operation: z.toJSONSchema(generationSchema.shape.operation),
              unit: {
                enum: [
                  'image',
                  'output-second',
                  'character-1k',
                  'megapixel',
                  'model',
                  'session-second',
                ],
              },
              usdMicros: money,
              note: string,
            },
            ['resolution', 'unit', 'usdMicros'],
          ),
          additionalProperties: false,
        },
        PublishedOutputRate: {
          ...object(
            {
              resolution: string,
              operation: z.toJSONSchema(generationSchema.shape.operation),
              unit: {
                enum: [
                  'image',
                  'output-second',
                  'character-1k',
                  'megapixel',
                  'model',
                  'session-second',
                ],
              },
              usdMicros: money,
              note: string,
              approximate: { const: true },
              quality: { enum: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] },
            },
            ['resolution', 'unit', 'usdMicros'],
          ),
          additionalProperties: false,
        },
        RoutePublishedPricing: {
          ...object(
            {
              summary: string,
              source: ref('Source'),
              conditions: array(string),
              outputRates: array(ref('PublishedOutputRate')),
            },
            ['summary', 'source', 'conditions'],
          ),
          additionalProperties: false,
        },
        RoutePricingOperationOverride: {
          ...object(
            {
              resolutions: array(string),
              durations: array({ type: 'number', exclusiveMinimum: 0 }),
              pricingSource: ref('Source'),
              publishedPricing: ref('RoutePublishedPricing'),
            },
            [],
          ),
          additionalProperties: false,
        },
        RoutePricing: {
          ...object(
            {
              routeId: string,
              modelId: string,
              modelName: string,
              modality: { enum: ['image', 'video', 'audio', '3d', 'world'] },
              deploymentId: string,
              providerId: string,
              providerName: string,
              official: { type: 'boolean' },
              endpointRegion: string,
              processingScope: ref('DeploymentScope'),
              processingRegions: {
                oneOf: [{ type: 'null' }, array(string)],
              },
              status: { enum: ['documented', 'live-verified', 'retired'] },
              liveVerification: object(
                {
                  checkedAt: string,
                  operation: z.toJSONSchema(generationSchema.shape.operation),
                  operations: {
                    ...array(z.toJSONSchema(generationSchema.shape.operation)),
                    minItems: 1,
                  },
                  resolution: string,
                  duration: { type: 'number', exclusiveMinimum: 0 },
                },
                ['checkedAt', 'operation', 'resolution'],
              ),
              feature: ref('RouteFeature'),
              operations: array(z.toJSONSchema(generationSchema.shape.operation)),
              resolutions: array(string),
              durations: array({ type: 'number', exclusiveMinimum: 0 }),
              currency: { const: 'USD' },
              rates: array(ref('Rate')),
              publishedPricing: { oneOf: [{ type: 'null' }, ref('RoutePublishedPricing')] },
              pricingSource: ref('Source'),
              operationPricing: {
                type: 'object',
                additionalProperties: ref('RoutePricingOperationOverride'),
              },
            },
            [
              'routeId',
              'modelId',
              'modelName',
              'modality',
              'deploymentId',
              'providerId',
              'providerName',
              'official',
              'endpointRegion',
              'processingScope',
              'processingRegions',
              'status',
              'operations',
              'resolutions',
              'durations',
              'currency',
              'rates',
              'publishedPricing',
              'pricingSource',
            ],
          ),
          additionalProperties: false,
        },
        OwnedAsset: object(
          {
            assetKey: string,
            state: {
              enum: [
                'prepared',
                'uploading',
                'processing',
                'ready',
                'failed',
                'expired',
                'deleted',
              ],
            },
            mediaType: { type: ['string', 'null'] },
            byteLength: nullableMoney,
            sha256: { type: ['string', 'null'] },
            expiresAt: { type: ['string', 'null'], format: 'date-time' },
            deletionPending: { type: 'boolean' },
            width: { type: 'integer', minimum: 1 },
            height: { type: 'integer', minimum: 1 },
            durationSeconds: { type: 'number', exclusiveMinimum: 0 },
          },
          [
            'assetKey',
            'state',
            'mediaType',
            'byteLength',
            'sha256',
            'expiresAt',
            'deletionPending',
          ],
        ),
        OwnedAssetListPage: object({
          items: array(ref('OwnedAsset')),
          nextCursor: { type: ['string', 'null'] },
        }),
        PreparedUpload: object({
          key: string,
          uploadUrl: { type: 'string', format: 'uri' },
          headers: { type: 'object', additionalProperties: { type: 'string' } },
          expiresAt: { type: 'string', format: 'date-time' },
        }),
        WorkerDrainState: object({
          draining: { type: 'boolean' },
          drainUntil: { type: ['string', 'null'], format: 'date-time' },
          reason: { type: ['string', 'null'] },
          updatedAt: { type: ['string', 'null'], format: 'date-time' },
          inFlight: object({
            submittingJobs: { type: 'integer', minimum: 0 },
            runningMediaTasks: { type: 'integer', minimum: 0 },
            total: { type: 'integer', minimum: 0 },
          }),
        }),
        ModelDetail: object({
          model: ref('CatalogModel'),
          series: { oneOf: [ref('ModelSeries'), { type: 'null' }] },
          routes: array(ref('CatalogRoute')),
          pricing: array(ref('RoutePricing')),
          deployments: array({ type: 'object' }),
        }),
        WorkspaceAnalytics: object({
          since: { type: 'string', format: 'date-time' },
          until: { type: 'string', format: 'date-time' },
          sampleCount: { type: 'integer', minimum: 0 },
          settledMicros: nullableMoney,
          heldMicros: nullableMoney,
          unknownAccountingCount: { type: 'integer', minimum: 0 },
          truncated: { type: 'boolean' },
          attributionTruncated: { type: 'boolean' },
          tagsTruncated: { type: 'boolean' },
          byKey: array(
            object({
              keyId: { type: ['string', 'null'] },
              sampleCount: { type: 'integer', minimum: 0 },
              settledMicros: nullableMoney,
              heldMicros: nullableMoney,
              unknownAccountingCount: { type: 'integer', minimum: 0 },
            }),
          ),
          byTag: array(
            object({
              name: string,
              value: string,
              sampleCount: { type: 'integer', minimum: 0 },
              settledMicros: nullableMoney,
              heldMicros: nullableMoney,
              unknownAccountingCount: { type: 'integer', minimum: 0 },
            }),
          ),
          cohorts: array(
            object({
              modelId: string,
              operation: string,
              routeId: string,
              deploymentId: string,
              providerId: { type: ['string', 'null'] },
              endpointRegion: { type: ['string', 'null'] },
              configuration: { type: 'object' },
              configurationFingerprint: string,
              sampleCount: { type: 'integer', minimum: 0 },
              succeeded: { type: 'integer', minimum: 0 },
              failed: { type: 'integer', minimum: 0 },
              cancelled: { type: 'integer', minimum: 0 },
              unresolved: { type: 'integer', minimum: 0 },
              delivered: { type: 'integer', minimum: 0 },
              unverifiedDelivery: { type: 'integer', minimum: 0 },
              providerOutcomeLatency: object({
                sampleCount: { type: 'integer', minimum: 0 },
                p50Ms: { type: ['number', 'null'] },
                p95Ms: { type: ['number', 'null'] },
              }),
              ...Object.fromEntries(
                ['queueLatency', 'executionLatency', 'deliveryLatency', 'endToEndLatency'].map(
                  (name) => [
                    name,
                    {
                      type: ['object', 'null'],
                      properties: {
                        sampleCount: { type: 'integer', minimum: 0 },
                        p50Ms: { type: ['number', 'null'] },
                        p95Ms: { type: ['number', 'null'] },
                      },
                      required: ['sampleCount', 'p50Ms', 'p95Ms'],
                    },
                  ],
                ),
              ),
            }),
          ),
        }),
        WebhookPublicJwk: {
          ...object({
            kty: { const: 'OKP' },
            crv: { const: 'Ed25519' },
            alg: { const: 'EdDSA' },
            use: { const: 'sig' },
            kid: string,
            x: string,
          }),
          additionalProperties: false,
        },
        WebhookJwks: {
          ...object({
            keys: array(ref('WebhookPublicJwk')),
          }),
          additionalProperties: false,
        },
        OutputAsset: object(
          {
            outputIndex: {
              type: 'integer',
              minimum: 0,
              maximum: 19,
              description:
                'Stable original receipt slot for owned output reuse, independent of this output’s current array position. Use this value with POST /v1/assets ({ source: "job_output" }) or MCP upload_asset.',
            },
            url: { type: 'string', format: 'uri' },
            mediaType: string,
            fidelity: { const: 'unverified' },
            expiresAt: { type: 'string', format: 'date-time' },
            sha256: string,
            byteLength: { type: 'integer', minimum: 1 },
            c2pa: object(
              {
                status: {
                  enum: ['trusted', 'valid', 'invalid', 'absent', 'unknown', 'unavailable'],
                },
                checkedAt: { type: 'string', format: 'date-time' },
                sha256: string,
                tool: { const: 'c2patool' },
                validationCodes: array(string),
                reason: string,
                manifestLabel: string,
                signer: string,
                reportSha256: string,
              },
              ['status', 'checkedAt', 'sha256', 'tool', 'validationCodes'],
            ),
          },
          ['url', 'mediaType', 'fidelity'],
        ),
        Error: object({
          error: object(
            {
              code: string,
              message: string,
              issues: array(
                object(
                  {
                    code: string,
                    field: string,
                    message: string,
                    limit: { type: ['number', 'string'] },
                    received: { type: ['number', 'string'] },
                  },
                  ['code', 'field', 'message'],
                ),
              ),
              quota: object(
                {
                  used: { ...integer, minimum: 0 },
                  limit: { ...integer, minimum: 1 },
                  baseLimit: { ...integer, minimum: 1 },
                  spendBonus: { ...integer, minimum: 0 },
                  hardCap: { ...integer, minimum: 1 },
                  windowHours: { ...integer, minimum: 1 },
                  spendWindowDays: { ...integer, minimum: 1 },
                  qualifyingSpendMicros: { ...integer, minimum: 0 },
                  resetAt: string,
                },
                [
                  'used',
                  'limit',
                  'baseLimit',
                  'spendBonus',
                  'hardCap',
                  'windowHours',
                  'spendWindowDays',
                  'qualifyingSpendMicros',
                ],
              ),
              freeAlternative: {
                const: true,
                description:
                  'Present on funded_workspace_required when the message also names a way that needs no credit.',
              },
              freeOffer: {
                ...object({
                  modelId: string,
                  operation: z.toJSONSchema(generationSchema.shape.operation),
                  routeId: string,
                  remainingFreeUnits: { type: ['integer', 'null'], minimum: 0 },
                }),
                description:
                  'On 402 insufficient_balance, a request this workspace may still make for free. Estimate it with maxCostMicros 0 and check that the price is $0. remainingFreeUnits is null when the server could not count them.',
              },
              requiredMicros: {
                ...integer,
                minimum: 0,
                description:
                  'On 402 insufficient_balance: the credit this request needs in all, in millionths of a US dollar.',
              },
              availableMicros: {
                ...integer,
                minimum: 0,
                description:
                  'On 402 insufficient_balance: the credit the workspace has now, in millionths of a US dollar.',
              },
              billingUrl: {
                ...string,
                description:
                  'On 402 insufficient_balance: where a person can add enough credit. Absent on a gateway without billing.',
              },
              providersUrl: {
                ...string,
                description:
                  'On 402 insufficient_balance: where to connect a provider key of your own instead.',
              },
              jobStatus: string,
              elapsedSeconds: { ...integer, minimum: 0 },
              typicalDurationSeconds: object({
                min: { ...integer, minimum: 1 },
                max: { ...integer, minimum: 1 },
              }),
              recommendedWaitMs: { ...integer, minimum: 0 },
              cancellable: { type: 'boolean' },
              nextAction: string,
              signUpUrl: {
                ...string,
                description:
                  'On 401: where to create an account or sign in. Absent on a gateway without sign-in.',
              },
              apiKeysUrl: {
                ...string,
                description:
                  'On 401: where to create an API key after signing in. Absent on a gateway without sign-in.',
              },
              docsUrl: { ...string, description: 'On 401: how to authenticate.' },
            },
            ['code', 'message'],
          ),
        }),
      },
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Workspace-scoped OpenGen API key or configured external resource token. Provider credentials are never OpenGen client credentials.',
        },
        browserSession: { type: 'apiKey', in: 'cookie', name: 'og_session' },
        operatorToken: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Privileged installation bootstrap credential. Never expose to customers or anonymous frontend requests.',
        },
      },
    },
  };
}
