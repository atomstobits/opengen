import { jobStatusQuerySchema } from './job-status.js';
import {
  governancePolicySchema,
  governanceKeyUpdateSchema,
  governanceKeyRotateSchema,
  governancePolicyUpdateSchema,
  governancePolicyArchiveSchema,
} from './governance.js';
import { assetCreateSchema, assetGetQuerySchema, assetKeySchema } from './owned-assets.js';
import {
  mediaCheckScriptSchema,
  mediaDiffSchema,
  mediaInspectSchema,
  mediaPrepareClipSchema,
  mediaRenderSchema,
  mediaTaskLookupQuerySchema,
} from './media-tasks.js';
import { z } from 'zod';
import {
  MAX_PRICING_ESTIMATE_BATCH,
  operationRequest,
  operationTargets,
  modelGetQuerySchema,
  pricingQuerySchema,
  routesListQuerySchema,
  worldSessionCreateRequestSchema,
  worldSessionListQuerySchema,
  type OperationId,
} from '@media-router/contracts';
import { catalogSearchQuerySchema } from '@media-router/catalog';
import { generationSchema } from './validation.js';
import { keyScopes } from '@media-router/engine';
import { notificationPreferencesSchema } from './notifications.js';
import { alertSettingsSchema } from './events.js';
import { ledgerQuerySchema, reconciliationSchema, workerDrainSchema } from './operator.js';
import { comparisonCreateRequestSchema, comparisonLookupQuerySchema } from './comparison.js';
import { worldSessionLookupQuerySchema } from './world-sessions.js';
import {
  enabledExtensionOperations,
  type ServerExtension,
  type ServerOperationDefinition,
} from './extensions.js';

export const modelSchemaQuerySchema = z
  .object({ modelId: generationSchema.shape.modelId, operation: generationSchema.shape.operation })
  .strict();

export const pricingEstimateBatchSchema = z
  .object({
    requests: z.array(generationSchema).min(1).max(MAX_PRICING_ESTIMATE_BATCH),
  })
  .strict();

const keyId = z.uuid();
const name = z.string().min(1).max(80);
export const activityQuerySchema = z
  .object({
    modelId: z.string().min(1).max(200).optional(),
    providerId: z.string().min(1).max(200).optional(),
    deploymentId: z.string().min(1).max(200).optional(),
    endpointRegion: z.string().min(1).max(200).optional(),
    operation: z.string().min(1).max(200).optional(),
    keyId: z.string().min(1).max(200).optional(),
    status: z
      .enum([
        'queued',
        'submitting',
        'running',
        'submission-unknown',
        'succeeded',
        'failed',
        'cancelled',
      ])
      .optional(),
    project: z.string().min(1).max(200).optional(),
    since: z.string().max(50).optional(),
    until: z.string().max(50).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().max(2048).optional(),
  })
  .strict();
const body = <const T extends string, S extends z.ZodType>(operationId: T, input: S) =>
  z.object({ operationId: z.literal(operationId), input });
const empty = z.object({}).strict();
const namedId = z.object({ id: keyId }).strict();
const worldSessionSignalSdpSchema = z
  .string()
  .min(8)
  .max(65_536)
  .refine(
    (sdp) => sdp.startsWith('v=0') && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(sdp),
    'SDP must begin with v=0 and contain no control characters.',
  );
const worldSessionSignalCallSchema = z.discriminatedUnion('action', [
  z.object({ id: keyId, action: z.literal('ice') }).strict(),
  z
    .object({
      id: keyId,
      action: z.literal('offer'),
      sdp: worldSessionSignalSdpSchema,
    })
    .strict(),
  z
    .object({
      id: keyId,
      action: z.literal('activate'),
      transport: z.enum(['webrtc', 'websocket']).optional(),
    })
    .strict(),
  z.object({ id: keyId, action: z.literal('refresh-token') }).strict(),
]);
const paid = <const T extends string, S extends z.ZodType>(operationId: T, input: S) =>
  z.object({
    operationId: z.literal(operationId),
    input,
    idempotencyKey: z.string().min(1).max(200),
  });
