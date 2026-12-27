import type { MeasuredInput } from './input-media-rules.js';
import type {
  Deployment,
  GenerateInput,
  Operation,
  OutputAsset,
  Route,
} from '@media-router/contracts';
import { isIP } from 'node:net';
import {
  createPublicPinnedFetch,
  PublicTargetRejectedError,
  type PublicResolver,
} from './public-network.js';
import type { AssetRef, GenerationArguments, ReferenceType } from '@media-router/contracts';
import {
  assetUrl,
  assertHandledArguments,
  collectGenerationAssets,
} from '@media-router/contracts/generation';
import { providerFailureError, providerProgress, type JobError } from './execution-telemetry.js';
import {
  classifyHttpRejection,
  classifyProviderErrorBody,
  credentialsRejected,
  hasExplicitZeroUsage,
  hasNonZeroUsage,
  preflightRejected,
  readBoundedErrorBody,
} from './failure-classification.js';
import { pollProviderJson } from './provider-http.js';

export interface AdapterCostScope {
  attemptId: string;
  providerId: string;
  deploymentId: string;
  upstreamReference: string;
  workspaceId: string;
  jobId: string;
  routeId: string;
  credentialIdentity: string;
}

export interface AdapterCostEvidence {
  workspaceId: string;
  jobId: string;
  routeId: string;
  credentialIdentity: string | null;
  evidence: {
    readonly basis: string;
    readonly [key: string]: unknown;
  };
}

export interface AdapterContext {
  jobId: string;
  /** Trusted immutable attempt context supplied by the engine, never generation JSON. */
  attempt?: number;
  /** Durable ISO-8601 timestamp when the current attempt started, for time-anchored billing lookups. */
  attemptStartedAt?: string;
  providerConnectionId?: string | null;
  costEvidenceScope?: AdapterCostScope;
  /** Distinguishes worker status/billing polls from read-only output URL refreshes. */
  pollPurpose?: 'worker' | 'refresh';
  /** Stable caller identity for providers that require a privacy-preserving end-user ID. */
  workspaceId?: string;
  /** Engine-verified continuation ID from the same workspace and pinned regional route. */
  previousUpstreamId?: string;
  /** Engine-verified flag indicating whether the owned source draft (`input.draftJobId`) included video inputs (sourceVideo or video references/elements). */
  draftHasVideoInput?: boolean;
  /**
   * Type, size and length of the stored input files, by input path such as `references[0].asset`.
   * Only at submission: `preflight` runs before the files are measured.
   */
  measuredInputs?: readonly MeasuredInput[];
  /**
   * Durably records private temporary provider asset IDs against the current attempt
   * BEFORE a billable upstream submission request is sent, so cleanup still succeeds
   * after SubmissionUnknown -> operator reconciliation -> terminal completion.
   */
  recordProviderAssetIds?(assetIds: readonly string[]): Promise<void>;
  /**
   * Renews the active `submitting` lease and verifies this worker still owns the
   * attempt before continuing slow pre-submission work or sending the billable
   * upstream request. Throws `SubmissionLeaseLost` if ownership expired or was
   * transitioned by another worker/operator.
   */
  renewSubmissionLease?(options?: { timeoutMs?: number }): Promise<void>;
  /** Engine-configured lease duration in milliseconds for active submission heartbeats. */
  submissionLeaseMs?: number;
  input: GenerateInput;
  route: Route;
  deployment: Deployment;
}

