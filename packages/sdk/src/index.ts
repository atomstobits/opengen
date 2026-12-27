import { operationRequest, type OperationId } from '@media-router/contracts';
import type {
  Catalog,
  CatalogCollectionDetail,
  CatalogCollectionSummary,
  CatalogModelsExpand,
  CatalogModelsSort,
  CatalogSearchFilters,
  ComparisonRun,
  ComparisonSummary,
  DoctorReport,
  ModelProvider,
  Company,
  Deployment,
  GenerateInput,
  GenerationIssue,
  GenerationProfile,
  InspectVideoRequest,
  JobHistoryQuery,
  JobOutputsPurgeResult,
  MediaTask,
  Operation,
  Job,
  Model,
  ModelSeries,
  OutputAsset,
  OwnedAssetListPage,
  OwnedAssetListQuery,
  OwnedAssetView,
  PrepareVideoClipRequest,
  PricingEstimateBatchResponse,
  PricingEstimateResponse,
  PricingQuery,
  PrivacyEvidence,
  PrivacyFact,
  Provider,
  PublicPrivacyDisclosure,
  RenderCompositionRequest,
  CheckScriptRequest,
  DiffVideoRequest,
  Route,
  RouteMetrics,
  RoutePricing,
  RoutingPolicy,
  Source,
  WorkerDrainInput,
  WorkerDrainState,
  WorldSessionCapabilities,
  WorldSessionCreateRequest,
  WorldSessionEndReason,
  WorldSessionEndResponse,
  WorldSessionHeartbeatResponse,
  WorldSessionIceServer,
  WorldSessionListPage,
  WorldSessionListQuery,
  WorldSessionProtocol,
  WorldSessionSignalRequest,
  WorldSessionSignalResponse,
  WorldSessionStatus,
  WorldSessionView,
} from '@media-router/contracts';

export type {
  AssetRef,
  CatalogCollectionDetail,
  CatalogCollectionSummary,
  CatalogModelsExpand,
  CatalogModelsSort,
  ComparisonRun,
  ComparisonSummary,
  GenerationArguments,
  GenerationCapabilities,
  GenerationProfile,
  GenerationIssue,
  GenerateInput,
  Job,
  JobHistoryQuery,
  JobOutputsPurgeResult,
  OutputAsset,
  OwnedAssetListPage,
  OwnedAssetListQuery,
  OwnedAssetView,
  PricingEstimateBatchResponse,
  PricingEstimateResponse,
  PricingQuery,
  PrivacyEvidence,
  PrivacyFact,
  PublicPrivacyDisclosure,
  ReferenceType,
  RoutePricing,
  RoutingPolicy,
  WorldSessionCapabilities,
  WorldSessionCreateRequest,
  WorldSessionEndReason,
  WorldSessionEndResponse,
  WorldSessionHeartbeatResponse,
  WorldSessionIceServer,
  WorldSessionListPage,
  WorldSessionListQuery,
  WorldSessionProtocol,
  WorldSessionSignalRequest,
  WorldSessionSignalResponse,
  WorldSessionStatus,
  WorldSessionView,
} from '@media-router/contracts';
export type ModelSummary = Model & { generationProfiles?: GenerationProfile[] };
export interface ModelProviderDetail {
  provider: ModelProvider;
  /** @deprecated Use provider. */
  company: ModelProvider;
  series: ModelSeries[];
  models: Model[];
}
/** @deprecated Use ModelProviderDetail. */
export type CompanyDetail = ModelProviderDetail;
export interface SeriesDetail extends Omit<ModelProviderDetail, 'series' | 'provider'> {
  modelProvider: ModelProvider;
  series: ModelSeries;
  routes: Route[];
  deployments: Deployment[];
  providers: Provider[];
}
export interface Balance {
  availableMicros: number;
  reservedMicros: number;
  currency: 'USD';
}
export interface PreparedUpload {
  key: string;
  uploadUrl: string;
  headers: Record<string, string>;
  expiresAt: string;
}
export interface RequestOptions {
  signal?: AbortSignal;
}
export interface ResponseMetadata {
  status: number;
  nextCursor: string | null;
  location: string | null;
  preferenceApplied: string | null;
}
export interface CallResultWithMeta<T> {
  data: T;
  meta: ResponseMetadata;
}
export interface JobsPage {
  data: Job[];
  nextCursor: string | null;
}
export interface SubmitOptions extends RequestOptions {
  idempotencyKey: string;
  /** Optional RFC 7240 Prefer: wait=<N> seconds (0–25) on POST /v1/generations and /v1/media/* submissions. */
  preferWaitSeconds?: number;
}
export interface WaitOptions extends RequestOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
}
export interface OpenGenOptions {
  baseUrl: string | URL;
  /** OpenGen workspace key or scoped access token; never an upstream provider key. */
  apiKey?: string;
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
  /** Optional safe client identifier forwarded via X-OpenGen-Client (e.g. 'opengen-cli'). */
  clientId?: string;
}