/** Explicit allowlist. No caller-controlled method, origin, headers or URL can become a proxy target. */
const coreCallOptions = [
  z.object({
    operationId: z.literal('media.generate'),
    input: generationSchema,
    idempotencyKey: z.string().min(1).max(200),
  }),
  paid('media.inspect', mediaInspectSchema),
  paid('media.prepareClip', mediaPrepareClipSchema),
  paid('media.render', mediaRenderSchema),
  paid('media.diff', mediaDiffSchema),
  paid('media.checkScript', mediaCheckScriptSchema),
  body('media.lookupTask', mediaTaskLookupQuerySchema),
  body(
    'media.getTask',
    z.object({ id: keyId, waitMs: z.number().int().min(0).max(25_000).optional() }).strict(),
  ),
  body('catalog.list', empty),
  body('doctor.get', empty),
  body('collections.list', empty),
  body('collections.get', z.object({ slug: z.string().min(1).max(160) }).strict()),
  body('models.list', catalogSearchQuerySchema),
  body(
    'models.get',
    z
      .object({
        provider: z.string().min(1).max(80),
        model: z.string().min(1).max(160),
        ...modelGetQuerySchema.shape,
      })
      .strict(),
  ),
  body('models.schema', modelSchemaQuerySchema),
  body('routes.list', routesListQuerySchema),
  body('pricing.list', pricingQuerySchema),
  body('pricing.estimate', generationSchema),
  body('pricing.estimateBatch', pricingEstimateBatchSchema),
  body('metrics.list', empty),
  z.object({
    operationId: z.literal('assets.create'),
    input: assetCreateSchema,
    idempotencyKey: z.string().min(1).max(200).optional(),
  }),
  body('assets.complete', assetKeySchema),
  body('assets.get', assetGetQuerySchema),
  body('assets.delete', assetKeySchema),
  body('analytics.get', activityQuerySchema.omit({ cursor: true, limit: true })),
  body('activity.list', activityQuerySchema),
  body('activity.analytics', activityQuerySchema.omit({ cursor: true, limit: true })),
  body(
    'notifications.list',
    z
      .object({
        limit: z.number().int().min(1).max(100).optional(),
        cursor: z.string().max(2048).optional(),
        unreadOnly: z.boolean().optional(),
      })
      .strict(),
  ),
  body('notifications.preferences.get', empty),
  body('notifications.preferences.put', notificationPreferencesSchema),
  body('notifications.read', namedId),
  body('jobs.list', activityQuerySchema),
  body('jobs.get', namedId),
  body('jobs.status', jobStatusQuerySchema),
  body('jobs.lookup', z.object({ idempotencyKey: z.string().min(1).max(200) }).strict()),
  body('jobs.cancel', namedId),
  body('jobs.purgeOutputs', namedId),
  paid('worldSessions.create', worldSessionCreateRequestSchema),
  body('worldSessions.list', worldSessionListQuerySchema),
  body('worldSessions.lookup', worldSessionLookupQuerySchema),
  body('worldSessions.get', namedId),
  body('worldSessions.signal', worldSessionSignalCallSchema),
  body('worldSessions.heartbeat', namedId),
  body('worldSessions.end', namedId),
  body('comparisons.list', empty),
  paid('comparisons.create', comparisonCreateRequestSchema),
  body('comparisons.lookup', comparisonLookupQuerySchema),
  body('comparisons.get', namedId),
  body('balance.get', empty),
  body('ledger.list', ledgerQuerySchema),
  body('ledger.export', ledgerQuerySchema.extend({ format: z.literal('json').default('json') })),
  body(
    'operator.inspect',
    z.object({ workspaceId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), id: keyId }).strict(),
  ),
  body(
    'operator.reconcile',
    reconciliationSchema.extend({
      workspaceId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
      id: keyId,
    }),
  ),
  body(
    'operator.reconciliations',
    z.object({ workspaceId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/), id: keyId }).strict(),
  ),
  body('operator.workerDrain.get', empty),
  body('operator.workerDrain.set', workerDrainSchema),
  body('keys.governance', empty),
  body('keys.update', governanceKeyUpdateSchema.safeExtend({ id: keyId })),
  body('keys.rotate', governanceKeyRotateSchema.extend({ id: keyId })),
  body('policies.governance', z.object({ includeArchived: z.boolean().optional() }).strict()),
  body('policies.update', governancePolicyUpdateSchema.safeExtend({ id: keyId })),
  body('policies.archive', governancePolicyArchiveSchema.extend({ id: keyId })),
  body('keys.list', z.object({}).strict()),
  body(
    'keys.create',
    z
      .object({
        name,
        scopes: z.array(z.enum(keyScopes)).min(1),
        policyId: keyId.optional(),
        expiresAt: z.iso.datetime().optional(),
        monthlyCapMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      })
      .strict(),
  ),
  body('keys.revoke', z.object({ id: keyId }).strict()),
  body('policies.list', z.object({}).strict()),
  body(
    'policies.create',
    z
      .object({
        name,
        policy: governancePolicySchema,
        maxCostMicros: z.number().int().nonnegative().optional(),
      })
      .strict(),
  ),
  body('connections.list', z.object({}).strict()),
  body(
    'connections.put',
    z
      .object({
        deploymentId: z.string().min(1).max(200),
        apiKey: z.string().min(1).max(2000),
        endpoint: z.string().min(1).max(2048).optional(),
      })
      .strict(),
  ),
  body('connections.delete', z.object({ deploymentId: z.string().min(1).max(200) }).strict()),
  body('alerts.list', z.object({}).strict()),
  body('alerts.settings.get', empty),
  body('alerts.settings.put', alertSettingsSchema),
  body('workspaces.list', empty),
  body(
    'workspaces.create',
    z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        openingBalanceMicros: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .optional(),
      })
      .strict(),
  ),
  body(
    'workspaces.credit',
    z
      .object({
        id: z.string().min(1).max(80),
        amountMicros: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        reference: z.string().min(1).max(200),
      })
      .strict(),
  ),
] as const;