export interface ProviderResult {
  /** Qualified typed observations only; engine normalizes before persistence/projection. */
  progress?: import('./execution-telemetry.js').JobProgress | null;
  structuredError?: import('./execution-telemetry.js').JobError | null;
  timings?: import('./execution-telemetry.js').JobTimings | null;
  /** Explicit provider instruction to recheck terminal billing; never implies permission to resubmit. */
  retryAfterMs?: number;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';
  outputs?: OutputAsset[];
  error?: string;
  failureCategory?: 'technical' | 'policy' | 'invalid' | 'unknown';
  /** Customer-facing charge translated with the job's pre-discount public tariff, never a discounted supplier rate. */
  billedCostMicros?: number | null;
  /** Optional actual supplier USD cost reported by the provider (private to operator accounting, never disclosed to customers). */
  supplierCostMicros?: number | null;
  /** Private typed observation from a trusted adapter. The engine checks the attempt binding. */
  costEvidence?: AdapterCostEvidence;
  /**
   * True ONLY when the adapter explicitly proves $0 upstream charge for a terminal failed attempt
   * (e.g. documented unbilled failed task with zero usage and no outputs, or pre-compute rejection).
   */
  verifiedZeroBill?: boolean;
  /** Private provider-issued draft continuation token (e.g. fal Seedance 2.5 draft_id); never projected to public Job DTOs. */
  providerDraftId?: string | null;
}

export interface ProviderCancelResult {
  status: 'confirmed_cancelled' | 'requested' | 'already_terminal' | 'unsupported';
  /** True ONLY when provider explicitly guarantees zero charge (e.g. cancelled before execution started). */
  nonBillableConfirmed: boolean;
}

export interface ProviderAdapter {
  id: string;
  supportedOperations?: Operation[];
  /** Canonical argument names this qualified adapter actually honors, including checked fixed values. */
  inputFields?(context: Omit<AdapterContext, 'jobId'>): readonly (keyof GenerationArguments)[];
  isConfigured(route: Route, deployment: Deployment): boolean;
  /** True when this configured adapter polls an authoritative provider billing API after completion. */
  supportsDeferredBillingPoll?(route: Route, deployment: Deployment): boolean;
  /** Pure adapter-specific checks shared by quote eligibility and submission; never calls a provider. */
  preflight?(context: Omit<AdapterContext, 'jobId'>): string | null;
  submit(context: AdapterContext): Promise<ProviderSubmission>;
  poll(context: AdapterContext & { upstreamId: string }): Promise<ProviderResult>;
  /** Request upstream provider cancellation for a running attempt using frozen attempt credentials. */
  cancel?(context: AdapterContext & { upstreamId: string }): Promise<ProviderCancelResult>;
  /**
   * Whether upstream cancellation of a running attempt is supported and safely settleable
   * for the requested billing mode. Defaults to `typeof adapter.cancel === 'function'` when omitted.
   */
  supportsRunningCancel?(
    route: Route,
    deployment: Deployment,
    billing?: 'managed' | 'byok',
  ): boolean;
  /**
   * Best-effort cleanup of private temporary provider media assets after a terminal task outcome.
   * Returns any asset IDs that failed deletion and should be retained for bounded retry
   * (returning `void` or `[]` indicates all assets were deleted or already absent).
   */
  cleanupAssets?(
    context: AdapterContext & { upstreamId: string; assetIds: readonly string[] },
  ): Promise<readonly string[] | void>;
  /** Billing-only follow-up for durably terminal jobs whose provider results may expire before billing indexes. */
  pollBilling?(
    context: AdapterContext & {
      upstreamId: string;
      terminalStatus?: 'succeeded' | 'failed' | 'cancelled';
    },
  ): Promise<{
    billedCostMicros: number | null;
    supplierCostMicros?: number | null;
    retryAfterMs?: number;
    costEvidence?: AdapterCostEvidence;
    verifiedZeroBill?: boolean;
  }>;
}