export class OpenGenAPIError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly issues: GenerationIssue[] = [],
  ) {
    super(message);
    this.name = 'OpenGenAPIError';
  }
}
export type MediaSubmitOperation =
  'media.inspect' | 'media.prepareClip' | 'media.render' | 'media.diff' | 'media.checkScript';

const MEDIA_SUBMIT_OPERATIONS = new Set<string>([
  'media.inspect',
  'media.prepareClip',
  'media.render',
  'media.diff',
  'media.checkScript',
]);

export type SubmissionRecoveryOperation =
  | 'jobs.lookup'
  | 'comparisons.lookup'
  | 'media.lookupTask'
  | 'media.getTask'
  | 'worldSessions.lookup';

export interface SubmissionUncertainContext {
  operation?: RegisteredOperation | string;
  recoveryOperation?: SubmissionRecoveryOperation;
  recoveryPath?: string;
}
/** The caller must retain the original input/key; the SDK never repeats a paid POST. */
export class SubmissionUncertainError extends Error {
  public readonly operation?: string;
  public readonly recoveryOperation: SubmissionRecoveryOperation;
  public readonly recoveryPath: string;
  constructor(
    public readonly idempotencyKey: string,
    public readonly status?: number,
    cause?: unknown,
    public readonly jobId?: string,
    context: SubmissionUncertainContext = {},
  ) {
    const isComparison =
      context.operation === 'comparisons.create' ||
      context.recoveryOperation === 'comparisons.lookup' ||
      context.recoveryPath === '/v1/comparisons/lookup';
    const isMediaTask =
      (typeof context.operation === 'string' && MEDIA_SUBMIT_OPERATIONS.has(context.operation)) ||
      context.recoveryOperation === 'media.lookupTask' ||
      context.recoveryOperation === 'media.getTask' ||
      Boolean(context.recoveryPath?.startsWith('/v1/media/tasks'));
    const isWorldSession =
      context.operation === 'worldSessions.create' ||
      context.recoveryOperation === 'worldSessions.lookup' ||
      context.recoveryPath === '/v1/world-sessions/lookup';
    super(
      isComparison
        ? 'Comparison acceptance is unknown. Retain this idempotency key and original input; recover the existing comparison before creating another submission.'
        : isMediaTask
          ? 'Media task acceptance is unknown. Retain this idempotency key and original input; recover the existing media task before creating another submission.'
          : isWorldSession
            ? 'World session acceptance is unknown. Retain this idempotency key and original input; recover the existing session before creating another submission.'
            : 'Generation acceptance is unknown. Retain this idempotency key and original input; recover the existing job before creating another submission.',
      { cause },
    );
    this.name = 'SubmissionUncertainError';
    this.operation = context.operation;
    this.recoveryOperation =
      context.recoveryOperation ??
      (isComparison
        ? 'comparisons.lookup'
        : isMediaTask
          ? jobId
            ? 'media.getTask'
            : 'media.lookupTask'
          : isWorldSession
            ? 'worldSessions.lookup'
            : 'jobs.lookup');
    this.recoveryPath =
      context.recoveryPath ??
      (isComparison
        ? '/v1/comparisons/lookup'
        : isMediaTask
          ? jobId
            ? `/v1/media/tasks/${jobId}`
            : '/v1/media/tasks/lookup'
          : isWorldSession
            ? '/v1/world-sessions/lookup'
            : '/v1/generations/lookup');
  }
}
export class JobWaitTimeoutError extends Error {
  constructor(
    public readonly jobId: string,
    public readonly lastJob?: Job,
  ) {
    super(`Waiting timed out. Resume job ${jobId}; do not submit another generation.`);
    this.name = 'JobWaitTimeoutError';
  }
}