export const callSchema = z.discriminatedUnion('operationId', coreCallOptions);
type CoreCallOperationId = z.output<typeof callSchema>['operationId'];
export const coreCallOperationIds = coreCallOptions.map(
  (option) => option.shape.operationId.value,
) as [CoreCallOperationId, ...CoreCallOperationId[]];
export const callOperationIds = coreCallOperationIds;
const isReadOnlyOperation = (id: CoreCallOperationId): boolean =>
  id === 'pricing.estimate' ||
  id === 'pricing.estimateBatch' ||
  operationTargets[id].method === 'GET';
export const coreReadOnlyCallOperationIds = coreCallOperationIds.filter(isReadOnlyOperation) as [
  CoreCallOperationId,
  ...CoreCallOperationId[],
];
export const readOnlyCallOperationIds = coreReadOnlyCallOperationIds;
export const readOnlyCallOperationSet = new Set<string>(readOnlyCallOperationIds);
export { operationTargets, operationRequest, type OperationId };

export function composeCallSchema(extraOperations: readonly ServerOperationDefinition[]) {
  if (extraOperations.length === 0) return callSchema;
  const extraOptions = extraOperations.map((op) => {
    const schema = z.object({
      operationId: z.literal(op.operationId),
      input: op.callInputSchema,
    });
    return op.callDescription ? schema.describe(op.callDescription) : schema;
  });
  return z.discriminatedUnion('operationId', [
    ...coreCallOptions,
    ...(extraOptions as [(typeof extraOptions)[number], ...typeof extraOptions]),
  ]);
}

export function resolveOperationRequest(
  operationId: string,
  input: unknown,
  extensions?: readonly ServerExtension[],
) {
  if (Object.hasOwn(operationTargets, operationId)) {
    return operationRequest(operationId as OperationId, input);
  }
  const extra = (extensions ?? [])
    .flatMap((ext) => ext.extraOperations ?? [])
    .find((op) => op.operationId === operationId);
  if (!extra) throw new TypeError('Unknown registered operation.');
  let path: string = extra.path;
  const payload: Record<string, unknown> | unknown[] = Array.isArray(input)
    ? input
    : { ...(input as Record<string, unknown>) };
  if (!Array.isArray(payload)) {
    const fields = payload as Record<string, unknown>;
    path = path.replace(/:([a-zA-Z]+)/g, (_token, field: string) => {
      const value = fields[field];
      delete fields[field];
      return encodeURIComponent(String(value));
    });
    if (extra.method === 'GET') {
      const query = new URLSearchParams();
      for (const [field, value] of Object.entries(fields))
        if (value !== undefined) query.set(field, String(value));
      if (query.size) path += '?' + query.toString();
    }
  }
  return { method: extra.method, path, payload: extra.method === 'GET' ? undefined : payload };
}

export function describeOperations(
  options:
    boolean | { billingAvailable?: boolean; extensions?: readonly ServerExtension[] } = false,
) {
  const billingAvailable =
    typeof options === 'boolean' ? options : Boolean(options.billingAvailable);
  const extensions = typeof options === 'boolean' ? undefined : options.extensions;
  const core = Object.entries(operationTargets).map(([id, target]) => ({ id, ...target }));
  const extra = enabledExtensionOperations(extensions, billingAvailable).map((op) => ({
    id: op.operationId,
    method: op.method,
    path: op.path,
    ...(op.metadata ? op.metadata : {}),
  }));
  return [...core, ...extra];
}

export const publicOperationIds = new Set<string>([
  'catalog.list',
  'collections.list',
  'collections.get',
  'models.list',
  'models.get',
  'models.schema',
  'routes.list',
  'pricing.list',
  'pricing.estimate',
  'pricing.estimateBatch',
  'metrics.list',
]);
export const idempotentOperationIds = new Set<string>([
  'media.generate',
  'media.inspect',
  'media.prepareClip',
  'media.render',
  'media.diff',
  'media.checkScript',
  'worldSessions.create',
  'comparisons.create',
  'assets.create',
]);
export const operatorOperationIds = new Set<string>([
  'workspaces.create',
  'workspaces.credit',
  'operator.inspect',
  'operator.reconcile',
  'operator.reconciliations',
  'operator.workerDrain.get',
  'operator.workerDrain.set',
]);