export function adapterInputIssue(
  context: Omit<AdapterContext, 'jobId'>,
  fields: readonly (keyof GenerationArguments)[],
): string | null {
  const supplied = { ...context.input.input };
  if (!supplied.references?.length) delete supplied.references;
  const issues = assertHandledArguments(supplied, fields);
  if (issues.length) return issues[0]!.message;
  try {
    for (const { asset } of collectGenerationAssets(supplied))
      if (!isPublicHttpsAssetUrl(assetUrl(asset))) throw new Error('Nonpublic or unresolved media');
  } catch {
    return 'Media must be resolved to public HTTPS URLs without embedded credentials before provider submission.';
  }
  return null;
}
export function referenceUrls(input: GenerateInput, type: ReferenceType = 'image'): string[] {
  return (input.input.references ?? [])
    .filter((reference) => reference.type === type)
    .map((reference) => assetUrl(reference.asset));
}
export function referenceTypeIssue(
  input: GenerateInput,
  allowed: readonly ReferenceType[] = ['image'],
): string | null {
  return input.input.references?.some((reference) => !allowed.includes(reference.type))
    ? `This adapter supports ${allowed.join('/')} references only.`
    : null;
}
export function frameUrl(input: GenerateInput, role: 'first' | 'last'): string | undefined {
  const asset = role === 'first' ? input.input.firstFrame : input.input.lastFrame;
  return asset ? assetUrl(asset) : undefined;
}
export function sourceVideoUrl(input: GenerateInput): string | undefined {
  return input.input.sourceVideo ? assetUrl(input.input.sourceVideo) : undefined;
}
export function assetReferenceUrl(asset: AssetRef | undefined): string | undefined {
  return asset ? assetUrl(asset) : undefined;
}
export function numericDuration(input: GenerateInput): number {
  return typeof input.input.duration === 'number' ? input.input.duration : NaN;
}

export type ProviderSubmission =
  | {
      upstreamId: string;
      immediateResult?: never;
      /** Private provider-ingested temporary media asset IDs to clean up after terminal completion. */
      providerAssetIds?: readonly string[];
    }
  | {
      upstreamId?: never;
      immediateResult: ProviderResult & { status: 'succeeded' | 'failed' };
      /** Private provider-ingested temporary media asset IDs to clean up after terminal completion. */
      providerAssetIds?: readonly string[];
    };

export type SubmissionFailureCategory = 'invalid' | 'policy' | 'technical';

export interface SubmissionRejectedOptions {
  remainingProviderAssetIds?: readonly string[];
  failureCategory?: SubmissionFailureCategory;
  field?: string;
  providerCode?: string;
  verifiedZeroBill?: boolean;
}

export class SubmissionRejected extends Error {
  readonly remainingProviderAssetIds?: readonly string[];
  readonly failureCategory?: SubmissionFailureCategory;
  readonly field?: string;
  readonly providerCode?: string;
  readonly verifiedZeroBill?: boolean;

  constructor(message: string, options?: SubmissionRejectedOptions) {
    super(message);
    this.name = 'SubmissionRejected';
    this.remainingProviderAssetIds = options?.remainingProviderAssetIds;
    this.failureCategory = options?.failureCategory;
    this.field = options?.field;
    this.providerCode = options?.providerCode;
    this.verifiedZeroBill = options?.verifiedZeroBill;
  }
}

/**
 * Thrown when a worker loses its active `submitting` lease before sending the
 * billable upstream request. The engine stops without sending or mutating
 * execution state, while durably appending any `remainingProviderAssetIds`
 * whose immediate reclamation failed transiently so deferred cleanup retries them.
 */
export class SubmissionLeaseLost extends Error {
  readonly remainingProviderAssetIds?: readonly string[];

  constructor(
    message = 'Submission lease expired or attempt ownership was lost.',
    options?: { remainingProviderAssetIds?: readonly string[] },
  ) {
    super(message);
    this.name = 'SubmissionLeaseLost';
    this.remainingProviderAssetIds = options?.remainingProviderAssetIds;
  }
}

/** Only user-facing, redacted messages cross this boundary. Provider response bodies are never logged. */
export class SubmissionUnknown extends Error {
  constructor(
    message = 'The provider submission outcome is unknown. The request will not be submitted again automatically.',
  ) {
    super(message);
    this.name = 'SubmissionUnknown';
  }
}

function regionalPrefix(region: string): string {
  return `ALIBABA_${region.toUpperCase().replaceAll('-', '_')}`;
}

