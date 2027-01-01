import { operationalError } from './operational-error.js';
import { buildGenerationValidationHint } from './validation-hints.js';
import { parseTrustedProxies } from './client-ip.js';
import { registerGovernance } from './governance.js';
import {
  AccountGovernanceStore,
  RoutingPolicyStore,
  loadWebhookKeyRingFromEnv,
  resolveMediaCapabilitySecret,
  revalidateGovernanceAuthority,
  type WebhookKeyRing,
} from '@media-router/engine';
import { parsePreferWait, registerJobStatus, waitForGenerationReady } from './job-status.js';
import type { JobStatusStore } from '@media-router/engine';
import { registerOwnedAssetRoutes } from './owned-assets.js';
import { registerMediaTaskRoutes } from './media-tasks.js';
import type { MediaTaskService, OwnedAssetService } from '@media-router/engine';
import { registerActivity } from './activity.js';
import { registerNotifications } from './notifications.js';
import {
  ActivityStore,
  parseActivityFilters,
  type ActivityFilters,
  type NotificationStore,
  type OwnedOutputAccess,
  type AssetStore,
} from '@media-router/engine';
import { z } from 'zod';
import {
  MAX_PRICING_ESTIMATE_BATCH,
  MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE,
  agentEntry,
  agentSkill,
  featureSkillSlugs,
  isRetired,
  modelGetQuerySchema,
  normalizeModelSchemaQuery,
  pricingQuerySchema,
  readCatalogQuery,
  routesListQuerySchema,
  skillBySlug,
} from '@media-router/contracts';
import Fastify, { type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { projectCustomerLedgerEntry, type Principal } from '@media-router/engine';
import { registerAccounts, type AccountsEngine } from './accounts.js';
import { unauthorizedLinks } from './unauthorized.js';
import {
  catalog,
  estimateGenerationPricing,
  estimateGenerationPricingBatch,
  modelProviders,
  modelSeries,
  generationProfiles,
  catalogSearchQuerySchema,
  resolveCatalogSearchTerm,
  collectionNotFound,
  getCollection,
  getCollectionDetail,
  getModelDetail,
  getModelRoutes,
  listCollections,
  listedModels,
  listRoutePricing,
  modelNotFound,
  withRoutePrivacyDisclosure,
} from '@media-router/catalog';
import { searchHelp } from '@media-router/catalog/model-search';
import type {
  GenerateInput,
  JobOutputsPurgeResult,
  PricingEstimateBatchResponse,
  PricingEstimateResponse,
  RouteMetrics,
  Catalog,
} from '@media-router/contracts';
import {
  GenerationValidationError,
  generationArgumentSchema,
  generationSchema,
  getGenerationDefinition,
  getGenerationSchema,
  mapGenerationAssets,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import { findModels, MCP_CLIENT, priceOfRefusedFreeRequest, registerMcp } from './mcp.js';
import { registerMcpAuthorization } from './mcp-authorization.js';
import { registerPublicHttp } from './public-http.js';
import { registerRateLimitHeaders } from './rate-limit-headers.js';
import { registerMediaCapabilityRoutes } from './media-capability.js';
import { registerOperator, ledgerQuerySchema } from './operator.js';
import type { Job } from '@media-router/contracts';
import type { Reconciliation, WorkerDrainInput, WorkerDrainState } from '@media-router/engine';
import { openApiDocument } from './openapi.js';
import { acceptedJobMessage } from './validation.js';
import { modelSchemaQuerySchema, pricingEstimateBatchSchema } from './operations.js';
import { registerEvents } from './events.js';
import { registerDoctor } from './doctor.js';
import type { EventStore } from '@media-router/engine';
import { registerComparison, type ComparisonEngine } from './comparison.js';
import { registerWorldSessions, type WorldSessionsEngine } from './world-sessions.js';
import {
  collectExtensionRouteOffers,
  composeAuthProviderExtensions,
  emitTelemetryEvent,
  findWorkspaceFreeOffer,
  mergeExtensionInsufficientBalanceExtras,
  type ServerExtension,
} from './extensions.js';

export interface EngineLike
  extends AccountsEngine, Partial<ComparisonEngine>, Partial<WorldSessionsEngine> {
  catalog?: Catalog;
  jobStatus?: Pick<JobStatusStore, 'wait'>;
  events?: EventStore;
  webhookKeyRing?: WebhookKeyRing;
  activity?: ActivityStore;
  notifications?: NotificationStore;
  ownedOutputAccess?: OwnedOutputAccess;
  storage?: AssetStore;
  ownedAssets?: OwnedAssetService;
  mediaTasks?: MediaTaskService;
  purgeJobOutputs?(workspaceId: string, id: string): Promise<JobOutputsPurgeResult>;
  isJobOutputsPurged?(jobId: string): Promise<boolean>;
  workspaceReadiness?(
    workspaceId: string,
  ): Promise<import('@media-router/contracts').WorkspaceReadiness>;
  lookupJob?(workspaceId: string, idempotencyKey: string): Promise<Job | null>;
  getExecutableRouteIds(input?: GenerateInput): string[];
  estimateGeneration?(
    input: GenerateInput,
    principal?: Principal,
  ): Promise<PricingEstimateResponse>;
  estimateGenerationBatch?(
    inputs: readonly GenerateInput[],
    principal?: Principal,
  ): Promise<PricingEstimateBatchResponse>;
  submit(args: {
    workspaceId: string;
    idempotencyKey: string;
    input: GenerateInput;
    principal?: Principal;
    onReplay?: () => void;
  }): Promise<unknown>;
  getJob(workspaceId: string, id: string): Promise<unknown>;
  inspectJob?(workspaceId: string, id: string): Promise<Job | null>;
  listJobs(workspaceId: string, filters?: ActivityFilters): Promise<unknown>;
  listJobsPage?(
    workspaceId: string,
    filters?: ActivityFilters,
  ): Promise<{ items: unknown[]; nextCursor: string | null }>;
  cancel(workspaceId: string, id: string): Promise<unknown>;
  supportsRouteCancellation?(routeId: string, billing?: 'managed' | 'byok'): boolean;
  supportsRunningJobCancellation?(workspaceId: string, id: string): Promise<boolean>;
  getBalance(workspaceId: string): Promise<unknown>;
  routeMetrics(configuration?: GenerateInput): Promise<RouteMetrics[]>;
  ledger?(workspaceId: string, options?: { after?: string; limit?: number }): Promise<unknown>;
  reconcile?(
    workspaceId: string,
    id: string,
    input: Reconciliation,
    authority?: { operatorId: string },
  ): Promise<Job>;
  reconciliations?(workspaceId: string, id: string): Promise<unknown>;
  pendingReconciliations?(options?: {
    workspaceId?: string;
    kind?: 'customer-hold' | 'supplier-cost' | 'all';
    minAgeMinutes?: number;
    limit?: number;
  }): Promise<unknown>;
  getWorkerDrainState?(): Promise<WorkerDrainState>;
  setWorkerDrain?(input: WorkerDrainInput): Promise<WorkerDrainState>;
  executableForWorkspace?(
    workspaceId: string,
    input: GenerateInput,
    scopeInput?: GenerateInput,
  ): Promise<string[]>;
  resolveInput?(workspaceId: string, input: GenerateInput): Promise<GenerateInput>;
}
export interface AppOptions {
  engine?: EngineLike;
  apiToken?: string;
  workspaceId?: string;
  logger?: boolean;
  publicUrl?: string;
  relayPublicUrl?: string;
  connectWorldSessionRelayUpstream?: import('@media-router/engine').PublicWebSocketConnector;
  sseMaxDurationMs?: number;
  sseHeartbeatIntervalMs?: number;
  env?: Readonly<Record<string, string | undefined>>;
  resolvePublicEndpoint?: import('@media-router/engine').PublicResolver;
  webhookKeyRing?: WebhookKeyRing;
  extensions?: readonly ServerExtension[];
}
const DIAGNOSTIC_400_ROUTES = new Set([
  '/v1/generations',
  '/v1/pricing/estimate',
  '/v1/pricing/estimate/batch',
  '/v1/world-sessions',
  '/v1/assets',
]);
const KNOWN_ENVELOPE_FIELDS = new Set(Object.keys(generationSchema.shape));
const KNOWN_INPUT_FIELDS = new Set(Object.keys(generationArgumentSchema.shape));
const KNOWN_METADATA_FIELDS = new Set(['project', 'tags']);
const KNOWN_FEE_ACCEPTANCE_FIELDS = new Set(['policyId', 'policyVersion']);
const KNOWN_MCP_RPC_METHODS = new Set([
  'initialize',
  'notifications/initialized',
  'ping',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/read',
  'resources/templates/list',
  'prompts/list',
  'prompts/get',
  'completion/complete',
  'logging/setLevel',
  'notifications/cancelled',
  'notifications/progress',
  'server/discover',
]);
const KNOWN_CATALOG_MODEL_IDS = new Set(catalog.models.map((model) => model.id));
const KNOWN_CATALOG_OPERATIONS = new Set<string>([
  ...generationSchema.shape.operation.options,
  ...catalog.routes.flatMap((route) => route.operations),
]);
const KNOWN_ZOD_DIAGNOSTIC_FIELDS = new Set([
  'requests',
  'modelId',
  'operation',
  'input',
  'mediaType',
  'size',
  'filename',
  'content',
  'data',
  'billing',
  'routeId',
  'webhook',
  'idempotencyKey',
  'worldId',
  'sessionId',
  'durationSeconds',
  'ttlSeconds',
]);

function readMcpJsonRpcMethod(body: unknown): string | null {
  const item = Array.isArray(body) ? body[0] : body;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const record = item as Record<string, unknown>;
  if (record.jsonrpc !== '2.0' || typeof record.method !== 'string') return null;
  const method = record.method.trim();
  return method.length > 0 ? method : null;
}

const KNOWN_UNSUPPORTED_DIAGNOSTIC_KEYS = new Set([
  'text',
  'script',
  'lyrics',
  'style',
  'voice_id',
  'voiceid',
  'speaker',
  'speaker_id',
  'language',
  'lang',
  'width',
  'height',
  'dimensions',
  'image',
  'image_url',
  'imageurl',
  'input_image',
  'images',
  'reference_image',
  'reference_images',
  'reference_audio',
  'audio_url',
  'voice_sample',
  'video',
  'video_url',
  'videourl',
  'input_video',
  'mesh',
  'mesh_url',
  'model_url',
  'n',
  'num_outputs',
  'batch_size',
  'length',
  'time',
  'duration_sec',
  'duration_s',
  'audio_duration',
  'max_duration',
  'ratio',
  'format',
  'end_frame',
  'start_frame',
  'fps',
  'steps',
  'cfg',
  'guidance_scale',
]);

function safeGenerationIssueField(
  field: string | undefined,
  code: string | undefined,
): string | undefined {
  if (!field) return undefined;
  const normalized = field.replace(/^requests\[\d+\]\./, '');
  const [root, second] = normalized.split('.');
  if (code === 'unsupported_argument') {
    if (root === 'input' && second) {
      if (KNOWN_INPUT_FIELDS.has(second)) return `input.${second}`;
      const lowered = second.toLowerCase();
      if (KNOWN_UNSUPPORTED_DIAGNOSTIC_KEYS.has(lowered)) return `input.${lowered}`;
      return 'input.other';
    }
    return undefined;
  }
  if (!root || !KNOWN_ENVELOPE_FIELDS.has(root)) return 'other';
  if (root === 'input') {
    return second && KNOWN_INPUT_FIELDS.has(second) ? `input.${second}` : 'input';
  }
  if (root === 'metadata') {
    return second && KNOWN_METADATA_FIELDS.has(second) ? `metadata.${second}` : 'metadata';
  }
  if (root === 'feeAcceptance') {
    return second && KNOWN_FEE_ACCEPTANCE_FIELDS.has(second)
      ? `feeAcceptance.${second}`
      : 'feeAcceptance';
  }
  return root;
}

function safeBodyShapeHints(body: unknown): { modelId?: string; operation?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const record = body as Record<string, unknown>;
  const rawModelId = typeof record.modelId === 'string' ? record.modelId.trim() : '';
  const modelId = rawModelId
    ? KNOWN_CATALOG_MODEL_IDS.has(rawModelId)
      ? rawModelId
      : 'unknown'
    : undefined;
  const rawOperation = typeof record.operation === 'string' ? record.operation.trim() : '';
  const operation = rawOperation
    ? KNOWN_CATALOG_OPERATIONS.has(rawOperation)
      ? rawOperation
      : 'unknown'
    : undefined;
  return {
    ...(modelId ? { modelId } : {}),
    ...(operation ? { operation } : {}),
  };
}

function safeLogErrorCode(error: unknown): { errorCode: string; sqlState?: string } {
  const rawCode =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  if (!rawCode) return { errorCode: 'internal_error' };
  if (/^[0-9A-Z]{5}$/.test(rawCode)) return { errorCode: 'database_error', sqlState: rawCode };
  if (
    /^[a-z][a-z0-9_.-]{0,63}$/.test(rawCode) ||
    /^FST_[A-Z0-9_]{1,60}$/.test(rawCode) ||
    /^E[A-Z]{2,31}$/.test(rawCode)
  ) {
    return { errorCode: rawCode };
  }
  return { errorCode: operationalError(error).code };
}

function readQuery<S extends Parameters<typeof readCatalogQuery>[0]>(schema: S, query: unknown) {
  const read = readCatalogQuery(schema, query);
  if ('data' in read) return read.data;
  throw Object.assign(new Error(read.problem), { statusCode: 400, code: 'invalid_input' });
}

/** What a REST refusal for credit says beside its code and message. */
interface CreditRefusalFields {
  requiredMicros: number;
  availableMicros: number;
  billingUrl?: string;
  providersUrl: string;
}

export async function buildApp(options: AppOptions = {}) {
  const publicUrl = new URL(
    options.publicUrl ??
      options.env?.OPENGEN_PUBLIC_URL ??
      process.env.OPENGEN_PUBLIC_URL ??
      'http://localhost:4320',
  ).origin;
  if (options.engine?.mcpOAuth && options.engine.mcpOAuth.issuer !== publicUrl)
    throw new Error(
      'The engine OAuth issuer must match the HTTP public origin. Set the same publicUrl on the engine and application.',
    );
  for (const extension of options.extensions ?? []) {
    extension.validateOptions?.(options);
  }
  const runtimeEnv = options.env ?? process.env;
  const trustProxy = parseTrustedProxies(runtimeEnv.OPENGEN_TRUSTED_PROXIES);
  const app = Fastify({
    ...(trustProxy ? { trustProxy } : {}),
    routerOptions: { maxParamLength: 200 },
    logger: options.logger
      ? {
          serializers: {
            err: (error) => ({
              type: 'OperationError',
              message: 'Operation failed.',
              stack: '',
              ...operationalError(error),
            }),
            req: (request) => ({
              method: request.method,
              url: request.routeOptions?.url ?? 'unmatched',
              remoteAddress: request.ip,
            }),
          },
          redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'],
        }
      : false,
    bodyLimit: 1_000_000,
  });
  await app.register(cors, { origin: false });
  let signInEnabled = false;
  app.addHook('preHandler', async (request, reply) => {
    if (request.method !== 'POST') return;
    const route = request.routeOptions.url;
    if (!route || !route.startsWith('/v1/')) return;
    const rpcMethod = readMcpJsonRpcMethod(request.body);
    if (!rpcMethod) return;
    const mcpUrl = `${publicUrl}/mcp`;
    const readonlyMcpUrl = `${publicUrl}/mcp/readonly`;
    const docsUrl = `${publicUrl}/docs/mcp`;
    const safeRpcMethod = KNOWN_MCP_RPC_METHODS.has(rpcMethod) ? rpcMethod : 'other';
    request.log.info(
      {
        event: 'api_bad_request',
        statusCode: 400,
        method: request.method,
        route,
        errorCode: 'wrong_mcp_endpoint',
        rpcMethod: safeRpcMethod,
        hasAuthorization: request.headers.authorization !== undefined,
      },
      'Client sent MCP JSON-RPC request to a REST API route.',
    );
    return reply
      .code(400)
      .header('Cache-Control', 'no-store')
      .header('Link', `<${mcpUrl}>; rel="canonical", <${docsUrl}>; rel="help"`)
      .send({
        error: {
          code: 'wrong_mcp_endpoint',
          message: `This is a REST API endpoint (${route}), not the OpenGen MCP server. Connect your MCP client to ${mcpUrl} (or zero-auth discovery at ${readonlyMcpUrl}).`,
          mcp_url: mcpUrl,
          readonly_mcp_url: readonlyMcpUrl,
          docs_url: docsUrl,
        },
      });
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof GenerationValidationError) {
      const path = request.url.split('?')[0];
      const route = request.routeOptions.url ?? path ?? '';
      const operationId =
        path === '/v1/pricing/estimate/batch'
          ? 'pricing.estimateBatch'
          : path === '/v1/pricing/estimate'
            ? 'pricing.estimate'
            : 'media.generate';
      const firstIssue = error.issues[0];
      const firstIssueField = safeGenerationIssueField(firstIssue?.field, firstIssue?.code);
      request.log.info(
        {
          event: 'api_bad_request',
          statusCode: 400,
          method: request.method,
          route,
          errorCode: error.code,
          issueCount: error.issues.length,
          ...(firstIssue?.code ? { firstIssueCode: firstIssue.code } : {}),
          ...(firstIssueField ? { firstIssueField } : {}),
          ...safeBodyShapeHints(request.body),
        },
        'Generation request validation failed.',
      );
      const validationHint = buildGenerationValidationHint(
        operationId,
        request.body,
        error.issues[0]?.field,
        error.issues,
      );
      return reply.code(400).send({
        error: {
          code: error.code,
          message: error.message,
          issues: error.issues,
          ...validationHint,
        },
      });
    }
    const e = error as {
      statusCode?: number;
      code?: string;
      message: string;
      name?: string;
      retryAfterSeconds?: number;
      quota?: unknown;
      freeOffer?: unknown;
      freeAlternative?: unknown;
      creditRefusal?: CreditRefusalFields;
      requiredMicros?: number;
      availableMicros?: number;
      credentialCeilingMicros?: number;
      details?: Record<string, unknown>;
    };
    if (
      e.statusCode === 429 &&
      typeof e.retryAfterSeconds === 'number' &&
      Number.isSafeInteger(e.retryAfterSeconds) &&
      e.retryAfterSeconds > 0
    )
      reply.header('Retry-After', String(e.retryAfterSeconds));
    if (e.name === 'ZodError') {
      const path = request.url.split('?')[0];
      if (path === '/v1/models/schema') {
        return reply.code(400).send({
          error: {
            code: 'invalid_input',
            message: MODEL_SCHEMA_QUERY_REQUIRED_MESSAGE,
          },
        });
      }
      const route = request.routeOptions.url ?? path ?? '';
      const firstIssue =
        typeof error === 'object' &&
        error !== null &&
        'issues' in error &&
        Array.isArray((error as { issues?: unknown[] }).issues)
          ? ((error as { issues: Array<{ code?: string; path?: unknown[]; message?: string }> })
              .issues[0] ?? undefined)
          : undefined;
      const rawFirstField =
        firstIssue?.code !== 'unrecognized_keys' &&
        Array.isArray(firstIssue?.path) &&
        firstIssue.path.length > 0
          ? String(firstIssue.path[0])
          : undefined;
      const firstIssueField = rawFirstField
        ? KNOWN_ZOD_DIAGNOSTIC_FIELDS.has(rawFirstField)
          ? rawFirstField
          : 'other'
        : undefined;
      if (DIAGNOSTIC_400_ROUTES.has(route)) {
        request.log.info(
          {
            event: 'api_bad_request',
            statusCode: 400,
            method: request.method,
            route,
            errorCode: 'invalid_input',
            ...(firstIssueField ? { firstIssueField } : {}),
          },
          'API request failed schema validation.',
        );
      }
      if (path === '/v1/pricing/estimate/batch') {
        return reply.code(400).send({
          error: {
            code: 'invalid_input',
            message: `Request body must be { "requests": [ ... ] } with 1 to ${MAX_PRICING_ESTIMATE_BATCH} canonical generation request objects ({ modelId, operation, input }).`,
          },
        });
      }
      const customMessage =
        firstIssue?.code === 'custom' && typeof firstIssue.message === 'string'
          ? firstIssue.message
          : undefined;
      return reply.code(400).send({
        error: {
          code: 'invalid_input',
          message: customMessage ?? 'Request parameters do not match the documented schema.',
        },
      });
    }
    const status =
      e.statusCode ?? (e.name === 'CatalogError' || e.code?.startsWith('FST_') ? 400 : 500);
    if (status === 413 && request.url.split('?')[0] === '/v1/assets') {
      return reply.code(413).send({
        error: {
          code: 'upload_too_large',
          message:
            'Direct upload is limited to 4 MiB (3 MiB for JSON base64). Use POST /v1/assets with { mediaType, size } for presigned PUT uploads up to 100 MiB.',
        },
      });
    }
    const responseStatus = status >= 400 && status < 600 ? status : 500;
    const responseRoute = request.routeOptions.url ?? request.url.split('?')[0] ?? '';
    if (responseStatus >= 500) {
      const logEntry = {
        ...safeLogErrorCode(error),
        statusCode: responseStatus,
        method: request.method,
        route: responseRoute,
      };
      if (responseStatus >= 502 && responseStatus <= 504) {
        request.log.warn(logEntry, 'Server request failed.');
      } else {
        request.log.error(logEntry, 'Server request failed.');
      }
    } else if (responseStatus === 400 && DIAGNOSTIC_400_ROUTES.has(responseRoute)) {
      request.log.info(
        {
          event: 'api_bad_request',
          statusCode: 400,
          method: request.method,
          route: responseRoute,
          ...safeLogErrorCode(error),
          ...safeBodyShapeHints(request.body),
        },
        'API request rejected with 400.',
      );
    }
    const safeCancelDetails =
      responseStatus < 500 &&
      e.code === 'cancellation_unconfirmed' &&
      e.details &&
      typeof e.details === 'object' &&
      !Array.isArray(e.details)
        ? {
            ...(typeof e.details.jobStatus === 'string' ? { jobStatus: e.details.jobStatus } : {}),
            ...(typeof e.details.elapsedSeconds === 'number'
              ? { elapsedSeconds: e.details.elapsedSeconds }
              : {}),
            ...(e.details.typicalDurationSeconds &&
            typeof e.details.typicalDurationSeconds === 'object' &&
            !Array.isArray(e.details.typicalDurationSeconds)
              ? { typicalDurationSeconds: e.details.typicalDurationSeconds }
              : {}),
            ...(typeof e.details.recommendedWaitMs === 'number'
              ? { recommendedWaitMs: e.details.recommendedWaitMs }
              : {}),
            ...(typeof e.details.cancellable === 'boolean'
              ? { cancellable: e.details.cancellable }
              : {}),
            ...(typeof e.details.nextAction === 'string'
              ? { nextAction: e.details.nextAction }
              : {}),
          }
        : undefined;
    const safeCatalogDetails =
      responseStatus < 500 &&
      e.code === 'route_model_mismatch' &&
      e.details &&
      typeof e.details === 'object' &&
      !Array.isArray(e.details)
        ? {
            ...(typeof e.details.routeModelId === 'string'
              ? { routeModelId: e.details.routeModelId }
              : {}),
            ...(Array.isArray(e.details.validRouteIds) &&
            e.details.validRouteIds.every((id): id is string => typeof id === 'string')
              ? { validRouteIds: e.details.validRouteIds }
              : {}),
          }
        : undefined;
    const safeInputMediaDetails =
      responseStatus < 500 &&
      e.code === 'input_media_not_accepted' &&
      e.details &&
      typeof e.details === 'object' &&
      !Array.isArray(e.details)
        ? {
            ...(Array.isArray(e.details.issues)
              ? {
                  issues: e.details.issues
                    .filter(
                      (item): item is Record<string, unknown> =>
                        Boolean(item) && typeof item === 'object' && !Array.isArray(item),
                    )
                    .slice(0, 5)
                    .map((item) => ({
                      ...(typeof item.path === 'string' ? { path: item.path } : {}),
                      ...(typeof item.mediaKind === 'string' ? { mediaKind: item.mediaKind } : {}),
                      ...(typeof item.rule === 'string' ? { rule: item.rule } : {}),
                      ...(typeof item.message === 'string' ? { message: item.message } : {}),
                      ...(Array.isArray(item.acceptedFormats) &&
                      item.acceptedFormats.every((fmt): fmt is string => typeof fmt === 'string')
                        ? { acceptedFormats: item.acceptedFormats.slice(0, 10) }
                        : {}),
                      ...(typeof item.routeId === 'string' ? { routeId: item.routeId } : {}),
                    })),
                }
              : {}),
            ...(Array.isArray(e.details.alternativeRouteIds) &&
            e.details.alternativeRouteIds.every((id): id is string => typeof id === 'string') &&
            e.details.alternativeRouteIds.length > 0
              ? { alternativeRouteIds: e.details.alternativeRouteIds.slice(0, 5) }
              : {}),
            ...(typeof e.details.pinnedRouteId === 'string'
              ? { pinnedRouteId: e.details.pinnedRouteId }
              : {}),
          }
        : undefined;
    const refused = responseStatus === 401 && e.code === 'unauthorized';
    if (refused)
      reply.header(
        'WWW-Authenticate',
        request.headers.authorization === undefined ? 'Bearer' : 'Bearer error="invalid_token"',
      );
    reply.status(responseStatus).send({
      error: {
        ...(safeCancelDetails ?? {}),
        ...(safeCatalogDetails ?? {}),
        ...(safeInputMediaDetails ?? {}),
        ...(e.freeOffer && typeof e.freeOffer === 'object' ? { freeOffer: e.freeOffer } : {}),
        code: e.code ?? 'invalid_request',
        message:
          responseStatus >= 500 &&
          !['database_not_configured', 'authentication_not_configured'].includes(e.code ?? '')
            ? 'Service could not complete this request.'
            : e.message,
        ...(responseStatus < 500 && e.quota && typeof e.quota === 'object'
          ? { quota: e.quota }
          : {}),
        ...(e.freeAlternative === true ? { freeAlternative: true } : {}),
        ...(refused ? unauthorizedLinks(publicUrl, signInEnabled, '/docs/authentication') : {}),
        ...(e.creditRefusal ?? {}),
        ...(e.code === 'budget_exceeded' &&
        request.headers['x-opengen-client'] === MCP_CLIENT &&
        typeof e.requiredMicros === 'number' &&
        typeof e.availableMicros === 'number' &&
        e.availableMicros < e.requiredMicros
          ? {
              requiredMicros: e.requiredMicros,
              availableMicros: e.availableMicros,
              ...(typeof e.credentialCeilingMicros === 'number'
                ? { credentialCeilingMicros: e.credentialCeilingMicros }
                : {}),
            }
          : {}),
      },
    });
  });
  const emitTelemetry = (event: Parameters<typeof emitTelemetryEvent>[1]) =>
    emitTelemetryEvent(options.extensions, event);
  const { authenticate, authenticateBrowser, oauthEnabled, oidcEnabled } = await registerAccounts(
    app,
    {
      ...options,
      publicUrl,
      authExtension: composeAuthProviderExtensions(options.extensions),
      onTelemetryEvent: emitTelemetry,
    },
  );
  signInEnabled = oidcEnabled;
  const governancePool = options.engine?.accounts?.pool;
  const billingAvailable = (options.extensions ?? []).some(
    (extension) => extension.billingAvailable === true,
  );

  await registerGovernance(app, {
    authenticate,
    keys: governancePool ? new AccountGovernanceStore(governancePool) : undefined,
    policies: governancePool
      ? new RoutingPolicyStore(
          governancePool,
          options.engine?.catalog ?? catalog,
          revalidateGovernanceAuthority,
        )
      : undefined,
  });
  await registerJobStatus(app, {
    store: options.engine?.jobStatus,
    authenticate,
    sseMaxDurationMs: options.sseMaxDurationMs,
    sseHeartbeatIntervalMs: options.sseHeartbeatIntervalMs,
  });
  await registerActivity(app, { activity: options.engine?.activity, authenticate });
  await registerNotifications(app, { notifications: options.engine?.notifications, authenticate });
  await app.register(async (scoped) => {
    registerOwnedAssetRoutes(scoped, { assets: options.engine?.ownedAssets, authenticate });
  });
  await registerMediaTaskRoutes(app, { mediaTasks: options.engine?.mediaTasks, authenticate });
  for (const extension of options.extensions ?? []) {
    await extension.registerRoutes?.(app, {
      app,
      options,
      publicUrl,
      env: runtimeEnv,
      authenticate,
      authenticateBrowser,
      oauthEnabled,
      oidcEnabled,
    });
  }
  await registerMcpAuthorization(app, {
    store: options.engine?.mcpOAuth,
    publicUrl,
    signInEnabled: oidcEnabled,
    env: runtimeEnv,
    extensions: options.extensions,
    authenticateBrowser,
    authenticate,
    onTelemetryEvent: emitTelemetry,
  });
  const isJobOutputsPurged = options.engine?.isJobOutputsPurged
    ? (jobId: string) => options.engine!.isJobOutputsPurged!(jobId)
    : governancePool
      ? async (jobId: string) => {
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId))
            return false;
          const { rows } = await governancePool.query<{ purged: boolean }>(
            'SELECT outputs_purged_at IS NOT NULL AS purged FROM mr_jobs WHERE id=$1',
            [jobId],
          );
          return Boolean(rows[0]?.purged);
        }
      : undefined;
  await registerMediaCapabilityRoutes(app, {
    storage: options.engine?.storage,
    secret: resolveMediaCapabilitySecret(runtimeEnv),
    isJobOutputsPurged,
  });
  const webhookKeyRing =
    options.webhookKeyRing ??
    options.engine?.webhookKeyRing ??
    options.engine?.events?.keyRing ??
    loadWebhookKeyRingFromEnv(runtimeEnv);
  app.get('/.well-known/webhook-jwks.json', async (_request, reply) => {
    reply
      .header('Cache-Control', 'public, max-age=3600')
      .header('Access-Control-Allow-Origin', '*')
      .header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Accept');
    return webhookKeyRing.toJwks();
  });
  app.options('/.well-known/webhook-jwks.json', async (_request, reply) =>
    reply
      .code(204)
      .header('Cache-Control', 'public, max-age=3600')
      .header('Access-Control-Allow-Origin', '*')
      .header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Accept')
      .header('Access-Control-Max-Age', '3600')
      .send(),
  );
  app.addHook('onSend', async (request, reply, payload) => {
    if (
      request.headers.authorization ||
      request.cookies.og_session ||
      /^\/(auth|v1\/(session|keys|policies|connections|assets|generations|world-sessions|comparisons|ledger|balance|analytics|activity|workspaces))/.test(
        request.url,
      )
    ) {
      const existing = reply.getHeader('cache-control');
      if (typeof existing !== 'string' || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(existing))
        reply.header('Cache-Control', 'no-store');
    }
    return payload;
  });
  const requireEngine = () => {
    if (!options.engine)
      throw Object.assign(
        new Error('Configure DATABASE_URL and run migrations to enable durable jobs.'),
        { statusCode: 503, code: 'database_not_configured' },
      );
    return options.engine;
  };
  await registerDoctor(app, { authenticate, requireEngine });
  /**
   * Adds to a refusal for credit what the caller needs next: the amounts, where to add credit or a
   * provider key, and last of all a free offer that an extension can name.
   */
  const explainCreditRefusal = async (
    error: unknown,
    request: FastifyRequest,
    principal: Principal,
  ) => {
    const refusal = error as {
      code?: string;
      message: string;
      requiredMicros?: number;
      availableMicros?: number;
      freeOffer?: unknown;
      creditRefusal?: CreditRefusalFields;
    };
    if (refusal.code !== 'insufficient_balance') return;
    // MCP calls these routes too, and adds the same extras to its own reply.
    if (request.headers['x-opengen-client'] === MCP_CLIENT) return;
    const { requiredMicros, availableMicros } = refusal;
    const { freeNote, freeOffer, billingUrl } = await mergeExtensionInsufficientBalanceExtras(
      options.extensions,
      {
        surface: 'rest',
        publicUrl,
        workspaceId: principal.workspaceId,
        principal,
        requiredMicros,
        availableMicros,
      },
    );
    if (typeof freeNote === 'string') refusal.message = `${refusal.message} ${freeNote}`;
    refusal.freeOffer = freeOffer;
    if (requiredMicros === undefined || availableMicros === undefined) return;
    refusal.creditRefusal = {
      requiredMicros,
      availableMicros,
      ...(typeof billingUrl === 'string' ? { billingUrl } : {}),
      providersUrl: new URL('/app/providers', publicUrl).href,
    };
  };
  /**
   * Says what a managed request with a $0 cap costs when it is refused for not being free, how to
   * pay, and what this workspace has left for free. MCP says the same with its own tools.
   */
  const explainFreeRefusal = async (
    error: unknown,
    request: FastifyRequest,
    principal: Principal,
    { maxCostMicros, ...uncapped }: GenerateInput,
  ) => {
    const refusal = error as { code?: string; message: string };
    if (
      refusal.code !== 'budget_exceeded' ||
      maxCostMicros !== 0 ||
      uncapped.billing === 'byok' ||
      request.headers['x-opengen-client'] === MCP_CLIENT
    )
      return;
    const engine = requireEngine();
    const context = { publicUrl, workspaceId: principal.workspaceId, principal };
    const own = await findWorkspaceFreeOffer(options.extensions, context);
    try {
      const estimate = await engine.estimateGeneration?.(uncapped, principal);
      const { message, price } = priceOfRefusedFreeRequest(estimate);
      if (price) {
        const requiredMicros = price.recommendedMaxCostMicros;
        // The price has changed since the refusal. The engine's own words are still true.
        if (requiredMicros === 0) return;
        let addCredit = '';
        if (estimate?.workspaceEligibility?.sufficientBalance === false) {
          const balance = (await engine.getBalance(principal.workspaceId)) as {
            availableMicros: number;
          };
          const { billingUrl } = await mergeExtensionInsufficientBalanceExtras(options.extensions, {
            ...context,
            surface: 'rest',
            requiredMicros,
            availableMicros: balance.availableMicros,
          });
          if (typeof billingUrl === 'string') addCredit = `add credit at ${billingUrl}, then `;
        }
        refusal.message = `${message} If this price is approved, ${addCredit}send it again with maxCostMicros ${requiredMicros} and a new Idempotency-Key.`;
      }
    } catch {
      // Without a price, the engine's own words are still true.
    }
    if (own) refusal.message = `${refusal.message} ${own.note}`;
  };
  registerComparison(app, authenticate, options.engine, explainCreditRefusal);
  registerWorldSessions(app, {
    engine: options.engine,
    publicUrl,
    relayPublicUrl:
      options.relayPublicUrl ??
      options.env?.OPENGEN_API_PUBLIC_URL ??
      options.env?.OPENGEN_WS_PUBLIC_URL ??
      publicUrl,
    connectWorldSessionRelayUpstream: options.connectWorldSessionRelayUpstream,
    authenticate,
    beforeRefusal: explainCreditRefusal,
  });
  const parseInput = (input: unknown): GenerateInput => parseGenerationRequest(input);
  app.get('/openapi.json', async () =>
    openApiDocument({ billing: billingAvailable, extensions: options.extensions, publicUrl }),
  );
  app.get('/health', async () => ({ status: 'ok', database: !!options.engine, version: '0.1.6' }));
  const discoveredModels = catalog.models.map((model) => ({
    ...model,
    generationProfiles: generationProfiles(model.id),
  }));
  const discoveredModelsById = new Map(discoveredModels.map((model) => [model.id, model]));
  app.get('/v1/catalog', async () => ({
    ...catalog,
    models: discoveredModels,
    // Copied for each request, because a scheduled price can change while the server runs.
    routes: catalog.routes.map((route) => withRoutePrivacyDisclosure(route, catalog)),
    modelProviders,
    companies: modelProviders,
    series: modelSeries,
  }));
  app.get('/v1/collections', async (_request, reply) => {
    reply.header('Cache-Control', 'public, max-age=0, s-maxage=60');
    return { data: listCollections(catalog) };
  });
  app.get<{ Params: { slug: string } }>('/v1/collections/:slug', async (request, reply) => {
    const entry = getCollectionDetail(request.params.slug, catalog);
    if (!entry) return reply.code(404).send(collectionNotFound(request.params.slug));
    reply.header('Cache-Control', 'public, max-age=0, s-maxage=60');
    return {
      ...entry,
      models: entry.models.map((model) => ({
        ...model,
        generationProfiles: generationProfiles(model.id),
      })),
    };
  });
  app.get('/v1/models', async (request, reply) => {
    const rawQuery = (request.query ?? {}) as Record<string, unknown>;
    if (Object.keys(rawQuery).length === 0) return { data: listedModels() };
    const parsedQuery = readQuery(catalogSearchQuerySchema, rawQuery);
    const { q: _q, query: _query, expand, limit, sort, ...filters } = parsedQuery;
    const searchTerm = resolveCatalogSearchTerm(parsedQuery);
    if (filters.collection && !getCollection(filters.collection, catalog))
      return reply.code(404).send(collectionNotFound(filters.collection));
    const hasFilters =
      Boolean(searchTerm || sort) || Object.values(filters).some((value) => value !== undefined);
    if (!hasFilters) {
      const all = expand === 'schemas' ? discoveredModels : catalog.models;
      return { data: all.filter((model) => !isRetired(model)).slice(0, limit) };
    }
    const found = findModels(
      searchTerm,
      filters,
      collectExtensionRouteOffers(options.extensions),
      sort,
    );
    const matching = found.models.slice(0, limit);
    const help = {
      ...searchHelp(found),
      ...(found.asksFree && found.offers.length ? { offers: found.offers } : {}),
    };
    if (expand === 'schemas') {
      return {
        data: matching.map(
          (model) =>
            discoveredModelsById.get(model.id) ?? {
              ...model,
              generationProfiles: generationProfiles(model.id),
            },
        ),
        ...help,
      };
    }
    return { data: matching, ...help };
  });
  app.get('/v1/models/schema', async (request, reply) => {
    const normalized = normalizeModelSchemaQuery(request.query);
    if ('problem' in normalized) {
      return reply.code(400).send({
        error: {
          code: 'invalid_input',
          message: normalized.problem,
        },
      });
    }
    const { modelId, operation } = modelSchemaQuerySchema.parse(normalized);
    const definition = getGenerationDefinition(modelId, operation);
    const inputSchema = getGenerationSchema(modelId, operation);
    if (!definition || !inputSchema)
      return reply.code(404).send({
        error: {
          code: 'generation_schema_not_found',
          message: 'No schema is registered for this exact model and operation.',
        },
      });
    return generationProfiles(modelId).find((profile) => profile.operation === operation);
  });
  app.get<{ Params: { provider: string; model: string } }>(
    '/v1/models/:provider/:model',
    async (request, reply) => {
      const { operation } = readQuery(modelGetQuerySchema, request.query);
      const id = `${request.params.provider}/${request.params.model}`;
      const detail = getModelDetail(id, operation, catalog);
      if (!detail) {
        return reply.code(404).send({
          error: { code: 'not_found', message: modelNotFound(id) },
        });
      }
      if (operation && !detail.model.generationProfiles.length) {
        return reply.code(404).send({
          error: {
            code: 'generation_schema_not_found',
            message: 'No schema is registered for this exact model and operation.',
          },
        });
      }
      return detail;
    },
  );
  app.get('/v1/routes', async (request) => {
    const query = readQuery(routesListQuerySchema, request.query);
    const routes = query.modelId ? getModelRoutes(query.modelId) : catalog.routes;
    const filtered = query.operation
      ? routes.filter((route) => route.operations.includes(query.operation!))
      : routes;
    return {
      data: filtered.map((route) => withRoutePrivacyDisclosure(route, catalog)),
    };
  });
  app.get('/v1/pricing', async (request) => {
    const query = readQuery(pricingQuerySchema, request.query);
    return { data: listRoutePricing(query, catalog) };
  });
  app.post('/v1/pricing/estimate', async (request, reply) => {
    const hasAuth =
      request.headers.authorization !== undefined || Boolean(request.cookies.og_session);
    const principal = hasAuth ? await authenticate(request, 'read') : undefined;
    const input = parseInput(request.body);
    reply.header('Cache-Control', hasAuth ? 'private, no-store' : 'public, max-age=0, s-maxage=60');
    if (options.engine?.estimateGeneration) {
      return options.engine.estimateGeneration(input, principal);
    }
    if (options.engine) {
      const preflightInput: GenerateInput = {
        ...input,
        input: await mapGenerationAssets(input.input, async (asset) =>
          'assetKey' in asset && typeof asset.assetKey === 'string'
            ? { url: `https://assets.opengen.dev/owned/${encodeURIComponent(asset.assetKey)}` }
            : asset,
        ),
      };
      const executableRouteIds =
        input.billing === 'byok' ? [] : options.engine.getExecutableRouteIds(preflightInput);
      return estimateGenerationPricing(input, { executableRouteIds });
    }
    return estimateGenerationPricing(input, { executableRouteIds: [] });
  });
  const pricingEstimateBatchEnvelopeSchema = z
    .object({
      requests: z.array(z.unknown()).min(1).max(MAX_PRICING_ESTIMATE_BATCH),
    })
    .strict();
  app.post('/v1/pricing/estimate/batch', async (request, reply) => {
    const hasAuth =
      request.headers.authorization !== undefined || Boolean(request.cookies.og_session);
    const principal = hasAuth ? await authenticate(request, 'read') : undefined;
    const { requests } = pricingEstimateBatchEnvelopeSchema.parse(request.body);
    const parsedInputs = requests.map((entry, index) => {
      try {
        return parseInput(entry);
      } catch (error) {
        if (error instanceof GenerationValidationError) {
          throw new GenerationValidationError(
            error.issues.map((issue) => ({
              ...issue,
              field: issue.field ? `requests[${index}].${issue.field}` : `requests[${index}]`,
            })),
          );
        }
        throw error;
      }
    });
    reply.header('Cache-Control', hasAuth ? 'private, no-store' : 'public, max-age=0, s-maxage=60');
    if (options.engine?.estimateGenerationBatch) {
      return options.engine.estimateGenerationBatch(parsedInputs, principal);
    }
    if (options.engine) {
      const preflightByIndex = await Promise.all(
        parsedInputs.map(async (input) => ({
          input,
          preflight: {
            ...input,
            input: await mapGenerationAssets(input.input, async (asset) =>
              'assetKey' in asset && typeof asset.assetKey === 'string'
                ? { url: `https://assets.opengen.dev/owned/${encodeURIComponent(asset.assetKey)}` }
                : asset,
            ),
          },
        })),
      );
      const routeIdsByIndex = preflightByIndex.map(({ input, preflight }) =>
        input.billing === 'byok' ? [] : options.engine!.getExecutableRouteIds(preflight),
      );
      return estimateGenerationPricingBatch(parsedInputs, {
        executableRouteIdsFor: (_input, index) => routeIdsByIndex[index] ?? [],
      });
    }
    return estimateGenerationPricingBatch(parsedInputs, { executableRouteIds: [] });
  });
  app.get('/v1/metrics', async () => ({
    data: options.engine
      ? await options.engine.routeMetrics()
      : catalog.routes.map((route) => ({
          routeId: route.id,
          sampleCount: 0,
          succeeded: 0,
          failed: 0,
          unresolved: 0,
          unclassifiedFailures: 0,
          technicalSuccessRate: null,
          p50CompletionMs: null,
          p75CompletionMs: null,
          p90CompletionMs: null,
          p95CompletionMs: null,
          p99CompletionMs: null,
          window: '7 days',
          benchmarkOrigin: 'not configured',
        })),
  }));
  app.post('/v1/generations', async (request, reply) => {
    const principal = await authenticate(request, 'generate');
    const preferWait = parsePreferWait(request.headers.prefer);
    const key = request.headers['idempotency-key'];
    let input: GenerateInput;
    try {
      input = parseInput(request.body);
    } catch (error) {
      const accepted =
        typeof key === 'string' && options.engine?.lookupJob
          ? await options.engine.lookupJob(principal.workspaceId, key)
          : null;
      if (!accepted) throw error;
      throw Object.assign(new Error(acceptedJobMessage(accepted.id)), {
        statusCode: 409,
        code: 'idempotency_conflict',
      });
    }
    if (input.operation === 'world-session') {
      throw Object.assign(
        new Error(
          'Real-time interactive world sessions use POST /v1/world-sessions (or MCP world_session_create), not POST /v1/generations.',
        ),
        { statusCode: 400, code: 'operation_requires_world_session' },
      );
    }
    if (typeof key !== 'string' || key.length < 1 || key.length > 200)
      throw Object.assign(new Error('An Idempotency-Key header of 1–200 characters is required.'), {
        statusCode: 400,
        code: 'idempotency_key_required',
      });
    const engine = requireEngine();
    const explicitClient =
      typeof request.headers['x-opengen-client'] === 'string'
        ? request.headers['x-opengen-client'].trim().toLowerCase()
        : '';
    const surface =
      explicitClient === 'opengen-cli' || explicitClient === 'cli'
        ? 'cli'
        : explicitClient === MCP_CLIENT || explicitClient === 'mcp'
          ? 'mcp'
          : principal.keyKind === 'browser'
            ? 'web'
            : principal.keyKind === 'oauth' || Boolean(principal.grantId)
              ? 'mcp'
              : 'api';
    let job: Job;
    let replayed = false;
    try {
      job = (await engine.submit({
        workspaceId: principal.workspaceId,
        idempotencyKey: key,
        input,
        principal,
        onReplay: () => {
          replayed = true;
        },
      })) as Job;
    } catch (error) {
      const cause = error as {
        statusCode?: number;
        code?: string;
        freeOffer?: { remainingFreeUnits?: unknown };
      };
      await explainFreeRefusal(error, request, principal, input);
      if (cause.code === 'insufficient_balance') {
        await explainCreditRefusal(error, request, principal);
        const freeOffer = cause.freeOffer;
        emitTelemetry({
          name: 'generation_blocked_insufficient_credit',
          distinctId: principal.workspaceId,
          properties: {
            model_id: input.modelId,
            operation: input.operation,
            billing_mode: input.billing ?? 'managed',
            surface,
            error_code: cause.code ?? 'insufficient_balance',
            ...(freeOffer && typeof freeOffer === 'object'
              ? {
                  has_free_offer: true,
                  free_offer_remaining:
                    typeof freeOffer.remainingFreeUnits === 'number'
                      ? freeOffer.remainingFreeUnits
                      : null,
                }
              : {}),
          },
        });
      }
      throw error;
    }
    const billingMode = job.input?.billing ?? input.billing ?? 'managed';
    const reservedMicros =
      typeof job.reservedMicros === 'number' && Number.isFinite(job.reservedMicros)
        ? job.reservedMicros
        : null;
    // A caller that waits for its image sends the same request again. That is still one job.
    if (!replayed)
      emitTelemetry({
        name: 'generation_submitted',
        distinctId: principal.workspaceId,
        properties: {
          model_id: job.input?.modelId ?? input.modelId,
          operation: job.input?.operation ?? input.operation,
          billing_mode: billingMode,
          surface,
          route_id: job.routeId ?? null,
          reserved_micros: reservedMicros,
          is_free: billingMode === 'managed' && reservedMicros === 0,
        },
      });
    reply.header('Location', `/v1/generations/${job.id}`);
    if (!preferWait) {
      reply.code(202);
      return job;
    }
    const reauthorizeSameWorkspace = async (scope: 'read' | 'generate') => {
      const current = await authenticate(request, scope);
      if (current.workspaceId !== principal.workspaceId) {
        throw Object.assign(new Error('Workspace authorization changed during wait.'), {
          statusCode: 403,
          code: 'policy_denied',
        });
      }
      return current;
    };
    const canUseStatusStore = Boolean(engine.jobStatus && principal.scopes.includes('read'));
    try {
      const outcome = await waitForGenerationReady({
        request,
        reply,
        job,
        waitMs: preferWait.waitMs,
        statusStore: canUseStatusStore ? engine.jobStatus : undefined,
        getJob: async () => (await engine.getJob(principal.workspaceId, job.id)) as Job | null,
        reauthorize: () => reauthorizeSameWorkspace(canUseStatusStore ? 'read' : 'generate'),
      });
      reply.header('Preference-Applied', `wait=${preferWait.appliedSeconds}`);
      reply.code(outcome.ready ? 200 : 202);
      return outcome.job;
    } catch (error) {
      if ((error as { code?: string }).code === 'status_wait_aborted') {
        reply.hijack();
        return reply;
      }
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 401 || statusCode === 403) {
        throw error;
      }
      // Never hide a committed job behind a post-submit wait/backpressure error:
      // omit Preference-Applied and return the accepted job asynchronously.
      reply.code(202);
      return job;
    }
  });
  app.get('/v1/generations', async (request, reply) => {
    const workspaceId = (await authenticate(request)).workspaceId;
    const rawQuery = (request.query ?? {}) as Record<string, unknown>;
    const hasFilters = Object.keys(rawQuery).length > 0;
    const filters = hasFilters ? parseActivityFilters(rawQuery) : {};
    const engine = requireEngine();
    if (engine.listJobsPage) {
      const page = await engine.listJobsPage(workspaceId, filters);
      if (page.nextCursor) reply.header('X-Next-Cursor', page.nextCursor);
      return page.items;
    }
    return hasFilters ? engine.listJobs(workspaceId, filters) : engine.listJobs(workspaceId);
  });
  app.get<{ Params: { id: string } }>('/v1/generations/:id', async (request, reply) => {
    const job = await requireEngine().getJob(
      (await authenticate(request)).workspaceId,
      request.params.id,
    );
    return (
      job ??
      reply.code(404).send({ error: { code: 'not_found', message: 'Generation not found.' } })
    );
  });
  app.post<{ Params: { id: string } }>('/v1/generations/:id/cancel', async (request, reply) => {
    const cancelled = (await requireEngine().cancel(
      (await authenticate(request, 'generate')).workspaceId,
      request.params.id,
    )) as Job;
    if (cancelled?.status === 'running' && cancelled.cancellationState === 'requested') {
      reply.code(202);
    }
    return cancelled;
  });
  app.delete<{ Params: { id: string } }>('/v1/generations/:id/outputs', async (request) => {
    const workspaceId = (await authenticate(request, 'generate')).workspaceId;
    const engine = requireEngine();
    if (!engine.purgeJobOutputs)
      throw Object.assign(new Error('Output purge is unavailable.'), {
        code: 'storage_not_configured',
        statusCode: 503,
      });
    return engine.purgeJobOutputs(workspaceId, request.params.id);
  });
  app.get('/v1/balance', async (request) => {
    const principal = await authenticate(request);
    if (
      request.headers['x-opengen-expected-workspace'] !== undefined &&
      request.headers['x-opengen-expected-workspace'] !== principal.workspaceId
    ) {
      throw Object.assign(new Error('The selected workspace changed.'), {
        code: 'workspace_changed',
        statusCode: 409,
      });
    }
    return requireEngine().getBalance(principal.workspaceId);
  });
  app.get('/llms.txt', async (_request, reply) =>
    reply
      .type('text/plain; charset=utf-8')
      .send(
        [
          '# OpenGen',
          '',
          `Read ${publicUrl}/skill.md for the installable skill and safe generation workflow.`,
          '',
          '## When to use OpenGen',
          '',
          '- **Compare regional pricing and privacy disclosures before generating:** inspect exact model variants, endpoint regions, inference scopes, storage residency disclosures, billing units, and dated provider sources before committing spend.',
          '- **Run exact image, video, audio, 3D, and world variants across providers with one canonical schema:** invoke different serving providers through one `{ modelId, operation, input }` contract with durable job IDs (`POST /v1/generations`) or bounded real-time interactive world sessions (`POST /v1/world-sessions`) and safe idempotent resume.',
          '- **Estimate request cost before spending:** run dry-run single or batch (1–20 requests) cost estimates with MCP `estimate_cost`, `POST /v1/pricing/estimate`, or `POST /v1/pricing/estimate/batch` before submitting managed credit or BYOK work.',
          '- **Manage private workspace assets and outputs:** upload, import, reuse, list, and delete workspace-private media (`POST /v1/assets`, `GET /v1/assets`, `DELETE /v1/assets?key=`, and MCP `upload_asset` / `delete_asset` / `purge_job_outputs`); all user generations stay private to the owning workspace.',
          '- **Inspect, prepare, composite, and diff private videos server-side:** run zero-local-install media tasks (`POST /v1/media/inspect`, `POST /v1/media/prepare-clip`, `POST /v1/media/render`, `POST /v1/media/diff`, `GET /v1/media/tasks/lookup`, `GET /v1/media/tasks/{id}`, and MCP `inspect_video`, `prepare_video_clip`, `render_composition`, `diff_video`, `media_task_get`) for reverse-video workflows.',
          '- **Render Blender scripts that you write:** try a script for free with `POST /v1/media/check-script` or MCP `check_blender_script`, which returns pictures, measured notes and what to fix. Then render it on a GPU with `modelId: "opengen/blender-render"`, `operation: "code-to-video"` and the same script.',
          '- **Check workspace spend and latency:** inspect workspace spend, usage, and observed latency cohorts with `GET /v1/analytics` or MCP `analytics`.',
          '',
          `${agentEntry(publicUrl)}Docs: ${publicUrl}/docs (${publicUrl}/docs/llms.txt, ${publicUrl}/llms-full.txt). Workflow skills: ${featureSkillSlugs.map((slug) => `${publicUrl}/skills/${slug}/SKILL.md`).join(', ')}. Versioning & deprecation policy: ${publicUrl}/docs/versioning (${publicUrl}/docs/versioning.md). Guides: ${publicUrl}/docs/guides/image-to-video (${publicUrl}/docs/guides/image-to-video.md). Clients: ${publicUrl}/docs/clients (${publicUrl}/docs/clients.md). Sign in: ${publicUrl}/auth/login. API keys: ${publicUrl}/app/keys. Playground: ${publicUrl}/playground. Models: ${publicUrl}/v1/models (slim summaries by default; pass ?expand=schemas for full input schemas, or inspect one variant via ${publicUrl}/v1/models/{provider}/{model}). Pricing: ${publicUrl}/v1/pricing. Estimate: ${publicUrl}/v1/pricing/estimate (batch: ${publicUrl}/v1/pricing/estimate/batch). Assets: ${publicUrl}/v1/assets (DELETE /v1/assets?key=). Analytics: ${publicUrl}/v1/analytics (MCP analytics). Zero-auth read-only MCP: ${publicUrl}/mcp/readonly (RFC 9728 metadata: ${publicUrl}/.well-known/oauth-protected-resource/mcp/readonly). Full MCP: ${publicUrl}/mcp. CLI: https://www.npmjs.com/package/@opengen-dev/cli. OpenAPI: ${publicUrl}/openapi.json.`,
        ].join('\n'),
      ),
  );
  app.get('/skill.md', async (_request, reply) =>
    reply.type('text/markdown').send(agentSkill(publicUrl)),
  );
  app.get<{ Params: { slug: string } }>('/skills/:slug/SKILL.md', async (request, reply) => {
    const text = skillBySlug(request.params.slug, publicUrl);
    if (text === null) {
      return reply
        .code(404)
        .header('Cache-Control', 'no-store')
        .send({ error: { code: 'not_found', message: 'Skill not found.' } });
    }
    return reply.type('text/markdown; charset=utf-8').send(text);
  });
  app.get('/v1/ledger', async (request) => {
    const principal = await authenticate(request);
    const engine = requireEngine();
    if (!engine.ledger)
      throw Object.assign(new Error('Ledger is unavailable.'), { statusCode: 503 });
    const query = ledgerQuerySchema.parse(request.query);
    const data = (
      (await engine.ledger(principal.workspaceId, query)) as Record<string, unknown>[]
    ).map(projectCustomerLedgerEntry);
    return { data, nextCursor: data.length === query.limit ? data.at(-1)!.id : null };
  });
  await registerOperator(app, { engine: options.engine, authenticate });
  await registerEvents(app, { events: options.engine?.events, authenticate });
  await registerMcp(app, {
    billingAvailable,
    oauthEnabled,
    signInEnabled: oidcEnabled && Boolean(options.engine?.mcpOAuth),
    unauthorizedLinks: unauthorizedLinks(publicUrl, oidcEnabled, '/docs/mcp'),
    publicUrl,
    env: runtimeEnv,
    extensions: options.extensions,
    authenticate: async (header, scope) =>
      authenticate({ headers: { authorization: header }, cookies: {} }, scope),
    readSubmittedJob: async (header, workspaceId, jobId) => {
      const current = await authenticate(
        { headers: { authorization: header }, cookies: {} },
        'generate',
      );
      if (current.workspaceId !== workspaceId) {
        throw Object.assign(new Error('Workspace authorization changed during wait.'), {
          statusCode: 403,
          code: 'policy_denied',
        });
      }
      return (await requireEngine().getJob(workspaceId, jobId)) as Job | null;
    },
    parseInput,
    requireEngine,
  });
  registerPublicHttp(app);
  registerRateLimitHeaders(app);
  return app;
}