/** A stopped read retains the known job and does not change provider work. */
export class JobWaitError extends Error {
  constructor(
    public readonly jobId: string,
    public readonly lastJob: Job | undefined,
    public readonly interrupted: boolean,
    cause: unknown,
  ) {
    super(
      interrupted
        ? 'Client wait interrupted. Resume the existing job.'
        : 'Job status could not be read. Resume the existing job.',
      { cause },
    );
    this.name = 'JobWaitError';
  }
}

type Empty = Record<string, never>;
export interface AlertSettingsInput {
  enabled: boolean;
  lowBalanceMicros?: number | null;
  spendingLimitMicros?: number | null;
  keyExpiryHours?: number | null;
  webhookFailures: boolean;
}
export interface LedgerQuery {
  after?: string;
  limit?: number;
}
export interface ReconcileInput {
  workspaceId: string;
  id: string;
  action: 'resume' | 'reject' | 'settle';
  reference: string;
  note: string;
  evidenceUrl: string;
  upstreamId?: string;
  billedCostMicros?: number;
}
export interface OperationInputs {
  'media.generate': GenerateInput;
  'catalog.list': Empty;
  'doctor.get': Empty;
  'jobs.lookup': { idempotencyKey: string };
  'collections.list': Empty;
  'collections.get': { slug: string };
  'models.list': Partial<
    CatalogSearchFilters & { q: string; expand?: CatalogModelsExpand; sort?: CatalogModelsSort }
  >;
  'models.get': { provider: string; model: string; operation?: Operation };
  'models.schema': { modelId: string; operation: Operation };
  'routes.list': { modelId?: string; operation?: Operation };
  'pricing.list': PricingQuery;
  'pricing.estimate': GenerateInput;
  'pricing.estimateBatch': { requests: GenerateInput[] };
  'media.inspect': InspectVideoRequest;
  'media.prepareClip': PrepareVideoClipRequest;
  'media.render': RenderCompositionRequest;
  'media.diff': DiffVideoRequest;
  'media.checkScript': CheckScriptRequest;
  'media.lookupTask': { idempotencyKey: string };
  'media.getTask': { id: string; waitMs?: number };
  'metrics.list': Empty;
  'assets.create':
    | { source?: 'presign'; mediaType: string; size: number }
    | { source: 'url'; url: string; type: 'image' | 'video' | 'audio' | 'document' | 'mesh' }
    | { source: 'job_output'; sourceJobId: string; outputIndex: number }
    | { source: 'base64'; mediaType: string; dataBase64: string };
  'assets.get': { key: string } | OwnedAssetListQuery;
  'assets.complete': { key: string };
  'assets.delete': { key: string };
  'analytics.get': Omit<JobHistoryQuery, 'limit' | 'cursor'>;
  'jobs.list': JobHistoryQuery;
  'jobs.get': { id: string };
  'jobs.cancel': { id: string };
  'jobs.purgeOutputs': { id: string };
  'worldSessions.create': WorldSessionCreateRequest;
  'worldSessions.list': WorldSessionListQuery;
  'worldSessions.lookup': { idempotencyKey: string };
  'worldSessions.get': { id: string };
  'worldSessions.signal': WorldSessionSignalRequest & { id: string };
  'worldSessions.heartbeat': { id: string };
  'worldSessions.end': { id: string };
  'comparisons.list': Empty;
  'comparisons.create': { prompt: string; routeIds: [string, string] };
  'comparisons.lookup': { idempotencyKey: string };
  'comparisons.get': { id: string };
  'balance.get': Empty;
  'ledger.list': LedgerQuery;
  'ledger.export': LedgerQuery & { format?: 'json' };
  'operator.inspect': { workspaceId: string; id: string };
  'operator.reconcile': ReconcileInput;
  'operator.reconciliations': { workspaceId: string; id: string };
  'operator.workerDrain.get': Empty;
  'operator.workerDrain.set': WorkerDrainInput;
  'keys.list': Empty;
  'keys.create': { name: string; scopes: string[]; policyId?: string; expiresAt?: string };
  'keys.revoke': { id: string };
  'policies.list': Empty;
  'policies.create': { name: string; policy: RoutingPolicy; maxCostMicros?: number };
  'connections.list': Empty;
  'connections.put': { deploymentId: string; apiKey: string; endpoint?: string };
  'connections.delete': { deploymentId: string };
  'alerts.list': Empty;
  'alerts.settings.get': Empty;
  'alerts.settings.put': AlertSettingsInput;
  'workspaces.list': Empty;
  'workspaces.create': { id: string; openingBalanceMicros?: number };
  'workspaces.credit': { id: string; amountMicros: number; reference: string };
}
export type RegisteredOperation = keyof OperationInputs & OperationId;
type Envelope = { data: Record<string, unknown>[] };
export interface OperationOutputs extends Record<RegisteredOperation, unknown> {
  'media.generate': Job;
  'catalog.list': Catalog & {
    modelProviders: ModelProvider[];
    /** @deprecated Use modelProviders. */
    companies: Company[];
    series: ModelSeries[];
  };
  'doctor.get': DoctorReport;
  'jobs.lookup': Job;
  'collections.list': { data: CatalogCollectionSummary[] };
  'collections.get': CatalogCollectionDetail;
  'models.list': {
    data: ModelSummary[];
    /** How plain words such as "cheap video" were read. */
    note?: string;
    /** What to use instead when nothing matches. These are never matches. */
    suggestion?: {
      kind: 'replacement' | 'alternatives' | 'outside-filters';
      message: string;
      source?: Source;
      models: Model[];
    };
    /** Free generations and who gets them, for a search that asks what is free. */
    offers?: { modelIds: string[]; modelCount?: number; note: string }[];
  };
  'models.get': {
    model: Model & { generationProfiles: GenerationProfile[] };
    series: ModelSeries | null;
    routes: Route[];
    pricing: RoutePricing[];
    deployments: Record<string, unknown>[];
  };
  'models.schema': GenerationProfile;
  'routes.list': { data: Route[] };
  'pricing.list': { data: RoutePricing[] };
  'pricing.estimate': PricingEstimateResponse;
  'pricing.estimateBatch': PricingEstimateBatchResponse;
  'media.inspect': MediaTask;
  'media.prepareClip': MediaTask;
  'media.render': MediaTask;
  'media.diff': MediaTask;
  'media.checkScript': MediaTask;
  'media.lookupTask': MediaTask;
  'media.getTask': MediaTask;
  'metrics.list': { data: RouteMetrics[] };
  'assets.create': PreparedUpload | OwnedAssetView;
  'assets.get': OwnedAssetView | OwnedAssetListPage;
  'assets.complete': OwnedAssetView;
  'assets.delete': { state: 'deleted'; inUse: boolean };
  'analytics.get': Record<string, unknown>;
  'jobs.list': Job[];
  'jobs.get': Job;
  'jobs.cancel': Job;
  'jobs.purgeOutputs': JobOutputsPurgeResult;
  'worldSessions.create': WorldSessionView;
  'worldSessions.list': WorldSessionListPage;
  'worldSessions.lookup': WorldSessionView;
  'worldSessions.get': WorldSessionView;
  'worldSessions.signal': WorldSessionSignalResponse;
  'worldSessions.heartbeat': WorldSessionHeartbeatResponse;
  'worldSessions.end': WorldSessionEndResponse;
  'comparisons.list': { data: ComparisonSummary[] };
  'comparisons.create': ComparisonRun;
  'comparisons.lookup': ComparisonRun;
  'comparisons.get': ComparisonRun;
  'balance.get': Balance;
  'ledger.list': Envelope;
  'ledger.export': Envelope;
  'operator.inspect': Job;
  'operator.reconcile': Job;
  'operator.reconciliations': Envelope;
  'operator.workerDrain.get': WorkerDrainState;
  'operator.workerDrain.set': WorkerDrainState;
  'keys.list': Envelope;
  'keys.create': { id: string; token: string; name: string; scopes: string[] };
  'keys.revoke': { revoked: boolean };
  'policies.list': Envelope;
  'policies.create': {
    id: string;
    name: string;
    policy: RoutingPolicy;
    max_cost_micros: string | null;
  };
  'connections.list': { data: { deployment_id: string; created_at: string }[] };
  'connections.put': { deploymentId: string; configured: boolean };
  'connections.delete': { deleted: boolean };
  'alerts.list': Envelope;
  'alerts.settings.get': Record<string, unknown>;
  'alerts.settings.put': Record<string, unknown>;
  'workspaces.list': Envelope;
  'workspaces.create': Balance;
  'workspaces.credit': Balance;
}