export function normalizeAlibabaEndpoint(value: string | undefined): string | null {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 2048 ||
    /[\u0000-\u001f\u007f\s]/.test(value) ||
    /%(?:2e|2f|5c)/i.test(value)
  )
    return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const labels = host.split('.');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.port && url.port !== '443') ||
    !host ||
    isIP(host) ||
    labels.length < 2 ||
    !/^[a-z]/.test(labels.at(-1)!) ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    host === 'localhost' ||
    /\.(?:localhost|local|internal)$/.test(host)
  )
    return null;
  const rawPath = value.slice(value.indexOf('://') + 3).replace(/^[^/]*/, '');
  if (
    rawPath.includes('//') ||
    /(?:^|\/)\.\.?(?:\/|$)/.test(rawPath) ||
    url.pathname.includes('//')
  )
    return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function alibabaCredentials(
  deployment: Deployment,
  env: NodeJS.ProcessEnv = process.env,
): { apiKey: string; endpoint: string } | null {
  const prefix = regionalPrefix(deployment.endpointRegion);
  const apiKey =
    (deployment.credentialEnv ? env[deployment.credentialEnv] : undefined) ||
    env[`${prefix}_API_KEY`];
  const endpoint = normalizeAlibabaEndpoint(
    (deployment.endpointEnv ? env[deployment.endpointEnv] : undefined) || env[`${prefix}_ENDPOINT`],
  );
  if (apiKey && endpoint) return { apiKey, endpoint };
  if (env.ALIBABA_REGION !== deployment.endpointRegion) return null;
  const sharedKey = env.DASHSCOPE_API_KEY;
  const sharedEndpoint = normalizeAlibabaEndpoint(env.ALIBABA_ENDPOINT);
  return sharedKey && sharedEndpoint ? { apiKey: sharedKey, endpoint: sharedEndpoint } : null;
}

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' ? (value as JsonObject) : {};
}

export function isPublicHttpsAssetUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      host.includes('.') &&
      !isIP(host) &&
      host !== 'localhost' &&
      !host.endsWith('.localhost') &&
      !host.endsWith('.local')
    );
  } catch {
    return false;
  }
}

const ALIBABA_BILLABLE_USAGE_FIELDS = [
  'duration',
  'output_video_duration',
  'input_video_duration',
  'video_duration',
  'video_count',
  'image_count',
  'output_image_count',
  'characters',
  'total_tokens',
  'input_tokens',
  'output_tokens',
] as const;

function hasAlibabaOutputMedia(output: JsonObject): boolean {
  if (
    output.video_url !== undefined &&
    output.video_url !== null &&
    (typeof output.video_url !== 'string' || output.video_url.trim().length > 0)
  )
    return true;
  if (
    output.audio_url !== undefined &&
    output.audio_url !== null &&
    (typeof output.audio_url !== 'string' || output.audio_url.trim().length > 0)
  )
    return true;
  if (output.audio !== undefined && output.audio !== null) {
    if (typeof output.audio !== 'object' || Array.isArray(output.audio)) return true;
    const audio = output.audio as JsonObject;
    if (
      audio.url !== undefined &&
      audio.url !== null &&
      (typeof audio.url !== 'string' || audio.url.trim().length > 0)
    )
      return true;
  }
  if (output.choices !== undefined && output.choices !== null) {
    if (!Array.isArray(output.choices)) return true;
    for (const rawChoice of output.choices) {
      if (rawChoice === undefined || rawChoice === null) continue;
      if (typeof rawChoice !== 'object' || Array.isArray(rawChoice)) return true;
      const rawMessage = (rawChoice as JsonObject).message;
      if (rawMessage === undefined || rawMessage === null) continue;
      if (typeof rawMessage !== 'object' || Array.isArray(rawMessage)) return true;
      const rawContent = (rawMessage as JsonObject).content;
      if (rawContent === undefined || rawContent === null) continue;
      if (!Array.isArray(rawContent)) return true;
      for (const item of rawContent) {
        if (item === undefined || item === null) continue;
        if (typeof item !== 'object' || Array.isArray(item)) return true;
        const img = (item as JsonObject).image;
        if (img !== undefined && img !== null && (typeof img !== 'string' || img.trim().length > 0))
          return true;
      }
    }
  }
  return false;
}

/**
 * Classify documented Alibaba DashScope async/sync task failures without echoing raw provider text.
 * Alibaba Cloud Model Studio does not charge failed synthesis tasks that produce no output;
 * unrecognized codes or responses with any media URL or non-zero usage fail closed (`null`) for
 * operator reconciliation.
 */
export function classifyAlibabaTaskFailure(
  output: JsonObject,
  body: JsonObject,
): {
  status: 'failed';
  failureCategory: 'policy' | 'invalid' | 'technical' | 'unknown';
  structuredError: JobError;
  error: string;
  billedCostMicros: 0 | null;
  verifiedZeroBill?: true;
} {
  const rawCode =
    typeof output.code === 'string' && output.code.trim()
      ? output.code.trim()
      : typeof body.code === 'string' && body.code.trim()
        ? body.code.trim()
        : '';
  const rawMessage =
    typeof output.message === 'string' && output.message.trim()
      ? output.message
      : typeof body.message === 'string' && body.message.trim()
        ? body.message
        : undefined;

  const detail = classifyProviderErrorBody({
    ...body,
    output,
    ...(rawCode ? { code: rawCode } : {}),
    ...(rawMessage ? { message: rawMessage } : {}),
  });

  let failureCategory: 'policy' | 'invalid' | 'technical' | 'unknown' = 'unknown';
  if (
    rawCode === 'DataInspectionFailed' ||
    rawCode.startsWith('DataInspectionFailed.') ||
    rawCode.endsWith('.DataInspectionFailed') ||
    rawCode === 'InvalidParameter.DataInspection' ||
    rawCode === 'ContentInspectionFailed' ||
    rawCode === 'ContentPolicyViolation'
  ) {
    failureCategory = 'policy';
  } else if (
    rawCode === 'InvalidParameter' ||
    rawCode.startsWith('InvalidParameter.') ||
    rawCode === 'InvalidInput' ||
    rawCode.startsWith('InvalidInput.') ||
    rawCode === 'InvalidURL' ||
    rawCode === 'DownloadFailed' ||
    rawCode === 'InvalidFile' ||
    rawCode.startsWith('InvalidFile.') ||
    rawCode === 'UnsupportedMediaType' ||
    rawCode === 'BadRequest'
  ) {
    failureCategory = 'invalid';
  } else if (
    rawCode === 'InternalError' ||
    rawCode.startsWith('InternalError.') ||
    rawCode === 'SystemError' ||
    rawCode === 'ServiceUnavailable' ||
    rawCode === 'Timeout' ||
    rawCode === 'TaskTimeout' ||
    rawCode === 'Throttling' ||
    rawCode.startsWith('Throttling.') ||
    rawCode === 'ModelUnavailable' ||
    rawCode === 'UnknownCapability' ||
    rawCode.startsWith('UnknownCapability.') ||
    rawCode === 'Arrearage'
  ) {
    failureCategory = 'technical';
  } else if (detail.failureCategory !== 'unknown') {
    failureCategory = detail.failureCategory;
  }

  const hasOutputUrl = hasAlibabaOutputMedia(output);
  const hasBillableOrUnknownUsage = hasNonZeroUsage(body.usage, ALIBABA_BILLABLE_USAGE_FIELDS);

  if (failureCategory !== 'unknown') {
    const providerCode =
      detail.failureCategory === failureCategory
        ? detail.providerCode
        : failureCategory === 'policy'
          ? 'content_policy_violation'
          : failureCategory === 'invalid'
            ? 'invalid_request'
            : 'internal_error';
    const field = detail.failureCategory === failureCategory ? detail.field : undefined;
    const structuredError = providerFailureError(failureCategory, providerCode, field);
    const confirmedZeroBill = !hasOutputUrl && !hasBillableOrUnknownUsage;
    return {
      status: 'failed',
      failureCategory,
      structuredError,
      error: structuredError.message,
      billedCostMicros: confirmedZeroBill ? 0 : null,
      ...(confirmedZeroBill ? { verifiedZeroBill: true as const } : {}),
    };
  }

  const unknownError = providerFailureError('unknown');
  return {
    status: 'failed',
    failureCategory: 'unknown',
    structuredError: unknownError,
    error: 'Provider generation failed; billing requires reconciliation.',
    billedCostMicros: null,
  };
}