const stopWaiting = new Set<Job['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'submission-unknown',
]);
function positiveDuration(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647)
    throw new TypeError(`${name} must be a positive integer of at most 2147483647 milliseconds.`);
  return value;
}
function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

export class OpenGen {
  private readonly base: URL;
  private readonly fetcher: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly apiKey?: string;
  private readonly clientId?: string;
  constructor(options: OpenGenOptions) {
    this.base = new URL(options.baseUrl);
    if (
      !['https:', 'http:'].includes(this.base.protocol) ||
      this.base.username ||
      this.base.password ||
      this.base.search ||
      this.base.hash
    )
      throw new TypeError(
        'baseUrl must be an HTTP(S) gateway URL without credentials, query or fragment.',
      );
    if (!this.base.pathname.endsWith('/')) this.base.pathname += '/';
    this.fetcher = options.fetch ?? fetch;
    this.apiKey = options.apiKey;
    if (options.clientId !== undefined) {
      if (!/^[a-z0-9._-]{1,40}$/i.test(options.clientId)) {
        throw new TypeError(
          'clientId must be 1-40 ASCII letters, digits, dots, underscores, or hyphens.',
        );
      }
      this.clientId = options.clientId;
    }
    this.requestTimeoutMs = positiveDuration(
      options.requestTimeoutMs ?? 15_000,
      'requestTimeoutMs',
    );
  }
  private async requestWithMeta<T>(
    path: string,
    method: string,
    body?: unknown,
    options: RequestOptions & {
      idempotencyKey?: string;
      preferWaitSeconds?: number;
      contentRedirect?: boolean;
      paidAdmission?: boolean;
      nativeJob?: boolean;
      operation?: RegisteredOperation;
    } = {},
  ): Promise<CallResultWithMeta<T>> {
    options.signal?.throwIfAborted();
    const headers = new Headers({ Accept: 'application/json' });
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (this.apiKey) headers.set('Authorization', `Bearer ${this.apiKey}`);
    if (this.clientId) headers.set('X-OpenGen-Client', this.clientId);
    if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey);
    if (options.preferWaitSeconds !== undefined) {
      if (
        !Number.isInteger(options.preferWaitSeconds) ||
        options.preferWaitSeconds < 0 ||
        options.preferWaitSeconds > 25
      )
        throw new TypeError('preferWaitSeconds must be an integer between 0 and 25.');
      headers.set('Prefer', `wait=${options.preferWaitSeconds}`);
    }
    const effectiveTimeoutMs =
      options.preferWaitSeconds !== undefined
        ? Math.max(this.requestTimeoutMs, options.preferWaitSeconds * 1000 + 10_000)
        : this.requestTimeoutMs;
    const deadline = AbortSignal.timeout(effectiveTimeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    let serialized: string | undefined;
    try {
      serialized = body === undefined ? undefined : JSON.stringify(body);
    } catch {
      throw new TypeError('Request body must be JSON-serializable. No request was sent.');
    }
    let response: Response;
    try {
      response = await this.fetcher(new URL(path.replace(/^\//, ''), this.base), {
        method,
        headers,
        body: serialized,
        signal,
        cache: 'no-store',
        redirect: options.contentRedirect ? 'manual' : 'error',
      });
    } catch {
      if (options.paidAdmission)
        throw new SubmissionUncertainError(
          options.idempotencyKey!,
          undefined,
          undefined,
          undefined,
          {
            operation: options.operation,
          },
        );
      signal.throwIfAborted();
      throw new Error('The OpenGen gateway response could not be read.');
    }
    const nextCursorHeader = response.headers.get('x-next-cursor');
    const meta: ResponseMetadata = {
      status: response.status,
      nextCursor: nextCursorHeader && nextCursorHeader.length > 0 ? nextCursorHeader : null,
      location: response.headers.get('location'),
      preferenceApplied: response.headers.get('preference-applied'),
    };
    if (options.contentRedirect && response.status === 303)
      return {
        data: { statusCode: 303, location: response.headers.get('location') } as T,
        meta,
      };
    const acceptedResourceId =
      /^\/v1\/(?:generations|media\/tasks|world-sessions)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        meta.location ?? '',
      )?.[1];
    let data: unknown;
    try {
      const text = await response.text();
      data = text ? JSON.parse(text) : undefined;
    } catch {
      // A known 4xx (except request timeout, or post-submit 401/403 carrying a committed Location)
      // rejects admission even if its body is unreadable. A successful/5xx/408 response or
      // post-submit 401/403 with Location may follow paid acceptance, so recover by read-only lookup.
      if (
        options.paidAdmission &&
        (response.ok ||
          response.status >= 500 ||
          response.status === 408 ||
          ((response.status === 401 || response.status === 403) && Boolean(acceptedResourceId)))
      )
        throw new SubmissionUncertainError(
          options.idempotencyKey!,
          response.status,
          undefined,
          acceptedResourceId,
          { operation: options.operation },
        );
      if (!response.ok)
        throw new OpenGenAPIError(
          response.status,
          'request_failed',
          'The OpenGen request was rejected; its error body could not be read.',
        );
      signal.throwIfAborted();
      throw new Error('The OpenGen gateway response could not be read.');
    }
    if (!response.ok) {
      if (options.paidAdmission && (response.status >= 500 || response.status === 408))
        throw new SubmissionUncertainError(
          options.idempotencyKey!,
          response.status,
          undefined,
          acceptedResourceId,
          { operation: options.operation },
        );
      if (
        options.paidAdmission &&
        (response.status === 401 || response.status === 403) &&
        acceptedResourceId &&
        options.idempotencyKey
      )
        throw new SubmissionUncertainError(
          options.idempotencyKey,
          response.status,
          undefined,
          acceptedResourceId,
          { operation: options.operation },
        );
      const error = data && typeof data === 'object' && 'error' in data ? data.error : undefined;
      const details =
        error && typeof error === 'object'
          ? (error as { code?: unknown; message?: unknown; issues?: unknown })
          : undefined;
      throw new OpenGenAPIError(
        response.status,
        typeof details?.code === 'string' ? details.code : 'request_failed',
        typeof details?.message === 'string'
          ? details.message
          : 'The OpenGen request was rejected.',
        Array.isArray(details?.issues) ? (details.issues as GenerationIssue[]) : [],
      );
    }
    if (options.nativeJob) {
      const value =
        data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined;
      const jobId =
        typeof value?.id === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id)
          ? value.id
          : undefined;
      if (
        !jobId ||
        ![
          'queued',
          'submitting',
          'running',
          'submission-unknown',
          'succeeded',
          'failed',
          'cancelled',
        ].includes(String(value?.status))
      )
        throw new SubmissionUncertainError(
          options.idempotencyKey!,
          response.status,
          undefined,
          jobId,
          { operation: options.operation },
        );
    }
    return { data: data as T, meta };
  }
  catalog(options?: RequestOptions) {
    return this.call('catalog.list', {}, options);
  }
  async search(
    query: string,
    options?: RequestOptions,
    filters: CatalogSearchFilters & { expand?: CatalogModelsExpand; sort?: CatalogModelsSort } = {},
  ) {
    return (await this.call('models.list', { q: query, ...filters }, options)).data;
  }
  doctor(options?: RequestOptions) {
    return this.call('doctor.get', {}, options);
  }
  lookupJob(idempotencyKey: string, options?: RequestOptions) {
    return this.call('jobs.lookup', { idempotencyKey }, options);
  }
  lookupComparison(idempotencyKey: string, options?: RequestOptions) {
    return this.call('comparisons.lookup', { idempotencyKey }, options);
  }
  lookupMediaTask(idempotencyKey: string, options?: RequestOptions) {
    return this.call('media.lookupTask', { idempotencyKey }, options);
  }
  async models(query: OperationInputs['models.list'] = {}, options?: RequestOptions) {
    return (await this.call('models.list', query, options)).data;
  }
  model(id: string, query: { operation?: Operation } = {}, options?: RequestOptions) {
    const slash = id.indexOf('/');
    if (slash <= 0 || slash === id.length - 1 || id.indexOf('/', slash + 1) !== -1) {
      throw new TypeError('Model ID must have the form "provider/model".');
    }
    return this.call(
      'models.get',
      {
        provider: id.slice(0, slash),
        model: id.slice(slash + 1),
        ...(query.operation ? { operation: query.operation } : {}),
      },
      options,
    );
  }
  async collections(options?: RequestOptions) {
    return (await this.call('collections.list', {}, options)).data;
  }
  collection(slug: string, options?: RequestOptions) {
    return this.call('collections.get', { slug }, options);
  }
  async routes(query: { modelId?: string; operation?: Operation } = {}, options?: RequestOptions) {
    return (await this.call('routes.list', query, options)).data;
  }
  submit(input: GenerateInput, options: SubmitOptions): Promise<Job> {
    return this.call('media.generate', input, options);
  }
  job(id: string, options?: RequestOptions) {
    return this.call('jobs.get', { id }, options);
  }
  async listJobsPage(query: JobHistoryQuery = {}, options?: RequestOptions): Promise<JobsPage> {
    const { data, meta } = await this.callWithMeta('jobs.list', query, options);
    return { data, nextCursor: meta.nextCursor };
  }
  cancel(id: string, options?: RequestOptions) {
    return this.call('jobs.cancel', { id }, options);
  }
  purgeJobOutputs(id: string, options?: RequestOptions) {
    return this.call('jobs.purgeOutputs', { id }, options);
  }
  createWorldSession(
    input: WorldSessionCreateRequest,
    options: SubmitOptions,
  ): Promise<WorldSessionView> {
    return this.call('worldSessions.create', input, options);
  }
  listWorldSessions(
    query: WorldSessionListQuery = {},
    options?: RequestOptions,
  ): Promise<WorldSessionListPage> {
    return this.call('worldSessions.list', query, options);
  }
  lookupWorldSession(idempotencyKey: string, options?: RequestOptions): Promise<WorldSessionView> {
    return this.call('worldSessions.lookup', { idempotencyKey }, options);
  }
  getWorldSession(id: string, options?: RequestOptions): Promise<WorldSessionView> {
    return this.call('worldSessions.get', { id }, options);
  }
  signalWorldSession(
    id: string,
    signal: WorldSessionSignalRequest,
    options?: RequestOptions,
  ): Promise<WorldSessionSignalResponse> {
    return this.call('worldSessions.signal', { ...signal, id }, options);
  }
  heartbeatWorldSession(
    id: string,
    options?: RequestOptions,
  ): Promise<WorldSessionHeartbeatResponse> {
    return this.call('worldSessions.heartbeat', { id }, options);
  }
  endWorldSession(id: string, options?: RequestOptions): Promise<WorldSessionEndResponse> {
    return this.call('worldSessions.end', { id }, options);
  }
  readonly worldSessions = {
    create: (input: WorldSessionCreateRequest, options: SubmitOptions) =>
      this.createWorldSession(input, options),
    list: (query: WorldSessionListQuery = {}, options?: RequestOptions) =>
      this.listWorldSessions(query, options),
    lookup: (idempotencyKey: string, options?: RequestOptions) =>
      this.lookupWorldSession(idempotencyKey, options),
    get: (id: string, options?: RequestOptions) => this.getWorldSession(id, options),
    signal: (id: string, signal: WorldSessionSignalRequest, options?: RequestOptions) =>
      this.signalWorldSession(id, signal, options),
    heartbeat: (id: string, options?: RequestOptions) => this.heartbeatWorldSession(id, options),
    end: (id: string, options?: RequestOptions) => this.endWorldSession(id, options),
  };
  listAssets(
    query: OwnedAssetListQuery = {},
    options?: RequestOptions,
  ): Promise<OwnedAssetListPage> {
    return this.call('assets.get', query, options) as Promise<OwnedAssetListPage>;
  }
  getAsset(key: string, options?: RequestOptions): Promise<OwnedAssetView> {
    return this.call('assets.get', { key }, options) as Promise<OwnedAssetView>;
  }
  deleteAsset(key: string, options?: RequestOptions) {
    return this.call('assets.delete', { key }, options);
  }
  prepareUpload(
    mediaType: string,
    size: number,
    options?: RequestOptions,
  ): Promise<PreparedUpload> {
    return this.call('assets.create', { mediaType, size }, options) as Promise<PreparedUpload>;
  }
  importAsset(
    url: string,
    type: 'image' | 'video' | 'audio' | 'document' | 'mesh',
    options: SubmitOptions,
  ): Promise<OwnedAssetView> {
    return this.call(
      'assets.create',
      { source: 'url', url, type },
      options,
    ) as Promise<OwnedAssetView>;
  }
  reuseAsset(
    sourceJobId: string,
    outputIndex: number,
    options: SubmitOptions,
  ): Promise<OwnedAssetView> {
    return this.call(
      'assets.create',
      { source: 'job_output', sourceJobId, outputIndex },
      options,
    ) as Promise<OwnedAssetView>;
  }
  balance(options?: RequestOptions) {
    return this.call('balance.get', {}, options);
  }
  analytics(query: Omit<JobHistoryQuery, 'limit' | 'cursor'> = {}, options?: RequestOptions) {
    return this.call('analytics.get', query, options);
  }
  async metrics(options?: RequestOptions) {
    return (await this.call('metrics.list', {}, options)).data;
  }
  async pricing(query: PricingQuery = {}, options?: RequestOptions) {
    return (await this.call('pricing.list', query, options)).data;
  }
  estimatePricing(input: GenerateInput, options?: RequestOptions) {
    return this.call('pricing.estimate', input, options);
  }
  estimatePricingBatch(requests: GenerateInput[], options?: RequestOptions) {
    return this.call('pricing.estimateBatch', { requests }, options);
  }
  call<K extends RegisteredOperation, I extends OperationInputs[K] = OperationInputs[K]>(
    operationId: K,
    input: I,
    ...options: K extends
      'media.generate' | MediaSubmitOperation | 'comparisons.create' | 'worldSessions.create'
      ? [SubmitOptions]
      : K extends 'assets.create'
        ? I extends { source: 'url' | 'job_output' }
          ? [SubmitOptions]
          : [(RequestOptions & { idempotencyKey?: string })?]
        : [RequestOptions?]
  ): Promise<OperationOutputs[K]> {
    return this.callWithMeta(operationId, input, ...options).then((result) => result.data);
  }
  callWithMeta<K extends RegisteredOperation, I extends OperationInputs[K] = OperationInputs[K]>(
    operationId: K,
    input: I,
    ...options: K extends
      'media.generate' | MediaSubmitOperation | 'comparisons.create' | 'worldSessions.create'
      ? [SubmitOptions]
      : K extends 'assets.create'
        ? I extends { source: 'url' | 'job_output' }
          ? [SubmitOptions]
          : [(RequestOptions & { idempotencyKey?: string })?]
        : [RequestOptions?]
  ): Promise<CallResultWithMeta<OperationOutputs[K]>> {
    const requestOptions: RequestOptions & {
      idempotencyKey?: string;
      preferWaitSeconds?: number;
    } = options[0] ?? {};
    const paidAdmission = [
      'media.generate',
      'media.inspect',
      'media.prepareClip',
      'media.render',
      'media.diff',
      'media.checkScript',
      'comparisons.create',
      'worldSessions.create',
    ].includes(operationId);
    const requiresIdempotencyKey =
      paidAdmission ||
      (operationId === 'assets.create' &&
        typeof input === 'object' &&
        input !== null &&
        'source' in input &&
        (input.source === 'url' || input.source === 'job_output'));
    if (
      requiresIdempotencyKey &&
      (!requestOptions.idempotencyKey || requestOptions.idempotencyKey.length > 200)
    )
      throw new TypeError('A stable idempotencyKey of 1–200 characters is required.');
    const { method, path, payload } = operationRequest(operationId, input);
    return this.requestWithMeta<OperationOutputs[K]>(path, method, payload, {
      ...requestOptions,
      preferWaitSeconds: [
        'media.generate',
        'media.inspect',
        'media.prepareClip',
        'media.render',
        'media.diff',
        'media.checkScript',
      ].includes(operationId)
        ? requestOptions.preferWaitSeconds
        : undefined,
      paidAdmission,
      nativeJob: operationId === 'media.generate',
      operation: operationId,
    });
  }
  async wait(id: string, options: WaitOptions = {}): Promise<Job> {
    const deadline = AbortSignal.timeout(
      positiveDuration(options.timeoutMs ?? 900_000, 'timeoutMs'),
    );
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    const interval = positiveDuration(options.pollIntervalMs ?? 2_000, 'pollIntervalMs');
    let lastJob: Job | undefined;
    try {
      options.signal?.throwIfAborted();
      for (;;) {
        lastJob = await this.job(id, { signal });
        if (stopWaiting.has(lastJob.status)) return lastJob;
        await delay(interval, signal);
      }
    } catch (error) {
      if (deadline.aborted && !options.signal?.aborted) throw new JobWaitTimeoutError(id, lastJob);
      throw new JobWaitError(id, lastJob, Boolean(options.signal?.aborted), error);
    }
  }
}