/**
 * Classify Alibaba DashScope async task cancellations. Only settle $0 automatically when
 * no output media was returned AND DashScope explicitly reported zero billable usage;
 * absent or non-zero usage stays fail-closed (`null`) for operator reconciliation.
 */
export function classifyAlibabaTaskCancellation(
  output: JsonObject,
  body: JsonObject,
  unsettledError = 'Provider cancelled the task; billing requires reconciliation.',
): {
  status: 'cancelled';
  structuredError?: JobError;
  error: string;
  billedCostMicros: 0 | null;
  supplierCostMicros?: 0;
  verifiedZeroBill?: true;
} {
  const hasOutputUrl = hasAlibabaOutputMedia(output);
  const confirmedZeroBill =
    !hasOutputUrl &&
    !hasNonZeroUsage(body.usage, ALIBABA_BILLABLE_USAGE_FIELDS) &&
    hasExplicitZeroUsage(body.usage, ALIBABA_BILLABLE_USAGE_FIELDS);
  if (confirmedZeroBill) {
    const structuredError = providerFailureError('technical', 'cancelled');
    return {
      status: 'cancelled',
      structuredError,
      error: structuredError.message,
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    };
  }
  return {
    status: 'cancelled',
    error: unsettledError,
    billedCostMicros: null,
  };
}

const ALIBABA_AMBIGUOUS_SUBMIT_CODES = new Set([
  'internal_error',
  'timeout',
  'provider_overloaded',
]);

/**
 * Extracts `output.task_id` from a DashScope HTTP 200 submission body, converting documented
 * pre-acceptance business error bodies (without `task_id`) into `SubmissionRejected` while
 * keeping server/timeout/unrecognized responses fail-closed as `SubmissionUnknown`.
 */
export function assertAlibabaTaskId(body: JsonObject): string {
  const taskId = object(body.output).task_id;
  if (typeof taskId === 'string' && taskId) return taskId;
  if (typeof body.code === 'string' && body.code.trim().length > 0) {
    const rawCode = body.code.trim();
    const codeOnly = classifyProviderErrorBody({ code: rawCode });
    if (codeOnly.providerCode && ALIBABA_AMBIGUOUS_SUBMIT_CODES.has(codeOnly.providerCode)) {
      throw new SubmissionUnknown();
    }
    const classified = classifyProviderErrorBody(body);
    if (
      classified.failureCategory !== 'unknown' &&
      !(classified.providerCode && ALIBABA_AMBIGUOUS_SUBMIT_CODES.has(classified.providerCode))
    ) {
      throw new SubmissionRejected(classified.error, {
        failureCategory: classified.failureCategory,
        ...(classified.providerCode ? { providerCode: classified.providerCode } : {}),
        ...(classified.field ? { field: classified.field } : {}),
        verifiedZeroBill: true,
      });
    }
  }
  throw new SubmissionUnknown();
}

export function createAlibabaAdapter(
  options: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; resolve?: PublicResolver } = {},
): ProviderAdapter {
  const env = options.env ?? process.env;
  const request = options.fetch ?? createPublicPinnedFetch({ resolve: options.resolve });
  const supportedOperations: Operation[] = [
    'text-to-video',
    'image-to-video',
    'reference-to-video',
  ];
  const fields: (keyof GenerationArguments)[] = [
    'prompt',
    'resolution',
    'duration',
    'aspectRatio',
    'firstFrame',
    'lastFrame',
    'references',
    'audio',
    'seed',
    'promptExpansion',
    'thinking',
    'promptExtend',
    'watermark',
    'count',
  ];
  function preflight(context: Omit<AdapterContext, 'jobId'>): string | null {
    if (
      !/^(cn-beijing|ap-southeast-1|ap-northeast-1|eu-central-1|us-east-1|cn-hongkong)$/.test(
        context.deployment.endpointRegion,
      )
    ) {
      return 'Unsupported Alibaba regional deployment.';
    }
    if (!['wan3.0-video', 'wan3.0-video-prime'].includes(context.route.upstreamModelId))
      return 'Unsupported Alibaba model.';
    if (!supportedOperations.includes(context.input.operation))
      return 'This Wan adapter executes text, frame and omni reference video generation.';
    const args = context.input.input;
    const issue = adapterInputIssue(context, fields);
    if (issue) return issue;
    if (args.promptExpansion !== undefined && typeof args.promptExpansion !== 'boolean')
      return 'Wan promptExpansion must be boolean.';
    if ((args.prompt ?? '').length > 20000)
      return 'Wan prompt exceeds 20,000 characters; it will not be truncated.';
    if (!['480p', '720p', '1080p'].includes(args.resolution?.toLowerCase() ?? ''))
      return 'Unsupported Wan output resolution.';
    if (
      args.duration !== 'auto' &&
      (!Number.isInteger(numericDuration(context.input)) ||
        numericDuration(context.input) < 2 ||
        numericDuration(context.input) > 30)
    )
      return 'Wan duration must be 2–30 seconds or auto.';
    if (
      args.seed !== undefined &&
      (!Number.isInteger(args.seed) || args.seed < -1 || args.seed > 2147483647)
    )
      return 'Wan seed must be -1 through 2147483647.';
    if (args.count !== undefined && args.count !== 1)
      return 'This Wan adapter produces one video per job.';
    if (
      context.input.operation === 'text-to-video' &&
      (args.firstFrame || args.lastFrame || args.references?.length)
    )
      return 'Text-to-video does not accept media.';
    if (
      context.input.operation === 'image-to-video' &&
      (!args.firstFrame || args.references?.length)
    )
      return 'Wan frame generation requires firstFrame and cannot mix omni references.';
    if (
      context.input.operation === 'reference-to-video' &&
      (args.firstFrame || args.lastFrame || !args.references?.length)
    )
      return 'Wan omni generation requires references without first/last frames.';
    if (args.references?.some((ref) => ref.type === 'document'))
      return 'This Wan adapter does not execute document mode.';
    for (const [type, max] of [
      ['image', 10],
      ['video', 5],
      ['audio', 5],
    ] as const)
      if ((args.references ?? []).filter((ref) => ref.type === type).length > max)
        return `Wan supports at most ${max} ${type} references.`;
    if (
      args.aspectRatio &&
      args.aspectRatio !== 'source' &&
      !['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'auto'].includes(args.aspectRatio)
    )
      return 'Unsupported Wan aspect ratio.';
    if (args.aspectRatio === 'source' && !args.firstFrame)
      return 'Source ratio requires a first frame.';
    return null;
  }
  function credentials(context: AdapterContext) {
    const value = alibabaCredentials(context.deployment, env);
    if (!value)
      throw credentialsRejected(
        `Configure credentials and workspace endpoint for Alibaba ${context.deployment.endpointRegion}.`,
      );
    // The workspace endpoint comes from explicit server/connection configuration, never a generation request.
    return {
      ...value,
      base: value.endpoint,
    };
  }
  return {
    id: 'alibaba',
    supportedOperations,
    inputFields: () => fields,
    preflight,
    isConfigured: (route, deployment) =>
      route.adapter === 'alibaba' && alibabaCredentials(deployment, env) !== null,
    async submit(context) {
      const issue = preflight(context);
      if (issue) throw preflightRejected(issue);
      const auth = credentials(context);
      const args = context.input.input;
      const media = [
        ...(args.firstFrame ? [{ type: 'first_frame', url: assetUrl(args.firstFrame) }] : []),
        ...(args.lastFrame ? [{ type: 'last_frame', url: assetUrl(args.lastFrame) }] : []),
        ...(args.references ?? []).map((reference) => ({
          type: `reference_${reference.type}`,
          url: assetUrl(reference.asset),
        })),
      ];
      const promptExtend = args.promptExpansion ?? args.promptExtend;
      let response: Response;
      try {
        response = await request(`${auth.base}/services/aigc/video-generation/video-synthesis`, {
          method: 'POST',
          redirect: 'error',
          headers: {
            Authorization: `Bearer ${auth.apiKey}`,
            'Content-Type': 'application/json',
            'X-DashScope-Async': 'enable',
          },
          body: JSON.stringify({
            model: context.route.upstreamModelId,
            input: {
              ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
              ...(media.length ? { media } : {}),
            },
            parameters: {
              resolution: args.resolution?.toUpperCase(),
              duration: args.duration === 'auto' ? -1 : args.duration,
              ratio:
                args.aspectRatio === 'source'
                  ? 'adaptive'
                  : args.aspectRatio === 'auto'
                    ? 'adaptive'
                    : args.aspectRatio,
              audio: args.audio ?? true,
              ...(args.seed === undefined ? {} : { seed: args.seed }),
              ...(promptExtend === undefined ? {} : { prompt_extend: promptExtend }),
              ...(args.thinking === undefined ? {} : { enable_thinking: args.thinking }),
              watermark: args.watermark ?? false,
            },
          }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        if (error instanceof PublicTargetRejectedError)
          throw new SubmissionRejected(error.message, {
            failureCategory: 'invalid',
            verifiedZeroBill: true,
          });
        throw new SubmissionUnknown();
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        const errorBody = await readBoundedErrorBody(response);
        throw classifyHttpRejection('Alibaba', response.status, errorBody);
      }
      if (!response.ok)
        throw new SubmissionUnknown(
          `Alibaba submission returned HTTP ${response.status}; acceptance could not be confirmed.`,
        );
      let body: JsonObject;
      try {
        body = object(await response.json());
      } catch {
        throw new SubmissionUnknown();
      }
      return { upstreamId: assertAlibabaTaskId(body) };
    },
    async poll(context) {
      const auth = credentials(context);
      const body = await pollProviderJson(
        request,
        'Alibaba',
        `${auth.base}/tasks/${encodeURIComponent(context.upstreamId)}`,
        { Authorization: `Bearer ${auth.apiKey}` },
      );
      const output = object(body.output);
      const state = output.task_status;
      if (state === 'PENDING' || state === 'RUNNING')
        return {
          status: 'running',
          progress: providerProgress({
            providerPhase: state === 'PENDING' ? 'queued' : 'processing',
          }),
        };
      if (state === 'UNKNOWN')
        return {
          status: 'unknown',
          error: 'The provider cannot resolve this task. Keep its ID for reconciliation.',
        };
      if (state === 'FAILED') return classifyAlibabaTaskFailure(output, body);
      // A provider cancellation response does not itself establish refundability.
      if (state === 'CANCELED')
        return {
          status: 'cancelled',
          error: 'Provider cancelled the task; billing requires reconciliation.',
        };
      if (state !== 'SUCCEEDED') {
        throw new Error('Provider returned an unrecognized task status.');
      }
      if (typeof output.video_url !== 'string' || !isPublicHttpsAssetUrl(output.video_url)) {
        const structuredError = providerFailureError('technical', 'internal_error');
        return {
          status: 'failed',
          failureCategory: 'technical',
          structuredError,
          error: structuredError.message,
          billedCostMicros: null,
        };
      }
      const usage = object(body.usage);
      const duration = usage.duration;
      const rate =
        context.route.rates.find(
          (rate) =>
            rate.resolution.toLowerCase() ===
              (context.input.input.resolution ?? '').toLowerCase() &&
            rate.unit === 'output-second' &&
            (!rate.operation || rate.operation === context.input.operation),
        ) ??
        context.route.rates.find(
          (rate) =>
            rate.resolution.toLowerCase() ===
              (context.input.input.resolution ?? '').toLowerCase() &&
            rate.unit === 'output-second' &&
            rate.operation === 'text-to-video',
        );
      const billedCostMicros =
        !(context.input.input.references ?? []).some((reference) => reference.type === 'video') &&
        typeof duration === 'number' &&
        Number.isFinite(duration) &&
        duration >= 0 &&
        rate
          ? Math.ceil(duration * rate.usdMicros)
          : null;
      return {
        status: 'succeeded',
        billedCostMicros,
        // The provider documents temporary URLs but does not return their precise expiry timestamp here.
        outputs: [
          {
            url: output.video_url,
            mediaType: 'video/mp4',
            fidelity: 'unverified',
          },
        ],
      };
    },
  };
}
