import {
  AttemptCredentialStore,
  connectionEnvironment,
  type AttemptCredentialScope,
} from './attempt-credentials.js';
import {
  DeliveryStore,
  deliveryDatabase,
  deliveryStorage,
  type DeliveryScope,
  type DeliverySource,
  type DeliveryOptions,
} from './delivery.js';
import {
  generationFeeSettlementView,
  projectCustomerJob,
  projectCustomerLedgerEntry,
  sanitizeCustomerSettlementDetails,
  type OutputSigner,
} from './delivery-projection.js';
export { generationFeeSettlementView, projectCustomerLedgerEntry } from './delivery-projection.js';
import {
  createMediaCapabilitySigner,
  resolveMediaCapabilityOrigin,
  resolveMediaCapabilitySecret,
  resolveMediaCapabilityTtlSeconds,
  validateMediaCapabilitySecret,
  validateMediaCapabilityTtlSeconds,
} from './media-capability.js';
import { readPublicAsset } from './output.js';
import { exchangeFalCdnReadToken, falDeliveryApiKey, isFalRestrictedAssetUrl } from './fal-cdn.js';
export { falDeliveryApiKey } from './fal-cdn.js';
import type { CaptureProviderOutputs } from './adapter-output.js';
import type { downloadInput } from './input-download.js';
import type { SocialVideoResolver } from './social-video-resolver.js';
export {
  SOCIAL_VIDEO_PLATFORMS,
  SocialVideoResolutionError,
  detectSocialVideoPlatform,
  isSocialVideoUrl,
  type ResolvedSocialVideo,
  type SocialVideoPlatform,
  type SocialVideoResolveRequest,
  type SocialVideoResolver,
} from './social-video-resolver.js';
import { JobStatusStore } from './job-status.js';
import {
  configurePoolInTransaction,
  enqueueDispatchInTransaction,
  beginDispatchInTransaction,
  expireQueuedDispatchInTransaction,
  cancelQueuedDispatchInTransaction,
  markDispatchUnknownInTransaction,
  releaseDispatchInTransaction,
  claimAcceptedWorkInTransaction,
  workspacePoolId,
  providerPoolId,
  type DispatchIdentity,
} from './dispatch-capacity.js';
import {
  jobError,
  projectJobError,
  providerFailureError,
  normalizeJobError,
  normalizeJobProgress,
  normalizeJobTimings,
  gatewayJobTimings,
  type JobError,
  type JobErrorCode,
} from './execution-telemetry.js';
import { AssetError, OwnedAssetService, type InputManifestEntry } from './owned-assets.js';
import {
  executionScopeAllows,
  executionScopeNotice,
  executionScopeReason,
  validateExecutionScope,
  type ExecutionScope,
} from './execution-scope.js';
import { ActivityStore, buildJobPageQuery, type ActivityFilters } from './activity.js';
import { NotificationStore, type NotificationEmailPort } from './notifications.js';
import { OwnedOutputAccess } from './owned-output-access.js';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';
import {
  boundedVideoInputSeconds,
  buildPricingEstimate,
  buildPricingEstimateBatch,
  inBatchRequest,
  minimumBlockedHold,
  catalog as defaultCatalog,
  planGeneration as defaultPlanGeneration,
  startedScheduledPrices,
  closedRouteNotice,
  type InputMediaHints,
} from '@media-router/catalog';
import {
  MAX_PRICING_ESTIMATE_BATCH,
  WORKER_DRAIN_DEFAULT_TTL_SECONDS,
  WORKER_DRAIN_MAX_TTL_SECONDS,
  defaultGenerationWebhookEvents,
  inferModalityFromOperation,
  resolveCatalogRoute,
  typicalDurationForOperation,
  type CancellationState,
  type CancellationUnconfirmedDetails,
  type Catalog,
  type ComparisonChild,
  type ComparisonJob,
  type ComparisonPlan,
  type ComparisonRun,
  type ComparisonSummary,
  type Deployment,
  type GenerateInput,
  type GenerationFeeSettlement,
  type GenerationFeeTerms,
  type GenerationPlan,
  type GenerationWebhookEvent,
  type Job,
  type JobAlternativeRoute,
  type JobOutputsPurgeResult,
  type JobStatus,
  type PricingEstimateBatchResponse,
  type PricingEstimateResponse,
  type Route,
  type WorkerDrainInput,
  type WorkerDrainState,
  type RouteMetrics,
  type RoutingPolicy,
  type WorkspaceEstimateEligibility,
  type WorldSessionEndResponse,
  type WorldSessionHeartbeatResponse,
  type WorldSessionListPage,
  type WorldSessionListQuery,
  type WorldSessionSignalRequest,
  type WorldSessionSignalResponse,
  type WorldSessionView,
} from '@media-router/contracts';
import {
  createAlibabaAdapter,
  isPublicHttpsAssetUrl,
  SubmissionLeaseLost,
  SubmissionRejected,
  SubmissionUnknown,
  type AdapterContext,
  type AdapterCostEvidence,
  type AdapterCostScope,
  type ProviderAdapter,
  type ProviderCancelResult,
  type ProviderResult,
} from './adapters.js';
import { createDefaultAdapters } from './providers.js';
import {
  detailedInputMediaIssue,
  type DetailedMediaRuleIssue,
  type MeasuredInput,
} from './input-media-rules.js';
import { generationReuseIssue } from './reverse-video.js';
import {
  GenerationValidationError,
  isWorldSessionOperation,
  mapGenerationAssets,
  parseGenerationRequest,
  routeInputRuleIssues,
  reverseVideoPolicy,
} from '@media-router/contracts/generation';
import { AccountStore, type Principal } from './accounts.js';
import {
  attributionForPrincipal,
  parseGenerationMetadata,
  revalidateGovernanceAuthority,
} from './governance-authority.js';
import {
  constrainGovernedInput,
  constrainRoutingPolicy,
  materializeRoutingPolicy,
  assertGovernedRoutes,
} from './routing-governance.js';
import { KeyBudgetStore } from './key-budgets.js';
import { AssetStore } from './storage.js';
import { EventStore } from './events.js';
import { resolvePublicTarget, type PublicResolver, type WebhookSender } from './public-network.js';
import { loadWebhookKeyRingFromEnv, type WebhookKeyRing } from './webhook-jwks.js';
import { McpOAuthStore } from './mcp-oauth.js';
import {
  createDefaultWorldSessionAdapters,
  type WorldSessionAdapter,
} from './world-session-adapters.js';
import {
  WorldSessionController,
  type CreateWorldSessionArgs,
  type ManagedRelayOutcome,
} from './world-sessions.js';

import { ProviderPollHttpError } from './provider-http.js';
export {
  ProviderPollHttpError,
  withSubmissionLeaseHeartbeat,
  type SubmissionLeaseHeartbeatOptions,
  type SubmissionLeaseRenewer,
} from './provider-http.js';
export * from './adapters.js';
export * from './dispatch-capacity.js';
export * from './execution-telemetry.js';
export * from './execution-scope.js';
export * from './job-status.js';
export * from './byteplus.js';
export * from './byteplus-assets.js';
import {
  isListedPriceFallbackRoute,
  isOpaqueBillingRoute,
  listedPriceFallbackQuote,
  opaquePublishedTariffQuote,
} from './opaque-tariff.js';
export * from './opaque-tariff.js';
export * from './providers.js';
export * from './accounts.js';
export * from './governance-authority.js';
export * from './routing-governance.js';
export * from './key-budgets.js';
export * from './account-governance.js';
export * from './mcp-oauth.js';
export * from './mcp-assistant.js';
export * from './storage.js';
export * from './events.js';
export * from './activity.js';
export * from './notifications.js';
export * from './owned-output-access.js';
export * from './owned-assets.js';
export * from './media-runner.js';
export * from './script-check.js';
export * from './media-tasks.js';
import { createHttpMediaRunnerFromEnv, type MediaRunner } from './media-runner.js';
import { createScriptChecker } from './script-check.js';
import { MediaTaskService, readMediaTaskQuotaConfiguration } from './media-tasks.js';
import {
  inspectAudioDurationSeconds,
  inspectInputImageDimensions,
  inspectInputVideoDimensions,
  inspectInputVideoDurationSeconds,
} from './input-media.js';
import { outputLimitBytes } from './output-limits.js';
export {
  detectInputMediaType,
  inspectAudioDurationSeconds,
  inspectInputImageDimensions,
  inspectInputVideoDimensions,
  inspectInputVideoDurationSeconds,
} from './input-media.js';
export * from './vault.js';
export * from './public-network.js';
export * from './public-websocket.js';
export * from './webhook-jwks.js';
export * from './output.js';
export * from './provenance.js';
export * from './delivery.js';
export * from './inspection.js';
export * from './media-capability.js';
export * from './output-evidence.js';
export * from './attempt-credentials.js';
export * from './world-session-adapters.js';
export * from './world-session-fal.js';
export * from './world-session-google.js';
export * from './world-sessions.js';
export { observedGoogleWorldCostMicros } from './google-usage.js';

export class EngineError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

/** The input itself is refused, for example by a limit that is lower now. Trying again cannot help. */
const refusesStoredInput = (error: unknown): error is EngineError =>
  error instanceof EngineError && error.statusCode < 500 && error.code !== 'execution_scope_denied';

/** Adds what each supplier refused, so the reply says what to change. */
const withReasons = (message: string, reasons: readonly (string | undefined)[]) =>
  [...new Set([message, ...reasons])].filter(Boolean).slice(0, 5).join(' ');

class InsufficientBalanceEngineError extends EngineError {
  constructor(
    message: string,
    readonly requiredMicros: number,
    readonly availableMicros: number,
  ) {
    super('insufficient_balance', message, 402);
  }
}

export interface InputMediaIssueDetail extends DetailedMediaRuleIssue {
  routeId?: string;
}

export interface InputMediaNotAcceptedDetails {
  issues: InputMediaIssueDetail[];
  alternativeRouteIds?: string[];
  pinnedRouteId?: string;
}

class InputMediaNotAcceptedEngineError extends EngineError {
  constructor(
    message: string,
    readonly details: InputMediaNotAcceptedDetails,
  ) {
    super('input_media_not_accepted', message, 422);
  }
}

class CancellationUnconfirmedEngineError extends EngineError {
  constructor(
    message: string,
    readonly details: CancellationUnconfirmedDetails,
  ) {
    super('cancellation_unconfirmed', message, 409);
  }
}

const engineUsdFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatEngineUsd(microsValue: number): string {
  if (!Number.isFinite(microsValue)) return '$0.00';
  const formatted = engineUsdFormatter.format(Math.abs(microsValue) / 1_000_000);
  return microsValue < 0 ? `-$${formatted}` : `$${formatted}`;
}

function normalizeEnginePublicOrigin(publicUrl: string | undefined): string | null {
  const raw = publicUrl?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export interface Balance {
  availableMicros: number;
  reservedMicros: number;
  currency: 'USD';
}
export interface Reconciliation {
  action: 'resume' | 'reject' | 'settle' | 'resolve' | 'record-supplier-cost';
  reference: string;
  note: string;
  evidenceUrl: string;
  upstreamId?: string;
  terminalStatus?: 'failed' | 'cancelled';
  billedCostMicros?: number;
  /** Optional private supplier invoice cost (never disclosed to customers); pass `null` on non-fee settle/resolve to defer supplier cost to `record-supplier-cost`. */
  supplierCostMicros?: number | null;
  costBasis?: 'operator-audited';
}
export interface PendingReconciliationItem {
  id: string;
  workspaceId: string;
  pendingKind: 'customer-hold' | 'supplier-cost';
  status: string;
  routeId: string;
  deploymentId: string;
  providerId: string | null;
  upstreamId: string | null;
  reservedMicros: number;
  settledMicros: number | null;
  attemptCount: number;
  billingPollPending: boolean;
  createdAt: string;
  completedAt: string | null;
  ageMinutes: number;
}
export {
  WORKER_DRAIN_DEFAULT_TTL_SECONDS,
  WORKER_DRAIN_MAX_TTL_SECONDS,
  type WorkerDrainInput,
  type WorkerDrainState,
};

class WorkerClaimAbortedError extends Error {
  constructor() {
    super('Worker claim aborted during shutdown.');
    this.name = 'WorkerClaimAbortedError';
  }
}
export interface EngineMigrationEntry {
  name: string;
  sql: string;
}

export type EngineMigrationProvider = () => Promise<readonly EngineMigrationEntry[]>;

export const CORE_LEGACY_MIGRATION_NAMES = [
  '001.sql',
  '002.sql',
  '003.sql',
  '004.sql',
  '005.sql',
  '006.sql',
  '007.sql',
  '008.sql',
  '009.sql',
  '010.sql',
  '011.sql',
  '013.sql',
  '014.sql',
  '015.sql',
  '016.sql',
  '017.sql',
  '018.sql',
  '019.sql',
  '020.sql',
  '021.sql',
  '026.sql',
  '034-core.sql',
  '039.sql',
  '041.sql',
  '042.sql',
  '043.sql',
  '044.sql',
  '045.sql',
  '046.sql',
  '047.sql',
  '048.sql',
  '049.sql',
] as const;

export async function readCoreMigrationFile(name: string): Promise<string> {
  return readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
}

export async function listFutureCoreMigrationNames(): Promise<string[]> {
  const entries = await readdir(new URL('../migrations/', import.meta.url));
  return entries
    .filter((name) => {
      const match = /^(\d{3,})\.sql$/.exec(name);
      return match !== null && Number(match[1]) >= 50;
    })
    .sort((a, b) => Number(a.slice(0, -4)) - Number(b.slice(0, -4)));
}

export async function loadCoreMigrations(): Promise<EngineMigrationEntry[]> {
  const futureNames = await listFutureCoreMigrationNames();
  const names = [...CORE_LEGACY_MIGRATION_NAMES, ...futureNames];
  return Promise.all(
    names.map(async (name) => ({
      name,
      sql: await readCoreMigrationFile(name),
    })),
  );
}

export interface EngineFeeAdmissionSnapshot {
  readonly policy: { readonly id: string; readonly version: number };
  readonly service: 'direct' | 'smart' | 'legacy';
  readonly appliedBasisPoints: number;
  readonly [key: string]: unknown;
}

export interface EngineFeeAdmission {
  schemaVersion: 1;
  snapshot: EngineFeeAdmissionSnapshot;
  customerCeilingMicros: number;
}

export type EngineCostScope = AdapterCostScope;

export type EngineCostEvidence = AdapterCostEvidence;

export interface EngineFeePolicyHook {
  readonly id: string;
  readonly version: number;
  validateEngineOptions?: (context: { hasInjectedAdapters: boolean }) => void;
  settleVerifiedCost: (
    snapshot: EngineFeeAdmissionSnapshot,
    input: {
      reservedMicros: number;
      customerCeilingMicros: number;
      evidence: Record<string, unknown>;
      expected: {
        attemptId: string;
        providerId: string;
        deploymentId: string;
        upstreamReference: string;
      };
      outcome: 'succeeded' | 'failed' | 'cancelled';
      billableAttemptCount: number;
    },
  ) =>
    | {
        status: 'settled';
        statement: {
          providerCostMicros: number;
          customerProviderDebitMicros: number;
          nominalFeeMicros: number;
          collectedFeeMicros: number;
          waivedFeeMicros: number;
          operatorOverrunMicros: number;
          customerTotalMicros: number;
          evidence: { readonly basis: string; readonly [key: string]: unknown };
        };
      }
    | { status: string };
}

export interface EngineAgedCostReliefHook {
  hasRelief: (client: PoolClient, workspaceId: string, jobId: string) => Promise<boolean>;
  finalizeInTransaction: (
    client: PoolClient,
    input: {
      workspaceId: string;
      jobId: string;
      reservedMicros: number;
      chargedMicros: number;
      upstreamCostMicros: number | null;
      settleLedgerId: string;
      releaseLedgerId: string;
    },
  ) => Promise<Record<string, unknown> | null>;
}

export interface EnginePromotionHooks {
  /** Read-only dry-run promotion evaluation for pricing estimates (performs zero DB writes). */
  applyEstimatePromotions(
    db: Pick<PoolClient, 'query'>,
    context: {
      catalog: Catalog;
      input: GenerateInput;
      plan: GenerationPlan;
      executableRouteIds: readonly string[];
      deprioritizedRouteIds?: readonly string[];
      workspaceId?: string;
    },
  ): Promise<GenerationPlan>;
  /**
   * Transaction-scoped admission promotion evaluation under the workspace lock.
   * Returns the adjusted plan (reservation/selection) and an optional callback invoked right after
   * `INSERT INTO mr_jobs` to atomically record/reserve the promotion redemption.
   */
  prepareAdmissionInTransaction(
    client: PoolClient,
    context: {
      catalog: Catalog;
      workspaceId: string;
      input: GenerateInput;
      plan: GenerationPlan;
      executableRouteIds: readonly string[];
      deprioritizedRouteIds?: readonly string[];
      hasFeeAdmission: boolean;
    },
  ): Promise<{
    plan: GenerationPlan;
    recordInTransaction?: (client: PoolClient, jobId: string) => Promise<void>;
  }>;
  /**
   * Transaction-scoped settlement promotion hook under the workspace lock.
   * Consumes or releases persisted promotion redemptions and returns the customer-facing charge
   * while leaving supplier cost accounting untouched.
   */
  settleInTransaction(
    client: PoolClient,
    context: {
      workspaceId: string;
      jobId: string;
      finalRouteId: string;
      outcome: 'succeeded' | 'failed' | 'cancelled';
      baseChargedMicros: number;
      reservedMicros: number;
    },
  ): Promise<{
    chargedMicros: number;
    ledgerDetails?: Record<string, unknown>;
  }>;
}

export interface EngineCommercialHooks {
  hasActiveBillingHold: (db: Pick<PoolClient, 'query'>, workspaceId: string) => Promise<boolean>;
  applyPlanFee?: (
    input: GenerateInput,
    options: {
      executableRouteIds?: string[];
      deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
      metrics?: RouteMetrics[];
    },
    plan: (
      input: GenerateInput,
      options?: {
        executableRouteIds?: string[];
        deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
        metrics?: RouteMetrics[];
      },
    ) => GenerationPlan,
  ) => { plan: GenerationPlan; snapshot: EngineFeeAdmissionSnapshot | null };
  feePolicy?: EngineFeePolicyHook;
  agedCostRelief?: EngineAgedCostReliefHook;
  promotions?: EnginePromotionHooks;
}

/**
 * Leak-free, strictly closed-set observation emitted after a generation job commits a
 * transition to terminal `failed` or `cancelled`. Contains zero prompts, credentials,
 * URLs, or raw upstream provider strings.
 */
export interface TerminalFailureObservation {
  readonly jobId: string;
  readonly routeId: string;
  readonly adapter: string | null;
  readonly status: 'failed' | 'cancelled';
  readonly failureCategory: 'technical' | 'policy' | 'invalid' | 'unknown' | null;
  readonly errorCode: JobErrorCode | null;
  readonly providerCode: string | null;
  readonly settled: boolean;
  readonly hasCostEvidence: boolean;
  readonly billingPollPending: boolean;
}

/**
 * Leak-free, closed-set observation emitted when a worker poll attempt fails transiently
 * and reschedules with backoff (`status_unavailable` or terminal deferred-billing poll retry).
 */
export interface PollUnavailableObservation {
  readonly jobId: string;
  readonly routeId: string;
  readonly adapter: string | null;
  readonly status: JobStatus;
  readonly httpStatus: number | null;
  readonly elapsedMs: number;
  readonly billingPollPending: boolean;
}

export interface EngineOptions {
  databaseUrl: string;
  /** Optional pre-constructed PostgreSQL pool (e.g. for isolated PGlite harnesses). */
  pool?: Pool;
  /** Public origin shared by HTTP discovery and MCP authorization metadata. */
  publicUrl?: string;
  /** Optional HMAC secret (>= 32 chars) for first-party `/media/:token` output capability URLs. */
  mediaSigningSecret?: string;
  /** Optional TTL in seconds (1–604800, default 86400 / 24h) for first-party `/media/:token` output capability URLs. */
  mediaCapabilityTtlSeconds?: number;
  catalog?: Catalog;
  adapters?: ProviderAdapter[];
  /** Immutable runtime fence: false permits billing/account reads but no provider execution. */
  providerExecutionEnabled?: boolean;
  /** Trusted qualification boundary. Unrestricted preserves normal self-hosted capabilities. */
  executionScope?: ExecutionScope;
  /** Commercial hooks supplied by EE packages when commercial billing/relief is enabled. */
  commercialHooks?: EngineCommercialHooks;
  /** Whether hosted `/billing` top-up UI is available on this gateway (defaults to `Boolean(commercialHooks)`). */
  hostedBillingEnabled?: boolean;
  /** Migration stream provider; defaults to OSS core migrations. */
  migrationProvider?: EngineMigrationProvider;
  /** Optional notification email capability port (supplied by EE). */
  notificationEmailPort?: NotificationEmailPort | ((pool: Pool) => NotificationEmailPort);
  planGeneration?: (
    input: GenerateInput,
    options: {
      executableRouteIds: string[];
      refusalReasons?: ReadonlyMap<string, string>;
      deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
      metrics?: RouteMetrics[];
      inputMedia?: InputMediaHints;
    },
  ) => GenerationPlan;
  /** Durable cooldown windows for managed routes/supplies after pre-acceptance quota/authentication/429/503 rejections. */
  managedCooldown?: {
    enabled?: boolean;
    quotaBaseMs?: number;
    quotaMaxMs?: number;
    rateLimitBaseMs?: number;
    rateLimitMaxMs?: number;
  };
  /** Static operator-configured managed route IDs to deprioritize (falls back if all executable routes are deprioritized). */
  deprioritizedRouteIds?: readonly string[];
  /** Static operator-configured managed deployment IDs to deprioritize (never blocks BYOK or explicit routeId pins). */
  deprioritizedDeploymentIds?: readonly string[];
  pollIntervalMs?: number;
  leaseMs?: number;
  /** Grace window before an abandoned $0-hold BYOK `submission-unknown` job is terminally failed and its BYOK slot released. Defaults to 15 minutes. */
  byokUnknownSubmissionTimeoutMs?: number;
  /** Grace window before a succeeded, delivered job waiting on deferred billing settles at listed price. Defaults to 10 minutes. */
  deferredBillingFallbackMs?: number;
  poolSize?: number;
  vaultKey?: string;
  storage?: AssetStore;
  retainedInputMs?: number;
  /** Trusted runtime configuration; not accepted in generation JSON. */
  providerEnv?: Readonly<Record<string, string | undefined>>;
  /** Explicit stable revision for custom adapters; synthetic fixtures need no secrets. */
  adapterCredentialIdentity?: string;
  delivery?: Pick<DeliveryOptions, 'download' | 'inspect' | 'provenance' | 'maxAttempts'>;
  /** Trusted transport injection for deterministic, unpaid input fixtures. */
  inputDownloader?: typeof downloadInput;
  /** Optional pluggable resolver for public social-platform video webpage URLs. */
  socialVideoResolver?: SocialVideoResolver;
  /** Optional pluggable server-side media runner powering `/v1/media/*` tasks. */
  mediaRunner?: MediaRunner;
  /** Explicit override indicating media tasks can be enqueued on this server even if executed remotely by workers. */
  mediaRunnerConfigured?: boolean;
  /** Tries Blender scripts for `/v1/media/check-script`. By default, the render service does. */
  scriptChecker?: MediaRunner;
  /** Optional Option A quota/funding configuration for included media utility tasks. */
  mediaTaskQuotas?: {
    requireFundedWorkspace?: boolean;
    unfundedInspectLimit?: number;
    unfundedInspectMaxActive?: number;
    unfundedInspectMaxDurationSeconds?: number;
    unfundedInspectMaxFrames?: number;
    maxActivePerWorkspace?: number;
    maxDailyPerWorkspace?: number;
    dailyQuotaPerUsd?: number;
    maxDailyCapPerWorkspace?: number;
    spendWindowDays?: number;
    unfundedScriptCheckLimit?: number;
    maxDailyScriptChecks?: number;
  };
  /** Trusted transport injection for deterministic, unpaid provider fixtures. */
  providerFetch?: typeof fetch;
  /** Optional custom world-session adapters (e.g., deterministic fixtures). */
  worldSessionAdapters?: WorldSessionAdapter[];
  /** Optional clock override for deterministic world-session deadline/reaper tests. */
  worldSessionClock?: () => Date;
  /** Unclaimed creating TTL before world sessions auto-expire and release 100% hold (default 5 min). */
  worldSessionCreatingTtlMs?: number;
  /** Maximum concurrent active world sessions per workspace (default 2). */
  worldSessionWorkspaceMaxActive?: number;
  /** Maximum concurrent active world sessions per provider supply pool (default 8; Genie 4 defaults to 2). */
  worldSessionProviderMaxActive?: number;
  statusPoolSize?: number;
  webhookKeyRing?: WebhookKeyRing;
  webhookResolve?: PublicResolver;
  webhookSend?: WebhookSender;
  /** Optional leak-free observer invoked after a job commits a terminal `failed` or `cancelled` state. */
  onTerminalFailure?: (observation: TerminalFailureObservation) => void | Promise<void>;
  /** Optional leak-free observer invoked when a provider poll fails transiently and backs off. */
  onPollUnavailable?: (observation: PollUnavailableObservation) => void | Promise<void>;
  execution?: {
    workspaceMaxActive?: number;
    workspaceMaxQueued?: number;
    providerMaxActive?: number;
    providerMaxQueued?: number;
    /** Trusted logical account mapping. Same managed account across deployments
     * MUST map to one ID. BYOK mapping groups accounts within its workspace.
     * Never return a secret or credential version; rotation must retain occupancy. */
    supplyId?: (input: {
      workspaceId: string;
      route: Route;
      deployment: Deployment;
      billing: 'managed' | 'byok';
    }) => string;
  };
}

export const DEFAULT_WORKSPACE_MAX_ACTIVE = 32;
export const DEFAULT_WORKSPACE_MAX_QUEUED = 100;
export const DEFAULT_PROVIDER_MAX_ACTIVE = 8;
export const DEFAULT_PROVIDER_MAX_QUEUED = 100;
export const PROGRESSIVE_POLL_FAST_MS = 3_000;
export const PROGRESSIVE_POLL_MEDIUM_MS = 5_000;
export const PROGRESSIVE_POLL_SLOW_MS = 10_000;
export const PROGRESSIVE_POLL_EXTENDED_MS = 30_000;
export const PROGRESSIVE_POLL_HOUR_MS = 60_000;
export const PROGRESSIVE_POLL_STALLED_MS = 300_000;
export const PROGRESSIVE_POLL_MAX_MS = 900_000;
export const POLL_NOT_FOUND_GRACE_MS = 5 * 60_000;

/**
 * Progressive provider-status polling delay based on elapsed attempt runtime:
 *  - 0–60s: 3s (catches image and fast 15–45s video models promptly)
 *  - 60–180s: 5s (catches standard 1–3 min renders)
 *  - 180s–10m: 10s (reduces upstream status traffic for standard long renders)
 *  - 10m–30m: 30s (slow queue / extended renders)
 *  - 30m–2h: 60s (long-stalled upstream jobs)
 *  - 2h–6h: 5m (multi-hour stuck upstream jobs)
 *  - >6h: 15m cap (prevents tight polling storms on abandoned upstream tasks)
 */
export function progressivePollDelayMs(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 60_000) return PROGRESSIVE_POLL_FAST_MS;
  if (elapsedMs < 180_000) return PROGRESSIVE_POLL_MEDIUM_MS;
  if (elapsedMs <= 600_000) return PROGRESSIVE_POLL_SLOW_MS;
  if (elapsedMs <= 1_800_000) return PROGRESSIVE_POLL_EXTENDED_MS;
  if (elapsedMs <= 7_200_000) return PROGRESSIVE_POLL_HOUR_MS;
  if (elapsedMs <= 21_600_000) return PROGRESSIVE_POLL_STALLED_MS;
  return PROGRESSIVE_POLL_MAX_MS;
}

/**
 * Backoff delay for transient provider-status poll errors: starts at 10s, scales with elapsed
 * attempt age up to 15m, and honors a bounded upstream `Retry-After` hint when larger.
 */
export function pollErrorBackoffMs(elapsedMs: number, retryAfterMs?: number): number {
  const base = Math.max(PROGRESSIVE_POLL_SLOW_MS, progressivePollDelayMs(elapsedMs));
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    return Math.min(PROGRESSIVE_POLL_MAX_MS, Math.max(base, Math.ceil(retryAfterMs)));
  }
  return base;
}

function parseOptionalIntEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  min: number,
  max: number,
  code: string,
  message: string,
): number | undefined {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) throw new EngineError(code, message, 503);
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max)
    throw new EngineError(code, message, 503);
  return parsed;
}

function parseOptionalCsvEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string[] {
  const raw = env[name];
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

const DEFAULT_QUOTA_COOLDOWN_BASE_MS = 15 * 60_000;
const DEFAULT_QUOTA_COOLDOWN_MAX_MS = 60 * 60_000;
const DEFAULT_RATE_LIMIT_COOLDOWN_BASE_MS = 60_000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MAX_MS = 5 * 60_000;
/** The API is released before the worker, so an old worker can meet a job that only the next one takes. */
const NEWER_VERSION_GRACE_MS = 10 * 60_000;
const IMPLICIT_HEADROOM_MAX_DELTA_MICROS = 50_000;
const IMPLICIT_HEADROOM_MAX_RATIO = 1.25;

type StoredProviderAssetEntry = string | { id: string; attempt: number };

interface NormalizedProviderAssetEntry {
  id: string;
  attempt: number;
}

interface JobRow {
  fee_admission?: EngineFeeAdmission | null;
  fee_settlement?: GenerationFeeSettlement | null;
  fee_cost_evidence?: unknown;
  failure_category?: 'technical' | 'policy' | 'invalid' | 'unknown' | null;
  billing_poll_pending: boolean;
  lease_until: Date | null;
  attribution: Job['attribution'];
  metadata: Job['metadata'];
  execution_progress?: unknown;
  execution_error?: unknown;
  execution_timings?: unknown;
  queue_start_deadline_at?: Date | null;
  id: string;
  workspace_id: string;
  idempotency_key: string;
  request_hash: string;
  input: GenerateInput;
  route_snapshot: Route;
  deployment_snapshot: Deployment;
  status: JobStatus;
  upstream_id: string | null;
  provider_draft_id?: string | null;
  provider_asset_ids?: StoredProviderAssetEntry[] | null;
  outputs: Job['outputs'];
  error: string | null;
  reserved_micros: string;
  settled_micros: string | null;
  upstream_cost_micros: string | null;
  attempt_count: number;
  created_at: Date;
  updated_at: Date;
  completed_at?: Date | null;
  fallback_routes: { route: Route; deployment: Deployment }[];
  effective_policy?: RoutingPolicy | null;
  delivery_status: Job['deliveryStatus'];
  delivery_errors: Job['deliveryErrors'];
  output_evidence?: unknown;
  outputs_purged_at?: Date | null;
  webhook_url?: string | null;
  webhook_events?: GenerationWebhookEvent[] | null;
  cancellation_state?: CancellationState;
  cancellation_requested_at?: Date | null;
}

const KLING45_DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const AUTH_COOLDOWN_PROVIDER_CODES = new Set([
  'authentication_error',
  'AUTHENTICATION_ERROR',
  'invalid_api_key',
]);

const SUPPLY_COOLDOWN_PROVIDER_CODES = new Set([
  'insufficient_quota',
  'INSUFFICIENT_QUOTA',
  ...AUTH_COOLDOWN_PROVIDER_CODES,
]);

const AUTOMATIC_FAILOVER_PROVIDER_CODES = new Set([
  'provider_rate_limited',
  'rate_limit_exceeded',
  'RATE_LIMIT_EXCEEDED',
  'insufficient_quota',
  'INSUFFICIENT_QUOTA',
  'provider_overloaded',
  'service_unavailable',
  'SERVICE_UNAVAILABLE',
  ...AUTH_COOLDOWN_PROVIDER_CODES,
]);

const ALTERNATIVE_ROUTE_HINT_PROVIDER_CODES = new Set([
  ...AUTOMATIC_FAILOVER_PROVIDER_CODES,
  'internal_error',
  'INTERNAL_ERROR',
  'timeout',
  'TIMEOUT',
]);

function isKling45DraftExpired(
  row: Pick<JobRow, 'completed_at' | 'updated_at' | 'created_at'>,
  nowMs: number = Date.now(),
): boolean {
  const raw = row.completed_at ?? row.updated_at ?? row.created_at;
  if (!raw) return false;
  const completedMs = raw instanceof Date ? raw.getTime() : Date.parse(String(raw));
  return Number.isFinite(completedMs) && nowMs - completedMs > KLING45_DRAFT_TTL_MS;
}

type ExecutionScopeJob = Pick<JobRow, 'id' | 'workspace_id' | 'request_hash' | 'input'> & {
  route_snapshot: Pick<Route, 'id' | 'modelId' | 'deploymentId'>;
};

interface ComparisonRow {
  id: string;
  quote: ComparisonPlan;
  child_key_nonce: string;
  expires_at: Date;
  admitted_at: Date | null;
  first_job_id: string | null;
  second_job_id: string | null;
  idempotency_key: string | null;
  request_hash: string | null;
}

interface Submission {
  workspaceId: string;
  idempotencyKey: string;
  input: GenerateInput;
  principal?: Principal;
  /** Called when the key already has a job, so this call returns that one and makes none. */
  onReplay?: () => void;
}

function normalizeProviderAssetIds(ids: unknown): string[] | null {
  if (!Array.isArray(ids) || !ids.length) return null;
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of ids) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 256 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= 64) break;
  }
  return normalized.length ? normalized : null;
}

function parseProviderAssetEntries(
  raw: unknown,
  defaultAttempt: number,
): NormalizedProviderAssetEntry[] {
  if (!Array.isArray(raw) || !raw.length) return [];
  const entries: NormalizedProviderAssetEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let id = '';
    let attempt = defaultAttempt;
    if (typeof item === 'string') {
      id = item.trim();
    } else if (item && typeof item === 'object') {
      const candidate = item as { id?: unknown; attempt?: unknown };
      if (typeof candidate.id === 'string') id = candidate.id.trim();
      if (
        typeof candidate.attempt === 'number' &&
        Number.isInteger(candidate.attempt) &&
        candidate.attempt >= 1
      ) {
        attempt = candidate.attempt;
      }
    }
    if (!id || id.length > 256) continue;
    const key = `${attempt}\0${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ id, attempt });
    if (entries.length >= 64) break;
  }
  return entries;
}

function serializeProviderAssetEntries(
  entries: readonly NormalizedProviderAssetEntry[],
  currentAttempt: number,
): StoredProviderAssetEntry[] | null {
  if (!entries.length) return null;
  return entries.slice(0, 64).map((entry) => (entry.attempt === currentAttempt ? entry.id : entry));
}

function mergeProviderAssetEntries(
  existing: readonly NormalizedProviderAssetEntry[],
  currentAttempt: number,
  currentIds: readonly string[],
): NormalizedProviderAssetEntry[] {
  const retainedPrior = existing.filter((entry) => entry.attempt !== currentAttempt);
  const combined: NormalizedProviderAssetEntry[] = [...retainedPrior];
  const seen = new Set(combined.map((entry) => `${entry.attempt}\0${entry.id}`));
  for (const id of currentIds) {
    const key = `${currentAttempt}\0${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push({ id, attempt: currentAttempt });
    if (combined.length >= 64) break;
  }
  return combined;
}

const terminal = new Set<JobStatus>(['succeeded', 'failed', 'cancelled']);
function micros(value: unknown): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0)
    throw new EngineError('invalid_money', 'Amounts must be nonnegative integer micro-USD.');
  return number;
}
/** The caller owns the transaction; credit and its enclosing business writes commit together. */
export async function creditWorkspaceInTransaction(
  client: PoolClient,
  workspaceId: string,
  amountMicros: number,
  reference: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  micros(amountMicros);
  if (!reference || reference.length > 200 || !amountMicros)
    throw new EngineError('invalid_credit', 'A positive amount and stable reference are required.');
  const owned = await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
    workspaceId,
  ]);
  if (!owned.rowCount) throw new EngineError('workspace_not_found', 'Workspace not found.', 404);
  const existing = await client.query(
    'SELECT amount_micros FROM mr_ledger WHERE workspace_id=$1 AND reference=$2',
    [workspaceId, reference],
  );
  if (existing.rows[0]) {
    if (Number(existing.rows[0].amount_micros) !== amountMicros)
      throw new EngineError(
        'credit_conflict',
        'Reference already used for a different credit amount.',
        409,
      );
    return;
  }
  const balance = (
    await client.query('SELECT available_micros,reserved_micros FROM mr_workspaces WHERE id=$1', [
      workspaceId,
    ])
  ).rows[0];
  micros(Number(balance.available_micros) + Number(balance.reserved_micros) + amountMicros);
  await client.query('UPDATE mr_workspaces SET available_micros=available_micros+$2 WHERE id=$1', [
    workspaceId,
    amountMicros,
  ]);
  await client.query(
    "INSERT INTO mr_ledger(id,workspace_id,kind,amount_micros,available_delta_micros,reserved_delta_micros,reference,details) VALUES($1,$2,'credit',$3,$3,0,$4,$5)",
    [randomUUID(), workspaceId, amountMicros, reference, JSON.stringify(details)],
  );
}
function engineFeeTerms(snapshot: EngineFeeAdmissionSnapshot): GenerationFeeTerms {
  if (snapshot.service === 'legacy') throw new Error('Invalid generation fee snapshot.');
  return {
    policyId: snapshot.policy.id,
    policyVersion: snapshot.policy.version,
    service: snapshot.service,
    basisPoints: snapshot.appliedBasisPoints,
  };
}
function job(row: JobRow): Job {
  const isKling45Draft =
    row.input.modelId === 'kling/kling-4.5-preview' &&
    (row.input.input.draft === true || row.input.input.resolution?.toLowerCase() === '480p');
  const isDraftJob =
    row.status === 'succeeded' &&
    !row.input.input.draftJobId &&
    ((row.input.modelId === 'bytedance/seedance-2.5' && row.input.input.draft === true) ||
      isKling45Draft);
  const billing = row.input.billing === 'byok' ? 'byok' : 'managed';
  const reservedMicros = Number(row.reserved_micros);
  const settledMicros = row.settled_micros === null ? null : Number(row.settled_micros);
  const structuredError = projectJobError(row.execution_error, {
    billing,
    reservedMicros,
    settledMicros,
    status: row.status,
  });
  return {
    id: row.id,
    attribution: row.attribution ?? null,
    metadata: row.metadata ?? {},
    ...(row.output_evidence ? { outputEvidence: row.output_evidence } : {}),
    progress: normalizeJobProgress(row.execution_progress),
    structuredError,
    deliveryStatus: row.delivery_status ?? undefined,
    deliveryErrors: row.delivery_errors,
    ...(row.outputs_purged_at ? { outputsPurgedAt: row.outputs_purged_at.toISOString() } : {}),
    ...(isDraftJob
      ? {
          draftFinalizable:
            Boolean(row.provider_draft_id) && (!isKling45Draft || !isKling45DraftExpired(row)),
        }
      : {}),
    cancellationState: row.cancellation_state ?? 'none',
    cancellationRequestedAt: row.cancellation_requested_at
      ? row.cancellation_requested_at.toISOString()
      : null,
    workspaceId: row.workspace_id,
    status: row.status,
    input: row.input,
    routeId: row.route_snapshot.id,
    deploymentId: row.deployment_snapshot.id,
    upstreamId: row.upstream_id,
    outputs: row.outputs,
    error: structuredError?.message ?? row.error,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    reservedMicros,
    settledMicros,
    attemptCount: row.attempt_count,
    ...(row.fee_admission
      ? {
          billing: row.fee_settlement
            ? generationFeeSettlementView(row.fee_settlement)
            : { ...engineFeeTerms(row.fee_admission.snapshot), costStatus: 'pending' as const },
        }
      : {}),
  };
}
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, current) =>
    current && typeof current === 'object' && !Array.isArray(current)
      ? Object.fromEntries(
          Object.keys(current)
            .sort()
            .map((key) => [key, current[key]]),
        )
      : current,
  );
}
function requestHash(input: GenerateInput): string {
  return createHash('sha256').update(stableJson(input)).digest('hex');
}
function validateId(id: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    throw new EngineError('not_found', 'Generation not found.', 404);
}

export type CheckedOutClientState = {
  readonly hasClientError: () => boolean;
  readonly getClientError: () => unknown;
  readonly markBroken: (error?: unknown) => void;
};

function logPostgresClientError(
  event: 'postgres.pool.idle_client_error' | 'postgres.pool.client_error',
  pool: 'main' | 'status',
  error: unknown,
): void {
  const code =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    JSON.stringify({
      level: 'error',
      event,
      pool,
      ...(code ? { code } : {}),
      message,
    }),
  );
}

export async function withPoolClient<T>(
  pool: Pool,
  fn: (client: PoolClient, state: CheckedOutClientState) => Promise<T>,
  options: {
    poolLabel?: 'main' | 'status';
    connect?: () => Promise<PoolClient>;
  } = {},
): Promise<T> {
  const client = await (options.connect ? options.connect() : pool.connect());
  let hasClientError = false;
  let clientError: unknown;
  let broken = false;
  const onClientError = (error: unknown) => {
    if (!hasClientError) {
      hasClientError = true;
      clientError = error;
    }
    broken = true;
    logPostgresClientError('postgres.pool.client_error', options.poolLabel ?? 'main', error);
  };
  if (typeof client.on === 'function') {
    client.on('error', onClientError);
  }
  const state: CheckedOutClientState = {
    hasClientError: () => hasClientError,
    getClientError: () => clientError,
    markBroken: (error?: unknown) => {
      broken = true;
      if (clientError === undefined && error !== undefined) {
        clientError = error;
      }
    },
  };
  try {
    return await fn(client, state);
  } finally {
    if (typeof client.off === 'function') {
      client.off('error', onClientError);
    } else if (typeof client.removeListener === 'function') {
      client.removeListener('error', onClientError);
    }
    if (broken) {
      client.release(clientError instanceof Error ? clientError : true);
    } else {
      client.release();
    }
  }
}

function isZeroHoldByokUnconfirmedSubmission(row: JobRow): boolean {
  return (
    row.input.billing === 'byok' &&
    Number(row.reserved_micros) === 0 &&
    !row.fee_admission &&
    !row.upstream_id &&
    row.settled_micros === null
  );
}

const DEFAULT_BYOK_UNKNOWN_SUBMISSION_TIMEOUT_MS = 15 * 60_000;

export class Engine {
  readonly pool: Pool;
  private readonly statusPool: Pool;
  readonly jobStatus: JobStatusStore;
  readonly catalog: Catalog;
  readonly adapters: ProviderAdapter[];
  readonly worldSessionAdapters: WorldSessionAdapter[];
  private readonly worldSessions: WorldSessionController;
  readonly accounts: AccountStore;
  readonly mcpOAuth: McpOAuthStore;
  readonly storage?: AssetStore;
  private readonly customerOutputSigner?: OutputSigner;
  readonly events: EventStore;
  readonly webhookKeyRing: WebhookKeyRing;
  private readonly webhookResolve?: PublicResolver;
  readonly activity: ActivityStore;
  readonly notifications: NotificationStore;
  readonly ownedOutputAccess: OwnedOutputAccess;
  readonly ownedAssets?: OwnedAssetService;
  readonly mediaTasks: MediaTaskService;
  readonly delivery: DeliveryStore;
  private readonly attemptCredentials: AttemptCredentialStore;
  private readonly injectedAdapters: boolean;
  private readonly providerExecutionEnabled: boolean;
  private readonly executionScope: ExecutionScope;
  private readonly vaultKey?: string;
  private readonly providerEnv: NodeJS.ProcessEnv;
  private readonly providerFetch?: typeof fetch;
  private readonly planRequest: NonNullable<EngineOptions['planGeneration']>;
  private readonly customPlan: boolean;
  private readonly commercialHooks?: EngineCommercialHooks;
  private readonly migrationProvider?: EngineMigrationProvider;
  private hasFeeColumns: boolean | null = null;
  private hasManagedCooldownTable: boolean | null = null;
  private hasWorkerControlTable: boolean | null = null;
  private hasMediaTasksTable: boolean | null = null;
  private readonly managedCooldownConfig: {
    enabled: boolean;
    quotaBaseMs: number;
    quotaMaxMs: number;
    rateLimitBaseMs: number;
    rateLimitMaxMs: number;
  };
  private readonly staticDeprioritizedRouteIds: ReadonlySet<string>;
  private readonly staticDeprioritizedDeploymentIds: ReadonlySet<string>;
  private readonly pollIntervalMs: number | null;
  private readonly leaseMs: number;
  private readonly byokUnknownSubmissionTimeoutMs: number;
  private readonly deferredBillingFallbackMs: number;
  private readonly publicOrigin: string | null;
  private readonly hostedBillingEnabled: boolean;
  private readonly onTerminalFailure?: EngineOptions['onTerminalFailure'];
  private readonly onPollUnavailable?: EngineOptions['onPollUnavailable'];
  private readonly execution: NonNullable<EngineOptions['execution']>;
  /** Process-local cadence only; durable work identity remains in PostgreSQL. */
  private workerTurn = 0;
  private acceptedMaintenancePhase = 0;
  /** Job IDs with an active in-process adapter.submit() call so drain/recovery never hide them. */
  private readonly activeSubmissionJobIds = new Set<string>();
  /** Selection cadence only. Eligibility and expiry remain locked PostgreSQL decisions. */
  private qualificationExpiryAfterId: string | null = null;

  constructor(options: EngineOptions) {
    if (
      options.providerExecutionEnabled !== undefined &&
      typeof options.providerExecutionEnabled !== 'boolean'
    )
      throw new EngineError(
        'invalid_provider_execution_options',
        'Provider execution requires a boolean runtime configuration.',
        503,
      );
    this.providerExecutionEnabled = options.providerExecutionEnabled ?? true;
    this.executionScope = validateExecutionScope(
      options.executionScope ?? { profile: 'unrestricted' },
    );
    options.commercialHooks?.feePolicy?.validateEngineOptions?.({
      hasInjectedAdapters: Boolean(options.adapters?.length),
    });
    this.commercialHooks = options.commercialHooks;
    this.migrationProvider = options.migrationProvider;
    const poolSize = options.poolSize ?? Number(process.env.MR_DATABASE_POOL_SIZE ?? 8);
    if (!Number.isInteger(poolSize) || poolSize < 1 || poolSize > 50)
      throw new Error('MR_DATABASE_POOL_SIZE must be 1–50.');
    const attachIdlePoolErrorHandler = (pool: Pool, label: 'main' | 'status') => {
      if (typeof pool.on !== 'function') return;
      pool.on('error', (error: unknown) => {
        logPostgresClientError('postgres.pool.idle_client_error', label, error);
      });
    };
    this.pool = options.pool ?? new Pool({ connectionString: options.databaseUrl, max: poolSize });
    if (!options.pool) attachIdlePoolErrorHandler(this.pool, 'main');
    const statusPoolSize = options.statusPoolSize ?? 2;
    if (!Number.isInteger(statusPoolSize) || statusPoolSize < 1 || statusPoolSize > 10)
      throw new EngineError('invalid_status_options', 'Status pool size must be 1–10.', 503);
    this.statusPool =
      options.pool ??
      new Pool({
        connectionString: options.databaseUrl,
        max: statusPoolSize,
        connectionTimeoutMillis: 5000,
        query_timeout: 5000,
        statement_timeout: 5000,
        idleTimeoutMillis: 30000,
      });
    if (!options.pool) attachIdlePoolErrorHandler(this.statusPool, 'status');
    this.jobStatus = new JobStatusStore(this.statusPool);
    this.catalog = options.catalog ?? defaultCatalog;
    this.activity = new ActivityStore(this.pool);
    let emailPort: NotificationEmailPort | undefined;
    try {
      emailPort =
        typeof options.notificationEmailPort === 'function'
          ? options.notificationEmailPort(this.pool)
          : options.notificationEmailPort;
    } catch (error) {
      if (!options.pool) {
        void this.pool.end().catch(() => {});
        if (this.statusPool !== this.pool) void this.statusPool.end().catch(() => {});
      }
      throw error;
    }
    this.notifications = new NotificationStore(this.pool, emailPort);
    this.ownedOutputAccess = new OwnedOutputAccess(this.pool);
    this.webhookKeyRing = options.webhookKeyRing ?? loadWebhookKeyRingFromEnv();
    this.webhookResolve = options.webhookResolve;
    this.events = new EventStore(this.pool, {
      vaultKey: options.vaultKey ?? process.env.MR_VAULT_KEY,
      resolve: options.webhookResolve,
      send: options.webhookSend,
      keyRing: this.webhookKeyRing,
    });
    this.accounts = new AccountStore(this.pool, options.vaultKey ?? process.env.MR_VAULT_KEY);
    this.publicOrigin = normalizeEnginePublicOrigin(
      options.publicUrl ?? process.env.OPENGEN_PUBLIC_URL,
    );
    this.hostedBillingEnabled = options.hostedBillingEnabled ?? Boolean(options.commercialHooks);
    this.onTerminalFailure = options.onTerminalFailure;
    this.onPollUnavailable = options.onPollUnavailable;
    this.mcpOAuth = new McpOAuthStore(this.pool, this.accounts, {
      issuer: options.publicUrl ?? process.env.OPENGEN_PUBLIC_URL ?? 'http://localhost:4320',
      clientIdDocuments: process.env.OPENGEN_CLIENT_ID_DOCUMENTS_ENABLED?.trim() !== 'false',
    });
    this.storage = options.storage ?? AssetStore.fromEnv();
    const publicOrigin = resolveMediaCapabilityOrigin(
      options.publicUrl ?? process.env.OPENGEN_PUBLIC_URL,
    );
    const mediaSigningSecret =
      options.mediaSigningSecret !== undefined
        ? validateMediaCapabilitySecret(options.mediaSigningSecret)
        : resolveMediaCapabilitySecret(process.env);
    const mediaCapabilityTtlSeconds =
      options.mediaCapabilityTtlSeconds !== undefined
        ? validateMediaCapabilityTtlSeconds(options.mediaCapabilityTtlSeconds)
        : resolveMediaCapabilityTtlSeconds(process.env);
    this.customerOutputSigner =
      this.storage && publicOrigin && mediaSigningSecret
        ? createMediaCapabilitySigner({
            publicOrigin,
            secret: mediaSigningSecret,
            storage: this.storage,
            defaultTtlSeconds: mediaCapabilityTtlSeconds,
          })
        : this.storage;
    this.ownedAssets = this.storage
      ? new OwnedAssetService(this.pool, this.storage, {
          retainedInputMs:
            options.retainedInputMs ??
            (process.env.MR_INPUT_RETENTION_MS?.trim()
              ? Number(process.env.MR_INPUT_RETENTION_MS)
              : undefined),
          download: options.inputDownloader,
          socialVideoResolver: options.socialVideoResolver,
        })
      : undefined;
    this.vaultKey = options.vaultKey ?? process.env.MR_VAULT_KEY;
    this.providerEnv = { ...(options.providerEnv ?? process.env) } as NodeJS.ProcessEnv;
    const mediaRunner =
      options.mediaRunner ??
      createHttpMediaRunnerFromEnv(this.providerEnv, { fetch: options.providerFetch });
    const mediaQuotaEnv = readMediaTaskQuotaConfiguration(this.providerEnv);
    this.mediaTasks = new MediaTaskService({
      pool: this.pool,
      storage: this.storage,
      ownedAssets: this.ownedAssets,
      ownedOutputAccess: this.ownedOutputAccess,
      runner: mediaRunner,
      runnerConfigured: options.mediaRunnerConfigured ?? Boolean(mediaRunner),
      scriptChecker:
        options.scriptChecker ??
        createScriptChecker(this.providerEnv, { fetch: options.providerFetch }),
      publicUrl: options.publicUrl ?? process.env.OPENGEN_PUBLIC_URL,
      mediaSigningSecret,
      mediaCapabilityTtlSeconds,
      requireFundedWorkspace:
        options.mediaTaskQuotas?.requireFundedWorkspace ?? Boolean(options.commercialHooks),
      unfundedInspectLimit:
        options.mediaTaskQuotas?.unfundedInspectLimit ?? mediaQuotaEnv.unfundedInspectLimit,
      unfundedInspectMaxActive:
        options.mediaTaskQuotas?.unfundedInspectMaxActive ?? mediaQuotaEnv.unfundedInspectMaxActive,
      unfundedInspectMaxDurationSeconds:
        options.mediaTaskQuotas?.unfundedInspectMaxDurationSeconds ??
        mediaQuotaEnv.unfundedInspectMaxDurationSeconds,
      unfundedInspectMaxFrames:
        options.mediaTaskQuotas?.unfundedInspectMaxFrames ?? mediaQuotaEnv.unfundedInspectMaxFrames,
      maxActivePerWorkspace:
        options.mediaTaskQuotas?.maxActivePerWorkspace ?? mediaQuotaEnv.maxActivePerWorkspace,
      maxDailyPerWorkspace:
        options.mediaTaskQuotas?.maxDailyPerWorkspace ?? mediaQuotaEnv.maxDailyPerWorkspace,
      dailyQuotaPerUsd: options.mediaTaskQuotas?.dailyQuotaPerUsd ?? mediaQuotaEnv.dailyQuotaPerUsd,
      maxDailyCapPerWorkspace:
        options.mediaTaskQuotas?.maxDailyCapPerWorkspace ?? mediaQuotaEnv.maxDailyCapPerWorkspace,
      spendWindowDays: options.mediaTaskQuotas?.spendWindowDays ?? mediaQuotaEnv.spendWindowDays,
      unfundedScriptCheckLimit:
        options.mediaTaskQuotas?.unfundedScriptCheckLimit ?? mediaQuotaEnv.unfundedScriptCheckLimit,
      maxDailyScriptChecks:
        options.mediaTaskQuotas?.maxDailyScriptChecks ?? mediaQuotaEnv.maxDailyScriptChecks,
      shouldPauseNewClaims: () => this.isWorkerDraining(),
    });
    this.providerFetch = options.providerFetch;
    this.injectedAdapters = options.adapters !== undefined;
    this.attemptCredentials = new AttemptCredentialStore(this.pool, {
      vaultKey: this.vaultKey,
      env: this.providerEnv,
      injected: this.injectedAdapters,
      injectedIdentity: options.adapterCredentialIdentity,
    });
    this.delivery = new DeliveryStore(deliveryDatabase(this.pool), {
      storage: this.storage ? deliveryStorage(this.storage) : undefined,
      ...options.delivery,
      recoveryEnabled: this.providerExecutionEnabled,
      download:
        options.delivery?.download ?? ((source, scope) => this.downloadDelivery(source, scope)),
      refresh: (scope, slot) => this.refreshDelivery(scope, slot),
    });
    this.adapters =
      options.adapters ??
      createDefaultAdapters({
        env: this.providerEnv,
        fetch: this.providerFetch,
        storeOutput: this.storage ? (input) => this.storage!.putOutput(input) : undefined,
        captureOutputs: this.captureProviderOutputs,
      });
    this.worldSessionAdapters =
      options.worldSessionAdapters ??
      createDefaultWorldSessionAdapters({
        env: this.providerEnv,
        fetch: this.providerFetch,
      });
    this.planRequest = options.planGeneration ?? defaultPlanGeneration;
    this.customPlan = Boolean(options.planGeneration);
    const configuredPollIntervalMs =
      options.pollIntervalMs ??
      parseOptionalIntEnv(
        this.providerEnv,
        'MR_POLL_INTERVAL_MS',
        0,
        60_000,
        'invalid_poll_options',
        'MR_POLL_INTERVAL_MS must be an integer between 0 and 60000.',
      );
    if (
      configuredPollIntervalMs !== undefined &&
      (!Number.isSafeInteger(configuredPollIntervalMs) || configuredPollIntervalMs < 0)
    )
      throw new EngineError(
        'invalid_poll_options',
        'Poll interval must be a non-negative integer in milliseconds.',
        503,
      );
    this.pollIntervalMs = configuredPollIntervalMs ?? null;
    this.leaseMs = options.leaseMs ?? 120_000;
    const configuredByokUnknownTimeoutMs =
      options.byokUnknownSubmissionTimeoutMs ??
      parseOptionalIntEnv(
        this.providerEnv,
        'MR_BYOK_UNKNOWN_SUBMISSION_TIMEOUT_MS',
        0,
        86_400_000,
        'invalid_execution_options',
        'MR_BYOK_UNKNOWN_SUBMISSION_TIMEOUT_MS must be an integer between 0 and 86400000.',
      );
    this.byokUnknownSubmissionTimeoutMs =
      configuredByokUnknownTimeoutMs ?? DEFAULT_BYOK_UNKNOWN_SUBMISSION_TIMEOUT_MS;
    if (
      !Number.isSafeInteger(this.byokUnknownSubmissionTimeoutMs) ||
      this.byokUnknownSubmissionTimeoutMs < 0 ||
      this.byokUnknownSubmissionTimeoutMs > 86_400_000
    )
      throw new EngineError(
        'invalid_execution_options',
        'BYOK unknown-submission timeout must be an integer between 0 and 86400000 milliseconds.',
        503,
      );
    this.deferredBillingFallbackMs = options.deferredBillingFallbackMs ?? 10 * 60_000;
    if (!Number.isSafeInteger(this.deferredBillingFallbackMs) || this.deferredBillingFallbackMs < 0)
      throw new EngineError(
        'invalid_billing_options',
        'Deferred billing fallback delay must be a non-negative integer in milliseconds.',
        503,
      );
    const executionInput = options.execution ?? {};
    const workspaceMaxActive =
      executionInput.workspaceMaxActive ??
      parseOptionalIntEnv(
        this.providerEnv,
        'MR_WORKSPACE_MAX_ACTIVE',
        1,
        1_000_000,
        'dispatch_configuration',
        'Invalid dispatch capacity configuration.',
      ) ??
      DEFAULT_WORKSPACE_MAX_ACTIVE;
    const workspaceMaxQueued =
      executionInput.workspaceMaxQueued ??
      parseOptionalIntEnv(
        this.providerEnv,
        'MR_WORKSPACE_MAX_QUEUED',
        0,
        1_000_000,
        'dispatch_configuration',
        'Invalid dispatch capacity configuration.',
      ) ??
      DEFAULT_WORKSPACE_MAX_QUEUED;
    const providerMaxActive =
      executionInput.providerMaxActive ??
      parseOptionalIntEnv(
        this.providerEnv,
        'MR_PROVIDER_MAX_ACTIVE',
        1,
        1_000_000,
        'dispatch_configuration',
        'Invalid dispatch capacity configuration.',
      ) ??
      DEFAULT_PROVIDER_MAX_ACTIVE;
    const providerMaxQueued =
      executionInput.providerMaxQueued ??
      parseOptionalIntEnv(
        this.providerEnv,
        'MR_PROVIDER_MAX_QUEUED',
        0,
        1_000_000,
        'dispatch_configuration',
        'Invalid dispatch capacity configuration.',
      ) ??
      DEFAULT_PROVIDER_MAX_QUEUED;
    this.execution = {
      ...executionInput,
      workspaceMaxActive,
      workspaceMaxQueued,
      providerMaxActive,
      providerMaxQueued,
    };
    for (const [name, value] of Object.entries({
      workspaceMaxActive,
      workspaceMaxQueued,
      providerMaxActive,
      providerMaxQueued,
    }))
      if (
        !Number.isSafeInteger(value) ||
        value < (name.endsWith('Active') ? 1 : 0) ||
        value > 1_000_000
      )
        throw new EngineError(
          'dispatch_configuration',
          'Invalid dispatch capacity configuration.',
          503,
        );
    const cooldownInput = options.managedCooldown ?? {};
    const quotaBaseMs = cooldownInput.quotaBaseMs ?? DEFAULT_QUOTA_COOLDOWN_BASE_MS;
    const quotaMaxMs = cooldownInput.quotaMaxMs ?? DEFAULT_QUOTA_COOLDOWN_MAX_MS;
    const rateLimitBaseMs = cooldownInput.rateLimitBaseMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_BASE_MS;
    const rateLimitMaxMs = cooldownInput.rateLimitMaxMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MAX_MS;
    if (
      !Number.isSafeInteger(quotaBaseMs) ||
      quotaBaseMs < 1 ||
      !Number.isSafeInteger(quotaMaxMs) ||
      quotaMaxMs < quotaBaseMs ||
      !Number.isSafeInteger(rateLimitBaseMs) ||
      rateLimitBaseMs < 1 ||
      !Number.isSafeInteger(rateLimitMaxMs) ||
      rateLimitMaxMs < rateLimitBaseMs
    )
      throw new EngineError(
        'invalid_cooldown_options',
        'Managed cooldown windows must be positive integer milliseconds with base <= max.',
        503,
      );
    this.managedCooldownConfig = {
      enabled: cooldownInput.enabled ?? true,
      quotaBaseMs,
      quotaMaxMs,
      rateLimitBaseMs,
      rateLimitMaxMs,
    };
    const configuredDeprioritizedRoutes =
      options.deprioritizedRouteIds ??
      parseOptionalCsvEnv(this.providerEnv, 'OPENGEN_DEPRIORITIZED_ROUTES');
    this.staticDeprioritizedRouteIds = new Set(
      configuredDeprioritizedRoutes.map(
        (id) => resolveCatalogRoute(this.catalog, id)?.route.id ?? id,
      ),
    );
    this.staticDeprioritizedDeploymentIds = new Set(
      options.deprioritizedDeploymentIds ??
        parseOptionalCsvEnv(this.providerEnv, 'OPENGEN_DEPRIORITIZED_DEPLOYMENTS'),
    );
    this.worldSessions = new WorldSessionController({
      pool: this.pool,
      catalog: this.catalog,
      adapters: this.worldSessionAdapters,
      injectedAdapters: Boolean(
        options.worldSessionAdapters !== undefined || this.injectedAdapters,
      ),
      adapterCredentialIdentity: options.adapterCredentialIdentity,
      vaultKey: this.vaultKey,
      providerEnv: this.providerEnv,
      providerFetch: this.providerFetch,
      publicOrigin: this.publicOrigin,
      providerExecutionEnabled: this.providerExecutionEnabled,
      executionScope: this.executionScope,
      commercialHooks: this.commercialHooks,
      events: this.events,
      storage: this.storage,
      readPublicInput: options.inputDownloader,
      accounts: this.accounts,
      planGeneration: (input, opts) => this.generationPlan(input, opts),
      clock: options.worldSessionClock,
      creatingTtlMs: options.worldSessionCreatingTtlMs,
      byokUnknownSubmissionTimeoutMs: this.byokUnknownSubmissionTimeoutMs,
      deferredBillingFallbackMs: this.deferredBillingFallbackMs,
      workspaceMaxActive: options.worldSessionWorkspaceMaxActive,
      providerMaxActive: options.worldSessionProviderMaxActive,
      supplyId: this.execution.supplyId,
    });
  }

  private buildTerminalFailureObservation(
    row: JobRow,
    status: 'failed' | 'cancelled',
    hasProviderCostEvidence: boolean,
  ): TerminalFailureObservation {
    const structured = normalizeJobError(row.execution_error);
    const derivedCategory =
      structured?.category === 'invalid_input' ? 'invalid' : (structured?.category ?? 'unknown');
    return {
      jobId: row.id,
      routeId: row.route_snapshot.id,
      adapter: row.route_snapshot.adapter ?? null,
      status,
      failureCategory: status === 'failed' ? (row.failure_category ?? derivedCategory) : null,
      errorCode: structured?.code ?? null,
      providerCode: structured?.providerCode ?? null,
      settled: row.settled_micros !== undefined && row.settled_micros !== null,
      hasCostEvidence:
        hasProviderCostEvidence ||
        (row.fee_cost_evidence !== undefined && row.fee_cost_evidence !== null) ||
        (row.upstream_cost_micros !== undefined && row.upstream_cost_micros !== null),
      billingPollPending: Boolean(row.billing_poll_pending),
    };
  }

  private emitTerminalFailure(observation: TerminalFailureObservation | null): void {
    if (!observation || !this.onTerminalFailure) return;
    try {
      const result: unknown = this.onTerminalFailure(observation);
      if (
        result !== null &&
        (typeof result === 'object' || typeof result === 'function') &&
        typeof (result as PromiseLike<unknown>).then === 'function'
      ) {
        void Promise.resolve(result).catch(() => {
          // Non-critical failure observability must never cause unhandled rejections.
        });
      }
    } catch {
      // Non-critical failure observability must never disrupt job persistence or worker loops.
    }
  }

  private emitPollUnavailable(observation: PollUnavailableObservation): void {
    if (!this.onPollUnavailable) return;
    try {
      const result: unknown = this.onPollUnavailable(observation);
      if (
        result !== null &&
        (typeof result === 'object' || typeof result === 'function') &&
        typeof (result as PromiseLike<unknown>).then === 'function'
      ) {
        void Promise.resolve(result).catch(() => {
          // Non-critical poll observability must never cause unhandled rejections.
        });
      }
    } catch {
      // Non-critical poll observability must never disrupt worker loops.
    }
  }

  private resolvePollDelayMs(attemptStartedAtMs?: number | null): number {
    if (this.pollIntervalMs !== null) return this.pollIntervalMs;
    const elapsedMs =
      typeof attemptStartedAtMs === 'number' && Number.isFinite(attemptStartedAtMs)
        ? Math.max(0, Date.now() - attemptStartedAtMs)
        : 0;
    return progressivePollDelayMs(elapsedMs);
  }

  private resolvePollErrorDelayMs(
    attemptStartedAtMs?: number | null,
    retryAfterMs?: number,
  ): number {
    if (this.pollIntervalMs !== null) return this.pollIntervalMs;
    const elapsedMs =
      typeof attemptStartedAtMs === 'number' && Number.isFinite(attemptStartedAtMs)
        ? Math.max(0, Date.now() - attemptStartedAtMs)
        : 0;
    return pollErrorBackoffMs(elapsedMs, retryAfterMs);
  }

  async initialize(): Promise<void> {
    const migrations = this.migrationProvider
      ? await this.migrationProvider()
      : await loadCoreMigrations();
    const seen = new Set<string>();
    for (const entry of migrations) {
      if (!entry.name || seen.has(entry.name))
        throw new Error('Migration manifest must be unique.');
      seen.add(entry.name);
    }
    await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('media-router-schema'))");
      await client.query(
        'CREATE TABLE IF NOT EXISTS mr_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())',
      );
      for (const { name, sql } of migrations) {
        const checksum = createHash('sha256').update(sql).digest('hex');
        const applied = (
          await client.query('SELECT checksum FROM mr_migrations WHERE name=$1', [name])
        ).rows[0];
        if (applied) {
          if (applied.checksum !== checksum)
            throw new Error(
              `Applied migration ${name} changed; restore original and add a forward migration.`,
            );
          continue;
        }
        await client.query(sql);
        await client.query('INSERT INTO mr_migrations(name,checksum) VALUES($1,$2)', [
          name,
          checksum,
        ]);
      }
      this.hasFeeColumns = await this.detectFeeColumns(client);
      this.hasManagedCooldownTable = await this.detectManagedCooldownTable(client);
      this.hasWorkerControlTable = await this.detectTableExists(client, 'mr_worker_control');
      this.hasMediaTasksTable = await this.detectTableExists(client, 'mr_media_tasks');
    });
  }

  private async detectTableExists(
    queryable: Pick<PoolClient, 'query'>,
    tableName: string,
  ): Promise<boolean> {
    const { rows } = await queryable.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM information_schema.tables
          WHERE table_schema = current_schema()
            AND table_name = $1
       ) AS exists`,
      [tableName],
    );
    return Boolean(rows[0]?.exists);
  }

  private async supportsWorkerControlTable(
    queryable: Pick<PoolClient, 'query'> = this.pool,
  ): Promise<boolean> {
    if (this.hasWorkerControlTable !== null) return this.hasWorkerControlTable;
    this.hasWorkerControlTable = await this.detectTableExists(queryable, 'mr_worker_control');
    return this.hasWorkerControlTable;
  }

  private async supportsMediaTasksTable(
    queryable: Pick<PoolClient, 'query'> = this.pool,
  ): Promise<boolean> {
    if (this.hasMediaTasksTable !== null) return this.hasMediaTasksTable;
    this.hasMediaTasksTable = await this.detectTableExists(queryable, 'mr_media_tasks');
    return this.hasMediaTasksTable;
  }

  private async isWorkerDraining(
    queryable: Pick<PoolClient, 'query'> = this.pool,
    options?: { lockShare?: boolean },
  ): Promise<boolean> {
    if (!(await this.supportsWorkerControlTable(queryable))) return false;
    const lockClause = options?.lockShare ? ' FOR SHARE' : '';
    const { rows } = await queryable.query<{ draining: boolean }>(
      `SELECT (drain_until IS NOT NULL AND drain_until > clock_timestamp()) AS draining
         FROM mr_worker_control
        WHERE id = 1${lockClause}`,
    );
    return Boolean(rows[0]?.draining);
  }

  private async detectManagedCooldownTable(queryable: Pick<PoolClient, 'query'>): Promise<boolean> {
    const { rows } = await queryable.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
           FROM information_schema.tables
          WHERE table_schema = current_schema()
            AND table_name = 'mr_managed_route_cooldowns'
       ) AS exists`,
    );
    return Boolean(rows[0]?.exists);
  }

  private async supportsManagedCooldownTable(
    queryable: Pick<PoolClient, 'query'> = this.pool,
  ): Promise<boolean> {
    if (this.hasManagedCooldownTable !== null) return this.hasManagedCooldownTable;
    this.hasManagedCooldownTable = await this.detectManagedCooldownTable(queryable);
    return this.hasManagedCooldownTable;
  }

  private managedSupplyIdFor(route: Route, deployment: Deployment, workspaceId = ''): string {
    return (
      this.execution.supplyId?.({ workspaceId, route, deployment, billing: 'managed' }) ??
      `operator:${deployment.credentialEnv ?? deployment.providerId}`
    );
  }

  private async recordManagedCooldown(row: JobRow, providerCode: string): Promise<void> {
    if (
      !this.managedCooldownConfig.enabled ||
      row.input.billing === 'byok' ||
      !AUTOMATIC_FAILOVER_PROVIDER_CODES.has(providerCode)
    )
      return;
    try {
      if (!(await this.supportsManagedCooldownTable(this.pool))) return;
      const isSupplyWide = SUPPLY_COOLDOWN_PROVIDER_CODES.has(providerCode);
      const scopeKind = isSupplyWide ? 'supply' : 'route';
      const scopeKey = isSupplyWide
        ? `supply:${this.managedSupplyIdFor(row.route_snapshot, row.deployment_snapshot, row.workspace_id)}`
        : `route:${row.route_snapshot.id}`;
      const baseMs = isSupplyWide
        ? this.managedCooldownConfig.quotaBaseMs
        : this.managedCooldownConfig.rateLimitBaseMs;
      const maxMs = isSupplyWide
        ? this.managedCooldownConfig.quotaMaxMs
        : this.managedCooldownConfig.rateLimitMaxMs;
      const resetWindowMs = maxMs * 2;
      await this.pool.query(
        `INSERT INTO mr_managed_route_cooldowns (
           scope_key, scope_kind, provider_code, consecutive_rejections,
           cooldown_until, last_rejected_at, updated_at
         )
         VALUES (
           $1, $2, $3, 1,
           now() + ($4::double precision * interval '1 millisecond'),
           now(), now()
         )
         ON CONFLICT (scope_key) DO UPDATE SET
           scope_kind = EXCLUDED.scope_kind,
           provider_code = EXCLUDED.provider_code,
           consecutive_rejections = CASE
             WHEN mr_managed_route_cooldowns.last_rejected_at < now() - ($6::double precision * interval '1 millisecond')
               THEN 1
             ELSE LEAST(mr_managed_route_cooldowns.consecutive_rejections + 1, 10)
           END,
           cooldown_until = now() + (
             LEAST(
               $5::double precision,
               $4::double precision * POWER(
                 2::double precision,
                 CASE
                   WHEN mr_managed_route_cooldowns.last_rejected_at < now() - ($6::double precision * interval '1 millisecond')
                     THEN 0
                   ELSE LEAST(mr_managed_route_cooldowns.consecutive_rejections, 9)
                 END
               )
             ) * interval '1 millisecond'
           ),
           last_rejected_at = now(),
           updated_at = now()`,
        [scopeKey, scopeKind, providerCode, baseMs, maxMs, resetWindowMs],
      );
    } catch {
      // Cooldown bookkeeping must never interrupt rejection handling or settlement.
    }
  }

  private async clearManagedCooldown(
    queryable: Pick<PoolClient, 'query'>,
    row: JobRow,
  ): Promise<void> {
    if (!this.managedCooldownConfig.enabled || row.input.billing === 'byok') return;
    if (!(await this.supportsManagedCooldownTable(queryable))) return;
    const keys = [
      `route:${row.route_snapshot.id}`,
      `supply:${this.managedSupplyIdFor(row.route_snapshot, row.deployment_snapshot, row.workspace_id)}`,
    ];
    await queryable.query(
      'DELETE FROM mr_managed_route_cooldowns WHERE scope_key = ANY($1::text[])',
      [keys],
    );
  }

  private async activeDeprioritizedManagedRouteIds(
    queryable: Pick<PoolClient, 'query'> = this.pool,
    workspaceId = '',
  ): Promise<Set<string>> {
    const out = new Set<string>(this.staticDeprioritizedRouteIds);
    if (this.staticDeprioritizedDeploymentIds.size > 0) {
      for (const route of this.catalog.routes) {
        if (this.staticDeprioritizedDeploymentIds.has(route.deploymentId)) {
          out.add(route.id);
        }
      }
    }
    if (!this.managedCooldownConfig.enabled) return out;
    if (!(await this.supportsManagedCooldownTable(queryable))) return out;
    const { rows } = await queryable.query<{ scope_key: string; scope_kind: string }>(
      'SELECT scope_key, scope_kind FROM mr_managed_route_cooldowns WHERE cooldown_until > now()',
    );
    const activeSupplies = new Set<string>();
    for (const row of rows) {
      if (row.scope_kind === 'route' && row.scope_key.startsWith('route:')) {
        out.add(row.scope_key.slice('route:'.length));
      } else if (row.scope_kind === 'supply' && row.scope_key.startsWith('supply:')) {
        activeSupplies.add(row.scope_key.slice('supply:'.length));
      }
    }
    if (activeSupplies.size > 0) {
      const deploymentsById = new Map(this.catalog.deployments.map((d) => [d.id, d]));
      for (const route of this.catalog.routes) {
        const deployment = deploymentsById.get(route.deploymentId);
        if (!deployment) continue;
        if (activeSupplies.has(this.managedSupplyIdFor(route, deployment, workspaceId))) {
          out.add(route.id);
        }
      }
    }
    return out;
  }

  private async detectFeeColumns(queryable: Pick<PoolClient, 'query'>): Promise<boolean> {
    const { rows } = await queryable.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'mr_jobs'
          AND column_name IN ('fee_admission', 'fee_settlement', 'fee_cost_evidence')`,
    );
    return Number(rows[0]?.count ?? 0) === 3;
  }

  private async supportsFeeColumns(
    queryable: Pick<PoolClient, 'query'> = this.pool,
  ): Promise<boolean> {
    if (this.hasFeeColumns !== null) return this.hasFeeColumns;
    this.hasFeeColumns = await this.detectFeeColumns(queryable);
    return this.hasFeeColumns;
  }

  async close(): Promise<void> {
    if (this.statusPool === this.pool) {
      await this.pool.end();
      return;
    }
    await Promise.all([this.pool.end(), this.statusPool.end()]);
  }

  private assertProviderExecutionEnabled(): void {
    if (!this.providerExecutionEnabled)
      throw new EngineError(
        'provider_execution_disabled',
        'Provider execution is disabled on this runtime.',
        503,
      );
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    return withPoolClient(this.pool, async (client, state) => {
      let inTx = false;
      try {
        try {
          await client.query('BEGIN');
          inTx = true;
        } catch (error) {
          state.markBroken(error);
          throw error;
        }
        const result = await operation(client);
        await client.query('COMMIT');
        inTx = false;
        return result;
      } catch (error) {
        if (inTx && !state.hasClientError()) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            state.markBroken(rollbackError);
          }
        }
        throw error;
      }
    });
  }

  /** Operator bootstrap only: repeated calls never mint additional credit. */
  private async privateJobRow(workspaceId: string, id: string): Promise<JobRow | null> {
    validateId(id);
    return (
      (
        await this.pool.query<JobRow>('SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2', [
          workspaceId,
          id,
        ])
      ).rows[0] ?? null
    );
  }
  private async internalJob(workspaceId: string, id: string): Promise<Job | null> {
    const row = await this.privateJobRow(workspaceId, id);
    return row ? job(row) : null;
  }
  private credentialScope(row: JobRow): AttemptCredentialScope {
    return {
      workspaceId: row.workspace_id,
      jobId: row.id,
      attempt: row.attempt_count,
      deployment: row.deployment_snapshot,
      billing: row.input.billing,
    };
  }
  /** Same claim transaction after inserting mr_attempts and before external submit. */
  private async freezeAttemptCredentials(client: PoolClient, row: JobRow): Promise<void> {
    await this.attemptCredentials.freeze(client, this.credentialScope(row));
  }
  /** Private revision identity, distinct from a stable logical capacity supply/account ID. */
  async getAttemptCredentialIdentity(workspaceId: string, id: string): Promise<string> {
    const row = await this.privateJobRow(workspaceId, id);
    if (!row) throw new EngineError('not_found', 'Generation not found.', 404);
    const identity = await this.attemptCredentials.identity(this.credentialScope(row));
    if (!identity)
      throw new EngineError(
        'original_credentials_unavailable',
        'The original provider credential identity is unavailable.',
        409,
      );
    return identity;
  }
  private resultAttempt(row: JobRow) {
    return {
      attemptCount: row.attempt_count,
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
      upstreamId: row.upstream_id,
    };
  }
  private assertResultAttempt(
    row: JobRow,
    expected?: {
      attemptCount: number;
      routeId: string;
      deploymentId: string;
      upstreamId?: string | null;
      leaseUntil?: Date | null;
      requireLeaseMatch?: boolean;
    },
  ) {
    if (
      expected &&
      (expected.attemptCount !== row.attempt_count ||
        expected.routeId !== row.route_snapshot.id ||
        expected.deploymentId !== row.deployment_snapshot.id ||
        (expected.upstreamId !== undefined && expected.upstreamId !== row.upstream_id))
    )
      throw new EngineError(
        'result_attempt_mismatch',
        'The provider attempt changed; old output was not applied.',
        409,
      );
    if (
      expected?.requireLeaseMatch &&
      (!(expected.leaseUntil instanceof Date) ||
        !(row.lease_until instanceof Date) ||
        expected.leaseUntil.getTime() !== row.lease_until.getTime())
    )
      throw new EngineError(
        'result_lease_mismatch',
        'The worker lease changed; recovery result was not applied.',
        409,
      );
  }
  private async deliveryScope(row: JobRow, allowLegacyPublic = false): Promise<DeliveryScope> {
    let identity: string | null = null;
    try {
      identity = await this.attemptCredentials.identity(this.credentialScope(row));
      if (!identity && !allowLegacyPublic)
        throw new EngineError(
          'original_credentials_unavailable',
          'The original provider credential identity is unavailable.',
          409,
        );
    } catch (error) {
      if (!allowLegacyPublic) throw error;
    }
    return {
      workspaceId: row.workspace_id,
      jobId: row.id,
      attempt: row.attempt_count,
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
      upstreamId: row.upstream_id,
      providerConnectionId: identity,
    };
  }
  private async scopedDeliveryRow(scope: DeliveryScope): Promise<JobRow> {
    const row = await this.privateJobRow(scope.workspaceId, scope.jobId);
    if (
      !row ||
      row.attempt_count !== scope.attempt ||
      row.route_snapshot.id !== scope.routeId ||
      row.deployment_snapshot.id !== scope.deploymentId ||
      row.upstream_id !== scope.upstreamId
    )
      throw new EngineError(
        'delivery_attempt_mismatch',
        'The original delivery attempt is unavailable.',
        409,
      );
    if (
      scope.providerConnectionId &&
      (await this.attemptCredentials.identity(this.credentialScope(row))) !==
        scope.providerConnectionId
    )
      throw new EngineError(
        'original_credentials_unavailable',
        'The original provider credential identity is unavailable.',
        409,
      );
    return row;
  }
  private async adaptersForAttempt(
    row: JobRow,
    captureOutputs: CaptureProviderOutputs = this.captureProviderOutputs,
    client: Pick<PoolClient, 'query'> | Pool = this.pool,
  ): Promise<ProviderAdapter[]> {
    this.assertProviderExecutionEnabled();
    const credential = await this.attemptCredentials.read(this.credentialScope(row), client);
    return credential.kind === 'injected'
      ? this.adapters
      : createDefaultAdapters({
          env: credential.env,
          fetch: this.providerFetch,
          captureOutputs,
          storeOutput: this.storage ? (input) => this.storage!.putOutput(input) : undefined,
        });
  }
  private async adaptersForDeployment(
    row: JobRow,
    deployment: Deployment,
  ): Promise<ProviderAdapter[]> {
    this.assertProviderExecutionEnabled();
    const credential = await this.attemptCredentials.readAdmission({
      ...this.credentialScope(row),
      deployment,
    });
    return credential.kind === 'injected'
      ? this.adapters
      : createDefaultAdapters({
          env: credential.env,
          fetch: this.providerFetch,
          captureOutputs: this.captureProviderOutputs,
          storeOutput: this.storage ? (input) => this.storage!.putOutput(input) : undefined,
        });
  }
  private readonly captureProviderOutputs: CaptureProviderOutputs = async (context, sources) => {
    if (!context.workspaceId || !context.attempt)
      throw new EngineError('delivery_attempt_mismatch', 'Missing original attempt context.', 409);
    const row = await this.privateJobRow(context.workspaceId, context.jobId);
    if (
      !row ||
      row.attempt_count !== context.attempt ||
      row.route_snapshot.id !== context.route.id ||
      row.deployment_snapshot.id !== context.deployment.id ||
      (context.upstreamId ?? null) !== row.upstream_id
    )
      throw new EngineError(
        'delivery_attempt_mismatch',
        'The provider output does not belong to the current original attempt.',
        409,
      );
    const scope = await this.deliveryScope(row);
    if (context.providerConnectionId !== scope.providerConnectionId)
      throw new EngineError(
        'original_credentials_unavailable',
        'The original provider connection changed.',
        409,
      );
    const receipts = (await this.delivery.receipts(scope.workspaceId, scope.jobId)).filter(
      (item) => item.attempt === scope.attempt,
    );
    // Poll replays can return a fresh URL for the same task. Retained descriptors
    // stay immutable; only the controlled refresh lookup can replace an unretained URL.
    if (
      receipts.some(
        (item) =>
          item.route_id !== scope.routeId ||
          item.deployment_id !== scope.deploymentId ||
          item.upstream_id !== scope.upstreamId ||
          item.provider_connection_id !== scope.providerConnectionId,
      ) ||
      (receipts.length &&
        (receipts.length !== sources.length ||
          receipts.some((item, index) => item.media_type !== sources[index]?.mediaType)))
    )
      throw new EngineError(
        'delivery_receipt_conflict',
        'The original output package changed; it was not replaced.',
        409,
      );
    if (!receipts.length) await this.delivery.capture(scope, sources);
    return []; // Delivery recovery is independent from provider outcome and money.
  };
  private async downloadDelivery(
    source: Extract<DeliverySource, { kind: 'url' }>,
    scope: DeliveryScope,
  ): Promise<Buffer> {
    this.assertProviderExecutionEnabled();
    const row = await this.scopedDeliveryRow(scope);
    // Legacy original public capabilities can be ingested without inventing an
    // account identity. No credentials or refresh are allowed for that unknown.
    if (!scope.providerConnectionId) return (await readPublicAsset(source.url)).bytes;
    const credential = await this.attemptCredentials.read(this.credentialScope(row));
    if (row.deployment_snapshot.providerId === 'replicate') {
      const key = credential.env.REPLICATE_API_TOKEN;
      if (!key) throw new Error('Original media credential unavailable.');
      return (
        await readPublicAsset(source.url, {
          headers: { Authorization: `Bearer ${key}` },
          credentialHosts: ['.replicate.delivery'],
        })
      ).bytes;
    }
    if (
      row.deployment_snapshot.providerId === 'meta' &&
      new URL(source.url).hostname.toLowerCase() === 'api.meta.ai'
    ) {
      const key = credential.env.META_API_KEY || credential.env.MODEL_API_KEY;
      if (!key) throw new Error('Original media credential unavailable.');
      return (
        await readPublicAsset(source.url, {
          headers: { Authorization: `Bearer ${key}` },
          credentialHosts: ['api.meta.ai'],
        })
      ).bytes;
    }
    if (row.deployment_snapshot.providerId === 'fal' && isFalRestrictedAssetUrl(source.url)) {
      const key = falDeliveryApiKey(row.deployment_snapshot.id, credential.env);
      if (!key) throw new Error('Original media credential unavailable.');
      const capability = await exchangeFalCdnReadToken({
        apiKey: key,
        assetUrl: source.url,
      });
      return (await readPublicAsset(source.url, capability.readOptions)).bytes;
    }
    return (await readPublicAsset(source.url, { mediaType: source.mediaType })).bytes;
  }
  private async refreshDelivery(
    scope: DeliveryScope,
    slot: number,
  ): Promise<Extract<DeliverySource, { kind: 'url' }>> {
    this.assertProviderExecutionEnabled();
    const row = await this.scopedDeliveryRow(scope);
    if (!scope.upstreamId || !scope.providerConnectionId)
      throw new Error('Original source cannot be refreshed.');
    let captured: DeliverySource[] = [];
    const adapters = await this.adaptersForAttempt(row, async (_context, sources) => {
      captured = sources;
      return [];
    });
    const adapter = adapters.find((value) => value.id === row.route_snapshot.adapter);
    if (!adapter) throw new Error('Original provider unavailable.');
    this.assertProviderExecutionEnabled();
    const draftHasVideoInput = row.input.input.draftJobId
      ? this.draftHasVideoInputFromRow(
          await this.privateJobRow(row.workspace_id, row.input.input.draftJobId),
        )
      : undefined;
    const result = await adapter.poll({
      jobId: row.id,
      workspaceId: row.workspace_id,
      attempt: row.attempt_count,
      attemptStartedAt: await this.attemptStartedAt(row),
      providerConnectionId: scope.providerConnectionId,
      input: row.input,
      route: row.route_snapshot,
      deployment: row.deployment_snapshot,
      upstreamId: scope.upstreamId,
      pollPurpose: 'refresh',
      ...(draftHasVideoInput !== undefined ? { draftHasVideoInput } : {}),
    });
    if (result.status !== 'succeeded') throw new Error('Original output is unavailable.');
    const source =
      captured[slot] ??
      (result.outputs?.[slot]
        ? {
            kind: 'url' as const,
            url: result.outputs[slot]!.url,
            mediaType: result.outputs[slot]!.mediaType,
            refreshable: true,
          }
        : undefined);
    if (!source || source.kind !== 'url') throw new Error('Original output is unavailable.');
    return source;
  }
  private async deliveryResultInTransaction(client: PoolClient, row: JobRow) {
    const receipts = await client.query(
      'SELECT id,route_id,deployment_id,upstream_id FROM mr_output_receipts WHERE job_id=$1 AND attempt=$2 ORDER BY slot FOR SHARE',
      [row.id, row.attempt_count],
    );
    if (!receipts.rowCount) return undefined;
    if (
      receipts.rows.some(
        (item) =>
          item.route_id !== row.route_snapshot.id ||
          item.deployment_id !== row.deployment_snapshot.id ||
          item.upstream_id !== row.upstream_id,
      )
    )
      throw new EngineError(
        'delivery_attempt_mismatch',
        'The original output attempt changed.',
        409,
      );
    // Use the checked-out client: no nested pool checkout while the job/receipt
    // locks are held. The result method performs SQL reads only.
    const view = new DeliveryStore({
      query: client.query.bind(client),
      transaction: async (operation) => operation(client),
    });
    return view.result({
      workspaceId: row.workspace_id,
      jobId: row.id,
      attempt: row.attempt_count,
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
      upstreamId: row.upstream_id,
    });
  }
  /** Accepted receipt work only; never a new attempt, submit, or reservation. For managed catalog routes without an active billing poll (or after the deferred-billing grace window), verified delivery settles the customer wallet at the frozen listed price. */
  async recoverDeliveryOnce(): Promise<boolean> {
    if (!this.providerExecutionEnabled) return false;
    const sweptPurged = (await this.delivery.expire()) > 0;
    const recovered = (await this.delivery.recoverOne()) || sweptPurged;
    const candidate = (
      await this.pool
        .query<JobRow>(`SELECT j.* FROM mr_jobs j WHERE j.status='succeeded' AND j.outputs_purged_at IS NULL AND EXISTS(
      SELECT 1 FROM mr_output_receipts r WHERE r.job_id=j.id AND r.workspace_id=j.workspace_id AND r.attempt=j.attempt_count
      AND r.route_id=j.route_snapshot->>'id' AND r.deployment_id=j.deployment_snapshot->>'id' AND r.upstream_id IS NOT DISTINCT FROM j.upstream_id
      AND (j.delivery_updated_at IS NULL OR r.updated_at>j.delivery_updated_at)) ORDER BY j.updated_at,j.id LIMIT 1`)
    ).rows[0];
    if (!candidate) return recovered;
    const deferredBilling =
      candidate.settled_micros === null && isOpaqueBillingRoute(candidate.route_snapshot)
        ? await this.attemptDeferredBillingIntent(candidate)
        : 'disabled';
    await this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
        candidate.workspace_id,
      ]);
      const row = (
        await client.query<JobRow>(
          'SELECT * FROM mr_jobs WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
          [candidate.id, candidate.workspace_id],
        )
      ).rows[0];
      if (
        !row ||
        row.status !== 'succeeded' ||
        row.outputs_purged_at ||
        row.attempt_count !== candidate.attempt_count ||
        row.route_snapshot.id !== candidate.route_snapshot.id ||
        row.deployment_snapshot.id !== candidate.deployment_snapshot.id ||
        row.upstream_id !== candidate.upstream_id
      )
        return;
      const result = await this.deliveryResultInTransaction(client, row);
      if (!result) return;
      await client.query(
        'UPDATE mr_jobs SET outputs=$2,delivery_status=$3,delivery_errors=$4,output_evidence=$5,delivery_updated_at=clock_timestamp(),updated_at=now() WHERE id=$1',
        [
          row.id,
          JSON.stringify(result.outputs),
          result.deliveryStatus,
          JSON.stringify(result.deliveryErrors),
          JSON.stringify(result.outputEvidence),
        ],
      );
      const pending = Boolean(
        (
          await client.query(
            "SELECT 1 FROM mr_output_receipts WHERE job_id=$1 AND attempt=$2 AND state='pending' LIMIT 1",
            [row.id, row.attempt_count],
          )
        ).rowCount,
      );
      const error =
        result.deliveryStatus === 'available'
          ? null
          : pending
            ? jobError('delivery_unavailable')
            : jobError(
                result.deliveryStatus === 'expired' ? 'delivery_expired' : 'delivery_failed',
              );
      await client.query(
        'UPDATE mr_jobs SET execution_progress=$2,execution_error=$3,error=$4 WHERE id=$1',
        [
          row.id,
          JSON.stringify({
            phase: pending ? 'delivery' : 'complete',
            percent: null,
            source: 'gateway',
            observedAt: new Date().toISOString(),
          }),
          error ? JSON.stringify(error) : null,
          error?.message ?? null,
        ],
      );
      if (result.deliveryStatus === 'available' || result.deliveryStatus === 'partial') {
        await this.emitJobDeliveryReadyInTransaction(client, row, result.deliveryStatus);
      }
      if (result.deliveryStatus === 'available' && row.settled_micros === null) {
        if (deferredBilling === 'unknown' && row.upstream_id && !row.billing_poll_pending) {
          // Keep tariff/exact billing retryable once the credential store recovers,
          // without leaving delivery_updated_at stale or starving other receipts.
          await client.query(
            "UPDATE mr_jobs SET billing_poll_pending=true,next_poll_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1",
            [row.id],
          );
        } else {
          const rowWithRecoveredDelivery: JobRow = {
            ...row,
            outputs: result.outputs,
            output_evidence: result.outputEvidence,
          };
          const recoveryMeta = { transientReadFailed: false };
          const settled = await this.trySettleVerifiedDeliveryListedPrice(
            client,
            rowWithRecoveredDelivery,
            result.deliveryStatus,
            row.billing_poll_pending || deferredBilling !== 'disabled',
            recoveryMeta,
          );
          const isSeedAudioRetryable =
            row.route_snapshot.modelId === 'bytedance/seed-audio-1.5' &&
            recoveryMeta.transientReadFailed;
          const isRunwaySeedanceRetryable =
            row.route_snapshot.adapter === 'runway' &&
            (row.route_snapshot.upstreamModelId === 'seedance2_6' ||
              row.route_snapshot.upstreamModelId === 'seedance2_5' ||
              row.route_snapshot.upstreamModelId === 'seedance2_5_flash');
          if (
            !settled &&
            !row.billing_poll_pending &&
            (!row.fee_admission ||
              row.route_snapshot.modelId === 'kling/kling-4.5-preview' ||
              isRunwaySeedanceRetryable ||
              isSeedAudioRetryable) &&
            (row.input.billing ?? 'managed') === 'managed' &&
            deferredBilling === 'disabled' &&
            row.upstream_id &&
            isListedPriceFallbackRoute(row.route_snapshot, row.deployment_snapshot) &&
            !(await this.commercialHooks?.agedCostRelief?.hasRelief(
              client,
              row.workspace_id,
              row.id,
            ))
          ) {
            await client.query(
              "UPDATE mr_jobs SET billing_poll_pending=true,next_poll_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1",
              [row.id],
            );
          }
        }
      }
    });
    return true;
  }
  /** Existing provider URLs are private recovery data, never a customer fallback.
   * Ingest an old original capability without guessing credentials or refreshing it. */
  private async checkpointLegacyOutputsOnce(): Promise<boolean> {
    const row = (
      await this.pool
        .query<JobRow>(`SELECT j.* FROM mr_jobs j WHERE j.status='succeeded' AND j.attempt_count>0
      AND (j.delivery_status IS NULL OR j.delivery_status IN ('unverified','available'))
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(j.outputs) o WHERE NOT (o ? 'storageKey'))
      AND NOT EXISTS(SELECT 1 FROM mr_output_receipts r WHERE r.job_id=j.id AND r.attempt=j.attempt_count)
      ORDER BY j.created_at,j.id LIMIT 1`)
    ).rows[0];
    if (!row) return false;
    try {
      const scope = await this.deliveryScope(row, true);
      await this.delivery.capture(
        scope,
        row.outputs.map((output) =>
          output.storageKey
            ? {
                kind: 'owned' as const,
                storageKey: output.storageKey,
                mediaType: output.mediaType,
              }
            : {
                kind: 'url' as const,
                url: output.url,
                mediaType: output.mediaType,
                expiresAt: output.expiresAt,
                refreshable: false,
              },
        ),
      );
    } catch {
      await this.pool.query(
        `UPDATE mr_jobs SET delivery_status='failed',delivery_errors='[{"index":0,"code":"legacy_output_unavailable"}]',updated_at=now()
        WHERE id=$1 AND workspace_id=$2 AND attempt_count=$3 AND status='succeeded'`,
        [row.id, row.workspace_id, row.attempt_count],
      );
    }
    return true;
  }
  /** A durable terminal-output checkpoint proves this same render completed.
   * Fence against live worker leases so concurrent lanes never preempt an in-flight
   * attempt's authoritative cost or metadata before applyProviderResult commits. */
  private async reconcileCapturedCompletion(): Promise<boolean> {
    const row = await this.transaction(async (client) => {
      const candidate = (
        await client.query<JobRow>(
          `SELECT j.* FROM mr_jobs j
            WHERE j.status IN ('submitting','submission-unknown','running')
              AND (j.lease_until IS NULL OR j.lease_until < clock_timestamp())
              AND EXISTS(
                SELECT 1 FROM mr_output_receipts r
                WHERE r.job_id=j.id AND r.workspace_id=j.workspace_id AND r.attempt=j.attempt_count
                  AND r.route_id=j.route_snapshot->>'id' AND r.deployment_id=j.deployment_snapshot->>'id'
                  AND r.upstream_id IS NOT DISTINCT FROM j.upstream_id
              )
            ORDER BY j.created_at,j.id
            LIMIT 1
            FOR UPDATE OF j SKIP LOCKED`,
        )
      ).rows[0];
      if (!candidate) return null;
      return (
        (
          await client.query<JobRow>(
            "UPDATE mr_jobs SET lease_until=clock_timestamp()+($2 * interval '1 millisecond') WHERE id=$1 RETURNING *",
            [candidate.id, this.leaseMs],
          )
        ).rows[0] ?? null
      );
    });
    if (!row) return false;
    try {
      const deferredBilling = await this.attemptDeferredBillingIntent(row);
      await this.applyProviderResult(
        row.workspace_id,
        row.id,
        {
          status: 'succeeded',
          billedCostMicros: null,
          ...(deferredBilling === 'enabled' && row.upstream_id ? { retryAfterMs: 30_000 } : {}),
        },
        undefined,
        {
          ...this.resultAttempt(row),
          leaseUntil: row.lease_until,
          requireLeaseMatch: true,
        },
      );
      return true;
    } catch (error) {
      await this.pool
        .query(
          "UPDATE mr_jobs SET lease_until=NULL WHERE id=$1 AND workspace_id=$2 AND attempt_count=$3 AND date_trunc('milliseconds',lease_until)=$4::timestamptz AND status IN ('submitting','submission-unknown','running')",
          [row.id, row.workspace_id, row.attempt_count, row.lease_until],
        )
        .catch(() => {});
      if (error instanceof EngineError && error.code === 'result_lease_mismatch') return false;
      throw error;
    }
  }

  async ensureWorkspace(workspaceId: string, openingBalanceMicros = 0): Promise<Balance> {
    micros(openingBalanceMicros);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(workspaceId))
      throw new EngineError('invalid_workspace', 'Invalid workspace ID.');
    await this.transaction(async (client) => {
      const inserted = await client.query(
        'INSERT INTO mr_workspaces(id, available_micros) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id',
        [workspaceId, openingBalanceMicros],
      );
      if (inserted.rowCount)
        await client.query(
          "INSERT INTO mr_ledger(id,workspace_id,kind,amount_micros,available_delta_micros,reserved_delta_micros) VALUES($1,$2,'opening',$3,$3,0)",
          [randomUUID(), workspaceId, openingBalanceMicros],
        );
    });
    return this.getBalance(workspaceId);
  }

  async getBalance(workspaceId: string): Promise<Balance> {
    const { rows } = await this.pool.query(
      'SELECT available_micros,reserved_micros FROM mr_workspaces WHERE id=$1',
      [workspaceId],
    );
    if (!rows[0]) throw new EngineError('workspace_not_found', 'Workspace not found.', 404);
    return {
      availableMicros: Number(rows[0].available_micros),
      reservedMicros: Number(rows[0].reserved_micros),
      currency: 'USD',
    };
  }

  private scopeAllowsPrepared(
    input: GenerateInput,
    route: ExecutionScopeJob['route_snapshot'],
    manifest: InputManifestEntry[] = [],
  ): boolean {
    if (!executionScopeAllows(this.executionScope, route, input)) return false;
    if (this.executionScope.profile === 'unrestricted' || input.operation !== 'image-to-video')
      return true;
    const frame = manifest[0];
    return Boolean(
      manifest.length === 1 &&
      frame?.path === 'firstFrame' &&
      frame.type === 'image' &&
      frame.assetKey === input.input.firstFrame?.assetKey &&
      frame.mediaType === 'image/png' &&
      frame.sha256 === this.executionScope.firstFrameSha256,
    );
  }

  private async scopeAllowsQueued(
    query: Pick<PoolClient, 'query'>,
    row: ExecutionScopeJob,
  ): Promise<boolean> {
    if (!executionScopeAllows(this.executionScope, row.route_snapshot, row.input)) return false;
    if (this.executionScope.profile === 'unrestricted' || row.input.operation !== 'image-to-video')
      return true;
    try {
      const prepared = await this.ownedAssets?.admittedInputForJob(
        row.workspace_id,
        {
          jobId: row.id,
          requestHash: row.request_hash,
          input: row.input,
        },
        query,
      );
      return Boolean(
        prepared && this.scopeAllowsPrepared(prepared.input, row.route_snapshot, prepared.manifest),
      );
    } catch (error) {
      if (error instanceof AssetError && error.code === 'legacy_input_conflict') return false;
      throw error;
    }
  }

  private async executionScopeQueuePage(afterId: string | null, workspaceId?: string) {
    return (
      await this.pool.query<ExecutionScopeJob>(
        `SELECT j.id,j.workspace_id,j.request_hash,(j.input #- '{input,prompt}')-'metadata' AS input,
       jsonb_build_object('id',j.route_snapshot->'id','modelId',j.route_snapshot->'modelId',
         'deploymentId',j.route_snapshot->'deploymentId') AS route_snapshot
       FROM mr_jobs j WHERE j.status='queued'
       AND ($1::uuid IS NULL OR j.id>$1::uuid) AND ($2::text IS NULL OR j.workspace_id=$2)
       ORDER BY j.id LIMIT 32`,
        [afterId, workspaceId ?? null],
      )
    ).rows;
  }

  /** Hot-path existence only: bounded transfers, shared predicate, and stop at the first conflict. */
  async hasExecutionScopeConflict(): Promise<boolean> {
    if (this.executionScope.profile === 'unrestricted') return false;
    let afterId: string | null = null;
    for (;;) {
      const rows = await this.executionScopeQueuePage(afterId);
      for (const row of rows) if (!(await this.scopeAllowsQueued(this.pool, row))) return true;
      if (rows.length < 32) return false;
      afterId = rows[rows.length - 1]!.id;
    }
  }

  /** Explicit private operator inventory. It never changes requests, deadlines, holds or attempts. */
  async executionScopeConflicts(workspaceId?: string) {
    const conflicts: {
      jobId: string;
      workspaceId: string;
      routeId: string;
      operation: GenerateInput['operation'];
    }[] = [];
    if (this.executionScope.profile === 'unrestricted') return conflicts;
    let afterId: string | null = null;
    for (;;) {
      const rows = await this.executionScopeQueuePage(afterId, workspaceId);
      for (const row of rows)
        if (!(await this.scopeAllowsQueued(this.pool, row)))
          conflicts.push({
            jobId: row.id,
            workspaceId: row.workspace_id,
            routeId: row.route_snapshot.id,
            operation: row.input.operation,
          });
      if (rows.length < 32) return conflicts;
      afterId = rows[rows.length - 1]!.id;
    }
  }

  private async assertExecutionScopeTransition(): Promise<void> {
    if (await this.hasExecutionScopeConflict())
      throw new EngineError(
        'execution_scope_transition_required',
        'Queued work is outside the selected qualification scope. The operator must review the transition; original jobs and holds are unchanged.',
        503,
      );
  }

  private async qualificationFrameMatches(
    workspaceId: string,
    input: GenerateInput,
    manifest?: InputManifestEntry[],
  ): Promise<boolean> {
    if (this.executionScope.profile === 'unrestricted' || input.operation !== 'image-to-video')
      return true;
    const key = input.input.firstFrame?.assetKey;
    const fingerprint = this.executionScope.firstFrameSha256;
    if (!key || !fingerprint || !this.ownedAssets || !this.storage) return false;
    try {
      const owned = manifest
        ? manifest.length === 1 && manifest[0]?.assetKey === key
          ? manifest[0]
          : undefined
        : await this.ownedAssets.requireReady(workspaceId, key, 'image');
      if (!owned) return false;
      if (owned.mediaType !== 'image/png' || owned.sha256 !== fingerprint) return false;
      // Read the already-owned immutable object. This is not an import, decoder or provider call.
      const frozen = await this.storage.readInput(workspaceId, key);
      return (
        frozen.mediaType === 'image/png' &&
        frozen.sha256 === fingerprint &&
        frozen.size === owned.byteLength
      );
    } catch {
      return false;
    }
  }

  /** Read-only configuration evidence; no provider request or reservation is made. */
  async workspaceReadiness(workspaceId: string) {
    const balance = await this.getBalance(workspaceId);
    const billingHold = await (this.commercialHooks?.hasActiveBillingHold(this.pool, workspaceId) ??
      false);
    const byok = new Set<string>();
    const ownConflicts =
      this.executionScope.profile === 'unrestricted'
        ? 0
        : (await this.executionScopeConflicts(workspaceId)).length;
    for (const deployment of this.executionScope.profile === 'unrestricted'
      ? this.catalog.deployments
      : []) {
      const adapters = await this.deploymentAdapters(workspaceId, deployment, 'byok');
      for (const id of this.getExecutableRouteIds(undefined, adapters))
        if (
          this.catalog.routes.some(
            (route) => route.id === id && route.deploymentId === deployment.id,
          )
        )
          byok.add(id);
    }
    return {
      balance,
      billingHold,
      configuredRoutes: {
        managed: this.getExecutableRouteIds(),
        byok: [...byok],
      },
      ...(this.executionScope.profile === 'unrestricted'
        ? {}
        : {
            executionScope: {
              profile: this.executionScope.profile,
              queuedConflicts: ownConflicts,
              transitionBlocked: ownConflicts > 0 || (await this.hasExecutionScopeConflict()),
            },
          }),
    };
  }

  /** Lookup only: an uncertain client must never create a replacement paid submission. */
  async lookupJob(workspaceId: string, idempotencyKey: string): Promise<Job | null> {
    const { rows } = await this.pool.query(
      'SELECT id FROM mr_jobs WHERE workspace_id=$1 AND idempotency_key=$2',
      [workspaceId, idempotencyKey],
    );
    return rows[0] ? this.getJob(workspaceId, rows[0].id) : null;
  }

  /** Operator-only funding; a stable external reference cannot credit a workspace twice. */
  async creditWorkspace(
    workspaceId: string,
    amountMicros: number,
    reference: string,
  ): Promise<Balance> {
    if (reference.startsWith('pending-email-credit:'))
      throw new EngineError(
        'invalid_credit',
        'Reference prefix pending-email-credit: is reserved for pending email credits.',
        400,
      );
    await this.transaction((client) =>
      creditWorkspaceInTransaction(client, workspaceId, amountMicros, reference),
    );
    return this.getBalance(workspaceId);
  }

  private normalizeInput(input: GenerateInput): GenerateInput {
    // Custom catalogs supply their own quote/validation contract, including synthetic test models.
    if (this.customPlan) return input;
    let parsed: GenerateInput;
    try {
      parsed = parseGenerationRequest(input);
    } catch (error) {
      throw new EngineError(
        'invalid_generation_input',
        error instanceof Error ? error.message : 'Invalid canonical generation input.',
        422,
      );
    }
    if (parsed.routeId) {
      const resolved = resolveCatalogRoute(this.catalog, parsed.routeId);
      if (resolved?.alias) {
        if (resolved.alias.operation && resolved.alias.operation !== parsed.operation) {
          throw new EngineError(
            'unsupported_operation',
            `Route alias ${resolved.alias.id} is bound to ${resolved.alias.operation} and cannot execute ${parsed.operation}.`,
            422,
          );
        }
        return { ...parsed, routeId: resolved.route.id };
      }
    }
    return parsed;
  }

  getExecutableRouteIds(
    input?: GenerateInput,
    adapters = this.adapters,
    previousUpstreamId?: string,
    refusalReasons?: Map<string, string>,
  ): string[] {
    return this.configuredRouteIds(
      input,
      adapters,
      previousUpstreamId,
      input,
      false,
      refusalReasons,
    );
  }

  /** Collects into `refusalReasons` why a configured adapter turned the request down. */
  private configuredRouteIds(
    input?: GenerateInput,
    adapters = this.adapters,
    previousUpstreamId?: string,
    scopeInput = input,
    firstFrameVerified = false,
    refusalReasons?: Map<string, string>,
  ): string[] {
    if (!this.providerExecutionEnabled) return [];
    if (!this.injectedAdapters && !/^[a-f0-9]{64}$/i.test(this.vaultKey ?? '')) return [];
    if (scopeInput && this.executionScope.profile !== 'unrestricted')
      scopeInput = this.normalizeInput(scopeInput);
    if (input && isWorldSessionOperation(input.operation)) {
      return this.worldSessions.getConfiguredWorldRouteIds(input);
    }
    const mediaRouteIds = this.catalog.routes
      .filter((route) => {
        if (
          !executionScopeAllows(this.executionScope, route, scopeInput) ||
          (this.executionScope.profile !== 'unrestricted' &&
            scopeInput?.operation === 'image-to-video' &&
            !firstFrameVerified)
        )
          return false;
        if (!route.adapter || route.status === 'retired') return false;
        if (
          input &&
          (route.modelId !== input.modelId || !route.operations.includes(input.operation))
        )
          return false;
        const deployment = this.catalog.deployments.find(
          (value) => value.id === route.deploymentId,
        );
        const adapter = adapters.find((value) => value.id === route.adapter);
        if (!deployment || !adapter?.isConfigured(route, deployment)) return false;
        if (!input) return true;
        if (adapter.supportedOperations && !adapter.supportedOperations.includes(input.operation))
          return false;
        const refusal =
          routeInputRuleIssues(input, route)[0]?.message ??
          adapter.preflight?.({ input, route, deployment, previousUpstreamId }) ??
          null;
        if (refusal !== null) refusalReasons?.set(route.id, refusal);
        return refusal === null;
      })
      .map((route) => route.id);
    if (!input) {
      return [...new Set([...mediaRouteIds, ...this.worldSessions.getConfiguredWorldRouteIds()])];
    }
    return mediaRouteIds;
  }

  private async deploymentAdapters(
    workspaceId: string,
    deployment: Deployment,
    billing: GenerateInput['billing'],
  ): Promise<ProviderAdapter[]> {
    if (!this.providerExecutionEnabled) return [];
    if (billing !== 'byok') return this.adapters;
    const connection = await this.accounts.getConnection(workspaceId, deployment.id);
    if (!connection) return [];
    const env = connectionEnvironment(deployment, connection);
    return createDefaultAdapters({
      env,
      fetch: this.providerFetch,
      captureOutputs: this.captureProviderOutputs,
      storeOutput: this.storage ? (input) => this.storage!.putOutput(input) : undefined,
    });
  }

  async executableForWorkspace(
    workspaceId: string,
    input: GenerateInput,
    scopeInput = input,
    refusalReasons?: Map<string, string>,
  ): Promise<string[]> {
    if (!this.providerExecutionEnabled) return [];
    if (
      this.executionScope.profile !== 'unrestricted' &&
      !this.catalog.routes.some((route) =>
        executionScopeAllows(this.executionScope, route, this.normalizeInput(scopeInput)),
      )
    )
      return [];
    if (isWorldSessionOperation(input.operation)) {
      return this.worldSessions.getExecutableWorldRouteIdsForWorkspace(workspaceId, input);
    }
    const firstFrameVerified = await this.qualificationFrameMatches(workspaceId, scopeInput);
    let previousUpstreamId: string | undefined;
    let draftPinnedRouteId: string | undefined;
    if (input.previousJobId) {
      previousUpstreamId =
        (await this.internalJob(workspaceId, input.previousJobId))?.upstreamId ?? undefined;
    } else if (input.input.draftJobId) {
      const previousDraft = await this.privateJobRow(workspaceId, input.input.draftJobId);
      const validSeedanceDraft =
        previousDraft?.input.modelId === 'bytedance/seedance-2.5' &&
        previousDraft.input.input.draft === true;
      const validKling45Draft =
        previousDraft?.input.modelId === 'kling/kling-4.5-preview' &&
        !previousDraft.input.input.draftJobId &&
        (previousDraft.input.input.draft === true ||
          previousDraft.input.input.resolution?.toLowerCase() === '480p');
      const billingMatches =
        Boolean(previousDraft) &&
        (previousDraft!.input.billing ?? 'managed') === (input.billing ?? 'managed');
      const operationMatches =
        Boolean(previousDraft) && previousDraft!.input.operation === input.operation;
      const draftNotExpired =
        !previousDraft || !validKling45Draft || !isKling45DraftExpired(previousDraft);
      let credentialMatches = true;
      if (
        previousDraft &&
        previousDraft.status === 'succeeded' &&
        previousDraft.input.modelId === input.modelId &&
        operationMatches &&
        (validSeedanceDraft || validKling45Draft) &&
        billingMatches &&
        draftNotExpired &&
        previousDraft.provider_draft_id
      ) {
        const sourceCred = (
          await this.pool.query<{ identity: string }>(
            'SELECT identity FROM mr_job_credentials WHERE job_id=$1 AND workspace_id=$2 AND deployment_id=$3',
            [previousDraft.id, workspaceId, previousDraft.deployment_snapshot.id],
          )
        ).rows[0];
        if (sourceCred) {
          const currentIdentity = await this.attemptCredentials.currentIdentity(
            workspaceId,
            previousDraft.deployment_snapshot,
            input.billing,
          );
          credentialMatches = currentIdentity === sourceCred.identity;
        }
      }
      if (
        previousDraft &&
        previousDraft.status === 'succeeded' &&
        previousDraft.input.modelId === input.modelId &&
        operationMatches &&
        (validSeedanceDraft || validKling45Draft) &&
        billingMatches &&
        draftNotExpired &&
        credentialMatches &&
        previousDraft.provider_draft_id
      ) {
        previousUpstreamId = previousDraft.provider_draft_id;
        draftPinnedRouteId =
          resolveCatalogRoute(this.catalog, previousDraft.route_snapshot.id)?.route.id ??
          previousDraft.route_snapshot.id;
        if (input.routeId && input.routeId !== draftPinnedRouteId) {
          return [];
        }
      } else {
        return [];
      }
    }
    const ids = new Set(
      input.billing === 'byok'
        ? []
        : this.configuredRouteIds(
            input,
            this.adapters,
            previousUpstreamId,
            scopeInput,
            firstFrameVerified,
            refusalReasons,
          ),
    );
    if (input.billing !== 'byok') {
      return draftPinnedRouteId ? [...ids].filter((id) => id === draftPinnedRouteId) : [...ids];
    }
    const deployments = this.catalog.deployments.filter((deployment) =>
      this.catalog.routes.some(
        (route) => route.modelId === input.modelId && route.deploymentId === deployment.id,
      ),
    );
    for (const deployment of deployments) {
      const adapters = await this.deploymentAdapters(workspaceId, deployment, input.billing);
      // One provider key can fit several deployments; only the connected one counts.
      const onDeployment = (id: string) =>
        this.catalog.routes.some(
          (route) => route.id === id && route.deploymentId === deployment.id,
        );
      const refusals = new Map<string, string>();
      for (const id of this.configuredRouteIds(
        input,
        adapters,
        previousUpstreamId,
        scopeInput,
        firstFrameVerified,
        refusals,
      ))
        if (onDeployment(id)) ids.add(id);
      for (const [id, reason] of refusals) if (onDeployment(id)) refusalReasons?.set(id, reason);
    }
    return draftPinnedRouteId ? [...ids].filter((id) => id === draftPinnedRouteId) : [...ids];
  }

  async resolveInput(
    workspaceId: string,
    input: GenerateInput,
    options: { forDispatch?: boolean; jobId?: string; measured?: MeasuredInput[] } = {},
  ): Promise<GenerateInput> {
    if (options.forDispatch) this.assertProviderExecutionEnabled();
    if (
      options.forDispatch &&
      this.executionScope.profile !== 'unrestricted' &&
      !this.catalog.routes.some((route) => executionScopeAllows(this.executionScope, route, input))
    )
      throw new EngineError('execution_scope_denied', executionScopeReason, 422);
    if (options.forDispatch && options.jobId && this.ownedAssets) {
      const prepared = await this.ownedAssets.preparedInputForJob(
        workspaceId,
        options.jobId,
        input,
        { allowLegacyCutover: this.executionScope.profile === 'unrestricted' },
      );
      if (
        !this.catalog.routes.some((route) =>
          this.scopeAllowsPrepared(prepared.input, route, prepared.manifest),
        ) ||
        !(await this.qualificationFrameMatches(workspaceId, prepared.input, prepared.manifest))
      )
        throw new EngineError('execution_scope_denied', executionScopeReason, 422);
      options.measured?.push(...prepared.manifest);
      input = prepared.input;
    } else if (options.forDispatch && !(await this.qualificationFrameMatches(workspaceId, input))) {
      throw new EngineError('execution_scope_denied', executionScopeReason, 422);
    }
    input = this.normalizeInput(input);
    if (input.previousJobId) {
      const previous = await this.internalJob(workspaceId, input.previousJobId);
      if (!previous || previous.status !== 'succeeded' || !previous.upstreamId)
        throw new EngineError(
          'invalid_continuation',
          'Continuation requires a completed generation in this workspace with a provider interaction ID.',
        );
      if (
        (input.modelId !== 'google/gemini-omni-1.1-flash' &&
          input.modelId !== 'google/gemini-omni-1.2-flash') ||
        previous.input.modelId !== input.modelId
      )
        throw new EngineError(
          'invalid_continuation',
          'This model does not support an owned Omni continuation.',
        );
      const previousRouteId =
        resolveCatalogRoute(this.catalog, previous.routeId)?.route.id ?? previous.routeId;
      if (input.routeId && input.routeId !== previousRouteId)
        throw new EngineError(
          'continuation_route_mismatch',
          'Continue on the original deployment; cross-provider continuation is not supported.',
        );
      input = { ...input, routeId: previousRouteId };
    }
    if (input.input.draftJobId) {
      const previous = await this.privateJobRow(workspaceId, input.input.draftJobId);
      if (!previous || previous.status !== 'succeeded' || !previous.provider_draft_id)
        throw new EngineError(
          'invalid_continuation',
          'Draft finalization requires a completed generation in this workspace with a provider draft ID.',
        );
      const validSeedanceDraft =
        input.modelId === 'bytedance/seedance-2.5' &&
        previous.input.modelId === 'bytedance/seedance-2.5' &&
        previous.input.input.draft === true;
      const validKling45Draft =
        input.modelId === 'kling/kling-4.5-preview' &&
        previous.input.modelId === 'kling/kling-4.5-preview' &&
        !previous.input.input.draftJobId &&
        (previous.input.input.draft === true ||
          previous.input.input.resolution?.toLowerCase() === '480p');
      if (!validSeedanceDraft && !validKling45Draft)
        throw new EngineError(
          'invalid_continuation',
          'Draft finalization is only supported for completed bytedance/seedance-2.5 or kling/kling-4.5-preview 480p draft jobs of the same model.',
        );
      if ((previous.input.billing ?? 'managed') !== (input.billing ?? 'managed'))
        throw new EngineError(
          'invalid_continuation',
          'Draft finalization must use the same billing mode and provider account as the source draft.',
        );
      if (!options.forDispatch && validKling45Draft && isKling45DraftExpired(previous))
        throw new EngineError(
          'invalid_continuation',
          'Kling 4.5 Preview drafts expire after 14 days and can no longer be finalized.',
        );
      if (input.operation !== previous.input.operation)
        throw new EngineError(
          'invalid_continuation',
          'Draft finalization must use the same operation as the source draft.',
        );
      if (input.modelId === 'kling/kling-4.5-preview' && input.input.prompt !== undefined)
        throw new EngineError(
          'invalid_continuation',
          'Kling 4.5 Preview draft finalization reuses the source draft and does not accept a new prompt.',
        );
      // Suppliers finish a draft by its id alone, so they would drop a new prompt without a word.
      if (
        !options.forDispatch &&
        validSeedanceDraft &&
        input.input.prompt !== undefined &&
        input.input.prompt.trim() !== (previous.input.input.prompt ?? '').trim()
      )
        throw new EngineError(
          'invalid_continuation',
          'Seedance 2.5 draft finalization keeps the prompt of the draft. Leave prompt out, or start a new draft.',
        );
      const immutableDraftFields = [
        'duration',
        'aspectRatio',
        'audio',
        'bitrateMode',
        'seed',
        'firstFrame',
        'lastFrame',
        'references',
        'sourceVideo',
      ] as const;
      for (const field of immutableDraftFields) {
        if (input.input[field] !== undefined) {
          throw new EngineError(
            'invalid_continuation',
            input.modelId === 'kling/kling-4.5-preview'
              ? `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and watermark.`
              : `Draft finalization inherits ${field} from the source draft and only configures resolution (1080p) and codec.`,
          );
        }
      }
      const previousRouteId =
        resolveCatalogRoute(this.catalog, previous.route_snapshot.id)?.route.id ??
        previous.route_snapshot.id;
      if (input.routeId && input.routeId !== previousRouteId)
        throw new EngineError(
          'continuation_route_mismatch',
          'Finalize on the original deployment; cross-provider draft finalization is not supported.',
        );
      input = { ...input, routeId: previousRouteId };
    }
    const args = await mapGenerationAssets(input.input, async (asset, role) => {
      if ('url' in asset && asset.url) {
        if (!isPublicHttpsAssetUrl(asset.url))
          throw new EngineError(
            'invalid_asset_url',
            'Media requires public HTTPS URLs without embedded credentials.',
          );
        return { url: asset.url };
      }
      if (!('assetKey' in asset) || !asset.assetKey)
        throw new EngineError(
          'invalid_asset',
          'Media requires one owned asset key or a public HTTPS URL.',
        );
      if (!this.storage)
        throw new EngineError(
          'storage_not_configured',
          'Private reference storage is not configured.',
          503,
        );
      if (options.forDispatch && options.jobId && this.ownedAssets) {
        const signed = await this.ownedAssets.signForJob(
          workspaceId,
          options.jobId,
          asset.assetKey,
        );
        if (!isPublicHttpsAssetUrl(signed.url))
          throw new EngineError(
            'invalid_asset_url',
            'Private storage must provide a public HTTPS provider read URL.',
            503,
          );
        return { url: signed.url };
      }
      const ready = await this.ownedAssets?.requireReady(workspaceId, asset.assetKey, role.type);
      const owned = ready
        ? { mediaType: ready.mediaType! }
        : await this.storage.inspectUpload(workspaceId, asset.assetKey);
      const matches =
        role.type === 'document'
          ? owned.mediaType.startsWith('application/') || owned.mediaType.startsWith('text/')
          : role.type === 'mesh'
            ? owned.mediaType === 'model/gltf-binary'
            : owned.mediaType.startsWith(`${role.type}/`);
      if (!matches)
        throw new EngineError(
          'invalid_reference_type',
          `The owned asset at input.${role.path} does not match its ${role.type} role.`,
        );
      // Quote preflight receives a public-shaped URL, never a credential-bearing read signature.
      if (!options.forDispatch)
        return {
          url: `https://assets.opengen.dev/owned/${encodeURIComponent(asset.assetKey)}`,
        };
      const signed = await this.storage.sign(asset.assetKey, owned.mediaType, 3600);
      if (!isPublicHttpsAssetUrl(signed.url))
        throw new EngineError(
          'invalid_asset_url',
          'Private storage must provide a public HTTPS provider read URL.',
          503,
        );
      return { url: signed.url };
    });
    // Source policy stays on the frozen job. Providers and the pricing planner
    // receive resolved URLs only after workspace and provenance checks.
    const { reverseVideo: _policy, ...resolved } = input;
    return { ...resolved, input: args };
  }

  private inputMediaHintsFromManifest(
    manifest: readonly import('./owned-assets.js').InputManifestEntry[] | null | undefined,
    operation?: GenerateInput['operation'],
  ): InputMediaHints | undefined {
    if (!manifest?.length) return undefined;
    // Only this operation is billed by the length of its audio. Elsewhere the length must not
    // reach a price or a hold.
    const sourceAudioDurationSeconds =
      operation === 'audio-separation'
        ? manifest.find((entry) => entry.type === 'audio')?.durationSeconds
        : undefined;
    let sourceVideoDurationSeconds: number | null | undefined;
    let sourceVideoDimensions: { width: number; height: number } | null | undefined;
    const referenceImageDimensions: Array<{ width: number; height: number } | null> = [];
    const referenceVideoDurationsSeconds: Array<number | null> = [];
    const elementVideoDurationsSeconds: Array<number | null> = [];
    for (const entry of manifest) {
      if (entry.type === 'image') {
        if (/^references\[\d+\]\.asset$/.test(entry.path)) {
          const dims =
            typeof entry.width === 'number' &&
            Number.isFinite(entry.width) &&
            entry.width > 0 &&
            typeof entry.height === 'number' &&
            Number.isFinite(entry.height) &&
            entry.height > 0
              ? { width: entry.width, height: entry.height }
              : null;
          referenceImageDimensions.push(dims);
        }
        continue;
      }
      if (entry.type !== 'video') continue;
      const duration =
        typeof entry.durationSeconds === 'number' &&
        Number.isFinite(entry.durationSeconds) &&
        entry.durationSeconds > 0
          ? entry.durationSeconds
          : null;
      if (entry.path === 'sourceVideo') {
        sourceVideoDurationSeconds = duration;
        if (
          typeof entry.width === 'number' &&
          Number.isFinite(entry.width) &&
          entry.width > 0 &&
          typeof entry.height === 'number' &&
          Number.isFinite(entry.height) &&
          entry.height > 0
        ) {
          sourceVideoDimensions = { width: entry.width, height: entry.height };
        }
      } else if (/^references\[\d+\]\.asset$/.test(entry.path)) {
        referenceVideoDurationsSeconds.push(duration);
      } else if (/^elements\[\d+\]\.video$/.test(entry.path)) {
        elementVideoDurationsSeconds.push(duration);
      }
    }
    if (
      sourceAudioDurationSeconds === undefined &&
      sourceVideoDurationSeconds === undefined &&
      sourceVideoDimensions === undefined &&
      referenceImageDimensions.length === 0 &&
      referenceVideoDurationsSeconds.length === 0 &&
      elementVideoDurationsSeconds.length === 0
    ) {
      return undefined;
    }
    return {
      ...(sourceAudioDurationSeconds !== undefined ? { sourceAudioDurationSeconds } : {}),
      ...(sourceVideoDurationSeconds !== undefined ? { sourceVideoDurationSeconds } : {}),
      ...(sourceVideoDimensions !== undefined ? { sourceVideoDimensions } : {}),
      ...(referenceImageDimensions.length > 0 ? { referenceImageDimensions } : {}),
      ...(referenceVideoDurationsSeconds.length > 0 ? { referenceVideoDurationsSeconds } : {}),
      ...(elementVideoDurationsSeconds.length > 0 ? { elementVideoDurationsSeconds } : {}),
    };
  }

  private async resolveDeliveredVideoHints(
    queryable: Pick<PoolClient, 'query'>,
    row: Pick<JobRow, 'id' | 'workspace_id' | 'outputs' | 'output_evidence'>,
    options: { useSavepoint?: boolean } = {},
  ): Promise<{
    dimensions?: { width: number; height: number };
    durationSeconds?: number;
    readFailed?: boolean;
  }> {
    let dimensions: { width: number; height: number } | undefined;
    let durationSeconds: number | undefined;
    const recordDims = (w: unknown, h: unknown) => {
      if (
        !dimensions &&
        typeof w === 'number' &&
        Number.isFinite(w) &&
        w > 0 &&
        typeof h === 'number' &&
        Number.isFinite(h) &&
        h > 0
      ) {
        dimensions = { width: w, height: h };
      }
    };
    const recordDuration = (d: unknown) => {
      if (!durationSeconds && typeof d === 'number' && Number.isFinite(d) && d > 0) {
        durationSeconds = d;
      }
    };

    const firstEvidence = Array.isArray(row.output_evidence)
      ? (row.output_evidence[0] as
          | {
              inspection?: {
                measured?: {
                  width?: number | null;
                  height?: number | null;
                  durationSeconds?: number | null;
                };
              };
            }
          | undefined)
      : undefined;
    if (firstEvidence?.inspection?.measured) {
      recordDims(firstEvidence.inspection.measured.width, firstEvidence.inspection.measured.height);
      recordDuration(firstEvidence.inspection.measured.durationSeconds);
    }

    let receiptStorageKey: string | undefined;
    let receiptMediaType: string | undefined;
    let readFailed = false;
    if (!dimensions || !durationSeconds) {
      try {
        if (options.useSavepoint) await queryable.query('SAVEPOINT delivered_video_hints');
        const receipt = await queryable.query<{
          evidence: {
            inspection?: {
              measured?: {
                width?: number | null;
                height?: number | null;
                durationSeconds?: number | null;
              };
            };
            container?: {
              width?: number;
              height?: number;
              durationSeconds?: number;
            };
          } | null;
          object_key: string;
          media_type: string;
        }>(
          `SELECT evidence, object_key, media_type FROM mr_output_receipts
           WHERE workspace_id=$1 AND job_id=$2 AND state='available'
           ORDER BY slot ASC LIMIT 1`,
          [row.workspace_id, row.id],
        );
        if (options.useSavepoint) await queryable.query('RELEASE SAVEPOINT delivered_video_hints');
        const first = receipt.rows[0];
        if (first) {
          receiptStorageKey = first.object_key;
          receiptMediaType = first.media_type;
          const measured = first.evidence?.inspection?.measured;
          const container = first.evidence?.container;
          recordDims(measured?.width, measured?.height);
          recordDims(container?.width, container?.height);
          recordDuration(measured?.durationSeconds);
          recordDuration(container?.durationSeconds);
        }
      } catch {
        readFailed = true;
        if (options.useSavepoint) {
          await queryable.query('ROLLBACK TO SAVEPOINT delivered_video_hints').catch(() => {});
          await queryable.query('RELEASE SAVEPOINT delivered_video_hints').catch(() => {});
        }
      }
    }

    if ((!dimensions || !durationSeconds) && this.storage) {
      const storageKey = row.outputs?.[0]?.storageKey ?? receiptStorageKey;
      const mediaType = row.outputs?.[0]?.mediaType ?? receiptMediaType;
      if (
        storageKey &&
        ((mediaType?.startsWith('video/') && (!dimensions || !durationSeconds)) ||
          (mediaType?.startsWith('audio/') && !durationSeconds))
      ) {
        try {
          const obj = await this.storage.readOwnedOutput(row.id, storageKey);
          if (mediaType.startsWith('video/')) {
            if (!dimensions) {
              const probedDims = inspectInputVideoDimensions(obj.bytes, obj.mediaType, {
                maxBytes: outputLimitBytes,
              });
              if (probedDims) dimensions = probedDims;
            }
            if (!durationSeconds) {
              const probedDur = inspectInputVideoDurationSeconds(obj.bytes, obj.mediaType, {
                maxBytes: outputLimitBytes,
              });
              if (probedDur !== null) durationSeconds = probedDur;
            }
          } else if (!durationSeconds) {
            const probedDur = inspectAudioDurationSeconds(obj.bytes, obj.mediaType, {
              maxBytes: outputLimitBytes,
            });
            if (probedDur !== null) durationSeconds = probedDur;
          }
        } catch {
          // Leave hints partial when storage bytes are unavailable and flag transient read failure.
          readFailed = true;
        }
      }
    }

    return {
      ...(dimensions ? { dimensions } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(readFailed ? { readFailed: true } : {}),
    };
  }

  private async resolveOwnedDraftMediaHints(
    queryable: Pick<PoolClient, 'query'>,
    workspaceId: string,
    draftJobId: string,
    options: {
      allowOutputDurationProbe?: boolean;
      finalizedRow?: Pick<JobRow, 'id' | 'workspace_id' | 'outputs' | 'output_evidence'>;
      useSavepoint?: boolean;
    } = {},
  ): Promise<Partial<InputMediaHints>> {
    let draftRow:
      | Pick<JobRow, 'id' | 'workspace_id' | 'input' | 'outputs' | 'output_evidence' | 'status'>
      | undefined;
    try {
      if (options.useSavepoint) await queryable.query('SAVEPOINT owned_draft_hints');
      draftRow = (
        await queryable.query<
          Pick<JobRow, 'id' | 'workspace_id' | 'input' | 'outputs' | 'output_evidence' | 'status'>
        >(
          'SELECT id, workspace_id, input, outputs, output_evidence, status FROM mr_jobs WHERE workspace_id=$1 AND id=$2 LIMIT 1',
          [workspaceId, draftJobId],
        )
      ).rows[0];
      if (options.useSavepoint) await queryable.query('RELEASE SAVEPOINT owned_draft_hints');
    } catch {
      if (options.useSavepoint) {
        await queryable.query('ROLLBACK TO SAVEPOINT owned_draft_hints').catch(() => {});
        await queryable.query('RELEASE SAVEPOINT owned_draft_hints').catch(() => {});
      }
      return {};
    }
    const isSeedanceDraftRow =
      draftRow?.input.modelId === 'bytedance/seedance-2.5' && draftRow.input.input.draft === true;
    const isKling45DraftRow =
      draftRow?.input.modelId === 'kling/kling-4.5-preview' &&
      !draftRow.input.input.draftJobId &&
      (draftRow.input.input.draft === true ||
        draftRow.input.input.resolution?.toLowerCase() === '480p');
    if (!draftRow || (!isSeedanceDraftRow && !isKling45DraftRow)) {
      return {};
    }
    const minDraftSeconds = isKling45DraftRow ? 3 : 4;
    const maxDraftSeconds = isKling45DraftRow ? 45 : 30;

    const draftArgs = draftRow.input.input;
    const videoRefCount = (draftArgs.references ?? []).filter((ref) => ref.type === 'video').length;
    const videoElCount = (draftArgs.elements ?? []).filter((el) => el.video !== undefined).length;
    const hasDraftVideoInputs =
      Boolean(draftArgs.sourceVideo) || videoRefCount > 0 || videoElCount > 0;

    let draftManifestHints: InputMediaHints | undefined;
    if (hasDraftVideoInputs) {
      try {
        if (options.useSavepoint) await queryable.query('SAVEPOINT owned_draft_prep_hints');
        const prep = await queryable.query<{
          manifest: import('./owned-assets.js').InputManifestEntry[] | null;
        }>(
          'SELECT manifest FROM mr_input_preparations WHERE workspace_id=$1 AND job_id=$2 LIMIT 1',
          [workspaceId, draftJobId],
        );
        if (options.useSavepoint) await queryable.query('RELEASE SAVEPOINT owned_draft_prep_hints');
        draftManifestHints = this.inputMediaHintsFromManifest(prep.rows[0]?.manifest);
      } catch {
        if (options.useSavepoint) {
          await queryable.query('ROLLBACK TO SAVEPOINT owned_draft_prep_hints').catch(() => {});
          await queryable.query('RELEASE SAVEPOINT owned_draft_prep_hints').catch(() => {});
        }
      }
    }

    let draftInputVideoSeconds: number | undefined = 0;
    let draftInputVideoReservationSeconds: number | undefined = 0;
    if (hasDraftVideoInputs) {
      let exactTotal = 0;
      let reserveTotal = 0;
      let allMeasured = true;
      const addClip = (measured: number | null | undefined) => {
        const bound = boundedVideoInputSeconds(measured, 30);
        reserveTotal += bound.seconds;
        if (bound.measured && typeof measured === 'number') {
          exactTotal += Math.ceil(measured);
        } else {
          allMeasured = false;
        }
      };
      if (draftArgs.sourceVideo) {
        addClip(draftManifestHints?.sourceVideoDurationSeconds);
      }
      for (let i = 0; i < videoRefCount; i += 1) {
        addClip(draftManifestHints?.referenceVideoDurationsSeconds?.[i]);
      }
      for (let i = 0; i < videoElCount; i += 1) {
        addClip(draftManifestHints?.elementVideoDurationsSeconds?.[i]);
      }
      draftInputVideoReservationSeconds = Math.min(30, reserveTotal);
      draftInputVideoSeconds = allMeasured ? Math.min(30, exactTotal) : undefined;
    }

    let draftOutputDurationSeconds: number | undefined;
    if (
      typeof draftArgs.duration === 'number' &&
      Number.isInteger(draftArgs.duration) &&
      draftArgs.duration >= minDraftSeconds &&
      draftArgs.duration <= maxDraftSeconds
    ) {
      draftOutputDurationSeconds = draftArgs.duration;
    } else if (options.allowOutputDurationProbe) {
      const normalizeProbedDuration = (seconds: number): number =>
        isKling45DraftRow
          ? Math.min(maxDraftSeconds, Math.max(minDraftSeconds, seconds))
          : Math.min(maxDraftSeconds, Math.max(minDraftSeconds, Math.ceil(seconds)));
      if (options.finalizedRow) {
        const finalizedHints = await this.resolveDeliveredVideoHints(
          queryable,
          options.finalizedRow,
          { useSavepoint: options.useSavepoint },
        );
        if (finalizedHints.durationSeconds !== undefined) {
          draftOutputDurationSeconds = normalizeProbedDuration(finalizedHints.durationSeconds);
        }
      }
      if (draftOutputDurationSeconds === undefined) {
        const draftHints = await this.resolveDeliveredVideoHints(queryable, draftRow, {
          useSavepoint: options.useSavepoint,
        });
        if (draftHints.durationSeconds !== undefined) {
          draftOutputDurationSeconds = normalizeProbedDuration(draftHints.durationSeconds);
        }
      }
      if (
        draftOutputDurationSeconds === undefined &&
        draftRow.input.operation === 'video-edit' &&
        typeof draftManifestHints?.sourceVideoDurationSeconds === 'number' &&
        Number.isFinite(draftManifestHints.sourceVideoDurationSeconds) &&
        draftManifestHints.sourceVideoDurationSeconds > 0
      ) {
        draftOutputDurationSeconds = Math.min(
          30,
          Math.max(4, Math.ceil(draftManifestHints.sourceVideoDurationSeconds)),
        );
      }
    }

    return {
      ...(draftInputVideoSeconds !== undefined ? { draftInputVideoSeconds } : {}),
      ...(draftInputVideoReservationSeconds !== undefined
        ? { draftInputVideoReservationSeconds }
        : {}),
      ...(draftOutputDurationSeconds !== undefined ? { draftOutputDurationSeconds } : {}),
    };
  }

  private generationPlan(
    input: GenerateInput,
    options: {
      executableRouteIds: string[];
      refusalReasons?: ReadonlyMap<string, string>;
      deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
      metrics?: RouteMetrics[];
      scopeInput?: GenerateInput;
      inputMedia?: InputMediaHints;
    },
  ) {
    const scopeInput =
      this.executionScope.profile === 'unrestricted'
        ? input
        : this.normalizeInput(options.scopeInput ?? input);
    const ids =
      this.executionScope.profile === 'unrestricted'
        ? options.executableRouteIds
        : options.executableRouteIds.filter((id) => {
            const route = this.catalog.routes.find((route) => route.id === id);
            return route && executionScopeAllows(this.executionScope, route, scopeInput);
          });
    const planFn = (
      request: GenerateInput,
      planOptions?: {
        executableRouteIds?: string[];
        deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
        metrics?: RouteMetrics[];
        inputMedia?: InputMediaHints;
      },
    ) => {
      const inputMedia = planOptions?.inputMedia ?? options.inputMedia;
      const deprioritizedRouteIds =
        planOptions?.deprioritizedRouteIds ?? options.deprioritizedRouteIds;
      return this.planRequest(request, {
        ...planOptions,
        executableRouteIds: planOptions?.executableRouteIds ?? [],
        ...(options.refusalReasons ? { refusalReasons: options.refusalReasons } : {}),
        ...(deprioritizedRouteIds ? { deprioritizedRouteIds } : {}),
        ...(inputMedia ? { inputMedia } : {}),
      });
    };
    const result = this.commercialHooks?.applyPlanFee
      ? this.commercialHooks.applyPlanFee(input, { ...options, executableRouteIds: ids }, planFn)
      : (() => {
          if (input.feeAcceptance !== undefined)
            throw new EngineError(
              'fee_policy_unavailable',
              'Generation fee terms are unavailable.',
              503,
            );
          return { plan: planFn(input, { ...options, executableRouteIds: ids }), snapshot: null };
        })();
    if (this.executionScope.profile !== 'unrestricted') {
      result.plan.candidates = result.plan.candidates.map((candidate) => {
        const route = this.catalog.routes.find((route) => route.id === candidate.routeId);
        return route && executionScopeAllows(this.executionScope, route, scopeInput)
          ? candidate
          : { ...candidate, executable: false, reason: executionScopeReason };
      });
      if (
        !result.plan.candidates.some(
          (candidate) => candidate.routeId === result.plan.selectedRouteId && candidate.executable,
        )
      ) {
        result.plan.selectedRouteId = null;
        result.plan.reservationMicros = null;
      }
      result.plan.notices = [...result.plan.notices, executionScopeNotice];
    }
    return result;
  }

  planGeneration(
    input: GenerateInput,
    options: {
      executableRouteIds?: string[];
      refusalReasons?: ReadonlyMap<string, string>;
      deprioritizedRouteIds?: ReadonlySet<string> | readonly string[];
      metrics?: RouteMetrics[];
      scopeInput?: GenerateInput;
      inputMedia?: InputMediaHints;
    } = {},
  ): GenerationPlan {
    return this.generationPlan(input, {
      ...options,
      executableRouteIds: options.executableRouteIds ?? [],
    }).plan;
  }

  /**
   * Stateless, read-only dry-run cost and eligibility estimate.
   * Performs zero database writes, holds, asset downloads, or upstream calls.
   */
  async estimateGeneration(
    rawInput: GenerateInput,
    principal?: Principal,
  ): Promise<PricingEstimateResponse> {
    const parsed = parseGenerationRequest(rawInput);
    const placeholderForPreflight = async (candidate: GenerateInput): Promise<GenerateInput> => ({
      ...candidate,
      input: await mapGenerationAssets(candidate.input, async (asset) =>
        'assetKey' in asset && typeof asset.assetKey === 'string'
          ? { url: `https://assets.opengen.dev/owned/${encodeURIComponent(asset.assetKey)}` }
          : asset,
      ),
    });

    const billingMode: 'managed' | 'byok' = parsed.billing === 'byok' ? 'byok' : 'managed';
    const refusalReasons = new Map<string, string>();

    if (!principal) {
      const preflightInput = await placeholderForPreflight(parsed);
      const executableRouteIds =
        billingMode === 'byok'
          ? []
          : this.getExecutableRouteIds(preflightInput, this.adapters, undefined, refusalReasons);
      const deprioritizedRouteIds =
        billingMode === 'byok'
          ? new Set<string>()
          : await this.activeDeprioritizedManagedRouteIds(this.pool);
      const metrics =
        parsed.routing?.preference && parsed.routing.preference !== 'cost'
          ? await this.routeMetrics(parsed)
          : undefined;
      let plan = this.planGeneration(parsed, {
        executableRouteIds,
        refusalReasons,
        ...(deprioritizedRouteIds.size ? { deprioritizedRouteIds } : {}),
        ...(metrics ? { metrics } : {}),
        scopeInput: parsed,
      });
      if (this.commercialHooks?.promotions && billingMode !== 'byok' && !parsed.feeAcceptance) {
        plan = await this.commercialHooks.promotions.applyEstimatePromotions(this.pool, {
          catalog: this.catalog,
          input: parsed,
          plan,
          executableRouteIds,
          ...(deprioritizedRouteIds.size
            ? { deprioritizedRouteIds: [...deprioritizedRouteIds] }
            : {}),
        });
      }
      return buildPricingEstimate(plan, parsed);
    }

    let effectiveInput = parsed;
    let policyAllowed = true;
    const blockers: string[] = [];
    try {
      const governed = constrainGovernedInput(this.catalog, principal.policy, parsed);
      effectiveInput = {
        ...governed,
        ...(principal.maxCostMicros === undefined
          ? {}
          : {
              maxCostMicros: Math.min(parsed.maxCostMicros ?? Infinity, principal.maxCostMicros),
            }),
      };
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code === 'policy_denied') {
        policyAllowed = false;
        blockers.push(
          err.message || 'Requested routing is outside the active key or workspace policy.',
        );
      } else {
        throw error;
      }
    }

    if (effectiveInput.input.draftJobId) {
      const previousDraft = await this.privateJobRow(
        principal.workspaceId,
        effectiveInput.input.draftJobId,
      );
      if (
        previousDraft &&
        previousDraft.status === 'succeeded' &&
        previousDraft.input.modelId === effectiveInput.modelId &&
        previousDraft.input.operation === effectiveInput.operation &&
        previousDraft.provider_draft_id
      ) {
        const previousRouteId =
          resolveCatalogRoute(this.catalog, previousDraft.route_snapshot.id)?.route.id ??
          previousDraft.route_snapshot.id;
        if (effectiveInput.routeId && effectiveInput.routeId !== previousRouteId) {
          throw new EngineError(
            'continuation_route_mismatch',
            'Finalize on the original deployment; cross-provider draft finalization is not supported.',
          );
        }
        effectiveInput = { ...effectiveInput, routeId: previousRouteId };
      }
    }

    const preflightInput = await placeholderForPreflight(effectiveInput);
    const executableRouteIds = policyAllowed
      ? await this.executableForWorkspace(
          principal.workspaceId,
          preflightInput,
          effectiveInput,
          refusalReasons,
        )
      : [];
    const metrics =
      effectiveInput.routing?.preference && effectiveInput.routing.preference !== 'cost'
        ? await this.routeMetrics(effectiveInput)
        : undefined;
    const resolvedEstimateDraftHints = effectiveInput.input.draftJobId
      ? await this.resolveOwnedDraftMediaHints(
          this.pool,
          principal.workspaceId,
          effectiveInput.input.draftJobId,
        )
      : undefined;
    const isRunwaySeedance25Route = (routeId: string) => {
      const route = this.catalog.routes.find((entry) => entry.id === routeId);
      return Boolean(
        route &&
        route.adapter === 'runway' &&
        (route.upstreamModelId === 'seedance2_6' ||
          route.upstreamModelId === 'seedance2_5' ||
          route.upstreamModelId === 'seedance2_5_flash'),
      );
    };
    const hasUnmeasuredOwnedDraftInputVideo =
      billingMode !== 'byok' &&
      Boolean(effectiveInput.input.draftJobId) &&
      typeof resolvedEstimateDraftHints?.draftInputVideoReservationSeconds === 'number' &&
      resolvedEstimateDraftHints.draftInputVideoReservationSeconds > 0 &&
      (typeof resolvedEstimateDraftHints?.draftInputVideoSeconds !== 'number' ||
        !Number.isFinite(resolvedEstimateDraftHints.draftInputVideoSeconds) ||
        resolvedEstimateDraftHints.draftInputVideoSeconds < 0);
    const estimateExecutableRouteIds = hasUnmeasuredOwnedDraftInputVideo
      ? executableRouteIds.filter((routeId) => !isRunwaySeedance25Route(routeId))
      : executableRouteIds;
    const estimateMediaHints: InputMediaHints | undefined =
      resolvedEstimateDraftHints && Object.keys(resolvedEstimateDraftHints).length > 0
        ? resolvedEstimateDraftHints
        : undefined;
    const deprioritizedRouteIds =
      billingMode === 'byok'
        ? new Set<string>()
        : await this.activeDeprioritizedManagedRouteIds(this.pool, principal.workspaceId);
    let plan = this.planGeneration(effectiveInput, {
      executableRouteIds: estimateExecutableRouteIds,
      refusalReasons,
      ...(deprioritizedRouteIds.size ? { deprioritizedRouteIds } : {}),
      ...(metrics ? { metrics } : {}),
      scopeInput: effectiveInput,
      ...(estimateMediaHints ? { inputMedia: estimateMediaHints } : {}),
    });
    if (hasUnmeasuredOwnedDraftInputVideo) {
      const draftBlockerReason =
        'Managed Runway Seedance 2.5 draft finalization requires measured duration metadata for the source draft input videos.';
      plan.candidates = plan.candidates.map((candidate) =>
        isRunwaySeedance25Route(candidate.routeId) &&
        executableRouteIds.includes(candidate.routeId) &&
        candidate.reason === null
          ? { ...candidate, executable: false, reason: draftBlockerReason }
          : candidate,
      );
    }
    if (
      policyAllowed &&
      this.commercialHooks?.promotions &&
      billingMode !== 'byok' &&
      !effectiveInput.feeAcceptance
    ) {
      plan = await this.commercialHooks.promotions.applyEstimatePromotions(this.pool, {
        catalog: this.catalog,
        input: effectiveInput,
        plan,
        executableRouteIds: estimateExecutableRouteIds,
        ...(deprioritizedRouteIds.size
          ? { deprioritizedRouteIds: [...deprioritizedRouteIds] }
          : {}),
        workspaceId: principal.workspaceId,
      });
    }
    if (!policyAllowed) {
      plan.selectedRouteId = null;
      plan.reservationMicros = null;
      plan.candidates = plan.candidates.map((candidate) => ({
        ...candidate,
        executable: false,
        reason: blockers[0] ?? 'Requested routing is outside the active key or workspace policy.',
      }));
    }

    const estimate = buildPricingEstimate(plan, effectiveInput);
    const [balanceResult, hasActiveBillingHold] = await Promise.all([
      this.pool.query<{ available_micros: string | number }>(
        'SELECT available_micros FROM mr_workspaces WHERE id=$1',
        [principal.workspaceId],
      ),
      this.commercialHooks?.hasActiveBillingHold(this.pool, principal.workspaceId) ?? false,
    ]);
    const availableMicros = balanceResult.rows[0]
      ? Number(balanceResult.rows[0].available_micros)
      : 0;
    if (hasActiveBillingHold) {
      blockers.push('Workspace has an active billing hold that blocks new generations.');
    }
    const executableCandidateCount = plan.candidates.filter(
      (candidate) => candidate.executable && candidate.reason === null,
    ).length;
    if (policyAllowed && executableCandidateCount === 0) {
      blockers.push(
        hasUnmeasuredOwnedDraftInputVideo && executableRouteIds.some(isRunwaySeedance25Route)
          ? 'Managed Runway Seedance 2.5 draft finalization requires measured duration metadata for the source draft input videos.'
          : billingMode === 'byok'
            ? 'No compatible route has a configured BYOK provider connection for this workspace.'
            : 'No configured, compatible route with supported pricing can execute this request.',
      );
    }
    let sufficientBalance: boolean | null = null;
    if (billingMode === 'managed' && typeof plan.reservationMicros === 'number') {
      sufficientBalance = availableMicros >= plan.reservationMicros;
      if (!sufficientBalance) {
        blockers.push('Workspace available balance is below the estimated reservation.');
      }
    }
    const workspaceEligibility: WorkspaceEstimateEligibility = {
      billingMode,
      policyAllowed,
      sufficientBalance,
      hasActiveBillingHold,
      executableCandidateCount,
      blockers,
    };
    return {
      ...estimate,
      workspaceEligibility,
    };
  }

  /**
   * Stateless, read-only batch dry-run cost and eligibility estimator (1–20 requests).
   * Validates all requests upfront, computes per-item estimates, and checks aggregate
   * managed spend against workspace available balance when authenticated.
   */
  async estimateGenerationBatch(
    rawInputs: readonly GenerateInput[],
    principal?: Principal,
  ): Promise<PricingEstimateBatchResponse> {
    if (
      !Array.isArray(rawInputs) ||
      rawInputs.length < 1 ||
      rawInputs.length > MAX_PRICING_ESTIMATE_BATCH
    ) {
      throw new EngineError(
        'invalid_batch_estimate',
        `Batch cost estimation accepts between 1 and ${MAX_PRICING_ESTIMATE_BATCH} requests.`,
        400,
      );
    }
    const parsedInputs = rawInputs.map((raw, index) => {
      try {
        return parseGenerationRequest(raw);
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
    const estimates: PricingEstimateResponse[] = [];
    for (const [index, item] of parsedInputs.entries()) {
      try {
        estimates.push(await this.estimateGeneration(item, principal));
      } catch (error) {
        throw inBatchRequest(error, index);
      }
    }
    if (!principal) {
      return buildPricingEstimateBatch(estimates);
    }
    const balanceResult = await this.pool.query<{ available_micros: string | number }>(
      'SELECT available_micros FROM mr_workspaces WHERE id=$1',
      [principal.workspaceId],
    );
    const availableMicros = balanceResult.rows[0]
      ? Number(balanceResult.rows[0].available_micros)
      : 0;
    return buildPricingEstimateBatch(estimates, { availableMicros });
  }

  async submit(options: Submission): Promise<Job> {
    if (isWorldSessionOperation(options.input.operation)) {
      throw new EngineError(
        'operation_requires_world_session',
        'Real-time world-session routes must be created via POST /v1/world-sessions.',
        400,
      );
    }
    const { workspaceId, idempotencyKey } = options;
    this.assertSubmissionAuthority(options);
    const identity = this.submissionIdentity(options.input);
    // A replay returns the accepted job even if credentials or uploads were subsequently removed.
    const accepted = (
      await this.pool.query<JobRow>(
        'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND idempotency_key=$2',
        [workspaceId, idempotencyKey],
      )
    ).rows[0];
    if (accepted) {
      if (accepted.request_hash !== identity.hash)
        throw new EngineError(
          'idempotency_conflict',
          'This key belongs to another request. Recover the original job with job_get or the submission lookup. Never change a request during recovery.',
          409,
        );
      options.onReplay?.();
      return this.withFreshAssets(job(accepted));
    }
    this.assertProviderExecutionEnabled();
    const prepared = await this.prepareSubmission(options, identity);
    const result = await this.transaction((client) => this.admitSubmission(client, prepared));
    return this.withFreshAssets(result);
  }

  private assertSubmissionAuthority(options: Submission): void {
    const { workspaceId, idempotencyKey, principal } = options;
    if (principal && principal.workspaceId !== workspaceId)
      throw new EngineError(
        'policy_denied',
        'The authenticated workspace does not match admission.',
        403,
      );
    if (!idempotencyKey || idempotencyKey.length > 200)
      throw new EngineError(
        'idempotency_required',
        'Provide an Idempotency-Key of 1–200 characters.',
      );
  }

  private submissionIdentity(request: GenerateInput) {
    const metadata = parseGenerationMetadata(request.metadata);
    const { metadata: _metadata, ...input } = request;
    const hash = requestHash({
      ...input,
      ...(Object.keys(metadata).length ? { metadata } : {}),
    });
    return { input, metadata, hash };
  }

  private async prepareSubmission(
    options: Submission,
    { input, metadata, hash } = this.submissionIdentity(options.input),
  ) {
    this.assertProviderExecutionEnabled();
    const { workspaceId, idempotencyKey } = options;
    const feePolicy = this.commercialHooks?.feePolicy;
    if (input.feeAcceptance && !feePolicy)
      throw new EngineError(
        'fee_policy_unavailable',
        'The accepted fee policy is unavailable.',
        503,
      );
    if (
      input.feeAcceptance &&
      (input.feeAcceptance.policyId !== feePolicy?.id ||
        input.feeAcceptance.policyVersion !== feePolicy?.version)
    )
      throw new EngineError(
        'fee_policy_mismatch',
        'Review the current fee policy before submitting.',
        409,
      );
    if (input.feeAcceptance && input.billing === 'byok')
      throw new EngineError(
        'fee_managed_only',
        'The fee fixture supports managed generation only.',
        422,
      );
    if (input.webhookUrl) {
      if (!this.webhookKeyRing.signingKey)
        throw new EngineError(
          'webhook_signing_not_configured',
          'Per-request webhooks are unavailable because Ed25519 webhook signing keys are not configured on this server.',
          503,
        );
      await resolvePublicTarget(input.webhookUrl, this.webhookResolve, { label: 'Webhook' });
    }
    if (!this.storage)
      throw new EngineError(
        'storage_not_configured',
        'Private output storage must be configured before generation.',
        503,
      );
    // Fast refusal avoids unneeded imports; the same hold is rechecked under the reserve lock.
    if (await (this.commercialHooks?.hasActiveBillingHold(this.pool, workspaceId) ?? false))
      throw new EngineError('billing_hold', 'Billing needs review before new generation.', 409);
    if (
      (!this.injectedAdapters || input.billing === 'byok') &&
      !/^[a-f0-9]{64}$/i.test(this.vaultKey ?? '')
    )
      throw new EngineError(
        'vault_not_configured',
        'Encrypted original provider credentials must be configured before generation.',
        503,
      );
    const policy = reverseVideoPolicy({ ...input, metadata });
    const canonical = this.normalizeInput(
      policy ? { ...input, reverseVideo: policy, metadata } : input,
    );
    if (policy) {
      delete canonical.metadata;
      const issue = await generationReuseIssue(this.pool, workspaceId, canonical);
      if (issue) throw new EngineError('reverse_video_reuse_denied', issue, 422);
    }
    if (canonical.queueStartDeadlineAt)
      canonical.queueStartDeadlineAt = new Date(canonical.queueStartDeadlineAt).toISOString();
    const initial = options.principal
      ? constrainGovernedInput(this.catalog, options.principal.policy, canonical)
      : canonical;
    if (this.executionScope.profile !== 'unrestricted') {
      if (
        !this.catalog.routes.some((route) =>
          executionScopeAllows(this.executionScope, route, initial),
        ) ||
        !(await this.qualificationFrameMatches(workspaceId, initial))
      )
        throw new EngineError('execution_scope_denied', executionScopeReason, 422);
      await this.assertExecutionScopeTransition();
    }
    // Cheap capability rejection precedes input network work. Owned references
    // use a non-secret placeholder here; readiness is checked by preparation.
    const preflightInput = {
      ...initial,
      input: await mapGenerationAssets(initial.input, async (asset) =>
        'assetKey' in asset
          ? {
              url: `https://assets.opengen.dev/owned/${encodeURIComponent(asset.assetKey!)}`,
            }
          : asset,
      ),
    };
    const refusalReasons = new Map<string, string>();
    const preliminaryRoutes = await this.executableForWorkspace(
      workspaceId,
      preflightInput,
      initial,
      refusalReasons,
    );
    if (
      !preliminaryRoutes.length ||
      (initial.routeId && !preliminaryRoutes.includes(initial.routeId))
    )
      throw new EngineError(
        'no_executable_route',
        closedRouteNotice(initial.modelId, this.catalog, initial.routeId) ??
          withReasons(
            'No configured, compatible route can execute this request.',
            initial.routeId ? [refusalReasons.get(initial.routeId)] : [...refusalReasons.values()],
          ),
        422,
      );
    const frozenPreparation = await this.ownedAssets!.prepare({
      workspaceId,
      idempotencyKey,
      input: canonical,
      requestHash: hash,
    });
    const prepared = await this.resolveInput(workspaceId, {
      ...frozenPreparation.input,
      routing: initial.routing,
    });
    const executableRouteIds = await this.executableForWorkspace(
      workspaceId,
      prepared,
      frozenPreparation.input,
    );
    const metrics =
      prepared.routing?.preference && prepared.routing.preference !== 'cost'
        ? await this.routeMetrics(prepared)
        : undefined;
    return {
      options,
      input,
      metadata,
      hash,
      frozenPreparation,
      prepared,
      executableRouteIds,
      metrics,
    };
  }

  private insufficientBalanceError(
    requiredMicros: number,
    availableMicros: number,
  ): InsufficientBalanceEngineError {
    const billingUrl = this.publicOrigin ? `${this.publicOrigin}/billing` : '/billing';
    const providersUrl = this.publicOrigin
      ? `${this.publicOrigin}/app/providers`
      : '/app/providers';
    const action = this.hostedBillingEnabled
      ? `Top up at ${billingUrl} or configure BYOK at ${providersUrl}.`
      : `Ask your gateway operator for workspace credit or configure BYOK at ${providersUrl}.`;
    return new InsufficientBalanceEngineError(
      `Insufficient available credit: need ${formatEngineUsd(requiredMicros)}, have ${formatEngineUsd(availableMicros)}. ${action}`,
      requiredMicros,
      availableMicros,
    );
  }

  private async admitSubmission(
    client: PoolClient,
    preparation: Awaited<ReturnType<Engine['prepareSubmission']>>,
    comparisonRouteId?: string,
  ): Promise<Job> {
    this.assertProviderExecutionEnabled();
    const { options, input, metadata, hash, frozenPreparation, executableRouteIds, metrics } =
      preparation;
    const { workspaceId, idempotencyKey } = options;
    let { prepared } = preparation;
    // Serialize reservation admission per workspace, including idempotent concurrent submissions.
    const balance = await client.query('SELECT * FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
      workspaceId,
    ]);
    if (!balance.rows[0]) throw new EngineError('workspace_not_found', 'Workspace not found.', 404);
    const previous = await client.query<JobRow>(
      'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND idempotency_key=$2',
      [workspaceId, idempotencyKey],
    );
    if (previous.rows[0]) {
      if (comparisonRouteId)
        throw new EngineError(
          'idempotency_conflict',
          'A comparison child key already exists.',
          409,
        );
      if (previous.rows[0].request_hash !== hash)
        throw new EngineError(
          'idempotency_conflict',
          'This idempotency key already belongs to a different request.',
          409,
        );
      options.onReplay?.();
      return job(previous.rows[0]);
    }
    // Preparation can involve storage I/O. Recheck live source/member/grant,
    // rotation version and narrowed policy under the authoritative reserve lock.
    const current = options.principal
      ? await revalidateGovernanceAuthority(client, options.principal)
      : undefined;
    const effectivePolicy = constrainRoutingPolicy(current?.policy, input.routing);
    prepared = {
      ...prepared,
      routing: materializeRoutingPolicy(this.catalog, effectivePolicy, prepared.modelId),
    };
    if (current?.maxCostMicros !== undefined)
      prepared = {
        ...prepared,
        maxCostMicros: Math.min(prepared.maxCostMicros ?? Infinity, current.maxCostMicros),
      };
    const storedInput: GenerateInput = {
      ...frozenPreparation.input,
      routing: prepared.routing,
      ...(prepared.maxCostMicros === undefined ? {} : { maxCostMicros: prepared.maxCostMicros }),
      ...(prepared.routeId ? { routeId: prepared.routeId } : {}),
    };
    if (
      !this.catalog.routes.some((route) =>
        this.scopeAllowsPrepared(storedInput, route, frozenPreparation.manifest),
      )
    )
      throw new EngineError('execution_scope_denied', executionScopeReason, 422);
    await this.assertLegacyCapacityReconciled(client);
    if (await (this.commercialHooks?.hasActiveBillingHold(client, workspaceId) ?? false))
      throw new EngineError('billing_hold', 'Billing needs review before new generation.', 409);
    const manifestMedia = this.inputMediaHintsFromManifest(
      frozenPreparation.manifest,
      prepared.operation,
    );
    const draftMedia = prepared.input.draftJobId
      ? await this.resolveOwnedDraftMediaHints(client, workspaceId, prepared.input.draftJobId, {
          useSavepoint: true,
        })
      : undefined;
    const isRunwaySeedance25Route = (routeId: string) => {
      const route = this.catalog.routes.find((entry) => entry.id === routeId);
      return Boolean(
        route &&
        route.adapter === 'runway' &&
        (route.upstreamModelId === 'seedance2_6' ||
          route.upstreamModelId === 'seedance2_5' ||
          route.upstreamModelId === 'seedance2_5_flash'),
      );
    };
    const isAtlasInputVideoBilledRoute = (routeId: string) => {
      const route = this.catalog.routes.find((entry) => entry.id === routeId);
      if (!route || route.adapter !== 'atlascloud') return false;
      return (
        route.modelId === 'kling/kling-4.0' ||
        route.modelId === 'kling/kling-4.0-flash' ||
        route.modelId === 'alibaba/happy-wan' ||
        route.modelId === 'alibaba/happy-wan-prime' ||
        route.modelId === 'alibaba/wan-3.0' ||
        route.modelId === 'alibaba/wan-3.0-prime' ||
        route.modelId === 'minimax/h3' ||
        route.modelId === 'minimax/h3-max' ||
        (prepared.operation === 'video-extend' &&
          (route.modelId === 'xai/grok-imagine-video' ||
            route.modelId === 'google/gemini-omni-1.1-flash' ||
            route.modelId === 'google/gemini-omni-1.2-flash'))
      );
    };
    const hasUnmeasuredInputVideo = frozenPreparation.manifest.some(
      (entry) =>
        entry.type === 'video' &&
        (typeof entry.durationSeconds !== 'number' ||
          !Number.isFinite(entry.durationSeconds) ||
          entry.durationSeconds <= 0),
    );
    const hasUnmeasuredDraftInputVideo =
      Boolean(prepared.input.draftJobId) &&
      (typeof draftMedia?.draftInputVideoSeconds !== 'number' ||
        !Number.isFinite(draftMedia.draftInputVideoSeconds) ||
        draftMedia.draftInputVideoSeconds < 0);
    let admissionExecutableRouteIds = executableRouteIds;
    if (input.billing !== 'byok' && (hasUnmeasuredInputVideo || hasUnmeasuredDraftInputVideo)) {
      const pinnedRouteId = comparisonRouteId ?? prepared.routeId;
      const isBlockedByUnmeasuredVideo = (routeId: string) =>
        isRunwaySeedance25Route(routeId) ||
        (hasUnmeasuredInputVideo && isAtlasInputVideoBilledRoute(routeId));
      admissionExecutableRouteIds = executableRouteIds.filter(
        (routeId) => !isBlockedByUnmeasuredVideo(routeId),
      );
      if (
        (pinnedRouteId && isBlockedByUnmeasuredVideo(pinnedRouteId)) ||
        (executableRouteIds.some(isBlockedByUnmeasuredVideo) &&
          admissionExecutableRouteIds.length === 0)
      ) {
        const atlasBlocked =
          hasUnmeasuredInputVideo &&
          ((pinnedRouteId && isAtlasInputVideoBilledRoute(pinnedRouteId)) ||
            (!pinnedRouteId && executableRouteIds.some(isAtlasInputVideoBilledRoute)));
        throw new EngineError(
          'unmeasurable_input_video',
          hasUnmeasuredDraftInputVideo && !atlasBlocked
            ? 'Managed Runway Seedance 2.5 draft finalization requires measured duration metadata for the source draft input videos.'
            : atlasBlocked
              ? 'Managed Atlas Cloud jobs billed by input video duration require standard non-fragmented MP4/WebM containers with readable duration metadata so OpenGen can settle exact input-video charges. Re-mux the video (e.g. ffmpeg -movflags +faststart) or use BYOK.'
              : 'Managed Runway Seedance 2.5 jobs with input videos require standard non-fragmented MP4/WebM containers with readable duration metadata so OpenGen can settle exact input-video charges. Re-mux the video (e.g. ffmpeg -movflags +faststart) or use BYOK.',
          422,
        );
      }
    }
    // Managed pixel-billed image routes (Clarity Upscaler, Replicate Grok image-edit) require
    // measurable input image dimensions bounded by the 40 MP ceiling so reservations and
    // fallback settlements cover every accepted image.
    const isPixelBilledImageRoute = (routeId: string) => {
      const route = this.catalog.routes.find((entry) => entry.id === routeId);
      return Boolean(
        route &&
        ((route.modelId === 'clarity/clarity-upscaler' && prepared.operation === 'image-upscale') ||
          (route.adapter === 'replicate' &&
            route.modelId === 'xai/grok-imagine-image-2.0' &&
            prepared.operation === 'image-edit')),
      );
    };
    const imageEntries = frozenPreparation.manifest.filter((entry) => entry.type === 'image');
    const hasUnmeasuredInputImage = imageEntries.some(
      (entry) =>
        typeof entry.width !== 'number' ||
        !Number.isFinite(entry.width) ||
        entry.width <= 0 ||
        typeof entry.height !== 'number' ||
        !Number.isFinite(entry.height) ||
        entry.height <= 0,
    );
    const hasOversizedInputImage = imageEntries.some(
      (entry) =>
        typeof entry.width === 'number' &&
        typeof entry.height === 'number' &&
        entry.width * entry.height > 40_000_000,
    );
    if (
      input.billing !== 'byok' &&
      imageEntries.length > 0 &&
      (hasUnmeasuredInputImage || hasOversizedInputImage)
    ) {
      const pinnedRouteId = comparisonRouteId ?? prepared.routeId;
      const beforeFilter = admissionExecutableRouteIds;
      admissionExecutableRouteIds = admissionExecutableRouteIds.filter(
        (routeId) => !isPixelBilledImageRoute(routeId),
      );
      if (
        (pinnedRouteId && isPixelBilledImageRoute(pinnedRouteId)) ||
        (beforeFilter.some(isPixelBilledImageRoute) && admissionExecutableRouteIds.length === 0)
      ) {
        throw new EngineError(
          hasOversizedInputImage ? 'input_image_too_large' : 'unmeasurable_input_image',
          hasOversizedInputImage
            ? 'Managed pixel-billed image routes support input images up to 40 megapixels. Resize the source image to <= 40 MP or use BYOK.'
            : 'Managed pixel-billed image routes require PNG, JPEG, or WebP inputs with readable pixel dimensions so OpenGen can compute conservative reservations.',
          422,
        );
      }
    }
    // Seedance 2.x models reject input images whose width/height ratio falls outside [0.40, 2.50]
    // (2:5 to 5:2). Runway takes them and adds black bars. Reject early at admission with zero
    // balance hold and a clear media-resize hint.
    if (prepared.modelId.startsWith('bytedance/seedance-2.') && imageEntries.length > 0) {
      const invalidImage = imageEntries.find(
        (entry) =>
          typeof entry.width === 'number' &&
          Number.isFinite(entry.width) &&
          entry.width > 0 &&
          typeof entry.height === 'number' &&
          Number.isFinite(entry.height) &&
          entry.height > 0 &&
          (entry.width * 5 < entry.height * 2 || entry.width * 2 > entry.height * 5),
      );
      if (
        invalidImage &&
        typeof invalidImage.width === 'number' &&
        typeof invalidImage.height === 'number'
      ) {
        const rawRatio = invalidImage.width / invalidImage.height;
        const ratioLabel =
          rawRatio < 0.01 ||
          (rawRatio >= 0.395 && rawRatio < 0.4) ||
          (rawRatio > 2.5 && rawRatio <= 2.505)
            ? rawRatio.toFixed(3)
            : rawRatio.toFixed(2);
        throw new EngineError(
          'input_image_aspect_ratio_out_of_range',
          `Input image at input.${invalidImage.path} is ${invalidImage.width}x${invalidImage.height} (aspect ratio ${ratioLabel}:1), which is outside ${prepared.modelId}'s supported input image aspect ratio range of 0.40–2.50 (2:5 to 5:2). Crop or pad the input image (not input.aspectRatio) before retrying with a new idempotency key.`,
          422,
        );
      }
    }
    const inputMedia: InputMediaHints | undefined =
      manifestMedia || (draftMedia && Object.keys(draftMedia).length > 0)
        ? { ...manifestMedia, ...draftMedia }
        : undefined;
    // Files are measured only now, so this is the first step that can tell which suppliers take them.
    const refusedFiles = new Map<string, DetailedMediaRuleIssue>();
    for (const routeId of admissionExecutableRouteIds) {
      const route = this.catalog.routes.find((entry) => entry.id === routeId);
      const issue =
        route &&
        detailedInputMediaIssue(
          route,
          prepared.operation,
          frozenPreparation.manifest,
          prepared.input,
        );
      if (issue) refusedFiles.set(routeId, issue);
    }
    if (refusedFiles.size) {
      const pinnedRouteId = comparisonRouteId ?? prepared.routeId;
      admissionExecutableRouteIds = admissionExecutableRouteIds.filter(
        (routeId) => !refusedFiles.has(routeId),
      );
      const pinnedIssue = pinnedRouteId ? refusedFiles.get(pinnedRouteId) : undefined;
      if (pinnedRouteId ? pinnedIssue : !admissionExecutableRouteIds.length) {
        let alternativeRouteIds: string[] = [];
        if (pinnedRouteId && admissionExecutableRouteIds.length > 0) {
          const { routeId: _pinned, maxCostMicros: _requestCap, ...unpinnedBase } = prepared;
          const unpinnedPrepared: GenerateInput = {
            ...unpinnedBase,
            ...(current?.maxCostMicros !== undefined
              ? { maxCostMicros: current.maxCostMicros }
              : {}),
          };
          const {
            routeId: _storedPinned,
            maxCostMicros: _storedCap,
            ...unpinnedStoredBase
          } = storedInput;
          const unpinnedScopeInput: GenerateInput = {
            ...unpinnedStoredBase,
            ...(current?.maxCostMicros !== undefined
              ? { maxCostMicros: current.maxCostMicros }
              : {}),
          };
          const alternativePlan = this.generationPlan(unpinnedPrepared, {
            executableRouteIds: admissionExecutableRouteIds,
            metrics,
            scopeInput: unpinnedScopeInput,
            ...(inputMedia ? { inputMedia } : {}),
          });
          alternativeRouteIds = alternativePlan.plan.candidates
            .filter(
              (value) =>
                value.executable &&
                value.reason === null &&
                (value.estimatedCostMicros !== null || input.billing === 'byok') &&
                admissionExecutableRouteIds.includes(value.routeId),
            )
            .map((value) => value.routeId)
            .slice(0, 5);
        }
        const rawIssues: InputMediaIssueDetail[] = pinnedRouteId
          ? pinnedIssue
            ? [{ ...pinnedIssue, routeId: pinnedRouteId }]
            : []
          : [...refusedFiles.entries()].map(([routeId, issue]) => ({ ...issue, routeId }));
        const seenIssueKeys = new Set<string>();
        const issues: InputMediaIssueDetail[] = [];
        for (const item of rawIssues) {
          const dedupeKey = `${item.path}\0${item.message}`;
          if (seenIssueKeys.has(dedupeKey)) continue;
          seenIssueKeys.add(dedupeKey);
          issues.push(item);
          if (issues.length >= 5) break;
        }
        const guidance =
          pinnedRouteId && alternativeRouteIds.length > 0
            ? `Change the file, or leave routeId out to use another supplier (${alternativeRouteIds.slice(0, 3).join(', ')}), and submit again with a new idempotency key.`
            : pinnedRouteId
              ? `No other executable route for ${prepared.modelId} accepts this file. Change the file and submit again with a new idempotency key.`
              : 'Change the file and submit again with a new idempotency key.';
        throw new InputMediaNotAcceptedEngineError(
          withReasons('', [...issues.slice(0, 4).map((item) => item.message), guidance]),
          {
            issues,
            ...(alternativeRouteIds.length > 0 ? { alternativeRouteIds } : {}),
            ...(pinnedRouteId ? { pinnedRouteId } : {}),
          },
        );
      }
    }
    const deprioritizedRouteIds =
      input.billing === 'byok'
        ? new Set<string>()
        : await this.activeDeprioritizedManagedRouteIds(client, workspaceId);
    const planWithRoutes = () => {
      const pricesBefore = startedScheduledPrices();
      const planned = this.generationPlan(prepared, {
        executableRouteIds: admissionExecutableRouteIds,
        ...(deprioritizedRouteIds.size ? { deprioritizedRouteIds } : {}),
        metrics,
        scopeInput: storedInput,
        ...(inputMedia ? { inputMedia } : {}),
      });
      const routes = new Map(
        this.catalog.routes
          .filter(({ id }) => planned.plan.candidates.some(({ routeId }) => routeId === id))
          .map((route) => [route.id, { ...route }]),
      );
      return { ...planned, routes, onePrice: startedScheduledPrices() === pricesBefore };
    };
    // A job is settled from its stored route, so the plan and the route must have one price. Plan
    // again if a scheduled price started in between, and keep these routes until the job is stored.
    let planned = planWithRoutes();
    while (!planned.onePrice) planned = planWithRoutes();
    const { plan: basePlan, snapshot } = planned;
    const plannedRoute = (id: string): Route | undefined =>
      planned.routes.get(id) ?? this.catalog.routes.find((route) => route.id === id);
    const promotionAdmission =
      this.commercialHooks?.promotions && input.billing !== 'byok' && !snapshot
        ? await this.commercialHooks.promotions.prepareAdmissionInTransaction(client, {
            catalog: this.catalog,
            workspaceId,
            input: prepared,
            plan: basePlan,
            executableRouteIds: admissionExecutableRouteIds,
            ...(deprioritizedRouteIds.size
              ? { deprioritizedRouteIds: [...deprioritizedRouteIds] }
              : {}),
            hasFeeAdmission: false,
          })
        : { plan: basePlan };
    const plan = promotionAdmission.plan;
    const candidate = plan.candidates.find(
      (value) =>
        value.routeId === plan.selectedRouteId && value.executable && value.reason === null,
    );
    if (
      !candidate ||
      (candidate.estimatedCostMicros === null && input.billing !== 'byok') ||
      !admissionExecutableRouteIds.includes(candidate.routeId) ||
      (comparisonRouteId !== undefined && candidate.routeId !== comparisonRouteId)
    ) {
      const required =
        !comparisonRouteId && minimumBlockedHold(plan, admissionExecutableRouteIds, prepared);
      if (required) {
        const available = micros(balance.rows[0].available_micros);
        const budgetError = new EngineError(
          'budget_exceeded',
          `This request needs a hold of ${required} micro-USD, above the effective maxCostMicros of ${prepared.maxCostMicros}. No job was admitted. Run estimate_cost or POST /v1/pricing/estimate without a cap and review recommendedMaxCostMicros. Reduce the request or obtain approval before increasing the limit. Use a new idempotency key only for a changed request after confirmed rejection.`,
          402,
        );
        if (input.billing !== 'byok' && available < micros(required)) {
          const credentialCeilingMicros =
            current?.maxCostMicros !== undefined && micros(required) > micros(current.maxCostMicros)
              ? current.maxCostMicros
              : undefined;
          Object.assign(budgetError, {
            requiredMicros: required,
            availableMicros: available,
            ...(credentialCeilingMicros !== undefined ? { credentialCeilingMicros } : {}),
          });
        }
        throw budgetError;
      }
      throw new EngineError(
        'no_executable_route',
        withReasons(
          'No configured, compatible route with supported pricing can execute this request.',
          [
            ...[...refusedFiles.values()].map((issue) => issue.message),
            ...plan.candidates
              .filter(({ routeId }) => executableRouteIds.includes(routeId))
              .map(({ issues }) => issues?.[0]?.message),
          ],
        ),
        422,
      );
    }
    const effectiveCandidateCost = (value: (typeof plan.candidates)[number]) => {
      if (value.promotion) {
        const listCost = micros(value.promotion.listCostMicros);
        const effectiveCost = micros(value.promotion.effectiveCostMicros);
        if (effectiveCost > listCost)
          throw new EngineError(
            'invalid_promotion_quote',
            'A promotional candidate estimate cannot exceed its list price.',
            409,
          );
      }
      const reserved = plan.candidateReservationMicros?.[value.routeId];
      if (reserved !== undefined) return micros(reserved);
      if (value.promotion) return micros(value.promotion.effectiveCostMicros);
      return micros(value.estimatedCostMicros!);
    };
    const explicitFallback = prepared.routing?.fallback === true;
    const isDiscountedPrimary = Boolean(
      candidate.promotion &&
      micros(candidate.promotion.effectiveCostMicros) < micros(candidate.promotion.listCostMicros),
    );
    const implicitFallbackEligible =
      prepared.routing?.fallback === undefined &&
      !prepared.routeId &&
      !comparisonRouteId &&
      input.billing !== 'byok' &&
      effectivePolicy?.fallback !== false &&
      !isDiscountedPrimary;
    const primaryImplicitHoldCeiling = snapshot
      ? candidate.billing?.customerEstimateMicros !== null &&
        candidate.billing?.customerEstimateMicros !== undefined
        ? micros(candidate.billing.customerEstimateMicros)
        : null
      : input.billing === 'byok'
        ? 0
        : this.commercialHooks?.promotions &&
            plan.reservationMicros !== undefined &&
            plan.reservationMicros !== null
          ? micros(plan.reservationMicros)
          : effectiveCandidateCost(candidate);
    const availableMicros = Number(balance.rows[0].available_micros);
    const isEligibleImplicitBackup = (value: (typeof plan.candidates)[number]) => {
      if (value.routeId === candidate.routeId || !value.executable || value.reason !== null)
        return false;
      if (deprioritizedRouteIds.has(value.routeId)) return false;
      // Promotion grants are only recorded for the selected primary route; never attach
      // a discounted backup whose undiscounted list price could exceed reserved_micros.
      if (
        value.promotion &&
        micros(value.promotion.effectiveCostMicros) < micros(value.promotion.listCostMicros)
      )
        return false;
      return true;
    };
    let attachedImplicitHeadroomBackup = false;
    let extraCandidates = explicitFallback
      ? plan.candidates
          .filter(
            (value) =>
              value.routeId !== candidate.routeId && value.executable && value.reason === null,
          )
          .slice(0, 3)
      : implicitFallbackEligible && primaryImplicitHoldCeiling !== null
        ? plan.candidates
            .filter((value) => {
              if (!isEligibleImplicitBackup(value)) return false;
              if (snapshot) {
                const gross = value.billing?.customerEstimateMicros;
                return (
                  gross !== null &&
                  gross !== undefined &&
                  micros(gross) <= primaryImplicitHoldCeiling
                );
              }
              return effectiveCandidateCost(value) <= primaryImplicitHoldCeiling;
            })
            .slice(0, 3)
        : [];
    // When no equal-or-cheaper healthy backup exists and the caller explicitly authorized
    // headroom via request-level maxCostMicros (non-fee, non-promo, non-draft), attach at
    // most ONE healthy bounded backup within min(maxCostMicros, +25%, +$0.05, balance, keyCap)
    // so a verified pre-acceptance quota/authentication/429/503 rejection on the cheapest route fails over
    // cleanly without ever exceeding caller-authorized budget or mutating the immutable hold.
    if (
      !explicitFallback &&
      implicitFallbackEligible &&
      extraCandidates.length === 0 &&
      primaryImplicitHoldCeiling !== null &&
      !snapshot &&
      !prepared.input.draftJobId &&
      input.maxCostMicros !== undefined &&
      prepared.maxCostMicros !== undefined &&
      (plan.reservationMicros === null ||
        plan.reservationMicros === undefined ||
        micros(plan.reservationMicros) === primaryImplicitHoldCeiling)
    ) {
      const remainingKeyCap = await new KeyBudgetStore().remainingMonthlyCapInTransaction(client, {
        workspaceId,
        keyId: current?.keyKind === 'browser' ? null : (current?.keyId ?? null),
        billing: 'managed',
      });
      const headroomCeiling = Math.min(
        micros(prepared.maxCostMicros),
        Math.floor(primaryImplicitHoldCeiling * IMPLICIT_HEADROOM_MAX_RATIO),
        primaryImplicitHoldCeiling + IMPLICIT_HEADROOM_MAX_DELTA_MICROS,
        availableMicros,
        ...(remainingKeyCap !== null ? [remainingKeyCap] : []),
      );
      if (headroomCeiling > primaryImplicitHoldCeiling) {
        const singleBackup = plan.candidates.find(
          (value) =>
            isEligibleImplicitBackup(value) && effectiveCandidateCost(value) <= headroomCeiling,
        );
        if (singleBackup) {
          extraCandidates = [singleBackup];
          attachedImplicitHeadroomBackup = true;
        }
      }
    }
    const selectedCandidates = [candidate, ...extraCandidates];
    const amount = snapshot
      ? micros(
          Math.max(
            ...selectedCandidates.map((value) => {
              const gross = value.billing?.customerEstimateMicros;
              if (gross === null || gross === undefined)
                throw new EngineError(
                  'invalid_fee_quote',
                  'A selected route lacks a gross estimate.',
                  409,
                );
              return gross;
            }),
          ),
        )
      : input.billing === 'byok'
        ? 0
        : (() => {
            const candidateCeiling = Math.max(...selectedCandidates.map(effectiveCandidateCost));
            if (
              !attachedImplicitHeadroomBackup &&
              this.commercialHooks?.promotions &&
              plan.reservationMicros !== undefined &&
              plan.reservationMicros !== null
            ) {
              const adjusted = micros(plan.reservationMicros);
              const fallbackFloor =
                selectedCandidates.length > 1
                  ? Math.max(...selectedCandidates.slice(1).map(effectiveCandidateCost))
                  : 0;
              if (adjusted > candidateCeiling || adjusted < fallbackFloor)
                throw new EngineError(
                  'invalid_promotion_quote',
                  'The promotion reservation is outside the valid candidate cost bounds.',
                  409,
                );
              return adjusted;
            }
            return candidateCeiling;
          })();
    if (snapshot && plan.reservationMicros !== amount)
      throw new EngineError('invalid_fee_quote', 'The gross estimate and reservation differ.', 409);
    const feeAdmission: EngineFeeAdmission | null = snapshot
      ? { schemaVersion: 1, snapshot, customerCeilingMicros: amount }
      : null;
    if (prepared.maxCostMicros !== undefined && amount > micros(prepared.maxCostMicros)) {
      const budgetError = new EngineError(
        'budget_exceeded',
        'The route estimate exceeds this request’s spending ceiling.',
        402,
      );
      if (input.billing !== 'byok' && availableMicros < amount) {
        const credentialCeilingMicros =
          current?.maxCostMicros !== undefined && amount > micros(current.maxCostMicros)
            ? current.maxCostMicros
            : undefined;
        Object.assign(budgetError, {
          requiredMicros: amount,
          availableMicros,
          ...(credentialCeilingMicros !== undefined ? { credentialCeilingMicros } : {}),
        });
      }
      throw budgetError;
    }
    if (availableMicros < amount) {
      throw this.insufficientBalanceError(amount, availableMicros);
    }
    const route = plannedRoute(candidate.routeId);
    const deployment = this.catalog.deployments.find((value) => value.id === route?.deploymentId);
    if (!route || !deployment)
      throw new EngineError(
        'invalid_catalog',
        'The selected route does not resolve to a deployment.',
        500,
      );
    const fallbackRoutes = selectedCandidates.map((candidate) => {
      const route = plannedRoute(candidate.routeId)!;
      return {
        route,
        deployment: this.catalog.deployments.find((value) => value.id === route.deploymentId)!,
      };
    });
    assertGovernedRoutes(
      this.catalog,
      effectivePolicy,
      prepared.modelId,
      selectedCandidates.map((value) => value.routeId),
    );
    const id = randomUUID();
    if (
      storedInput.queueStartDeadlineAt &&
      Date.parse(storedInput.queueStartDeadlineAt) <= Date.now()
    )
      throw new EngineError(
        'start_deadline_exceeded',
        'The local queue-start deadline has expired.',
        422,
      );
    const dispatches = await this.configureDispatchPools(
      client,
      workspaceId,
      fallbackRoutes,
      input.billing,
    );
    const webhookUrl = storedInput.webhookUrl ?? null;
    const webhookEvents = webhookUrl
      ? [
          ...new Set(
            storedInput.webhookEvents?.length
              ? storedInput.webhookEvents
              : defaultGenerationWebhookEvents,
          ),
        ]
      : null;
    const hasFeeColumns = await this.supportsFeeColumns(client);
    if (feeAdmission && !hasFeeColumns)
      throw new EngineError('fee_policy_unavailable', 'Generation fee schema is unavailable.', 503);
    const inserted = hasFeeColumns
      ? await client.query<JobRow>(
          `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,delivery_status,reserved_micros,fallback_routes,attribution,metadata,effective_policy,queue_start_deadline_at,execution_progress,fee_admission,webhook_url,webhook_events)
           VALUES($1,$2,$3,$4,$5,$6,$7,'queued','pending',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
          [
            id,
            workspaceId,
            idempotencyKey,
            hash,
            JSON.stringify(storedInput),
            JSON.stringify(route),
            JSON.stringify(deployment),
            amount,
            JSON.stringify(fallbackRoutes),
            JSON.stringify(attributionForPrincipal(current)),
            JSON.stringify(metadata),
            JSON.stringify(effectivePolicy),
            storedInput.queueStartDeadlineAt ?? null,
            JSON.stringify({
              phase: 'queued',
              percent: null,
              source: 'gateway',
              observedAt: new Date().toISOString(),
            }),
            feeAdmission ? JSON.stringify(feeAdmission) : null,
            webhookUrl,
            webhookEvents ? JSON.stringify(webhookEvents) : null,
          ],
        )
      : await client.query<JobRow>(
          `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,delivery_status,reserved_micros,fallback_routes,attribution,metadata,effective_policy,queue_start_deadline_at,execution_progress,webhook_url,webhook_events)
           VALUES($1,$2,$3,$4,$5,$6,$7,'queued','pending',$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
          [
            id,
            workspaceId,
            idempotencyKey,
            hash,
            JSON.stringify(storedInput),
            JSON.stringify(route),
            JSON.stringify(deployment),
            amount,
            JSON.stringify(fallbackRoutes),
            JSON.stringify(attributionForPrincipal(current)),
            JSON.stringify(metadata),
            JSON.stringify(effectivePolicy),
            storedInput.queueStartDeadlineAt ?? null,
            JSON.stringify({
              phase: 'queued',
              percent: null,
              source: 'gateway',
              observedAt: new Date().toISOString(),
            }),
            webhookUrl,
            webhookEvents ? JSON.stringify(webhookEvents) : null,
          ],
        );
    for (const { deployment: frozenDeployment } of fallbackRoutes) {
      const frozenIdentity = await this.attemptCredentials.freezeAdmission(client, {
        workspaceId,
        jobId: id,
        attempt: 0,
        deployment: frozenDeployment,
        billing: input.billing,
      });
      if (prepared.input.draftJobId) {
        const sourceCred = (
          await client.query<{ identity: string }>(
            'SELECT identity FROM mr_job_credentials WHERE job_id=$1 AND workspace_id=$2 AND deployment_id=$3',
            [prepared.input.draftJobId, workspaceId, frozenDeployment.id],
          )
        ).rows[0];
        if (sourceCred && sourceCred.identity !== frozenIdentity) {
          throw new EngineError(
            'invalid_continuation',
            'Draft finalization must use the same provider account credentials that created the source draft.',
          );
        }
      }
    }
    await enqueueDispatchInTransaction(client, {
      ...dispatches[0]!,
      jobId: id,
      attemptNumber: 1,
      startDeadlineAt: storedInput.queueStartDeadlineAt ?? null,
    });
    await this.ownedAssets!.finalizeInTransaction(
      client,
      workspaceId,
      frozenPreparation.id,
      id,
      hash,
    );
    await promotionAdmission.recordInTransaction?.(client, id);
    await new KeyBudgetStore().reserveInTransaction(client, {
      workspaceId,
      jobId: id,
      keyId: current?.keyKind === 'browser' ? null : (current?.keyId ?? null),
      billing: input.billing ?? 'managed',
      reservedMicros: amount,
    });
    await client.query(
      'UPDATE mr_workspaces SET available_micros=available_micros-$2,reserved_micros=reserved_micros+$2 WHERE id=$1',
      [workspaceId, amount],
    );
    await client.query(
      `INSERT INTO mr_ledger(id,workspace_id,job_id,kind,amount_micros,available_delta_micros,reserved_delta_micros)
       VALUES($1,$2,$3,'reserve',$4::bigint,-($4::bigint),$4::bigint)`,
      [randomUUID(), workspaceId, id, amount],
    );
    return job(inserted.rows[0]!);
  }

  async submitComparison(
    principal: Principal,
    request: { prompt: string; routeIds: [string, string]; idempotencyKey: string },
  ): Promise<ComparisonRun> {
    const { workspaceId } = principal;
    const { prompt, routeIds, idempotencyKey } = request;
    if (!idempotencyKey || idempotencyKey.length > 200)
      throw new EngineError(
        'idempotency_required',
        'Provide an Idempotency-Key of 1–200 characters.',
      );
    const canonicalRouteId = (id: string) => {
      const resolved = resolveCatalogRoute(this.catalog, id);
      return resolved &&
        (!resolved.alias?.operation || resolved.alias.operation === 'text-to-image')
        ? resolved.route.id
        : id;
    };
    const hash = createHash('sha256')
      .update(
        stableJson({
          prompt,
          routeIds: [canonicalRouteId(routeIds[0]), canonicalRouteId(routeIds[1])],
        }),
      )
      .digest('hex');
    const acceptedBefore = (
      await this.pool.query<ComparisonRow>(
        'SELECT * FROM mr_comparison_runs WHERE workspace_id=$1 AND idempotency_key=$2 AND admitted_at IS NOT NULL',
        [workspaceId, idempotencyKey],
      )
    ).rows[0];
    if (acceptedBefore) {
      if (acceptedBefore.request_hash !== hash)
        throw new EngineError(
          'idempotency_conflict',
          'This idempotency key already belongs to a different comparison request.',
          409,
        );
      return this.projectComparison(workspaceId, acceptedBefore);
    }

    this.assertProviderExecutionEnabled();
    const [firstRoute, secondRoute] = routeIds.map((id) => {
      const resolved = resolveCatalogRoute(this.catalog, id);
      if (!resolved || resolved.route.status === 'retired') return undefined;
      if (resolved.alias?.operation && resolved.alias.operation !== 'text-to-image')
        return undefined;
      return resolved.route;
    });
    if (
      !firstRoute ||
      !secondRoute ||
      firstRoute.id === secondRoute.id ||
      ![firstRoute, secondRoute].every((route) => route.operations.includes('text-to-image'))
    )
      throw new EngineError(
        'incompatible_comparison',
        routeIds
          .map((id) => resolveCatalogRoute(this.catalog, id)?.route)
          .map((route) => route && closedRouteNotice(route.modelId, this.catalog, route.id))
          .find(Boolean) ?? 'Choose two different exact text-to-image routes.',
        422,
      );

    const buildChild = async (route: Route): Promise<ComparisonChild> => {
      const input = this.normalizeInput({
        modelId: route.modelId,
        operation: 'text-to-image',
        billing: 'managed',
        routeId: route.id,
        routing: { fallback: false },
        input: { prompt, count: 1 },
      });
      const constrained = constrainGovernedInput(this.catalog, principal.policy, input);
      if (principal.maxCostMicros !== undefined)
        constrained.maxCostMicros = principal.maxCostMicros;
      const refusalReasons = new Map<string, string>();
      const executableRouteIds = await this.executableForWorkspace(
        workspaceId,
        constrained,
        constrained,
        refusalReasons,
      );
      const metrics =
        constrained.routing?.preference && constrained.routing.preference !== 'cost'
          ? await this.routeMetrics(constrained)
          : undefined;
      const routePlan = this.planRequest(constrained, {
        executableRouteIds,
        refusalReasons,
        metrics,
      });
      const candidate = routePlan.candidates.find((entry) => entry.routeId === route.id);
      if (
        routePlan.selectedRouteId !== route.id ||
        !candidate?.executable ||
        candidate.reason !== null ||
        candidate.estimatedCostMicros === null ||
        routePlan.reservationMicros == null
      )
        throw new EngineError(
          'comparison_route_unavailable',
          `${route.id} · ${candidate?.reason ?? 'No executable managed route for this request.'}`,
          422,
        );
      const ceilingMicros = micros(routePlan.reservationMicros);
      return {
        input: { ...input, maxCostMicros: ceilingMicros },
        providerId: candidate.providerId,
        endpointRegion: candidate.endpointRegion,
        estimatedMicros: micros(candidate.estimatedCostMicros),
        ceilingMicros,
        notices: candidate.notices,
      };
    };

    const children = (await Promise.all([buildChild(firstRoute), buildChild(secondRoute)])) as [
      ComparisonChild,
      ComparisonChild,
    ];
    const plan: ComparisonPlan = {
      children,
      estimatedMicros: micros(children[0].estimatedMicros + children[1].estimatedMicros),
      ceilingMicros: micros(children[0].ceilingMicros + children[1].ceilingMicros),
    };

    // Text-only preparations perform no external input imports.
    const childKeyNonce = randomUUID();
    const prepare = (child: ComparisonChild, position: number) =>
      this.prepareSubmission({
        workspaceId,
        idempotencyKey: `comparison:${childKeyNonce}:${position}`,
        input: child.input,
        principal,
      });
    let firstPrepared: Awaited<ReturnType<Engine['prepareSubmission']>>;
    let secondPrepared: Awaited<ReturnType<Engine['prepareSubmission']>>;
    try {
      firstPrepared = await prepare(children[0], 1);
      secondPrepared = await prepare(children[1], 2);
    } catch (error) {
      const existing = (
        await this.pool.query<ComparisonRow>(
          'SELECT * FROM mr_comparison_runs WHERE workspace_id=$1 AND idempotency_key=$2 AND admitted_at IS NOT NULL',
          [workspaceId, idempotencyKey],
        )
      ).rows[0];
      if (existing) {
        if (existing.request_hash !== hash)
          throw new EngineError(
            'idempotency_conflict',
            'This idempotency key already belongs to a different comparison request.',
            409,
          );
        return this.projectComparison(workspaceId, existing);
      }
      throw error;
    }

    const accepted = await this.transaction(async (client) => {
      const workspaceRow = await client.query<{ id: string; available_micros: string }>(
        'SELECT id, available_micros FROM mr_workspaces WHERE id=$1 FOR UPDATE',
        [workspaceId],
      );
      const initialAvailableMicros = workspaceRow.rows[0]
        ? Number(workspaceRow.rows[0].available_micros)
        : null;
      const existing = (
        await client.query<ComparisonRow>(
          'SELECT * FROM mr_comparison_runs WHERE workspace_id=$1 AND idempotency_key=$2 AND admitted_at IS NOT NULL',
          [workspaceId, idempotencyKey],
        )
      ).rows[0];
      if (existing) {
        if (existing.request_hash !== hash)
          throw new EngineError(
            'idempotency_conflict',
            'This idempotency key already belongs to a different comparison request.',
            409,
          );
        return existing;
      }
      // Both children retain their supply locks until this transaction commits.
      // Acquire their union in the usual stable order before either admission.
      const routes = [firstRoute, secondRoute].map((route) => {
        const deployment = this.catalog.deployments.find(
          (value) => value.id === route.deploymentId,
        );
        if (!deployment)
          throw new EngineError('invalid_catalog', 'A comparison route is unavailable.', 500);
        return { route, deployment };
      });
      await this.configureDispatchPools(client, workspaceId, routes, 'managed');
      let firstJob: Job | undefined;
      let secondJob: Job;
      try {
        firstJob = await this.admitSubmission(client, firstPrepared, firstRoute.id);
        secondJob = await this.admitSubmission(client, secondPrepared, secondRoute.id);
      } catch (error) {
        if (error instanceof InsufficientBalanceEngineError && initialAvailableMicros !== null) {
          const combinedRequiredMicros = firstJob
            ? firstJob.reservedMicros + error.requiredMicros
            : error.requiredMicros + children[1].ceilingMicros;
          throw this.insufficientBalanceError(combinedRequiredMicros, initialAvailableMicros);
        }
        throw error;
      }
      const inserted = await client.query<ComparisonRow>(
        `INSERT INTO mr_comparison_runs(
           workspace_id,id,quote,child_key_nonce,expires_at,admitted_at,
           first_job_id,second_job_id,idempotency_key,request_hash
         )
         VALUES($1,$2,$3,$4,clock_timestamp(),clock_timestamp(),$5,$6,$7,$8)
         RETURNING *`,
        [
          workspaceId,
          randomUUID(),
          JSON.stringify(plan),
          childKeyNonce,
          firstJob.id,
          secondJob.id,
          idempotencyKey,
          hash,
        ],
      );
      return inserted.rows[0]!;
    });
    return this.projectComparison(workspaceId, accepted);
  }

  async lookupComparison(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<ComparisonRun | null> {
    if (!idempotencyKey || idempotencyKey.length > 200)
      throw new EngineError(
        'idempotency_required',
        'Provide an Idempotency-Key of 1–200 characters.',
      );
    const { rows } = await this.pool.query<ComparisonRow>(
      'SELECT * FROM mr_comparison_runs WHERE workspace_id=$1 AND idempotency_key=$2 AND admitted_at IS NOT NULL',
      [workspaceId, idempotencyKey],
    );
    return rows[0] ? this.projectComparison(workspaceId, rows[0]) : null;
  }

  private async comparisonRow(workspaceId: string, id: string): Promise<ComparisonRow | undefined> {
    const { rows } = await this.pool.query<ComparisonRow>(
      'SELECT * FROM mr_comparison_runs WHERE workspace_id=$1 AND id=$2',
      [workspaceId, id],
    );
    return rows[0];
  }

  private async projectComparison(workspaceId: string, row: ComparisonRow): Promise<ComparisonRun> {
    const projectChild = async (id: string): Promise<ComparisonJob | null> => {
      const child = await this.privateJobRow(workspaceId, id);
      if (!child) return null;
      const value = await this.withFreshAssets(job(child));
      const timing = normalizeJobTimings(child.execution_timings)?.execution;
      return {
        ...value,
        executionTiming: timing ? { durationMs: timing.durationMs, source: timing.source } : null,
      };
    };
    const jobs: (ComparisonJob | null)[] =
      row.first_job_id && row.second_job_id
        ? await Promise.all([projectChild(row.first_job_id), projectChild(row.second_job_id)])
        : [];
    return {
      ...row.quote,
      id: row.id,
      admittedAt: row.admitted_at!.toISOString(),
      jobs: jobs.filter((entry): entry is ComparisonJob => entry !== null),
    };
  }

  async getComparison(workspaceId: string, id: string): Promise<ComparisonRun | null> {
    validateId(id);
    const row = await this.comparisonRow(workspaceId, id);
    return row?.admitted_at ? this.projectComparison(workspaceId, row) : null;
  }

  async listComparisons(workspaceId: string): Promise<ComparisonSummary[]> {
    const { rows } = await this.pool.query<{
      id: string;
      admitted_at: Date;
      first_route: string;
      second_route: string;
    }>(
      `SELECT id,admitted_at,quote#>>'{children,0,input,routeId}' AS first_route,
         quote#>>'{children,1,input,routeId}' AS second_route
       FROM mr_comparison_runs WHERE workspace_id=$1 AND admitted_at IS NOT NULL
       ORDER BY admitted_at DESC,id DESC LIMIT 20`,
      [workspaceId],
    );
    return rows.map((row) => ({
      id: row.id,
      admittedAt: row.admitted_at.toISOString(),
      routeIds: [row.first_route, row.second_route],
    }));
  }

  private async cleanupLegacyComparisonDrafts(): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `DELETE FROM mr_comparison_runs
       WHERE admitted_at IS NULL AND (workspace_id,id) IN (
         SELECT workspace_id,id FROM mr_comparison_runs
         WHERE admitted_at IS NULL AND expires_at<=clock_timestamp()
         ORDER BY expires_at LIMIT 20
       )`,
    );
    return Boolean(rowCount);
  }

  async getJob(workspaceId: string, id: string): Promise<Job | null> {
    validateId(id);
    const { rows } = await this.pool.query<JobRow>(
      'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2',
      [workspaceId, id],
    );
    return rows[0] ? this.withFreshAssets(job(rows[0])) : null;
  }

  /** Installation operator transport only; customer reads never include provider task IDs. */
  async inspectJob(workspaceId: string, id: string): Promise<Job | null> {
    validateId(id);
    const row = await this.privateJobRow(workspaceId, id);
    return row ? { ...(await this.withFreshAssets(job(row))), upstreamId: row.upstream_id } : null;
  }

  private async withFreshAssets(value: Job): Promise<Job> {
    return projectCustomerJob(value.workspaceId, value, this.customerOutputSigner);
  }

  async listJobsPage(
    workspaceId: string,
    filters: ActivityFilters = {},
  ): Promise<{ items: Job[]; nextCursor: string | null }> {
    const query = buildJobPageQuery(workspaceId, filters, 100);
    const { rows } = await this.pool.query<JobRow & { cursor_at: string }>(
      `SELECT j.*, to_char(j.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at
       FROM mr_jobs j
       WHERE ${query.clauses.join(' AND ')}
       ORDER BY j.created_at DESC, j.id DESC
       LIMIT $${query.values.length}`,
      query.values,
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: await Promise.all(page.map((row) => this.withFreshAssets(job(row)))),
      nextCursor:
        rows.length > query.limit && last ? query.encodeCursor(last.cursor_at, last.id) : null,
    };
  }

  async listJobs(workspaceId: string, filters: ActivityFilters = {}): Promise<Job[]> {
    return (await this.listJobsPage(workspaceId, filters)).items;
  }

  async createWorldSession(args: CreateWorldSessionArgs): Promise<WorldSessionView> {
    return this.worldSessions.createWorldSession(args);
  }

  async signalWorldSession(
    workspaceId: string,
    id: string,
    signal: WorldSessionSignalRequest,
  ): Promise<WorldSessionSignalResponse> {
    return this.worldSessions.signalWorldSession(workspaceId, id, signal);
  }

  async heartbeatWorldSession(
    workspaceId: string,
    id: string,
  ): Promise<WorldSessionHeartbeatResponse> {
    return this.worldSessions.heartbeatWorldSession(workspaceId, id);
  }

  async endWorldSession(
    workspaceId: string,
    id: string,
    relay?: ManagedRelayOutcome,
  ): Promise<WorldSessionEndResponse> {
    return this.worldSessions.endWorldSession(workspaceId, id, relay);
  }

  async getWorldSession(workspaceId: string, id: string): Promise<WorldSessionView | null> {
    return this.worldSessions.getWorldSession(workspaceId, id);
  }

  async lookupWorldSession(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<WorldSessionView | null> {
    return this.worldSessions.lookupWorldSession(workspaceId, idempotencyKey);
  }

  async listWorldSessions(
    workspaceId: string,
    query?: WorldSessionListQuery,
  ): Promise<WorldSessionListPage> {
    return this.worldSessions.listWorldSessions(workspaceId, query);
  }

  async workWorldSessionsOnce(): Promise<boolean> {
    return this.worldSessions.workWorldSessionsOnce();
  }

  async reapWorldSessionDeadlinesOnce(options?: {
    dispatchTeardown?: (task: Promise<void>) => void;
    maxConcurrentTeardowns?: number;
    activeTeardowns?: number;
  }): Promise<boolean> {
    return this.worldSessions.reapWorldSessionDeadlinesOnce(options);
  }

  async workWorldSessionSettlementsOnce(): Promise<boolean> {
    return this.worldSessions.workWorldSessionSettlementsOnce();
  }

  async claimManagedGoogleRelay(
    sessionId: string,
    relayToken: string,
  ): Promise<import('./world-sessions.js').ManagedGoogleRelayClaim | null> {
    return this.worldSessions.claimManagedGoogleRelay(sessionId, relayToken);
  }

  async ledger(
    workspaceId: string,
    options: { after?: string; limit?: number } = {},
  ): Promise<Record<string, unknown>[]> {
    const limit = options.limit ?? 100;
    if (options.after) validateId(options.after);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new EngineError('invalid_limit', 'Ledger page size must be 1–1000.');
    const { rows } = await this.pool.query(
      `SELECT id,job_id,world_session_id,kind,amount_micros,available_delta_micros,reserved_delta_micros,details,created_at FROM mr_ledger
      WHERE workspace_id=$1 AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM mr_ledger WHERE id=$2 AND workspace_id=$1))
      ORDER BY created_at DESC,id DESC LIMIT $3`,
      [workspaceId, options.after ?? null, limit],
    );
    return rows;
  }

  async reconcile(
    workspaceId: string,
    id: string,
    input: Reconciliation,
    authority?: { operatorId: string },
  ): Promise<Job> {
    const existing = await this.internalJob(workspaceId, id);
    if (!existing) throw new EngineError('not_found', 'Generation not found.', 404);
    const prior = (
      await this.pool.query(
        'SELECT request_hash FROM mr_reconciliations WHERE workspace_id=$1 AND job_id=$2 AND reference=$3',
        [workspaceId, id, input.reference],
      )
    ).rows[0];
    if (prior) {
      if (prior.request_hash !== createHash('sha256').update(stableJson(input)).digest('hex'))
        throw new EngineError(
          'reconciliation_conflict',
          'This reference already records different evidence or cost.',
          409,
        );
      return existing;
    }
    if (
      input.supplierCostMicros !== undefined &&
      input.action !== 'settle' &&
      input.action !== 'resolve'
    ) {
      throw new EngineError(
        'invalid_settlement',
        'supplierCostMicros is supported only on settle or resolve reconciliations.',
      );
    }
    if (input.supplierCostMicros !== undefined) {
      if (input.supplierCostMicros !== null) {
        micros(input.supplierCostMicros);
      }
      if (existing.billing && input.supplierCostMicros !== input.billedCostMicros) {
        throw new EngineError(
          'invalid_settlement',
          'Fee-bearing operator-audited settlement requires supplierCostMicros to match billedCostMicros.',
        );
      }
    }
    if (input.action === 'record-supplier-cost') {
      if (input.billedCostMicros === undefined)
        throw new EngineError(
          'invalid_settlement',
          'Recording supplier cost requires evidenced billedCostMicros.',
        );
      micros(input.billedCostMicros);
      return this.transaction(async (client) => {
        await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
        const row = (
          await client.query<JobRow>(
            'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
            [workspaceId, id],
          )
        ).rows[0];
        if (!row) throw new EngineError('not_found', 'Generation not found.', 404);
        const hash = createHash('sha256').update(stableJson(input)).digest('hex');
        const replay = (
          await client.query(
            'SELECT request_hash FROM mr_reconciliations WHERE workspace_id=$1 AND job_id=$2 AND reference=$3',
            [workspaceId, id, input.reference],
          )
        ).rows[0];
        if (replay) {
          if (replay.request_hash !== hash)
            throw new EngineError(
              'reconciliation_conflict',
              'This reference already records different evidence or cost.',
              409,
            );
          return job(row);
        }
        if (row.settled_micros === null)
          throw new EngineError(
            'invalid_transition',
            'Use settle or resolve for unsettled jobs; record-supplier-cost applies only after customer settlement.',
            409,
          );
        if (row.upstream_cost_micros !== null)
          throw new EngineError(
            'already_reconciled',
            'Upstream supplier cost has already been recorded for this job.',
            409,
          );
        await client.query(
          'INSERT INTO mr_reconciliations(id,workspace_id,job_id,reference,request_hash,action,note,evidence_url) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            randomUUID(),
            workspaceId,
            id,
            input.reference,
            hash,
            input.action,
            input.note,
            input.evidenceUrl,
          ],
        );
        const updated = (
          await client.query<JobRow>(
            'UPDATE mr_jobs SET upstream_cost_micros=$2,updated_at=now() WHERE id=$1 RETURNING *',
            [id, input.billedCostMicros],
          )
        ).rows[0]!;
        return job(updated);
      }).then((value) => this.withFreshAssets(value));
    }
    let result: ProviderResult;
    if (input.action === 'resume') {
      if (!['submission-unknown', 'submitting'].includes(existing.status))
        throw new EngineError(
          'invalid_transition',
          'Only an unresolved submission can be resumed by evidence.',
          409,
        );
      if (!input.upstreamId || (existing.upstreamId && existing.upstreamId !== input.upstreamId))
        throw new EngineError(
          'invalid_upstream_id',
          'Resume requires the original provider task ID.',
        );
      result = { status: 'running' };
    } else if (input.action === 'reject') {
      if (existing.upstreamId || existing.status !== 'submission-unknown')
        throw new EngineError(
          'invalid_transition',
          'Only unconfirmed acceptance can be rejected by evidence.',
          409,
        );
      result = {
        status: 'failed',
        failureCategory: 'invalid',
        billedCostMicros: 0,
        error: 'The installation operator confirmed that the upstream request was not accepted.',
      };
    } else if (input.action === 'resolve') {
      if (!['submission-unknown', 'running'].includes(existing.status))
        throw new EngineError(
          'invalid_transition',
          'Only a stuck running or unknown-acceptance job can be resolved to terminal and settled.',
          409,
        );
      if (input.billedCostMicros === undefined)
        throw new EngineError(
          'invalid_settlement',
          'Resolve requires evidenced provider cost (use 0 for confirmed zero cost).',
        );
      micros(input.billedCostMicros);
      const terminalStatus = input.terminalStatus ?? 'failed';
      if (terminalStatus !== 'failed' && terminalStatus !== 'cancelled')
        throw new EngineError(
          'invalid_transition',
          'Resolve target status must be failed or cancelled.',
        );
      const billing = existing.input.billing === 'byok' ? 'byok' : 'managed';
      const resolvedError = jobError(
        terminalStatus === 'cancelled' ? 'job_cancelled' : 'job_interrupted',
        { billing },
      );
      result = {
        status: terminalStatus,
        ...(terminalStatus === 'failed' ? { failureCategory: 'technical' as const } : {}),
        billedCostMicros: input.billedCostMicros,
        ...(input.supplierCostMicros !== undefined
          ? { supplierCostMicros: input.supplierCostMicros }
          : {}),
        structuredError: resolvedError,
        error: resolvedError.message,
      };
    } else {
      if (!terminal.has(existing.status) || input.billedCostMicros === undefined)
        throw new EngineError(
          'invalid_settlement',
          'Reconciliation requires a completed job and evidenced provider cost.',
        );
      micros(input.billedCostMicros);
      const billing = existing.input.billing === 'byok' ? 'byok' : 'managed';
      const existingError = normalizeJobError(existing.structuredError, { billing });
      const settledError =
        existing.status === 'cancelled' &&
        (!existingError || existingError.code === 'provider_outcome_unknown')
          ? jobError('job_cancelled', { billing })
          : existing.status === 'failed' &&
              existingError?.code === 'provider_outcome_unknown' &&
              input.billedCostMicros === 0
            ? jobError('job_interrupted', { billing })
            : existingError;
      const preservedCategory =
        existing.status === 'failed' && settledError
          ? settledError.category === 'invalid_input'
            ? ('invalid' as const)
            : settledError.category
          : undefined;
      result = {
        status: existing.status as 'succeeded' | 'failed' | 'cancelled',
        ...(preservedCategory ? { failureCategory: preservedCategory } : {}),
        ...(settledError ? { structuredError: settledError, error: settledError.message } : {}),
        billedCostMicros: input.billedCostMicros,
        ...(input.supplierCostMicros !== undefined
          ? { supplierCostMicros: input.supplierCostMicros }
          : {}),
      };
    }
    const reconciled = await this.applyProviderResult(
      workspaceId,
      id,
      result,
      input,
      {
        attemptCount: existing.attemptCount,
        routeId: existing.routeId,
        deploymentId: existing.deploymentId,
        upstreamId: existing.upstreamId,
      },
      authority,
    );
    if (terminal.has(reconciled.status) && this.providerExecutionEnabled) {
      await this.cleanupReconciledProviderAssets(workspaceId, id);
    }
    return reconciled;
  }

  async reconciliations(workspaceId: string, id: string) {
    validateId(id);
    return (
      await this.pool.query(
        'SELECT reference,action,note,evidence_url,created_at FROM mr_reconciliations WHERE workspace_id=$1 AND job_id=$2 ORDER BY created_at DESC',
        [workspaceId, id],
      )
    ).rows;
  }

  async pendingReconciliations(
    options: {
      workspaceId?: string;
      kind?: 'customer-hold' | 'supplier-cost' | 'all';
      minAgeMinutes?: number;
      limit?: number;
    } = {},
  ): Promise<PendingReconciliationItem[]> {
    const kind = options.kind ?? 'customer-hold';
    const limit = Math.min(Math.max(1, options.limit ?? 100), 200);
    const minAgeMinutes = Math.max(0, Math.min(options.minAgeMinutes ?? 0, 525_600));
    const { rows } = await this.pool.query<{
      id: string;
      workspace_id: string;
      pending_kind: 'customer-hold' | 'supplier-cost';
      status: string;
      route_id: string;
      deployment_id: string;
      provider_id: string | null;
      upstream_id: string | null;
      reserved_micros: string;
      settled_micros: string | null;
      attempt_count: number;
      billing_poll_pending: boolean;
      created_at: Date;
      completed_at: Date | null;
      age_minutes: number;
    }>(
      `SELECT j.id,
              j.workspace_id,
              CASE WHEN j.settled_micros IS NULL THEN 'customer-hold' ELSE 'supplier-cost' END AS pending_kind,
              j.status,
              j.route_snapshot->>'id' AS route_id,
              j.deployment_snapshot->>'id' AS deployment_id,
              j.deployment_snapshot->>'providerId' AS provider_id,
              j.upstream_id,
              j.reserved_micros::text,
              j.settled_micros::text,
              j.attempt_count,
              j.billing_poll_pending,
              j.created_at,
              j.completed_at,
              GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (clock_timestamp() - COALESCE(a.first_started_at, j.created_at))) / 60))::integer AS age_minutes
         FROM mr_jobs j
         LEFT JOIN (
           SELECT job_id, min(started_at) AS first_started_at
             FROM mr_attempts
            GROUP BY job_id
         ) a ON a.job_id = j.id
        WHERE (
            ($4 IN ('customer-hold', 'all')
              AND j.settled_micros IS NULL
              AND j.reserved_micros > 0
              AND (
                j.status IN ('succeeded', 'failed', 'cancelled', 'submission-unknown')
                OR (j.status = 'running' AND COALESCE(a.first_started_at, j.created_at) <= clock_timestamp() - interval '60 minutes')
              ))
            OR ($4 IN ('supplier-cost', 'all')
              AND j.settled_micros IS NOT NULL
              AND j.upstream_cost_micros IS NULL
              AND COALESCE(j.input->>'billing', 'managed') = 'managed'
              AND j.status IN ('succeeded', 'failed', 'cancelled')
              AND j.attempt_count > 0)
          )
          AND ($1::text IS NULL OR j.workspace_id = $1)
          AND COALESCE(a.first_started_at, j.created_at) <= clock_timestamp() - ($2 * interval '1 minute')
        ORDER BY COALESCE(a.first_started_at, j.created_at) ASC, j.id ASC
        LIMIT $3`,
      [options.workspaceId ?? null, minAgeMinutes, limit, kind],
    );
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      pendingKind: row.pending_kind,
      status: row.status,
      routeId: row.route_id,
      deploymentId: row.deployment_id,
      providerId: row.provider_id,
      upstreamId: row.upstream_id,
      reservedMicros: Number(row.reserved_micros),
      settledMicros: row.settled_micros === null ? null : Number(row.settled_micros),
      attemptCount: row.attempt_count,
      billingPollPending: row.billing_poll_pending,
      createdAt: row.created_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
      ageMinutes: row.age_minutes,
    }));
  }

  async getWorkerDrainState(): Promise<WorkerDrainState> {
    let draining = false;
    let drainUntil: string | null = null;
    let reason: string | null = null;
    let updatedAt: string | null = null;
    if (await this.supportsWorkerControlTable(this.pool)) {
      const { rows } = await this.pool.query<{
        draining: boolean;
        drain_until: Date | null;
        drain_reason: string | null;
        updated_at: Date;
      }>(
        `SELECT (drain_until IS NOT NULL AND drain_until > clock_timestamp()) AS draining,
                drain_until,
                drain_reason,
                updated_at
           FROM mr_worker_control
          WHERE id = 1`,
      );
      const row = rows[0];
      if (row) {
        draining = Boolean(row.draining);
        drainUntil = draining && row.drain_until ? row.drain_until.toISOString() : null;
        reason = draining ? row.drain_reason : null;
        updatedAt = row.updated_at.toISOString();
      }
    }
    const activeIds = [...this.activeSubmissionJobIds];
    const submittingJobs = Number(
      (
        await this.pool.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM mr_jobs
            WHERE status = 'submitting'
               OR id = ANY($1::uuid[])`,
          [activeIds],
        )
      ).rows[0]?.count ?? 0,
    );
    const runningMediaTasks = (await this.supportsMediaTasksTable(this.pool))
      ? Number(
          (
            await this.pool.query<{ count: string }>(
              `SELECT count(*)::text AS count
                 FROM mr_media_tasks
                WHERE status = 'running'
                  AND (lease_until IS NULL OR lease_until >= clock_timestamp())`,
            )
          ).rows[0]?.count ?? 0,
        )
      : 0;
    return {
      draining,
      drainUntil,
      reason,
      updatedAt,
      inFlight: {
        submittingJobs,
        runningMediaTasks,
        total: submittingJobs + runningMediaTasks,
      },
    };
  }

  async setWorkerDrain(input: WorkerDrainInput): Promise<WorkerDrainState> {
    if (!(await this.supportsWorkerControlTable(this.pool))) {
      throw new EngineError(
        'worker_drain_unavailable',
        'Worker drain control table is not initialized. Apply pending migrations first.',
        503,
      );
    }
    if (input.action === 'drain') {
      const ttlSeconds = input.ttlSeconds ?? WORKER_DRAIN_DEFAULT_TTL_SECONDS;
      if (
        !Number.isInteger(ttlSeconds) ||
        ttlSeconds < 1 ||
        ttlSeconds > WORKER_DRAIN_MAX_TTL_SECONDS
      ) {
        throw new EngineError(
          'invalid_input',
          `ttlSeconds must be an integer between 1 and ${WORKER_DRAIN_MAX_TTL_SECONDS}.`,
          400,
        );
      }
      const normalizedReason = input.reason?.trim() ? input.reason.trim() : null;
      if (normalizedReason && normalizedReason.length > 200) {
        throw new EngineError('invalid_input', 'reason must be at most 200 characters.', 400);
      }
      await this.pool.query(
        `INSERT INTO mr_worker_control (id, drain_until, drain_reason, updated_at)
         VALUES (1, clock_timestamp() + ($1 * interval '1 second'), $2, now())
         ON CONFLICT (id) DO UPDATE
           SET drain_until = EXCLUDED.drain_until,
               drain_reason = EXCLUDED.drain_reason,
               updated_at = EXCLUDED.updated_at`,
        [ttlSeconds, normalizedReason],
      );
    } else if (input.action === 'resume') {
      await this.pool.query(
        `INSERT INTO mr_worker_control (id, drain_until, drain_reason, updated_at)
         VALUES (1, NULL, NULL, now())
         ON CONFLICT (id) DO UPDATE
           SET drain_until = NULL,
               drain_reason = NULL,
               updated_at = EXCLUDED.updated_at`,
      );
    } else {
      throw new EngineError('invalid_input', 'action must be drain or resume.', 400);
    }
    return this.getWorkerDrainState();
  }

  private async canCancelRunningAttempt(
    row: JobRow,
    client: Pick<PoolClient, 'query'> | Pool = this.pool,
  ): Promise<boolean> {
    if (!this.providerExecutionEnabled) return false;
    let adapter: ProviderAdapter | undefined;
    if (this.injectedAdapters) {
      adapter = this.adapters.find((value) => value.id === row.route_snapshot.adapter);
    } else {
      try {
        const adapters = await this.adaptersForAttempt(row, this.captureProviderOutputs, client);
        adapter = adapters.find((value) => value.id === row.route_snapshot.adapter);
      } catch {
        return false;
      }
    }
    if (typeof adapter?.cancel !== 'function') return false;
    if (typeof adapter.supportsRunningCancel === 'function') {
      const billing = row.input.billing ?? 'managed';
      return adapter.supportsRunningCancel(row.route_snapshot, row.deployment_snapshot, billing);
    }
    return true;
  }

  async supportsRunningJobCancellation(workspaceId: string, id: string): Promise<boolean> {
    if (!this.providerExecutionEnabled) return false;
    const row = await this.privateJobRow(workspaceId, id);
    if (!row || !row.upstream_id) return false;
    return this.canCancelRunningAttempt(row);
  }

  supportsRouteCancellation(routeId: string, billing: 'managed' | 'byok' = 'managed'): boolean {
    if (!this.providerExecutionEnabled) return false;
    const route = resolveCatalogRoute(this.catalog, routeId)?.route;
    if (!route?.adapter) return false;
    const adapter = this.adapters.find((value) => value.id === route.adapter);
    if (typeof adapter?.cancel !== 'function') return false;
    if (typeof adapter.supportsRunningCancel === 'function') {
      const deployment = this.catalog.deployments.find((value) => value.id === route.deploymentId);
      if (!deployment) return false;
      return adapter.supportsRunningCancel(route, deployment, billing);
    }
    return true;
  }

  async cancel(workspaceId: string, id: string): Promise<Job> {
    validateId(id);
    let terminalFailureObservation: TerminalFailureObservation | null = null;
    const committed = await this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
      const { rows } = await client.query<JobRow>(
        'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
        [workspaceId, id],
      );
      const row = rows[0];
      if (!row) throw new EngineError('not_found', 'Generation not found.', 404);
      if (terminal.has(row.status)) return job(row);
      if (row.status === 'queued') {
        const pendingDispatch = await this.currentDispatch(client, row, row.attempt_count + 1);
        const closed = pendingDispatch
          ? await cancelQueuedDispatchInTransaction(client, pendingDispatch)
          : false;
        await this.settleNeverDispatched(client, row, closed, 'cancelled');
        const updated = await client.query<JobRow>(
          `UPDATE mr_jobs
              SET status='cancelled',
                  delivery_status='failed',
                  cancellation_requested_at=COALESCE(cancellation_requested_at, now()),
                  cancellation_state='confirmed',
                  error=NULL,
                  execution_error=NULL,
                  execution_progress=$2,
                  completed_at=now(),
                  updated_at=now()
            WHERE id=$1 RETURNING *`,
          [
            id,
            JSON.stringify({
              phase: 'complete',
              percent: null,
              source: 'gateway',
              observedAt: new Date().toISOString(),
            }),
          ],
        );
        await this.ownedAssets?.releaseJobPins(client, workspaceId, id);
        await this.emitJobTerminalInTransaction(client, row, 'cancelled', 'failed');
        terminalFailureObservation = this.buildTerminalFailureObservation(
          updated.rows[0]!,
          'cancelled',
          false,
        );
        return job(updated.rows[0]!);
      }
      const adapterCanCancelRunning =
        this.providerExecutionEnabled &&
        row.status === 'running' &&
        Boolean(row.upstream_id) &&
        (await this.canCancelRunningAttempt(row, client));
      if (adapterCanCancelRunning) {
        if (row.cancellation_state === 'requested') return job(row);
        if (!row.cancellation_state || row.cancellation_state === 'none') {
          const updated = await client.query<JobRow>(
            `UPDATE mr_jobs
                SET cancellation_requested_at=now(),
                    cancellation_state='requested',
                    next_poll_at=LEAST(next_poll_at, now()),
                    updated_at=now()
              WHERE id=$1 RETURNING *`,
            [id],
          );
          if (row.attempt_count > 0) {
            await client.query(
              `UPDATE mr_attempts
                  SET cancel_requested_at=COALESCE(cancel_requested_at, now())
                WHERE job_id=$1 AND number=$2`,
              [id, row.attempt_count],
            );
          }
          // Reserved credits and dispatch slots stay held until polling confirms terminal
          // non-billable cancellation; requesting cancel never fabricates a refund.
          return job(updated.rows[0]!);
        }
      }
      const elapsedSeconds = Math.max(
        0,
        Math.floor((Date.now() - row.created_at.getTime()) / 1000),
      );
      const modelModality =
        this.catalog.models.find((m) => m.id === row.route_snapshot.modelId)?.modality ??
        inferModalityFromOperation(row.input?.operation);
      const { typicalDurationSeconds, recommendedWaitMs } = typicalDurationForOperation(
        row.input?.operation,
        modelModality,
      );
      const { min, max } = typicalDurationSeconds;
      const statusPollHint = `GET /v1/generations/${row.id}/status or MCP job_get (with waitMs=${recommendedWaitMs})`;
      const nextAction =
        row.status === 'running'
          ? `Job is still running (${elapsedSeconds}s elapsed; ${modelModality} generations typically take ${min}–${max}s). Do NOT treat this job as failed or submit a duplicate — continue polling ${statusPollHint} until terminal.`
          : row.status === 'submitting'
            ? `Job is currently being submitted to the provider (${elapsedSeconds}s elapsed). Do NOT treat it as failed or submit a duplicate — continue polling ${statusPollHint}.`
            : `Provider acceptance is unresolved (${elapsedSeconds}s elapsed). Do NOT submit a duplicate paid job — poll ${statusPollHint} or contact the operator to reconcile.`;
      const message =
        row.status === 'running'
          ? `This job is currently running at the provider (${elapsedSeconds}s elapsed; ${modelModality} generations typically take ${min}–${max}s) and cannot be cancelled once started. No local cancellation or refund was applied — do NOT treat it as failed; continue polling ${statusPollHint} until terminal.`
          : row.status === 'submitting'
            ? `This job is currently being submitted to the provider (${elapsedSeconds}s elapsed). Cancellation and a refund cannot be guaranteed while submission is in flight; no local cancellation was applied. Continue polling ${statusPollHint}.`
            : `This job has reached the provider with unresolved acceptance (${elapsedSeconds}s elapsed). Cancellation and a refund cannot be guaranteed; no local cancellation was applied. Do NOT resubmit — poll ${statusPollHint} or reconcile through the operator.`;
      throw new CancellationUnconfirmedEngineError(message, {
        jobStatus: row.status,
        elapsedSeconds,
        typicalDurationSeconds,
        recommendedWaitMs,
        cancellable: false,
        nextAction,
      });
    });
    this.emitTerminalFailure(terminalFailureObservation);
    return this.withFreshAssets(committed);
  }

  private async emitJobStartedInTransaction(client: PoolClient, row: JobRow): Promise<void> {
    const data = {
      jobId: row.id,
      status: 'running' as const,
      deliveryStatus: row.delivery_status ?? 'pending',
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
    };
    await this.events.enqueue(client, {
      workspaceId: row.workspace_id,
      type: 'generation.started',
      dedupeKey: row.id,
      data,
    });
    await this.events.enqueueJobWebhook(client, {
      jobId: row.id,
      workspaceId: row.workspace_id,
      eventType: 'generation.started',
      dedupeKey: `${row.id}:generation.started`,
      webhookUrl: row.webhook_url,
      webhookEvents: row.webhook_events,
      payload: data,
    });
  }

  private async emitJobTerminalInTransaction(
    client: PoolClient,
    row: JobRow,
    status: 'succeeded' | 'failed' | 'cancelled',
    deliveryStatus: string,
  ): Promise<void> {
    const data = {
      jobId: row.id,
      status,
      deliveryStatus,
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
    };
    // Keep emitting `generation.completed` on workspace outbox for all terminal statuses for backwards compatibility.
    await this.events.enqueue(client, {
      workspaceId: row.workspace_id,
      type: 'generation.completed',
      dedupeKey: row.id,
      data,
    });
    if (status === 'failed' || status === 'cancelled') {
      await this.events.enqueue(client, {
        workspaceId: row.workspace_id,
        type: status === 'failed' ? 'generation.failed' : 'generation.cancelled',
        dedupeKey: row.id,
        data,
      });
    }
    const adHocEvent: GenerationWebhookEvent =
      status === 'succeeded'
        ? 'generation.completed'
        : status === 'failed'
          ? 'generation.failed'
          : 'generation.cancelled';
    await this.events.enqueueJobWebhook(client, {
      jobId: row.id,
      workspaceId: row.workspace_id,
      eventType: adHocEvent,
      dedupeKey: `${row.id}:${adHocEvent}`,
      webhookUrl: row.webhook_url,
      webhookEvents: row.webhook_events,
      payload: data,
    });
  }

  private async emitJobDeliveryReadyInTransaction(
    client: PoolClient,
    row: JobRow,
    deliveryStatus: 'available' | 'partial',
  ): Promise<void> {
    const data = {
      jobId: row.id,
      status: row.status,
      deliveryStatus,
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
    };
    await this.events.enqueue(client, {
      workspaceId: row.workspace_id,
      type: 'generation.delivery_ready',
      dedupeKey: row.id,
      data,
    });
    await this.events.enqueueJobWebhook(client, {
      jobId: row.id,
      workspaceId: row.workspace_id,
      eventType: 'generation.delivery_ready',
      dedupeKey: `${row.id}:generation.delivery_ready`,
      webhookUrl: row.webhook_url,
      webhookEvents: row.webhook_events,
      payload: data,
    });
  }

  /**
   * Purge archived private output payloads under `outputs/<jobId>/`, expire delivery status,
   * and immediately invalidate `/media/:token` capabilities while leaving job audit & ledger rows immutable.
   */
  async purgeJobOutputs(workspaceId: string, id: string): Promise<JobOutputsPurgeResult> {
    validateId(id);
    const canonicalId = id.toLowerCase();
    const prefix = `outputs/${canonicalId}/`;
    // Phase 1: Lock the job and its output receipts. Refuse unsettled managed jobs (so delivery-verified
    // billing settlement is never stranded) and jobs with an active delivery lease, then atomically expire
    // receipts AND commit outputs_purged_at BEFORE touching private storage so late workers are immediately
    // fenced and /media/:token returns 410 immediately.
    const prepared = await this.transaction(async (client) => {
      const row = (
        await client.query<JobRow>(
          'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
          [workspaceId, canonicalId],
        )
      ).rows[0];
      if (!row) throw new EngineError('not_found', 'Generation not found.', 404);
      const jobId = row.id.toLowerCase();
      if (!terminal.has(row.status))
        throw new EngineError(
          'job_not_terminal',
          'Generation outputs can only be purged after the job reaches a terminal state.',
          409,
        );
      if (row.outputs_purged_at) {
        return {
          alreadyPurged: true as const,
          jobId,
          outputsPurgedAt: row.outputs_purged_at.toISOString(),
          knownKeys: [] as string[],
        };
      }
      if (
        row.status === 'succeeded' &&
        (row.input.billing ?? 'managed') === 'managed' &&
        row.settled_micros === null
      )
        throw new EngineError(
          'output_purge_pending_settlement',
          'Wait for billing settlement to complete before purging generation outputs.',
          409,
        );
      const receipts = await client.query<{
        object_key: string;
        source_key: string | null;
        in_progress: boolean;
      }>(
        `SELECT object_key, source_key,
                (state='pending' AND lease_until IS NOT NULL AND lease_until > now()) AS in_progress
         FROM mr_output_receipts
         WHERE workspace_id=$1 AND job_id=$2
         FOR UPDATE`,
        [workspaceId, jobId],
      );
      if (receipts.rows.some((receipt) => receipt.in_progress))
        throw new EngineError(
          'output_delivery_in_progress',
          'Wait for active output delivery to complete before purging outputs.',
          409,
        );
      const knownKeys = new Set<string>();
      for (const output of row.outputs ?? []) {
        if (typeof output?.storageKey === 'string' && output.storageKey.startsWith(prefix)) {
          knownKeys.add(output.storageKey);
        }
      }
      for (const receipt of receipts.rows) {
        if (receipt.object_key?.startsWith(prefix)) knownKeys.add(receipt.object_key);
        if (receipt.source_key?.startsWith(prefix)) knownKeys.add(receipt.source_key);
      }
      if (!this.storage && knownKeys.size > 0)
        throw new EngineError(
          'storage_not_configured',
          'Private output storage is not configured.',
          503,
        );
      await client.query(
        `UPDATE mr_output_receipts
         SET state='expired',inline_bytes=NULL,source_url=NULL,error_code='outputs_purged',
             lease_token=NULL,lease_until=NULL
         WHERE workspace_id=$1 AND job_id=$2`,
        [workspaceId, jobId],
      );
      const updated = await client.query<{ outputs_purged_at: Date }>(
        `UPDATE mr_jobs
         SET outputs='[]'::jsonb,delivery_status='expired',outputs_purged_at=COALESCE(outputs_purged_at,now()),
             delivery_updated_at=clock_timestamp(),updated_at=now()
         WHERE workspace_id=$1 AND id=$2
         RETURNING outputs_purged_at`,
        [workspaceId, jobId],
      );
      return {
        alreadyPurged: false as const,
        jobId,
        outputsPurgedAt: updated.rows[0]!.outputs_purged_at.toISOString(),
        knownKeys: [...knownKeys],
      };
    });

    // Phase 2: Always sweep outputs/<jobId>/ in private storage (including on repeat DELETE calls)
    // so any object left behind by a transient storage failure or crashed late worker is idempotently removed.
    const deletedCount = this.storage
      ? await this.storage.deleteJobOutputs(prepared.jobId, prepared.knownKeys)
      : 0;

    return {
      jobId: prepared.jobId,
      deliveryStatus: 'expired' as const,
      outputsPurgedAt: prepared.outputsPurgedAt,
      deletedCount,
    };
  }

  /** Fast read-only check used by `/media/:token` capability routes to return 410 immediately after purge. */
  async isJobOutputsPurged(jobId: string): Promise<boolean> {
    const canonicalId = jobId.toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(canonicalId))
      return false;
    const { rows } = await this.pool.query<{ purged: boolean }>(
      'SELECT outputs_purged_at IS NOT NULL AS purged FROM mr_jobs WHERE id=$1',
      [canonicalId],
    );
    return Boolean(rows[0]?.purged);
  }

  private async settle(
    client: PoolClient,
    row: JobRow,
    chargedMicros: number,
    upstreamCostMicros: number | null,
    feeSettlement?: GenerationFeeSettlement,
    costEvidence?: EngineCostEvidence,
    extraDetails?: Record<string, unknown>,
    outcome: 'succeeded' | 'failed' | 'cancelled' = 'succeeded',
  ): Promise<void> {
    if (row.settled_micros !== null) return;
    if (Boolean(row.fee_admission) !== Boolean(feeSettlement))
      throw new EngineError(
        'invalid_fee_settlement',
        'A fee admission requires a composed settlement.',
        409,
      );
    const reservation = Number(row.reserved_micros);
    let effectiveChargedMicros = micros(chargedMicros);
    let promotionLedgerDetails: Record<string, unknown> | undefined;
    if (
      !row.fee_admission &&
      (row.input.billing ?? 'managed') === 'managed' &&
      this.commercialHooks?.promotions
    ) {
      const promoResult = await this.commercialHooks.promotions.settleInTransaction(client, {
        workspaceId: row.workspace_id,
        jobId: row.id,
        finalRouteId: row.route_snapshot.id,
        outcome,
        baseChargedMicros: effectiveChargedMicros,
        reservedMicros: reservation,
      });
      effectiveChargedMicros = micros(promoResult.chargedMicros);
      if (promoResult.ledgerDetails && typeof promoResult.ledgerDetails === 'object') {
        const keys = Object.keys(promoResult.ledgerDetails);
        const unwrapped =
          keys.length === 1 &&
          keys[0] === 'promotion' &&
          promoResult.ledgerDetails.promotion &&
          typeof promoResult.ledgerDetails.promotion === 'object' &&
          !Array.isArray(promoResult.ledgerDetails.promotion)
            ? (promoResult.ledgerDetails.promotion as Record<string, unknown>)
            : promoResult.ledgerDetails;
        promotionLedgerDetails = { ...unwrapped };
      }
    }
    const charge = Math.min(effectiveChargedMicros, reservation);
    const release = reservation - charge;
    if (
      feeSettlement &&
      (charge !== feeSettlement.customerTotalMicros ||
        (feeSettlement.costStatus === 'published-tariff'
          ? upstreamCostMicros !== null
          : upstreamCostMicros !== feeSettlement.providerCostMicros))
    )
      throw new EngineError(
        'invalid_fee_settlement',
        'The composed settlement exceeds the accepted terms.',
        409,
      );
    await new KeyBudgetStore().settleInTransaction(client, row.workspace_id, row.id, charge);
    await client.query(
      'UPDATE mr_workspaces SET available_micros=available_micros+$2,reserved_micros=reserved_micros-$3 WHERE id=$1',
      [row.workspace_id, release, reservation],
    );
    const hasFeeColumns = await this.supportsFeeColumns(client);
    if (hasFeeColumns) {
      await client.query(
        'UPDATE mr_jobs SET settled_micros=$2,upstream_cost_micros=$3,billing_poll_pending=false,lease_until=NULL,fee_settlement=$4,fee_cost_evidence=$5 WHERE id=$1',
        [
          row.id,
          charge,
          upstreamCostMicros === null ? null : micros(upstreamCostMicros),
          feeSettlement ? JSON.stringify(feeSettlement) : null,
          costEvidence ? JSON.stringify(costEvidence) : null,
        ],
      );
    } else {
      await client.query(
        'UPDATE mr_jobs SET settled_micros=$2,upstream_cost_micros=$3,billing_poll_pending=false,lease_until=NULL WHERE id=$1',
        [row.id, charge, upstreamCostMicros === null ? null : micros(upstreamCostMicros)],
      );
    }
    const settleLedgerId = randomUUID();
    const releaseLedgerId = randomUUID();
    await client.query(
      `INSERT INTO mr_ledger(id,workspace_id,job_id,kind,amount_micros,available_delta_micros,reserved_delta_micros,details)
       VALUES($1,$2,$3,'settle',$4::bigint,0,-($4::bigint),$5)`,
      [
        settleLedgerId,
        row.workspace_id,
        row.id,
        charge,
        JSON.stringify({
          ...(extraDetails ?? {}),
          ...(promotionLedgerDetails ? { promotion: promotionLedgerDetails } : {}),
          upstreamCostMicros,
          billing: row.input.billing ?? 'managed',
          operatorOverrunMicros:
            feeSettlement?.operatorOverrunMicros ??
            (row.input.billing === 'byok'
              ? 0
              : upstreamCostMicros === null
                ? null
                : Math.max(0, upstreamCostMicros - charge)),
          ...(feeSettlement ? { billingFee: feeSettlement } : {}),
        }),
      ],
    );
    await client.query(
      `INSERT INTO mr_ledger(id,workspace_id,job_id,kind,amount_micros,available_delta_micros,reserved_delta_micros)
       VALUES($1,$2,$3,'release',$4::bigint,$4::bigint,-($4::bigint))`,
      [releaseLedgerId, row.workspace_id, row.id, release],
    );
    const customerRelief = await this.commercialHooks?.agedCostRelief?.finalizeInTransaction(
      client,
      {
        workspaceId: row.workspace_id,
        jobId: row.id,
        reservedMicros: reservation,
        chargedMicros: charge,
        upstreamCostMicros,
        settleLedgerId,
        releaseLedgerId,
      },
    );
    const customerExtras = extraDetails
      ? sanitizeCustomerSettlementDetails(extraDetails)
      : undefined;
    const customerPromotion = promotionLedgerDetails
      ? (() => {
          const allowed = [
            'id',
            'kind',
            'units',
            'discountBps',
            'listCostMicros',
            'customerCostMicros',
            'discountMicros',
            'status',
          ] as const;
          const out: Record<string, unknown> = {};
          for (const key of allowed) {
            if (key in promotionLedgerDetails) out[key] = promotionLedgerDetails[key];
          }
          return Object.keys(out).length ? out : undefined;
        })()
      : undefined;
    await this.events.enqueue(client, {
      workspaceId: row.workspace_id,
      type: 'billing.settled',
      dedupeKey: row.id,
      data: {
        ...(customerExtras ?? {}),
        ...(customerPromotion ? { promotion: customerPromotion } : {}),
        jobId: row.id,
        chargedMicros: charge,
        billing: row.input.billing ?? 'managed',
        ...(customerRelief ? { customerRelief } : {}),
        ...(feeSettlement ? { billingFee: feeSettlement } : {}),
      },
    });
  }

  private async attemptStartedAt(row: JobRow): Promise<string> {
    const started = (
      await this.pool.query<{ started_at: Date }>(
        'SELECT started_at FROM mr_attempts WHERE job_id=$1 AND number=$2',
        [row.id, row.attempt_count],
      )
    ).rows[0]?.started_at;
    return (started ?? row.created_at).toISOString();
  }

  /** Inspect the attempt's frozen adapter/credentials to check whether exact deferred billing polling is configured. */
  private async attemptDeferredBillingIntent(
    row: JobRow,
  ): Promise<'enabled' | 'disabled' | 'unknown'> {
    if ((row.input.billing ?? 'managed') !== 'managed' || !isOpaqueBillingRoute(row.route_snapshot))
      return 'disabled';
    try {
      const resolved = this.injectedAdapters
        ? this.adapters
        : createDefaultAdapters({
            env: (await this.attemptCredentials.read(this.credentialScope(row))).env,
            fetch: this.providerFetch,
            captureOutputs: this.captureProviderOutputs,
            storeOutput: this.storage ? (input) => this.storage!.putOutput(input) : undefined,
          });
      const adapter = resolved.find((value) => value.id === row.route_snapshot.adapter);
      if (!adapter) return row.route_snapshot.adapter === 'fal' ? 'unknown' : 'disabled';
      return adapter.supportsDeferredBillingPoll?.(row.route_snapshot, row.deployment_snapshot)
        ? 'enabled'
        : 'disabled';
    } catch {
      return row.route_snapshot.adapter === 'fal' ? 'unknown' : 'disabled';
    }
  }

  private isDeferredBillingFallbackDue(row: Pick<JobRow, 'completed_at'>): boolean {
    if (!row.completed_at) return false;
    const completedMs =
      row.completed_at instanceof Date
        ? row.completed_at.getTime()
        : Date.parse(String(row.completed_at));
    if (!Number.isFinite(completedMs)) return false;
    return Date.now() - completedMs >= this.deferredBillingFallbackMs;
  }

  /**
   * Settles a succeeded, delivery-verified (`delivery_status === 'available'`) managed job at
   * its catalog listed price when exact provider billing/usage is unavailable (opaque routes,
   * missing/ambiguous provider usage, or deferred billing polling past `deferredBillingFallbackMs`),
   * while keeping `upstream_cost_micros = null` for independent supplier reconciliation.
   *
   * Fee-bearing jobs remain strictly scoped to opaque published-tariff routes (`035.sql`).
   * Active `aged-cost-relief` grants are never bypassed (`031.sql`).
   */
  private async trySettleVerifiedDeliveryListedPrice(
    client: PoolClient,
    row: JobRow,
    deliveryStatus: string | undefined,
    hasBillingPollPending: boolean,
    outMeta?: { transientReadFailed: boolean },
  ): Promise<boolean> {
    if (
      row.settled_micros !== null ||
      (row.input.billing ?? 'managed') !== 'managed' ||
      deliveryStatus !== 'available'
    )
      return false;
    if (hasBillingPollPending && (row.fee_admission || !this.isDeferredBillingFallbackDue(row)))
      return false;
    const isRunwaySeedance25 =
      row.route_snapshot.adapter === 'runway' &&
      (row.route_snapshot.upstreamModelId === 'seedance2_6' ||
        row.route_snapshot.upstreamModelId === 'seedance2_5' ||
        row.route_snapshot.upstreamModelId === 'seedance2_5_flash');
    const isAutoDurationKling45 =
      row.input.modelId === 'kling/kling-4.5-preview' &&
      !row.input.input.draftJobId &&
      typeof row.input.input.duration !== 'number';
    const isSeedAudio =
      row.input.modelId === 'bytedance/seed-audio-1.5' &&
      (row.route_snapshot.adapter === 'byteplus' ||
        row.route_snapshot.adapter === 'fal' ||
        row.route_snapshot.adapter === 'atlascloud');
    const isAtlasDeliveredVideoProbe =
      row.route_snapshot.adapter === 'atlascloud' &&
      (row.input.operation === 'text-to-video' ||
        row.input.operation === 'image-to-video' ||
        row.input.operation === 'reference-to-video' ||
        row.input.operation === 'video-edit' ||
        row.input.operation === 'video-extend') &&
      (row.input.operation === 'video-edit' ||
        row.input.operation === 'video-extend' ||
        typeof row.input.input.duration !== 'number');
    const isAtlasSequentialSeedream =
      row.route_snapshot.adapter === 'atlascloud' &&
      (row.route_snapshot.modelId === 'bytedance/seedream-5.0-lite' ||
        row.route_snapshot.modelId === 'bytedance/seedream-4.5' ||
        row.route_snapshot.modelId === 'bytedance/seedream-4.0') &&
      (row.input.input.count ?? 1) > 1;
    const resolveFallbackInputMedia = async (): Promise<InputMediaHints | undefined> => {
      let fallbackInputMedia: InputMediaHints | undefined;
      try {
        await client.query('SAVEPOINT fallback_input_media');
        const prep = await client.query<{
          manifest: import('./owned-assets.js').InputManifestEntry[] | null;
        }>(
          'SELECT manifest FROM mr_input_preparations WHERE workspace_id=$1 AND job_id=$2 LIMIT 1',
          [row.workspace_id, row.id],
        );
        await client.query('RELEASE SAVEPOINT fallback_input_media');
        fallbackInputMedia = this.inputMediaHintsFromManifest(
          prep.rows[0]?.manifest,
          row.input.operation,
        );
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT fallback_input_media').catch(() => {});
        await client.query('RELEASE SAVEPOINT fallback_input_media').catch(() => {});
        fallbackInputMedia = undefined;
      }
      if (row.input.input.draftJobId) {
        const draftHints = await this.resolveOwnedDraftMediaHints(
          client,
          row.workspace_id,
          row.input.input.draftJobId,
          { allowOutputDurationProbe: true, finalizedRow: row, useSavepoint: true },
        );
        if (Object.keys(draftHints).length > 0) {
          fallbackInputMedia = { ...fallbackInputMedia, ...draftHints };
        }
      }
      if (
        (isRunwaySeedance25 &&
          !row.input.input.draftJobId &&
          (typeof row.input.input.duration !== 'number' ||
            row.input.operation === 'video-edit' ||
            row.input.operation === 'video-extend')) ||
        isAutoDurationKling45 ||
        isSeedAudio ||
        isAtlasDeliveredVideoProbe
      ) {
        const deliveredHints = await this.resolveDeliveredVideoHints(client, row, {
          useSavepoint: true,
        });
        if (deliveredHints.readFailed && deliveredHints.durationSeconds === undefined && outMeta) {
          outMeta.transientReadFailed = true;
        }
        if (deliveredHints.dimensions || deliveredHints.durationSeconds !== undefined) {
          fallbackInputMedia = {
            ...fallbackInputMedia,
            ...(deliveredHints.dimensions
              ? { deliveredOutputVideoDimensions: deliveredHints.dimensions }
              : {}),
            ...(deliveredHints.durationSeconds !== undefined
              ? { deliveredOutputDurationSeconds: deliveredHints.durationSeconds }
              : {}),
          };
        }
      }
      if (
        (isAtlasSequentialSeedream || row.input.operation === 'audio-separation') &&
        Array.isArray(row.outputs) &&
        row.outputs.length > 0
      ) {
        fallbackInputMedia = {
          ...fallbackInputMedia,
          deliveredOutputCount: row.outputs.length,
        };
      }
      return fallbackInputMedia;
    };
    if (row.fee_admission) {
      const feePolicy = this.commercialHooks?.feePolicy;
      if (!feePolicy) return false;
      if (!isOpaqueBillingRoute(row.route_snapshot)) return false;
      const feeInputMedia =
        isRunwaySeedance25 ||
        (row.route_snapshot.modelId === 'kling/kling-4.5-preview' &&
          (row.input.input.draftJobId || typeof row.input.input.duration !== 'number')) ||
        isSeedAudio ||
        row.route_snapshot.adapter === 'atlascloud' ||
        (row.route_snapshot.modelId === 'meta/muse-video-2' &&
          (row.input.operation === 'video-edit' ||
            row.input.operation === 'video-extend' ||
            (row.input.input.references ?? []).some((ref) => ref.type === 'video')))
          ? await resolveFallbackInputMedia()
          : undefined;
      const tariff = opaquePublishedTariffQuote(
        row.route_snapshot,
        row.input,
        feeInputMedia ? { inputMedia: feeInputMedia } : undefined,
      );
      if (!tariff) return false;
      if (await this.commercialHooks?.agedCostRelief?.hasRelief(client, row.workspace_id, row.id))
        return false;
      const tariffDetails = {
        settlementBasis: 'verified-delivery-published-tariff',
        supplierReconciliationPending: true,
      };
      const scope = await this.generationCostScope(row, client, { allowMissingUpstreamId: true });
      if (!scope) return false;
      const evidence = {
        attemptId: scope.attemptId,
        providerId: scope.providerId,
        deploymentId: scope.deploymentId,
        upstreamReference: scope.upstreamReference,
        reference: `published-tariff:${row.id}:${row.attempt_count}`,
        basis: 'verified-delivery-published-tariff',
        deliveryVerified: true,
        currency: 'USD',
        tariffRouteId: tariff.routeId,
        operation: tariff.operation,
        ...(tariff.resolution ? { resolution: tariff.resolution } : {}),
        unit: tariff.unit,
        unitRateMicros: tariff.unitRateMicros,
        quantity: tariff.quantity,
        amountMicros: tariff.amountMicros,
      };
      const decision = feePolicy.settleVerifiedCost(row.fee_admission.snapshot, {
        reservedMicros: micros(row.reserved_micros),
        customerCeilingMicros: row.fee_admission.customerCeilingMicros,
        evidence,
        expected: scope,
        outcome: 'succeeded',
        billableAttemptCount: await this.billableAttemptCount(client, row),
      });
      if (decision.status !== 'settled') return false;
      const amount = (decision as Extract<typeof decision, { status: 'settled' }>).statement;
      const view = generationFeeSettlementView({
        ...engineFeeTerms(row.fee_admission.snapshot),
        costStatus: 'published-tariff',
        providerCostMicros: amount.providerCostMicros,
        customerProviderDebitMicros: amount.customerProviderDebitMicros,
        nominalFeeMicros: amount.nominalFeeMicros,
        collectedFeeMicros: amount.collectedFeeMicros,
        waivedFeeMicros: amount.waivedFeeMicros,
        operatorOverrunMicros: amount.operatorOverrunMicros,
        customerTotalMicros: amount.customerTotalMicros,
      });
      await this.settle(
        client,
        row,
        view.customerTotalMicros,
        null,
        view,
        {
          workspaceId: scope.workspaceId,
          jobId: scope.jobId,
          routeId: scope.routeId,
          credentialIdentity: scope.credentialIdentity,
          evidence: amount.evidence,
        },
        tariffDetails,
      );
      return true;
    }
    if (!isListedPriceFallbackRoute(row.route_snapshot, row.deployment_snapshot)) return false;
    const fallbackInputMedia = await resolveFallbackInputMedia();
    const fallback = listedPriceFallbackQuote(
      row.route_snapshot,
      row.input,
      row.deployment_snapshot,
      {
        ...(fallbackInputMedia ? { inputMedia: fallbackInputMedia } : {}),
        ...(isRunwaySeedance25 ? { requireExactRunwayUsage: true } : {}),
      },
    );
    if (!fallback) return false;
    // Never bypass aged-cost-relief's verified-upstream-cost settlement guard.
    if (await this.commercialHooks?.agedCostRelief?.hasRelief(client, row.workspace_id, row.id))
      return false;
    await this.settle(client, row, fallback.amountMicros, null, undefined, undefined, {
      settlementBasis:
        fallback.kind === 'published-tariff'
          ? 'verified-delivery-published-tariff'
          : 'verified-delivery-listed-quote',
      supplierReconciliationPending: true,
      ...(hasBillingPollPending ? { deferredBillingFallback: true } : {}),
    });
    return true;
  }

  /**
   * When deferred billing polling fails (e.g. revoked billing key, HTTP 403/5xx, or missing
   * adapter credentials) after `deferredBillingFallbackMs`, settle a succeeded, delivery-verified
   * non-fee managed job at its catalog listed price instead of polling forever.
   */
  private async trySettleExpiredDeferredBilling(
    workspaceId: string,
    jobId: string,
  ): Promise<boolean> {
    return this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
      const row = (
        await client.query<JobRow>(
          'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
          [workspaceId, jobId],
        )
      ).rows[0];
      if (
        !row ||
        row.status !== 'succeeded' ||
        row.settled_micros !== null ||
        !row.billing_poll_pending ||
        row.fee_admission
      )
        return false;
      const settled = await this.trySettleVerifiedDeliveryListedPrice(
        client,
        row,
        row.delivery_status,
        true,
      );
      if (settled) {
        await client.query(
          'UPDATE mr_jobs SET error=NULL,execution_error=NULL,updated_at=now() WHERE id=$1',
          [row.id],
        );
      }
      return settled;
    });
  }

  private async settleNoUpstreamChargeFee(
    client: PoolClient,
    row: JobRow,
    outcome: 'failed' | 'cancelled',
  ): Promise<void> {
    await this.settle(
      client,
      row,
      0,
      0,
      generationFeeSettlementView({
        ...engineFeeTerms(row.fee_admission!.snapshot),
        costStatus: 'no-upstream-charge',
        providerCostMicros: 0,
        customerProviderDebitMicros: 0,
        nominalFeeMicros: 0,
        collectedFeeMicros: 0,
        waivedFeeMicros: 0,
        operatorOverrunMicros: 0,
        customerTotalMicros: 0,
      }),
      undefined,
      undefined,
      outcome,
    );
  }

  private async hasAllPredecessorsDurablyRejected(
    client: PoolClient,
    row: JobRow,
    predecessorCount: number,
    options: { forbidExtraAttempts?: boolean; requireVerifiedZeroBill?: boolean } = {},
  ): Promise<boolean> {
    if (predecessorCount < 0) return false;
    const rejectedPredicate = options.requireVerifiedZeroBill
      ? "state = 'rejected' AND verified_zero_bill = true"
      : "state = 'rejected'";
    const attempts = await client.query<{ total: string; rejected: string }>(
      options.forbidExtraAttempts
        ? `SELECT count(*)::text AS total,
                  count(*) FILTER (WHERE number <= $2 AND ${rejectedPredicate})::text AS rejected
             FROM mr_attempts
            WHERE job_id=$1`
        : `SELECT count(*)::text AS total,
                  count(*) FILTER (WHERE ${rejectedPredicate})::text AS rejected
             FROM mr_attempts
            WHERE job_id=$1 AND number <= $2`,
      [row.id, predecessorCount],
    );
    const totalAttempts = Number(attempts.rows[0]?.total ?? 0);
    const rejectedAttempts = Number(attempts.rows[0]?.rejected ?? 0);
    if (totalAttempts !== predecessorCount || rejectedAttempts !== predecessorCount) return false;
    const slots = await client.query<{ total: string; rejected: string }>(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE state = 'released' AND release_evidence = 'explicit_rejection')::text AS rejected
         FROM mr_dispatch_slots
        WHERE job_id=$1 AND attempt_number <= $2`,
      [row.id, predecessorCount],
    );
    const totalSlots = Number(slots.rows[0]?.total ?? 0);
    const rejectedSlots = Number(slots.rows[0]?.rejected ?? 0);
    return totalSlots === predecessorCount && rejectedSlots === predecessorCount;
  }

  private async settleNeverDispatched(
    client: PoolClient,
    row: JobRow,
    slotClosed: boolean,
    outcome: 'failed' | 'cancelled' = 'failed',
  ) {
    if (row.upstream_id) return;
    if (row.attempt_count === 0) {
      const prior = await client.query(
        'SELECT 1 FROM mr_attempts WHERE job_id=$1 UNION ALL SELECT 1 FROM mr_dispatch_slots WHERE job_id=$1 AND submission_intent_at IS NOT NULL LIMIT 1',
        [row.id],
      );
      if (prior.rowCount) return;
      if (!row.fee_admission)
        return this.settle(client, row, 0, 0, undefined, undefined, undefined, outcome);
      if (!slotClosed) return;
      await this.settleNoUpstreamChargeFee(client, row, outcome);
      return;
    }

    // Closing a queued fallback says nothing by itself about earlier supplier billing because
    // legacy unverified SubmissionRejected can fall back on non-fee jobs without zero-bill proof.
    // Settle at $0 ONLY when the queued successor closes before submission intent (slotClosed &&
    // no successor submission_intent_at) and every predecessor attempt + dispatch slot is durably
    // explicitly rejected — with verified_zero_bill=true persisted on every predecessor for
    // non-fee jobs (fee-bearing jobs already require verifiedZeroBill in safeFallback).
    if (!slotClosed) return;
    const relief = await this.commercialHooks?.agedCostRelief?.hasRelief(
      client,
      row.workspace_id,
      row.id,
    );
    if (relief) return;
    const successorIntent = await client.query(
      'SELECT 1 FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number > $2 AND submission_intent_at IS NOT NULL LIMIT 1',
      [row.id, row.attempt_count],
    );
    if (successorIntent.rowCount) return;
    if (
      !(await this.hasAllPredecessorsDurablyRejected(client, row, row.attempt_count, {
        forbidExtraAttempts: true,
        requireVerifiedZeroBill: !row.fee_admission,
      }))
    )
      return;
    if (row.fee_admission) {
      await this.settleNoUpstreamChargeFee(client, row, outcome);
    } else {
      await this.settle(client, row, 0, 0, undefined, undefined, undefined, outcome);
    }
  }

  private async settleVerifiedZeroBillFailure(
    client: PoolClient,
    row: JobRow,
    options: { requireNoUpstreamId?: boolean; outcome?: 'failed' | 'cancelled' } = {},
  ): Promise<boolean> {
    if (!row.fee_admission) return false;
    if (options.requireNoUpstreamId && row.upstream_id !== null) return false;
    const relief = await this.commercialHooks?.agedCostRelief?.hasRelief(
      client,
      row.workspace_id,
      row.id,
    );
    if (relief) return false;
    // On fee-bearing jobs, safeFallback() only marks predecessor attempts 'rejected' when
    // verifiedZeroBill === true. Confirm every earlier attempt + dispatch slot is durably rejected.
    if (!(await this.hasAllPredecessorsDurablyRejected(client, row, row.attempt_count - 1)))
      return false;
    await this.settleNoUpstreamChargeFee(client, row, options.outcome ?? 'failed');
    return true;
  }

  private async generationCostScope(
    row: JobRow,
    client: Pick<PoolClient, 'query'> | Pool,
    options: { allowMissingUpstreamId?: boolean } = {},
  ): Promise<EngineCostScope | null> {
    if (
      row.upstream_id !== null &&
      (!row.upstream_id ||
        row.upstream_id.length > 256 ||
        !/^[^\s\u0000-\u001f]+$/.test(row.upstream_id))
    )
      return null;
    if (row.upstream_id === null && !options.allowMissingUpstreamId) return null;
    const attempt = (
      await client.query<{ id: string }>(
        'SELECT id FROM mr_attempts WHERE job_id=$1 AND number=$2 AND route_id=$3 AND deployment_id=$4',
        [row.id, row.attempt_count, row.route_snapshot.id, row.deployment_snapshot.id],
      )
    ).rows[0];
    const credentialIdentity = await this.attemptCredentials.identity(
      this.credentialScope(row),
      client,
    );
    if (!attempt || !credentialIdentity) return null;
    return {
      workspaceId: row.workspace_id,
      jobId: row.id,
      routeId: row.route_snapshot.id,
      credentialIdentity,
      attemptId: attempt.id,
      providerId: row.deployment_snapshot.providerId,
      deploymentId: row.deployment_snapshot.id,
      upstreamReference: row.upstream_id ?? `no-upstream-id:${attempt.id}`,
    };
  }

  private async billableAttemptCount(client: PoolClient, row: JobRow): Promise<number> {
    // On fee-bearing jobs, safeFallback() only marks a predecessor attempt 'rejected' when
    // verifiedZeroBill === true, so non-rejected attempts are the exact potentially billable attempts.
    const { rows } = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM mr_attempts WHERE job_id=$1 AND state <> 'rejected'",
      [row.id],
    );
    const parsed = Number(rows[0]?.count ?? row.attempt_count);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : Math.max(1, row.attempt_count);
  }

  private async settleFeeObservation(
    client: PoolClient,
    row: JobRow,
    result: ProviderResult,
    reconciliation?: Reconciliation,
    authority?: { operatorId: string },
  ): Promise<boolean> {
    const admission = row.fee_admission!;
    const audit = reconciliation?.action === 'settle' || reconciliation?.action === 'resolve';
    const refuse = () => {
      if (audit)
        throw new EngineError(
          'fee_evidence_required',
          'Fee settlement requires audited cost tied to the original provider attempt.',
          409,
        );
      return false;
    };
    const feePolicy = this.commercialHooks?.feePolicy;
    if (!feePolicy) return refuse();
    if (!['succeeded', 'failed', 'cancelled'].includes(result.status)) return refuse();
    if (audit && (reconciliation.costBasis !== 'operator-audited' || !authority?.operatorId))
      return refuse();
    if (!audit && !result.costEvidence) return false;
    const evidenceBasis = result.costEvidence?.evidence?.basis;
    if (
      !audit &&
      !this.injectedAdapters &&
      evidenceBasis !== 'qualified-actual-usage' &&
      evidenceBasis !== 'provider-billed-usd'
    )
      return false;
    const scope = await this.generationCostScope(row, client, {
      allowMissingUpstreamId:
        audit || (row.upstream_id === null && evidenceBasis === 'qualified-actual-usage'),
    });
    if (!scope) return refuse();
    const observation: EngineCostEvidence = audit
      ? {
          workspaceId: scope.workspaceId,
          jobId: scope.jobId,
          routeId: scope.routeId,
          credentialIdentity: scope.credentialIdentity,
          evidence: {
            attemptId: scope.attemptId,
            providerId: scope.providerId,
            deploymentId: scope.deploymentId,
            upstreamReference: scope.upstreamReference,
            reference: reconciliation.reference,
            auditReference: reconciliation.reference,
            operatorId: authority!.operatorId,
            basis: 'operator-audited',
            currency: 'USD',
            amountMicros: micros(reconciliation.billedCostMicros),
          },
        }
      : (result.costEvidence! as EngineCostEvidence);
    if (
      observation.workspaceId !== scope.workspaceId ||
      observation.jobId !== scope.jobId ||
      observation.routeId !== scope.routeId ||
      observation.credentialIdentity !== scope.credentialIdentity ||
      (!audit &&
        observation.evidence?.basis !== 'provider-billed-usd' &&
        observation.evidence?.basis !== 'qualified-actual-usage')
    )
      return refuse();
    const decision = feePolicy.settleVerifiedCost(admission.snapshot, {
      reservedMicros: micros(row.reserved_micros),
      customerCeilingMicros: admission.customerCeilingMicros,
      evidence: observation.evidence,
      expected: scope,
      outcome: result.status as 'succeeded' | 'failed' | 'cancelled',
      billableAttemptCount: await this.billableAttemptCount(client, row),
    });
    if (decision.status !== 'settled') return refuse();
    const amount = (decision as Extract<typeof decision, { status: 'settled' }>).statement;
    const view = generationFeeSettlementView({
      ...engineFeeTerms(admission.snapshot),
      costStatus: 'verified',
      providerCostMicros: amount.providerCostMicros,
      customerProviderDebitMicros: amount.customerProviderDebitMicros,
      nominalFeeMicros: amount.nominalFeeMicros,
      collectedFeeMicros: amount.collectedFeeMicros,
      waivedFeeMicros: amount.waivedFeeMicros,
      operatorOverrunMicros: amount.operatorOverrunMicros,
      customerTotalMicros: amount.customerTotalMicros,
    });
    await this.settle(client, row, view.customerTotalMicros, view.providerCostMicros, view, {
      workspaceId: scope.workspaceId,
      jobId: scope.jobId,
      routeId: scope.routeId,
      credentialIdentity: scope.credentialIdentity,
      evidence: amount.evidence,
    });
    return true;
  }

  /** Called by polling or an authenticated, signature-verified callback handler; terminal replays are harmless. */
  async applyProviderResult(
    workspaceId: string,
    id: string,
    result: ProviderResult,
    reconciliation?: Reconciliation,
    expectedAttempt?: {
      attemptCount: number;
      routeId: string;
      deploymentId: string;
      upstreamId?: string | null;
      leaseUntil?: Date | null;
      requireLeaseMatch?: boolean;
      attemptStartedAtMs?: number | null;
      /** Internal worker provenance, distinct from actual provider usage evidence. */
      unverifiedSubmissionRejection?: boolean;
      /** Internal worker provenance: adapter proved $0 upstream charge on this failed attempt. */
      verifiedZeroBillFailure?: boolean;
      /** Internal worker provenance: require upstream_id IS NULL (pre-acceptance rejection). */
      requireNoUpstreamIdForZeroBill?: boolean;
      /** Internal worker provenance: bounded terminal timeout for an unsettled $0-hold BYOK unconfirmed submission. */
      byokUnconfirmedTimeout?: boolean;
    },
    authority?: { operatorId: string },
  ): Promise<Job> {
    validateId(id);
    const existing = await this.privateJobRow(workspaceId, id);
    if (!existing) throw new EngineError('not_found', 'Generation not found.', 404);
    this.assertResultAttempt(existing, expectedAttempt);
    if (result.status === 'succeeded' && result.outputs?.length && !terminal.has(existing.status)) {
      const scope = await this.deliveryScope(existing, true);
      const receipts = (await this.delivery.receipts(workspaceId, id)).filter(
        (item) => item.attempt === scope.attempt,
      );
      if (!receipts.length)
        await this.delivery.capture(
          scope,
          result.outputs.map((output) =>
            output.storageKey
              ? {
                  kind: 'owned' as const,
                  storageKey: output.storageKey,
                  mediaType: output.mediaType,
                }
              : {
                  kind: 'url' as const,
                  url: output.url,
                  mediaType: output.mediaType,
                  stem: output.stem,
                  expiresAt: output.expiresAt,
                  refreshable: Boolean(scope.upstreamId && scope.providerConnectionId),
                },
          ),
        );
    }
    const deferredBilling =
      existing.settled_micros === null &&
      result.status === 'succeeded' &&
      (result.billedCostMicros === undefined || result.billedCostMicros === null)
        ? await this.attemptDeferredBillingIntent(existing)
        : 'disabled';
    const terminalFailure: {
      observation: TerminalFailureObservation | null;
      row: JobRow | null;
    } = { observation: null, row: null };
    const committed = await this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
      const { rows } = await client.query<JobRow>(
        'SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
        [workspaceId, id],
      );
      const row = rows[0];
      if (!row) throw new EngineError('not_found', 'Generation not found.', 404);
      this.assertResultAttempt(row, expectedAttempt);
      if (
        (expectedAttempt?.unverifiedSubmissionRejection && result.billedCostMicros === 0) ||
        (result.supplierCostMicros === null &&
          result.billedCostMicros !== undefined &&
          result.billedCostMicros !== null)
      ) {
        const relief = await this.commercialHooks?.agedCostRelief?.hasRelief(
          client,
          workspaceId,
          id,
        );
        // A submission rejection or unpriced-supplier tariff contains no verified supplier USD bill.
        // A funded aged-cost-relief remedy must retain supplier uncertainty until actual cost evidence.
        if (relief) {
          if (reconciliation && result.supplierCostMicros === null) {
            throw new EngineError(
              'invalid_settlement',
              'Jobs with active aged-cost relief require a numeric supplierCostMicros.',
              409,
            );
          }
          result = { ...result, billedCostMicros: null };
        }
      }
      const delivery =
        result.status === 'succeeded'
          ? await this.deliveryResultInTransaction(client, row)
          : undefined;
      if (
        !reconciliation &&
        result.supplierCostMicros === null &&
        result.billedCostMicros !== undefined &&
        result.billedCostMicros !== null &&
        (result.status !== 'succeeded' ||
          (terminal.has(row.status) ? row.delivery_status : delivery?.deliveryStatus) !==
            'available')
      ) {
        // Never settle a supplier-unknown tariff before private output delivery is verified.
        result = { ...result, billedCostMicros: null };
      }
      if (reconciliation) {
        const hash = createHash('sha256').update(stableJson(reconciliation)).digest('hex');
        const prior = (
          await client.query(
            'SELECT request_hash FROM mr_reconciliations WHERE workspace_id=$1 AND job_id=$2 AND reference=$3',
            [workspaceId, id, reconciliation.reference],
          )
        ).rows[0];
        if (prior) {
          if (prior.request_hash !== hash)
            throw new EngineError(
              'reconciliation_conflict',
              'This reference already records different evidence or cost.',
              409,
            );
          return job(row);
        }
        if (
          expectedAttempt &&
          (row.attempt_count !== expectedAttempt.attemptCount ||
            row.route_snapshot.id !== expectedAttempt.routeId ||
            row.deployment_snapshot.id !== expectedAttempt.deploymentId)
        )
          throw new EngineError(
            'reconciliation_conflict',
            'The provider attempt changed; inspect the current job and verify its evidence again.',
            409,
          );
        if (
          terminal.has(row.status) &&
          (result.status !== row.status ||
            (row.settled_micros !== null && reconciliation.action !== 'settle'))
        )
          throw new EngineError(
            'invalid_transition',
            'A completed generation cannot be reopened or replaced.',
            409,
          );
        if (
          reconciliation.action === 'reject' &&
          (row.upstream_id || row.status !== 'submission-unknown')
        )
          throw new EngineError(
            'invalid_transition',
            'Acceptance changed or submission is still active. No rejection or refund was applied.',
            409,
          );
        if (reconciliation.action === 'settle' && row.settled_micros !== null)
          throw new EngineError(
            'already_settled',
            'This job is already settled; no second financial adjustment was applied.',
            409,
          );
        if (reconciliation.action === 'resolve') {
          if (row.settled_micros !== null)
            throw new EngineError(
              'already_settled',
              'This job is already settled; no second financial adjustment was applied.',
              409,
            );
          if (!['submission-unknown', 'running'].includes(row.status))
            throw new EngineError(
              'invalid_transition',
              'Only a stuck running or unknown-acceptance job can be resolved to terminal and settled.',
              409,
            );
        }
        if (
          reconciliation.action === 'resume' &&
          row.upstream_id &&
          row.upstream_id !== reconciliation.upstreamId
        )
          throw new EngineError(
            'invalid_upstream_id',
            'The recorded provider task ID cannot be replaced.',
            409,
          );
        await client.query(
          'INSERT INTO mr_reconciliations(id,workspace_id,job_id,reference,request_hash,action,note,evidence_url) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [
            randomUUID(),
            workspaceId,
            id,
            reconciliation.reference,
            hash,
            reconciliation.action,
            reconciliation.note,
            reconciliation.evidenceUrl,
          ],
        );
        if (reconciliation.action === 'resume')
          await client.query('UPDATE mr_jobs SET upstream_id=$2 WHERE id=$1', [
            id,
            reconciliation.upstreamId,
          ]);
      }
      const normalizedDraftId =
        result.status === 'succeeded' &&
        typeof result.providerDraftId === 'string' &&
        result.providerDraftId.trim().length > 0 &&
        result.providerDraftId.trim().length <= 8192
          ? result.providerDraftId.trim()
          : null;
      if (terminal.has(row.status)) {
        if (row.status === 'succeeded' && normalizedDraftId && !row.provider_draft_id) {
          await client.query(
            'UPDATE mr_jobs SET provider_draft_id=COALESCE(provider_draft_id,$2),updated_at=now() WHERE id=$1 AND provider_draft_id IS NULL',
            [id, normalizedDraftId],
          );
          row.provider_draft_id = normalizedDraftId;
        }
        const persistReconciledError = async () => {
          if (reconciliation?.action !== 'settle' || !result.structuredError) return;
          const reconciledError = normalizeJobError(result.structuredError, {
            billing: row.input.billing === 'byok' ? 'byok' : 'managed',
          });
          if (!reconciledError) return;
          await client.query(
            'UPDATE mr_jobs SET execution_error=$2,error=$3,updated_at=now() WHERE id=$1',
            [id, JSON.stringify(reconciledError), reconciledError.message],
          );
        };
        // Providers may report usage after the generation result. Reconcile that hold exactly once.
        if (row.fee_admission && row.settled_micros === null) {
          if (
            result.status === row.status &&
            (await this.settleFeeObservation(client, row, result, reconciliation, authority))
          ) {
            await persistReconciledError();
            const refreshed = await client.query<JobRow>('SELECT * FROM mr_jobs WHERE id=$1', [id]);
            return job(refreshed.rows[0]!);
          }
          if (
            !reconciliation &&
            expectedAttempt?.verifiedZeroBillFailure === true &&
            (row.status === 'failed' || row.status === 'cancelled') &&
            result.status === row.status &&
            result.billedCostMicros === 0 &&
            (result.supplierCostMicros === undefined || result.supplierCostMicros === 0) &&
            (await this.settleVerifiedZeroBillFailure(client, row, {
              requireNoUpstreamId: expectedAttempt.requireNoUpstreamIdForZeroBill,
              outcome: row.status,
            }))
          ) {
            const refreshed = await client.query<JobRow>('SELECT * FROM mr_jobs WHERE id=$1', [id]);
            return job(refreshed.rows[0]!);
          }
          if (
            !reconciliation &&
            !result.costEvidence &&
            result.status === 'succeeded' &&
            row.status === 'succeeded' &&
            (result.billedCostMicros === undefined || result.billedCostMicros === null) &&
            !result.retryAfterMs &&
            isOpaqueBillingRoute(row.route_snapshot) &&
            deferredBilling === 'disabled'
          ) {
            const feeRetryMeta = { transientReadFailed: false };
            const settled = await this.trySettleVerifiedDeliveryListedPrice(
              client,
              row,
              row.delivery_status,
              false,
              feeRetryMeta,
            );
            const keepRetry =
              !settled &&
              row.delivery_status === 'available' &&
              ((row.route_snapshot.adapter === 'runway' &&
                (row.route_snapshot.upstreamModelId === 'seedance2_6' ||
                  row.route_snapshot.upstreamModelId === 'seedance2_5' ||
                  row.route_snapshot.upstreamModelId === 'seedance2_5_flash')) ||
                row.route_snapshot.modelId === 'kling/kling-4.5-preview' ||
                (row.route_snapshot.modelId === 'bytedance/seed-audio-1.5' &&
                  feeRetryMeta.transientReadFailed)) &&
              !(await this.commercialHooks?.agedCostRelief?.hasRelief(
                client,
                row.workspace_id,
                row.id,
              ));
            const refreshed = await client.query<JobRow>(
              keepRetry
                ? "UPDATE mr_jobs SET billing_poll_pending=true,lease_until=NULL,next_poll_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1 RETURNING *"
                : 'UPDATE mr_jobs SET billing_poll_pending=false,lease_until=NULL,updated_at=now() WHERE id=$1 RETURNING *',
              [row.id],
            );
            return job(refreshed.rows[0]!);
          }
          const leaseMatches =
            !row.lease_until ||
            row.lease_until.getTime() === expectedAttempt?.leaseUntil?.getTime();
          const nonSucceededDeferredExpired =
            (row.status === 'failed' || row.status === 'cancelled') &&
            this.isDeferredBillingFallbackDue(row);
          const keepFeeBillingPoll =
            Boolean(row.upstream_id) &&
            !nonSucceededDeferredExpired &&
            (Boolean(result.retryAfterMs) ||
              (row.status === 'succeeded' &&
                (row.billing_poll_pending ||
                  (!reconciliation &&
                    !result.costEvidence &&
                    result.status === 'succeeded' &&
                    (result.billedCostMicros === undefined || result.billedCostMicros === null) &&
                    deferredBilling !== 'disabled'))));
          if (keepFeeBillingPoll && leaseMatches) {
            await client.query(
              "UPDATE mr_jobs SET billing_poll_pending=true,lease_until=NULL,next_poll_at=now()+($2 * interval '1 millisecond') WHERE id=$1",
              [
                row.id,
                result.retryAfterMs
                  ? Math.max(15000, Math.min(3600000, result.retryAfterMs))
                  : deferredBilling !== 'disabled'
                    ? 30_000
                    : (this.pollIntervalMs ?? PROGRESSIVE_POLL_SLOW_MS),
              ],
            );
          } else if (row.billing_poll_pending && leaseMatches) {
            const refreshed = await client.query<JobRow>(
              'UPDATE mr_jobs SET billing_poll_pending=false,lease_until=NULL,updated_at=now() WHERE id=$1 RETURNING *',
              [row.id],
            );
            return job(refreshed.rows[0]!);
          }
          return job(row);
        }
        if (
          result.status === row.status &&
          row.settled_micros === null &&
          result.billedCostMicros !== undefined &&
          result.billedCostMicros !== null
        ) {
          const supplierCost =
            result.supplierCostMicros !== undefined
              ? result.supplierCostMicros
              : result.billedCostMicros;
          await this.settle(
            client,
            row,
            result.billedCostMicros,
            supplierCost,
            undefined,
            undefined,
            undefined,
            row.status as 'succeeded' | 'failed' | 'cancelled',
          );
          await persistReconciledError();
          const refreshed = await client.query<JobRow>('SELECT * FROM mr_jobs WHERE id=$1', [id]);
          return job(refreshed.rows[0]!);
        }
        const nonFeeLeaseMatches =
          !row.lease_until || row.lease_until.getTime() === expectedAttempt?.leaseUntil?.getTime();
        if (
          result.status === row.status &&
          row.settled_micros === null &&
          (row.status === 'failed' || row.status === 'cancelled') &&
          row.billing_poll_pending &&
          nonFeeLeaseMatches &&
          (!result.retryAfterMs || this.isDeferredBillingFallbackDue(row))
        ) {
          const refreshed = await client.query<JobRow>(
            'UPDATE mr_jobs SET billing_poll_pending=false,lease_until=NULL,updated_at=now() WHERE id=$1 RETURNING *',
            [row.id],
          );
          return job(refreshed.rows[0]!);
        }
        if (result.status === row.status && row.settled_micros === null && result.retryAfterMs) {
          const settledByFallback =
            row.status === 'succeeded' &&
            (await this.trySettleVerifiedDeliveryListedPrice(
              client,
              row,
              row.delivery_status,
              true,
            ));
          if (settledByFallback) {
            await client.query(
              'UPDATE mr_jobs SET error=NULL,execution_error=NULL,updated_at=now() WHERE id=$1',
              [row.id],
            );
            const refreshed = await client.query<JobRow>('SELECT * FROM mr_jobs WHERE id=$1', [id]);
            return job(refreshed.rows[0]!);
          }
          await client.query(
            "UPDATE mr_jobs SET lease_until=NULL,next_poll_at=now()+($2 * interval '1 millisecond') WHERE id=$1",
            [row.id, Math.max(15000, Math.min(3600000, result.retryAfterMs))],
          );
        } else if (
          result.status === 'succeeded' &&
          row.status === 'succeeded' &&
          row.settled_micros === null &&
          (result.billedCostMicros === undefined || result.billedCostMicros === null) &&
          !result.retryAfterMs
        ) {
          if (deferredBilling === 'disabled') {
            const nonFeeRetryMeta = { transientReadFailed: false };
            const settled = await this.trySettleVerifiedDeliveryListedPrice(
              client,
              row,
              row.delivery_status,
              false,
              nonFeeRetryMeta,
            );
            const keepRetry =
              !settled &&
              row.delivery_status === 'available' &&
              ((row.route_snapshot.adapter === 'runway' &&
                (row.route_snapshot.upstreamModelId === 'seedance2_6' ||
                  row.route_snapshot.upstreamModelId === 'seedance2_5' ||
                  row.route_snapshot.upstreamModelId === 'seedance2_5_flash')) ||
                row.route_snapshot.modelId === 'kling/kling-4.5-preview' ||
                (row.route_snapshot.modelId === 'bytedance/seed-audio-1.5' &&
                  nonFeeRetryMeta.transientReadFailed)) &&
              !(await this.commercialHooks?.agedCostRelief?.hasRelief(
                client,
                row.workspace_id,
                row.id,
              ));
            const refreshed = await client.query<JobRow>(
              keepRetry
                ? "UPDATE mr_jobs SET billing_poll_pending=true,lease_until=NULL,next_poll_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1 RETURNING *"
                : 'UPDATE mr_jobs SET billing_poll_pending=false,lease_until=NULL,updated_at=now() WHERE id=$1 RETURNING *',
              [row.id],
            );
            return job(refreshed.rows[0]!);
          }
          const settledByFallback = await this.trySettleVerifiedDeliveryListedPrice(
            client,
            row,
            row.delivery_status,
            true,
          );
          if (settledByFallback) {
            await client.query(
              'UPDATE mr_jobs SET error=NULL,execution_error=NULL,updated_at=now() WHERE id=$1',
              [row.id],
            );
            const refreshed = await client.query<JobRow>('SELECT * FROM mr_jobs WHERE id=$1', [id]);
            return job(refreshed.rows[0]!);
          }
          await client.query(
            "UPDATE mr_jobs SET billing_poll_pending=true,lease_until=NULL,next_poll_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1",
            [row.id],
          );
        }
        return job(row);
      }
      if (!['running', 'submitting', 'submission-unknown'].includes(row.status))
        throw new EngineError('invalid_transition', 'The provider has not received this job.', 409);
      const requestedStatus: JobStatus =
        result.status === 'unknown' ? 'submission-unknown' : result.status;
      let status: JobStatus = requestedStatus;
      let isByokUnconfirmedTimeout = Boolean(
        expectedAttempt?.byokUnconfirmedTimeout &&
        !reconciliation &&
        requestedStatus === 'failed' &&
        isZeroHoldByokUnconfirmedSubmission(row),
      );
      if (expectedAttempt?.byokUnconfirmedTimeout && !isByokUnconfirmedTimeout) {
        throw new EngineError(
          'invalid_transition',
          'BYOK unconfirmed timeout release requires an unsettled $0-hold BYOK attempt without upstream acceptance.',
          409,
        );
      }
      if (isByokUnconfirmedTimeout) {
        const hasCapturedReceipts = Boolean(
          (
            await client.query(
              'SELECT 1 FROM mr_output_receipts WHERE job_id=$1 AND attempt=$2 LIMIT 1',
              [row.id, row.attempt_count],
            )
          ).rowCount,
        );
        if (hasCapturedReceipts) {
          // Preserve durably captured outputs for reconcileCapturedCompletion(); never fail a completed render.
          status = 'submission-unknown';
          isByokUnconfirmedTimeout = false;
        }
      }
      const dispatch = await this.currentDispatch(client, row, row.attempt_count);
      if (dispatch && status === 'submission-unknown')
        await markDispatchUnknownInTransaction(client, dispatch);
      else if (dispatch && terminal.has(status))
        await releaseDispatchInTransaction(
          client,
          dispatch,
          reconciliation
            ? 'operator_reconciled'
            : isByokUnconfirmedTimeout
              ? 'byok_unconfirmed_timeout'
              : 'confirmed_terminal',
        );
      const deliveryHasPending =
        status === 'succeeded' &&
        Boolean(
          (
            await client.query(
              "SELECT 1 FROM mr_output_receipts WHERE job_id=$1 AND attempt=$2 AND state='pending' LIMIT 1",
              [row.id, row.attempt_count],
            )
          ).rowCount,
        );
      const billing = row.input.billing === 'byok' ? 'byok' : 'managed';
      const isConfirmedUserCancellation =
        status === 'cancelled' &&
        row.cancellation_state === 'requested' &&
        result.billedCostMicros !== undefined &&
        result.billedCostMicros !== null &&
        Boolean(result.structuredError || result.error);
      const observationError =
        status === 'submission-unknown'
          ? jobError('submission_unknown', { billing })
          : isConfirmedUserCancellation
            ? jobError('job_cancelled', { billing })
            : (normalizeJobError(result.structuredError, { billing }) ??
              (status === 'failed'
                ? providerFailureError(result.failureCategory, undefined, undefined, undefined, {
                    billing,
                  })
                : status === 'succeeded' && delivery?.deliveryStatus !== 'available'
                  ? jobError(
                      deliveryHasPending
                        ? 'delivery_unavailable'
                        : delivery?.deliveryStatus === 'expired'
                          ? 'delivery_expired'
                          : 'delivery_failed',
                      { billing },
                    )
                  : status === 'cancelled' && result.error
                    ? result.billedCostMicros !== undefined && result.billedCostMicros !== null
                      ? providerFailureError('technical', 'cancelled', undefined, undefined, {
                          billing,
                        })
                      : jobError('provider_outcome_unknown', { billing })
                    : result.error
                      ? jobError('status_unavailable', { billing })
                      : null));
      const observationProgress =
        normalizeJobProgress(result.progress) ??
        normalizeJobProgress({
          phase:
            status === 'submission-unknown'
              ? 'submitting'
              : status === 'succeeded' && deliveryHasPending
                ? 'delivery'
                : terminal.has(status)
                  ? 'complete'
                  : 'running',
          percent: null,
          source: 'gateway',
          observedAt: new Date().toISOString(),
        });
      const observationTimings = normalizeJobTimings(result.timings);
      const existingTimings = normalizeJobTimings(row.execution_timings);
      const mergedTimings = observationTimings
        ? {
            queue: observationTimings.queue ?? existingTimings?.queue ?? null,
            execution: observationTimings.execution ?? existingTimings?.execution ?? null,
            delivery: observationTimings.delivery ?? existingTimings?.delivery ?? null,
            endToEnd: observationTimings.endToEnd ?? existingTimings?.endToEnd ?? null,
            firstPreview: observationTimings.firstPreview ?? existingTimings?.firstPreview ?? null,
          }
        : null;
      const isTerminal = terminal.has(status);
      const nextCancellationState: CancellationState = isTerminal
        ? row.cancellation_state === 'requested'
          ? status === 'cancelled'
            ? 'confirmed'
            : 'rejected'
          : status === 'cancelled' && (!row.cancellation_state || row.cancellation_state === 'none')
            ? 'confirmed'
            : (row.cancellation_state ?? 'none')
        : (row.cancellation_state ?? 'none');
      const rowWithDelivery: JobRow = delivery
        ? { ...row, outputs: delivery.outputs, output_evidence: delivery.outputEvidence }
        : row;
      let feeSettled = false;
      let settledByFallback = false;
      const terminalFallbackMeta = { transientReadFailed: false };
      if (row.fee_admission && isTerminal) {
        feeSettled = await this.settleFeeObservation(
          client,
          row,
          result,
          reconciliation,
          authority,
        );
        if (
          !feeSettled &&
          !reconciliation &&
          expectedAttempt?.verifiedZeroBillFailure === true &&
          (status === 'failed' || status === 'cancelled') &&
          result.billedCostMicros === 0 &&
          (result.supplierCostMicros === undefined || result.supplierCostMicros === 0)
        ) {
          feeSettled = await this.settleVerifiedZeroBillFailure(client, row, {
            requireNoUpstreamId: expectedAttempt.requireNoUpstreamIdForZeroBill,
            outcome: status,
          });
        }
        if (
          !feeSettled &&
          !reconciliation &&
          !result.costEvidence &&
          status === 'succeeded' &&
          (result.billedCostMicros === undefined || result.billedCostMicros === null)
        ) {
          feeSettled = await this.trySettleVerifiedDeliveryListedPrice(
            client,
            rowWithDelivery,
            delivery?.deliveryStatus,
            Boolean(result.retryAfterMs) || deferredBilling !== 'disabled',
            terminalFallbackMeta,
          );
        }
      } else if (row.input.billing === 'byok' && isTerminal) {
        const supplierCost =
          result.supplierCostMicros !== undefined
            ? result.supplierCostMicros
            : (result.billedCostMicros ?? null);
        await this.settle(
          client,
          row,
          0,
          supplierCost,
          undefined,
          undefined,
          isByokUnconfirmedTimeout ? { reason: 'byok_unconfirmed_timeout' } : undefined,
          status as 'succeeded' | 'failed' | 'cancelled',
        );
      } else if (
        result.billedCostMicros !== undefined &&
        result.billedCostMicros !== null &&
        isTerminal
      ) {
        const supplierCost =
          result.supplierCostMicros !== undefined
            ? result.supplierCostMicros
            : result.billedCostMicros;
        await this.settle(
          client,
          row,
          result.billedCostMicros,
          supplierCost,
          undefined,
          undefined,
          undefined,
          status as 'succeeded' | 'failed' | 'cancelled',
        );
      } else if (
        isTerminal &&
        status === 'succeeded' &&
        (result.billedCostMicros === undefined || result.billedCostMicros === null)
      ) {
        settledByFallback = await this.trySettleVerifiedDeliveryListedPrice(
          client,
          rowWithDelivery,
          delivery?.deliveryStatus,
          Boolean(result.retryAfterMs) || deferredBilling !== 'disabled',
          terminalFallbackMeta,
        );
      }
      const needsKling45UnmeasuredRetry = Boolean(
        isTerminal &&
        status === 'succeeded' &&
        (row.fee_admission ? !feeSettled : !settledByFallback) &&
        (row.input.billing ?? 'managed') === 'managed' &&
        (result.billedCostMicros === undefined || result.billedCostMicros === null) &&
        delivery?.deliveryStatus === 'available' &&
        (row.route_snapshot.modelId === 'kling/kling-4.5-preview' ||
          (row.route_snapshot.adapter === 'runway' &&
            (row.route_snapshot.upstreamModelId === 'seedance2_6' ||
              row.route_snapshot.upstreamModelId === 'seedance2_5' ||
              row.route_snapshot.upstreamModelId === 'seedance2_5_flash')) ||
          (row.route_snapshot.modelId === 'bytedance/seed-audio-1.5' &&
            terminalFallbackMeta.transientReadFailed)) &&
        row.upstream_id &&
        !(await this.commercialHooks?.agedCostRelief?.hasRelief(client, row.workspace_id, row.id)),
      );
      const needsDeferredBillingPoll = Boolean(
        needsKling45UnmeasuredRetry ||
        (isTerminal &&
          (result.retryAfterMs ||
            (status === 'succeeded' && deferredBilling !== 'disabled' && row.upstream_id)) &&
          (row.fee_admission
            ? !feeSettled && row.upstream_id
            : (result.billedCostMicros === undefined || result.billedCostMicros === null) &&
              row.input.billing !== 'byok')),
      );
      let pendingCancelDispatch = false;
      if (!isTerminal && status === 'running' && row.cancellation_state === 'requested') {
        const attemptCancel = (
          await client.query<{ cancel_attempt_count: number }>(
            'SELECT cancel_attempt_count FROM mr_attempts WHERE job_id=$1 AND number=$2',
            [id, row.attempt_count],
          )
        ).rows[0];
        pendingCancelDispatch = (attemptCancel?.cancel_attempt_count ?? 0) === 0;
      }
      const nextPollDelayMs = result.retryAfterMs
        ? Math.max(15000, Math.min(3600000, result.retryAfterMs))
        : needsDeferredBillingPoll
          ? 30_000
          : pendingCancelDispatch
            ? 0
            : this.resolvePollDelayMs(
                expectedAttempt?.attemptStartedAtMs ?? row.created_at.getTime(),
              );
      const persistedDraftId = status === 'succeeded' ? normalizedDraftId : null;
      const updated = await client.query<JobRow>(
        `UPDATE mr_jobs SET status=$2,outputs=$3,error=$4,failure_category=$7,delivery_status=COALESCE($8,delivery_status),delivery_errors=COALESCE($9,delivery_errors),billing_poll_pending=$10,execution_progress=$11,execution_error=$12,execution_timings=COALESCE($13,execution_timings),cancellation_state=$14,provider_draft_id=COALESCE($15,provider_draft_id),lease_until=NULL,
         completed_at=CASE WHEN $5 THEN now() ELSE completed_at END,
         next_poll_at=now()+($6 * interval '1 millisecond'),updated_at=now() WHERE id=$1 RETURNING *`,
        [
          id,
          status,
          JSON.stringify(
            delivery?.outputs ?? (result.status === 'succeeded' ? [] : (result.outputs ?? [])),
          ),
          observationError?.message ?? null,
          isTerminal,
          nextPollDelayMs,
          status === 'failed' ? (result.failureCategory ?? 'unknown') : null,
          delivery?.deliveryStatus ?? (isTerminal ? 'failed' : null),
          delivery ? JSON.stringify(delivery.deliveryErrors) : null,
          needsDeferredBillingPoll,
          JSON.stringify(observationProgress),
          JSON.stringify(observationError),
          mergedTimings ? JSON.stringify(mergedTimings) : null,
          nextCancellationState,
          persistedDraftId,
        ],
      );
      if (isTerminal) await this.ownedAssets?.releaseJobPins(client, workspaceId, id);
      if (delivery) {
        await client.query(
          'UPDATE mr_jobs SET output_evidence=$2,delivery_updated_at=clock_timestamp() WHERE id=$1',
          [id, JSON.stringify(delivery.outputEvidence)],
        );
        updated.rows[0]!.output_evidence = delivery.outputEvidence;
      }
      await client.query(
        'UPDATE mr_attempts SET state=$2,completed_at=CASE WHEN $3 THEN now() ELSE completed_at END,failure_category=$5 WHERE job_id=$1 AND number=$4',
        [
          id,
          status,
          isTerminal,
          row.attempt_count,
          status === 'failed' ? (result.failureCategory ?? 'unknown') : null,
        ],
      );
      if (status === 'running' && row.status !== 'running') {
        await this.emitJobStartedInTransaction(client, row);
      }
      if (isTerminal) {
        if (
          status === 'succeeded' &&
          (row.status === 'submitting' || row.status === 'submission-unknown')
        ) {
          await this.emitJobStartedInTransaction(client, row);
        }
        const finalDeliveryStatus =
          delivery?.deliveryStatus ??
          (status === 'succeeded' ? 'failed' : (row.delivery_status ?? 'failed'));
        await this.emitJobTerminalInTransaction(
          client,
          row,
          status as 'succeeded' | 'failed' | 'cancelled',
          finalDeliveryStatus,
        );
        if (
          status === 'succeeded' &&
          (finalDeliveryStatus === 'available' || finalDeliveryStatus === 'partial')
        ) {
          await this.emitJobDeliveryReadyInTransaction(
            client,
            { ...row, status: 'succeeded' },
            finalDeliveryStatus,
          );
        }
        if (status === 'failed' || status === 'cancelled') {
          terminalFailure.row = updated.rows[0]!;
          terminalFailure.observation = this.buildTerminalFailureObservation(
            terminalFailure.row,
            status,
            Boolean(result.costEvidence),
          );
        }
      }
      return job(updated.rows[0]!);
    });
    this.emitTerminalFailure(terminalFailure.observation);
    const terminalProviderCode = terminalFailure.observation?.providerCode;
    const authCooldownAllowed =
      !terminalProviderCode ||
      !AUTH_COOLDOWN_PROVIDER_CODES.has(terminalProviderCode) ||
      (!terminalFailure.row?.upstream_id &&
        expectedAttempt?.verifiedZeroBillFailure === true &&
        result.verifiedZeroBill === true &&
        result.failureCategory === 'technical' &&
        result.billedCostMicros === 0 &&
        (result.supplierCostMicros === undefined || result.supplierCostMicros === 0) &&
        !(result.outputs && result.outputs.length > 0));
    if (
      !reconciliation &&
      !expectedAttempt?.requireNoUpstreamIdForZeroBill &&
      terminalFailure.row &&
      terminalFailure.observation &&
      terminalFailure.observation.status === 'failed' &&
      terminalFailure.row.input.billing !== 'byok' &&
      terminalProviderCode &&
      AUTOMATIC_FAILOVER_PROVIDER_CODES.has(terminalProviderCode) &&
      authCooldownAllowed
    ) {
      await this.recordManagedCooldown(terminalFailure.row, terminalProviderCode);
    }
    return this.withFreshAssets(committed);
  }

  private async cleanupReconciledProviderAssets(workspaceId: string, id: string): Promise<void> {
    try {
      const row = await this.privateJobRow(workspaceId, id);
      if (!row || !terminal.has(row.status)) return;
      await this.cleanupJobProviderAssets(row);
    } catch {
      // Best-effort temporary provider asset cleanup must never break operator reconciliation.
    }
  }

  private async resolveAttemptRouteAndDeployment(
    row: JobRow,
    attempt: number,
  ): Promise<{ route: Route; deployment: Deployment } | null> {
    const attemptRow = (
      await this.pool.query<{ route_id: string; deployment_id: string }>(
        'SELECT route_id, deployment_id FROM mr_attempts WHERE job_id=$1 AND number=$2',
        [row.id, attempt],
      )
    ).rows[0];
    if (attemptRow) {
      if (
        row.route_snapshot.id === attemptRow.route_id &&
        row.deployment_snapshot.id === attemptRow.deployment_id
      ) {
        return { route: row.route_snapshot, deployment: row.deployment_snapshot };
      }
      const fromFallback = (row.fallback_routes ?? []).find(
        (item) =>
          item.route.id === attemptRow.route_id && item.deployment.id === attemptRow.deployment_id,
      );
      if (fromFallback) return fromFallback;
      const resolved = resolveCatalogRoute(this.catalog, attemptRow.route_id);
      const route =
        resolved?.route ?? this.catalog.routes.find((r) => r.id === attemptRow.route_id);
      const deployment = this.catalog.deployments.find((d) => d.id === attemptRow.deployment_id);
      return route && deployment ? { route, deployment } : null;
    }
    return attempt === row.attempt_count
      ? { route: row.route_snapshot, deployment: row.deployment_snapshot }
      : null;
  }

  private async cleanupJobProviderAssets(row: JobRow): Promise<void> {
    if (!this.providerExecutionEnabled) return;
    const entries = parseProviderAssetEntries(row.provider_asset_ids, row.attempt_count);
    if (!entries.length) {
      await this.transaction(async (client) => {
        const current = (
          await client.query<{
            attempt_count: number;
            provider_asset_ids: StoredProviderAssetEntry[] | null;
          }>(
            'SELECT attempt_count, provider_asset_ids FROM mr_jobs WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
            [row.id, row.workspace_id],
          )
        ).rows[0];
        if (!current) return;
        const currentEntries = parseProviderAssetEntries(
          current.provider_asset_ids,
          current.attempt_count,
        );
        if (!currentEntries.length) {
          await client.query(
            'UPDATE mr_jobs SET provider_asset_ids=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND workspace_id=$2',
            [row.id, row.workspace_id],
          );
        } else {
          await client.query(
            'UPDATE mr_jobs SET lease_until=NULL,updated_at=now() WHERE id=$1 AND workspace_id=$2',
            [row.id, row.workspace_id],
          );
        }
      }).catch(() => {});
      return;
    }

    const retryDelayMs = this.pollIntervalMs === 0 ? 0 : Math.max(this.pollIntervalMs ?? 0, 30_000);
    const snapshotKeys = new Set(entries.map((entry) => `${entry.attempt}\0${entry.id}`));

    const byAttempt = new Map<number, string[]>();
    for (const entry of entries) {
      const list = byAttempt.get(entry.attempt) ?? [];
      list.push(entry.id);
      byAttempt.set(entry.attempt, list);
    }

    const deletedKeys = new Set<string>();
    for (const [attempt, assetIds] of byAttempt.entries()) {
      try {
        const target = await this.resolveAttemptRouteAndDeployment(row, attempt);
        if (!target) continue;
        const attemptScope: AttemptCredentialScope = {
          workspaceId: row.workspace_id,
          jobId: row.id,
          attempt,
          deployment: target.deployment,
          billing: row.input.billing,
        };
        const credential = await this.attemptCredentials.read(attemptScope);
        const adapters =
          credential.kind === 'injected'
            ? this.adapters
            : createDefaultAdapters({
                env: credential.env,
                fetch: this.providerFetch,
                captureOutputs: this.captureProviderOutputs,
                storeOutput: this.storage ? (input) => this.storage!.putOutput(input) : undefined,
              });
        const adapter = adapters.find((value) => value.id === target.route.adapter);
        if (!adapter?.cleanupAssets) {
          for (const id of assetIds) deletedKeys.add(`${attempt}\0${id}`);
          continue;
        }
        const failedIds = new Set(
          normalizeProviderAssetIds(
            (await adapter.cleanupAssets({
              jobId: row.id,
              workspaceId: row.workspace_id,
              attempt,
              providerConnectionId: credential.identity,
              input: row.input,
              route: target.route,
              deployment: target.deployment,
              upstreamId: attempt === row.attempt_count ? (row.upstream_id ?? '') : '',
              assetIds,
            })) ?? [],
          ) ?? [],
        );
        for (const id of assetIds) {
          if (!failedIds.has(id)) {
            deletedKeys.add(`${attempt}\0${id}`);
          }
        }
      } catch {
        // Leave all assetIds for this attempt out of deletedKeys so they remain retained for retry.
      }
    }

    try {
      await this.transaction(async (client) => {
        const current = (
          await client.query<{
            attempt_count: number;
            completed_at: Date | null;
            provider_asset_ids: StoredProviderAssetEntry[] | null;
          }>(
            'SELECT attempt_count, completed_at, provider_asset_ids FROM mr_jobs WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
            [row.id, row.workspace_id],
          )
        ).rows[0];
        if (!current) return;
        const completedAt = current.completed_at ?? row.completed_at;
        const expiredRetention =
          completedAt !== null &&
          completedAt !== undefined &&
          Date.now() - new Date(completedAt).getTime() >= 7 * 24 * 60 * 60 * 1000;
        const currentEntries = parseProviderAssetEntries(
          current.provider_asset_ids,
          current.attempt_count,
        );
        // Subtract only attempt/ID pairs confirmed deleted in this pass so concurrent late-asset appends survive.
        const remainingEntries = expiredRetention
          ? []
          : currentEntries.filter((entry) => !deletedKeys.has(`${entry.attempt}\0${entry.id}`));
        const serialized = serializeProviderAssetEntries(remainingEntries, current.attempt_count);
        if (!serialized) {
          await client.query(
            'UPDATE mr_jobs SET provider_asset_ids=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND workspace_id=$2',
            [row.id, row.workspace_id],
          );
        } else {
          const hasConcurrentAppend = remainingEntries.some(
            (entry) => !snapshotKeys.has(`${entry.attempt}\0${entry.id}`),
          );
          await client.query(
            `UPDATE mr_jobs
                SET provider_asset_ids=$3::jsonb,
                    lease_until=NULL,
                    next_poll_at=CASE WHEN $4 THEN COALESCE(LEAST(next_poll_at, clock_timestamp()), clock_timestamp()) ELSE now()+($5 * interval '1 millisecond') END,
                    updated_at=now()
              WHERE id=$1 AND workspace_id=$2`,
            [
              row.id,
              row.workspace_id,
              JSON.stringify(serialized),
              hasConcurrentAppend,
              retryDelayMs,
            ],
          );
        }
      });
    } catch {
      /* ignore follow-up lease release failure */
    }
  }

  /**
   * Appends late unpersisted temporary provider asset IDs (e.g. from an in-flight CreateAsset
   * that completed after lease loss and failed immediate DeleteAsset) into `mr_jobs.provider_asset_ids`
   * scoped to `attempt` without altering reconciled execution state.
   */
  private async appendLateProviderAssetIds(
    workspaceId: string,
    id: string,
    attempt: number,
    lateIds: readonly string[],
  ): Promise<void> {
    if (!lateIds.length) return;
    try {
      await this.transaction(async (client) => {
        const current = (
          await client.query<{
            attempt_count: number;
            status: JobStatus;
            provider_asset_ids: StoredProviderAssetEntry[] | null;
          }>(
            'SELECT attempt_count, status, provider_asset_ids FROM mr_jobs WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
            [id, workspaceId],
          )
        ).rows[0];
        if (!current) return;
        const existing = parseProviderAssetEntries(
          current.provider_asset_ids,
          current.attempt_count,
        );
        const seen = new Set(existing.map((entry) => `${entry.attempt}\0${entry.id}`));
        const combined = [...existing];
        for (const assetId of lateIds) {
          const key = `${attempt}\0${assetId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          combined.push({ id: assetId, attempt });
          if (combined.length >= 64) break;
        }
        const serialized = serializeProviderAssetEntries(combined, current.attempt_count);
        if (!serialized) return;
        const isTerminal = terminal.has(current.status);
        await client.query(
          `UPDATE mr_jobs
              SET provider_asset_ids = $3::jsonb,
                  next_poll_at = CASE WHEN $4 THEN COALESCE(LEAST(next_poll_at, clock_timestamp()), clock_timestamp()) ELSE next_poll_at END,
                  updated_at = now()
            WHERE id = $1 AND workspace_id = $2`,
          [id, workspaceId, JSON.stringify(serialized), isTerminal],
        );
      });
    } catch {
      // Best-effort late-asset tracking must never reopen or corrupt reconciled execution state.
    }
  }

  /**
   * Bounded maintenance pass recovering temporary provider asset cleanup for terminal jobs
   * whose prior DeleteAsset attempt failed transiently or was interrupted by worker exit.
   */
  private async cleanupPendingProviderAssets(limit = 5): Promise<boolean> {
    if (!this.providerExecutionEnabled) return false;
    const claimed = await this.transaction(async (client) => {
      const rows = (
        await client.query<JobRow>(
          `SELECT * FROM mr_jobs
            WHERE status IN ('succeeded', 'failed', 'cancelled')
              AND provider_asset_ids IS NOT NULL
              AND next_poll_at <= clock_timestamp()
              AND (lease_until IS NULL OR lease_until < clock_timestamp())
            ORDER BY next_poll_at, id
            LIMIT $1
            FOR UPDATE SKIP LOCKED`,
          [limit],
        )
      ).rows;
      if (!rows.length) return [];
      const ids = rows.map((row) => row.id);
      await client.query(
        "UPDATE mr_jobs SET lease_until=now()+($2 * interval '1 millisecond') WHERE id=ANY($1::uuid[])",
        [ids, this.leaseMs],
      );
      return rows;
    });
    if (!claimed.length) return false;

    for (const row of claimed) {
      await this.cleanupJobProviderAssets(row);
    }
    return true;
  }

  private async safeFallback(
    row: JobRow,
    providerAssetIds?: StoredProviderAssetEntry[] | null,
    options: { verifiedZeroBill?: boolean; implicit?: boolean } = {},
  ): Promise<boolean> {
    if (!this.providerExecutionEnabled) return false;
    if (this.executionScope.profile !== 'unrestricted') return false;
    // A fee-bearing job or implicit rate-limit/quota failover can fall back ONLY when the
    // rejected attempt proved a verified zero bill (no billable upstream task was accepted)
    // and candidate ceilings are bounded by reserved_micros.
    if ((row.fee_admission || options.implicit) && !options.verifiedZeroBill) return false;
    if (options.implicit && row.upstream_id) return false;
    if (
      row.fee_admission &&
      micros(row.fee_admission.customerCeilingMicros) > micros(row.reserved_micros)
    )
      return false;
    const candidates = row.fallback_routes ?? [];
    if (row.attempt_count >= candidates.length) return false;
    let input: GenerateInput;
    try {
      input = await this.resolveInput(row.workspace_id, row.input, {
        forDispatch: true,
        jobId: row.id,
      });
    } catch {
      return false;
    }
    const deprioritizedRouteIds =
      options.implicit && row.input.billing !== 'byok'
        ? await this.activeDeprioritizedManagedRouteIds(this.pool, row.workspace_id)
        : new Set<string>();
    const startIdx = row.attempt_count;
    const endIdx = options.implicit ? candidates.length : startIdx + 1;
    let chosenIdx = -1;
    for (let idx = startIdx; idx < endIdx; idx += 1) {
      const candidate = candidates[idx];
      if (!candidate) continue;
      if (options.implicit && deprioritizedRouteIds.has(candidate.route.id)) continue;
      // Recheck adapter/credential capability, while preserving admission-time model/region/policy snapshots.
      const adapters = await this.adaptersForDeployment(row, candidate.deployment).catch(() => []);
      const adapter = adapters.find((value) => value.id === candidate.route.adapter);
      if (
        !adapter?.isConfigured(candidate.route, candidate.deployment) ||
        adapter.preflight?.({
          input,
          route: candidate.route,
          deployment: candidate.deployment,
        })
      )
        continue;
      chosenIdx = idx;
      break;
    }
    if (chosenIdx < 0) return false;
    const next = candidates[chosenIdx]!;
    const reorderedFallbackRoutes =
      chosenIdx > startIdx
        ? [
            ...candidates.slice(0, startIdx),
            next,
            ...candidates.slice(startIdx).filter((_, offset) => startIdx + offset !== chosenIdx),
          ]
        : null;
    return this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [row.workspace_id]);
      const current = (
        await client.query<JobRow>('SELECT * FROM mr_jobs WHERE id=$1 FOR UPDATE', [row.id])
      ).rows[0];
      if (
        !current ||
        current.attempt_count !== row.attempt_count ||
        (options.implicit
          ? current.status !== 'submitting' || current.upstream_id !== null
          : !['submitting', 'submission-unknown'].includes(current.status))
      )
        return false;
      await this.configureDispatchPools(
        client,
        row.workspace_id,
        [{ route: row.route_snapshot, deployment: row.deployment_snapshot }, next],
        row.input.billing,
      );
      const predecessor = await this.currentDispatch(client, current, current.attempt_count);
      if (predecessor)
        await releaseDispatchInTransaction(client, predecessor, 'explicit_rejection');
      const successor = this.dispatchFor(
        row.workspace_id,
        next.route,
        next.deployment,
        row.input.billing,
      );
      await enqueueDispatchInTransaction(client, {
        ...successor,
        jobId: row.id,
        attemptNumber: row.attempt_count + 1,
        startDeadlineAt: row.queue_start_deadline_at?.toISOString() ?? null,
      });
      await client.query(
        "UPDATE mr_attempts SET state='rejected',verified_zero_bill=$3,completed_at=now() WHERE job_id=$1 AND number=$2",
        [row.id, row.attempt_count, options.verifiedZeroBill === true],
      );
      const updateProviderAssets = providerAssetIds !== undefined;
      await client.query(
        "UPDATE mr_jobs SET status='queued',route_snapshot=$2,deployment_snapshot=$3,fallback_routes=COALESCE($6::jsonb,fallback_routes),provider_asset_ids=CASE WHEN $4 THEN $5::jsonb ELSE provider_asset_ids END,upstream_id=NULL,lease_until=NULL,next_poll_at=now(),error='Provider explicitly rejected submission; an eligible fallback is queued.',updated_at=now() WHERE id=$1",
        [
          row.id,
          JSON.stringify(next.route),
          JSON.stringify(next.deployment),
          updateProviderAssets,
          providerAssetIds ? JSON.stringify(providerAssetIds) : null,
          reorderedFallbackRoutes ? JSON.stringify(reorderedFallbackRoutes) : null,
        ],
      );
      return true;
    });
  }

  private async findAlternativeRouteHint(row: JobRow): Promise<JobAlternativeRoute | undefined> {
    if (!this.providerExecutionEnabled) return undefined;
    try {
      const attemptedRows = await this.pool.query<{ route_id: string }>(
        'SELECT route_id FROM mr_attempts WHERE job_id=$1',
        [row.id],
      );
      const excludedRouteIds = new Set<string>([
        row.route_snapshot.id,
        ...attemptedRows.rows.map((entry) => entry.route_id),
      ]);
      const baseRouting = row.effective_policy
        ? materializeRoutingPolicy(this.catalog, row.effective_policy, row.input.modelId)
        : row.input.routing
          ? { ...row.input.routing }
          : undefined;
      if (baseRouting) {
        delete baseRouting.fallback;
      }
      const altInput: GenerateInput = {
        ...row.input,
        routeId: undefined,
        maxCostMicros: undefined,
        ...(baseRouting && Object.keys(baseRouting).length > 0
          ? { routing: baseRouting }
          : { routing: undefined }),
      };
      const preflightInput: GenerateInput = {
        ...altInput,
        input: await mapGenerationAssets(altInput.input, async (asset) =>
          'assetKey' in asset && typeof asset.assetKey === 'string'
            ? { url: `https://assets.opengen.dev/owned/${encodeURIComponent(asset.assetKey)}` }
            : asset,
        ),
      };
      const executableRouteIds = (
        await this.executableForWorkspace(row.workspace_id, preflightInput, altInput)
      ).filter((routeId) => !excludedRouteIds.has(routeId));
      if (!executableRouteIds.length) return undefined;
      const deprioritizedRouteIds =
        altInput.billing === 'byok'
          ? new Set<string>()
          : await this.activeDeprioritizedManagedRouteIds(this.pool, row.workspace_id);
      const healthyExecutableRouteIds = executableRouteIds.filter(
        (routeId) => !deprioritizedRouteIds.has(routeId),
      );
      if (!healthyExecutableRouteIds.length) return undefined;
      const { plan } = this.generationPlan(altInput, {
        executableRouteIds: healthyExecutableRouteIds,
        ...(deprioritizedRouteIds.size ? { deprioritizedRouteIds } : {}),
      });
      const candidates = plan.candidates.filter(
        (candidate) =>
          candidate.executable &&
          candidate.reason === null &&
          !excludedRouteIds.has(candidate.routeId) &&
          !deprioritizedRouteIds.has(candidate.routeId) &&
          (altInput.billing === 'byok' || candidate.estimatedCostMicros !== null),
      );
      for (const candidate of candidates) {
        if (row.effective_policy) {
          try {
            assertGovernedRoutes(this.catalog, row.effective_policy, altInput.modelId, [
              candidate.routeId,
            ]);
          } catch {
            continue;
          }
        }
        const estimatedCostMicros =
          altInput.billing === 'byok'
            ? null
            : (candidate.billing?.customerEstimateMicros ?? candidate.estimatedCostMicros ?? null);
        const recommendedMaxCostMicros =
          altInput.billing === 'byok'
            ? null
            : (plan.candidateReservationMicros?.[candidate.routeId] ??
              candidate.billing?.customerEstimateMicros ??
              candidate.estimatedCostMicros ??
              null);
        return {
          routeId: candidate.routeId,
          estimatedCostMicros,
          recommendedMaxCostMicros,
        };
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  /** Pool identities are private logical-account IDs; credential revisions are
   * frozen separately by the delivery/credential boundary. */
  private dispatchFor(
    workspaceId: string,
    route: Route,
    deployment: Deployment,
    billing: GenerateInput['billing'],
  ) {
    const mode = billing ?? 'managed';
    const supplyId =
      this.execution.supplyId?.({ workspaceId, route, deployment, billing: mode }) ??
      (mode === 'byok'
        ? `connection:${deployment.id}`
        : `operator:${deployment.credentialEnv ?? deployment.providerId}`);
    return {
      workspaceId,
      workspacePoolId: workspacePoolId(workspaceId),
      providerPoolId:
        mode === 'byok'
          ? providerPoolId({ mode, workspaceId, connectionId: supplyId })
          : providerPoolId({ mode, supplyId }),
    };
  }

  private async configureDispatchPools(
    client: PoolClient,
    workspaceId: string,
    routes: { route: Route; deployment: Deployment }[],
    billing: GenerateInput['billing'],
  ) {
    const values = routes.map(({ route, deployment }) =>
      this.dispatchFor(workspaceId, route, deployment, billing),
    );
    await configurePoolInTransaction(client, {
      id: workspacePoolId(workspaceId),
      kind: 'workspace',
      maxActive: this.execution.workspaceMaxActive ?? DEFAULT_WORKSPACE_MAX_ACTIVE,
      maxQueued: this.execution.workspaceMaxQueued ?? DEFAULT_WORKSPACE_MAX_QUEUED,
    });
    // Fallback can cross supply pools. Lock every supply in one stable order to
    // prevent opposite fallback directions forming a workspace/pool deadlock.
    for (const id of [...new Set(values.map((value) => value.providerPoolId))].sort())
      await configurePoolInTransaction(client, {
        id,
        kind: 'provider',
        maxActive: this.execution.providerMaxActive ?? DEFAULT_PROVIDER_MAX_ACTIVE,
        maxQueued: this.execution.providerMaxQueued ?? DEFAULT_PROVIDER_MAX_QUEUED,
      });
    return values;
  }

  private async currentDispatch(
    client: PoolClient,
    row: JobRow,
    attemptNumber: number,
  ): Promise<DispatchIdentity | null> {
    if (attemptNumber < 1) return null;
    const slot = (
      await client.query(
        'SELECT workspace_pool_id,provider_pool_id FROM mr_dispatch_slots WHERE workspace_id=$1 AND job_id=$2 AND attempt_number=$3',
        [row.workspace_id, row.id, attemptNumber],
      )
    ).rows[0];
    return slot
      ? {
          workspaceId: row.workspace_id,
          jobId: row.id,
          attemptNumber,
          workspacePoolId: slot.workspace_pool_id,
          providerPoolId: slot.provider_pool_id,
        }
      : null;
  }

  private async assertLegacyCapacityReconciled(client: PoolClient): Promise<void> {
    const legacy =
      await client.query(`SELECT 1 FROM mr_jobs j WHERE j.status IN ('submitting','running','submission-unknown')
      AND NOT EXISTS(SELECT 1 FROM mr_dispatch_slots s WHERE s.job_id=j.id AND s.attempt_number=j.attempt_count AND s.state IN ('occupied','unknown')) LIMIT 1`);
    if (legacy.rowCount)
      throw new EngineError(
        'legacy_capacity_unreconciled',
        'Accepted legacy work needs capacity reconciliation before new submissions. Existing polling and delivery remain available.',
        503,
      );
  }

  /** No provider call or money release. Persisting unknown keeps capacity held. */
  private async recoverAbandonedSubmission(): Promise<boolean> {
    const candidates = await this.pool.query<{ id: string; workspace_id: string }>(
      "SELECT id,workspace_id FROM mr_jobs WHERE status='submitting' AND lease_until<clock_timestamp() ORDER BY created_at,id LIMIT 1",
    );
    const candidate = candidates.rows[0];
    if (!candidate) return false;
    return this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
        candidate.workspace_id,
      ]);
      const row = (
        await client.query<JobRow>(
          "SELECT * FROM mr_jobs WHERE id=$1 AND status='submitting' AND lease_until<clock_timestamp() FOR UPDATE SKIP LOCKED",
          [candidate.id],
        )
      ).rows[0];
      if (!row) return false;
      const dispatch = await this.currentDispatch(client, row, row.attempt_count);
      if (dispatch) await markDispatchUnknownInTransaction(client, dispatch);
      const error = jobError('submission_unknown');
      await client.query(
        "UPDATE mr_attempts SET state='submission-unknown' WHERE job_id=$1 AND number=$2 AND state='submitting'",
        [row.id, row.attempt_count],
      );
      await client.query(
        "UPDATE mr_jobs SET status='submission-unknown',error=$2,execution_error=$3,execution_progress=$4,lease_until=NULL,updated_at=now() WHERE id=$1",
        [
          row.id,
          error.message,
          JSON.stringify(error),
          JSON.stringify({
            phase: 'submitting',
            percent: null,
            source: 'gateway',
            observedAt: new Date().toISOString(),
          }),
        ],
      );
      return true;
    });
  }

  /**
   * Bounded terminalization for abandoned $0-hold BYOK submissions whose worker
   * crashed or lost lease before receiving an upstream acceptance or rejection.
   * Managed jobs (even $0-hold promo jobs) and any job with reserved_micros > 0,
   * fee_admission, upstream_id, or captured output receipts are never touched.
   */
  private async reapExpiredByokUnknownSubmission(): Promise<boolean> {
    const hasFeeColumns = await this.supportsFeeColumns(this.pool);
    const candidates = await this.pool.query<{ id: string; workspace_id: string }>(
      `SELECT j.id, j.workspace_id
         FROM mr_jobs j
        WHERE j.status = 'submission-unknown'
          AND j.settled_micros IS NULL
          AND j.reserved_micros = 0
          AND j.upstream_id IS NULL
          AND COALESCE(j.input->>'billing', 'managed') = 'byok'
          ${hasFeeColumns ? 'AND j.fee_admission IS NULL' : ''}
          AND j.updated_at <= clock_timestamp() - ($1 * interval '1 millisecond')
          AND NOT EXISTS (
            SELECT 1
              FROM mr_output_receipts r
             WHERE r.job_id = j.id
               AND r.attempt = j.attempt_count
          )
        ORDER BY j.updated_at, j.id
        LIMIT 1`,
      [this.byokUnknownSubmissionTimeoutMs],
    );
    const candidate = candidates.rows[0];
    if (!candidate) return false;
    const reapedState: {
      observation: TerminalFailureObservation | null;
      job: { workspaceId: string; id: string } | null;
    } = { observation: null, job: null };
    const reaped = await this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
        candidate.workspace_id,
      ]);
      const row = (
        await client.query<JobRow>(
          `SELECT j.*
             FROM mr_jobs j
            WHERE j.id = $1
              AND j.workspace_id = $2
              AND j.status = 'submission-unknown'
              AND j.settled_micros IS NULL
              AND j.reserved_micros = 0
              AND j.upstream_id IS NULL
              AND COALESCE(j.input->>'billing', 'managed') = 'byok'
              ${hasFeeColumns ? 'AND j.fee_admission IS NULL' : ''}
              AND j.updated_at <= clock_timestamp() - ($3 * interval '1 millisecond')
              AND NOT EXISTS (
                SELECT 1
                  FROM mr_output_receipts r
                 WHERE r.job_id = j.id
                   AND r.attempt = j.attempt_count
              )
            FOR UPDATE SKIP LOCKED`,
          [candidate.id, candidate.workspace_id, this.byokUnknownSubmissionTimeoutMs],
        )
      ).rows[0];
      if (!row || !isZeroHoldByokUnconfirmedSubmission(row)) return false;
      const dispatch = await this.currentDispatch(client, row, row.attempt_count);
      if (dispatch) {
        await releaseDispatchInTransaction(client, dispatch, 'byok_unconfirmed_timeout');
      }
      await this.settle(
        client,
        row,
        0,
        null,
        undefined,
        undefined,
        { reason: 'byok_unconfirmed_timeout' },
        'failed',
      );
      const error = jobError('byok_submission_unknown');
      const nextCancellationState: CancellationState =
        row.cancellation_state === 'requested' ? 'rejected' : (row.cancellation_state ?? 'none');
      const updated = await client.query<JobRow>(
        `UPDATE mr_jobs
            SET status = 'failed',
                failure_category = 'unknown',
                delivery_status = 'failed',
                error = $2,
                execution_error = $3,
                execution_progress = $4,
                cancellation_state = $5,
                billing_poll_pending = false,
                lease_until = NULL,
                completed_at = now(),
                updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [
          row.id,
          error.message,
          JSON.stringify(error),
          JSON.stringify({
            phase: 'complete',
            percent: null,
            source: 'gateway',
            observedAt: new Date().toISOString(),
          }),
          nextCancellationState,
        ],
      );
      await this.ownedAssets?.releaseJobPins(client, row.workspace_id, row.id);
      await client.query(
        `UPDATE mr_attempts
            SET state = 'failed',
                completed_at = now(),
                failure_category = 'unknown'
          WHERE job_id = $1
            AND number = $2`,
        [row.id, row.attempt_count],
      );
      await this.emitJobTerminalInTransaction(client, row, 'failed', 'failed');
      reapedState.observation = this.buildTerminalFailureObservation(
        updated.rows[0]!,
        'failed',
        false,
      );
      if (updated.rows[0]!.provider_asset_ids?.length) {
        reapedState.job = { workspaceId: row.workspace_id, id: row.id };
      }
      return true;
    });
    this.emitTerminalFailure(reapedState.observation);
    if (reapedState.job) {
      await this.cleanupReconciledProviderAssets(reapedState.job.workspaceId, reapedState.job.id);
    }
    return reaped;
  }

  /** Deadline closure is independent of input signing and never creates a
   * provider attempt. A permanently unavailable input cannot defeat expiry. */
  private async expireBeforePreparation(candidate: JobRow): Promise<boolean> {
    if (!candidate.queue_start_deadline_at) return false;
    let terminalFailureObservation: TerminalFailureObservation | null = null;
    const expired = await this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
        candidate.workspace_id,
      ]);
      const row = (
        await client.query<JobRow>(
          "SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 AND status='queued' AND (lease_until IS NULL OR lease_until<clock_timestamp()) FOR UPDATE SKIP LOCKED",
          [candidate.workspace_id, candidate.id],
        )
      ).rows[0];
      if (
        !row ||
        row.attempt_count !== candidate.attempt_count ||
        row.request_hash !== candidate.request_hash
      )
        return false;
      if (!(await this.scopeAllowsQueued(client, row))) return false;
      let identity = await this.currentDispatch(client, row, row.attempt_count + 1);
      if (!identity) {
        const values = await this.configureDispatchPools(
          client,
          row.workspace_id,
          [{ route: row.route_snapshot, deployment: row.deployment_snapshot }],
          row.input.billing,
        );
        identity = { ...values[0]!, jobId: row.id, attemptNumber: row.attempt_count + 1 };
        await enqueueDispatchInTransaction(client, {
          ...identity,
          startDeadlineAt: row.queue_start_deadline_at?.toISOString() ?? null,
        });
      }
      if (!(await expireQueuedDispatchInTransaction(client, identity))) return false;
      await this.settleNeverDispatched(client, row, true);
      const error = jobError('start_deadline_exceeded');
      const updated = await client.query<JobRow>(
        "UPDATE mr_jobs SET status='failed',delivery_status='failed',error=$2,execution_error=$3,execution_progress=$4,lease_until=NULL,completed_at=now(),updated_at=now() WHERE id=$1 RETURNING *",
        [
          row.id,
          error.message,
          JSON.stringify(error),
          JSON.stringify({
            phase: 'complete',
            percent: null,
            source: 'gateway',
            observedAt: new Date().toISOString(),
          }),
        ],
      );
      await this.ownedAssets?.releaseJobPins(client, row.workspace_id, row.id);
      await this.emitJobTerminalInTransaction(client, row, 'failed', 'failed');
      terminalFailureObservation = this.buildTerminalFailureObservation(
        updated.rows[0]!,
        'failed',
        false,
      );
      return true;
    });
    this.emitTerminalFailure(terminalFailureObservation);
    return expired;
  }

  /** Close a queued job that can never be sent, such as the finalization of an expired draft,
   * without creating a provider attempt or looping in preparation retries. */
  private async closeBeforePreparation(candidate: JobRow, error: JobError): Promise<boolean> {
    let terminalFailureObservation: TerminalFailureObservation | null = null;
    const closed = await this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
        candidate.workspace_id,
      ]);
      const row = (
        await client.query<JobRow>(
          "SELECT * FROM mr_jobs WHERE workspace_id=$1 AND id=$2 AND status='queued' AND (lease_until IS NULL OR lease_until<clock_timestamp()) FOR UPDATE SKIP LOCKED",
          [candidate.workspace_id, candidate.id],
        )
      ).rows[0];
      if (
        !row ||
        row.attempt_count !== candidate.attempt_count ||
        row.request_hash !== candidate.request_hash
      )
        return false;
      if (!(await this.scopeAllowsQueued(client, row))) return false;
      let identity = await this.currentDispatch(client, row, row.attempt_count + 1);
      if (!identity) {
        const values = await this.configureDispatchPools(
          client,
          row.workspace_id,
          [{ route: row.route_snapshot, deployment: row.deployment_snapshot }],
          row.input.billing,
        );
        identity = { ...values[0]!, jobId: row.id, attemptNumber: row.attempt_count + 1 };
        await enqueueDispatchInTransaction(client, {
          ...identity,
          startDeadlineAt: row.queue_start_deadline_at?.toISOString() ?? null,
        });
      }
      if (!(await cancelQueuedDispatchInTransaction(client, identity))) return false;
      await this.settleNeverDispatched(client, row, true, 'failed');
      const updated = await client.query<JobRow>(
        "UPDATE mr_jobs SET status='failed',delivery_status='failed',error=$2,execution_error=$3,execution_progress=$4,lease_until=NULL,completed_at=now(),updated_at=now() WHERE id=$1 RETURNING *",
        [
          row.id,
          error.message,
          JSON.stringify(error),
          JSON.stringify({
            phase: 'complete',
            percent: null,
            source: 'gateway',
            observedAt: new Date().toISOString(),
          }),
        ],
      );
      await this.ownedAssets?.releaseJobPins(client, row.workspace_id, row.id);
      await this.emitJobTerminalInTransaction(client, row, 'failed', 'failed');
      terminalFailureObservation = this.buildTerminalFailureObservation(
        updated.rows[0]!,
        'failed',
        false,
      );
      return true;
    });
    this.emitTerminalFailure(terminalFailureObservation);
    return closed;
  }

  /** Inspect due deadlines independently of polling pressure and queue backoff.
   * Actual closure still revalidates/locks one existing never-submitted job. */
  private async expireDueQueuedOnce(): Promise<boolean> {
    const candidates =
      this.executionScope.profile === 'unrestricted'
        ? await this.pool.query<JobRow>(`SELECT * FROM mr_jobs WHERE status='queued'
      AND queue_start_deadline_at<=clock_timestamp()
      AND (lease_until IS NULL OR lease_until<clock_timestamp())
      ORDER BY queue_start_deadline_at,created_at,id LIMIT 8`)
        : await this.pool.query<JobRow>(
            `SELECT * FROM mr_jobs WHERE status='queued'
      AND queue_start_deadline_at<=clock_timestamp()
      AND (lease_until IS NULL OR lease_until<clock_timestamp())
      AND ($1::uuid IS NULL OR id>$1::uuid) ORDER BY id LIMIT 8`,
            [this.qualificationExpiryAfterId],
          );
    if (this.executionScope.profile !== 'unrestricted')
      this.qualificationExpiryAfterId =
        candidates.rows.length === 8 ? candidates.rows[candidates.rows.length - 1]!.id : null;
    for (const candidate of candidates.rows)
      if (await this.expireBeforePreparation(candidate)) return true;
    return false;
  }

  /** At most one successful accepted-maintenance action per turn. Rotating the
   * starting category prevents an endless captured/legacy backlog from starving
   * retained-byte delivery, and advances even when one category throws. */
  private async acceptedMaintenanceOnce(): Promise<boolean> {
    for (let inspected = 0; inspected < 4; inspected++) {
      const phase = this.acceptedMaintenancePhase;
      this.acceptedMaintenancePhase = (phase + 1) % 4;
      const worked =
        phase === 0
          ? await this.reconcileCapturedCompletion()
          : phase === 1
            ? await this.checkpointLegacyOutputsOnce()
            : phase === 2
              ? await this.recoverDeliveryOnce()
              : await this.cleanupPendingProviderAssets();
      if (worked) return true;
    }
    return false;
  }

  private draftHasVideoInputFromRow(draft: JobRow | null | undefined): boolean | undefined {
    const draftArgs = draft?.input.input;
    if (!draftArgs) return undefined;
    return Boolean(
      draftArgs.sourceVideo ||
      (draftArgs.references ?? []).some((ref) => ref.type === 'video') ||
      (draftArgs.elements ?? []).some((el) => el.video !== undefined),
    );
  }

  private async claimGenerationWork(signal?: AbortSignal): Promise<
    | { row: JobRow; isSubmit: false }
    | {
        row: JobRow;
        isSubmit: true;
        preparedInput: GenerateInput;
        measuredInputs: readonly MeasuredInput[];
        previousUpstreamId?: string;
        draftHasVideoInput?: boolean;
      }
    | { expired: true }
    | null
  > {
    if (!this.providerExecutionEnabled || signal?.aborted) return null;
    // These bounded SQL sweeps are accepted-work maintenance, not submissions.
    // Neither continuously due polls nor a full provider pool may defer them.
    const maintenanceTurn = this.workerTurn === 0;
    this.workerTurn = (this.workerTurn + 1) % 4;
    const drainingBeforeRecovery = await this.isWorkerDraining(this.pool);
    const abandoned = drainingBeforeRecovery ? false : await this.recoverAbandonedSubmission();
    const reapedByok = await this.reapExpiredByokUnknownSubmission();
    // Bounded expiry checks each queued row's original scope before settlement.
    // No global backlog scan may delay accepted maintenance or provider polling.
    const expired = await this.expireDueQueuedOnce();
    // One in four turns (including the first after restart) offers maintenance
    // before polling. The other turns keep accepted polling ahead of NEW submit.
    if (maintenanceTurn && (await this.acceptedMaintenanceOnce())) return { expired: true };
    if (signal?.aborted) return abandoned || reapedByok || expired ? { expired: true } : null;
    const hasFeeColumns = await this.supportsFeeColumns(this.pool);
    const accepted = await this.transaction((client) =>
      claimAcceptedWorkInTransaction<JobRow>(
        client,
        this.leaseMs,
        !this.injectedAdapters && !this.commercialHooks?.feePolicy && hasFeeColumns,
      ),
    );
    if (accepted) return { row: accepted, isSubmit: false };
    if (!maintenanceTurn && (await this.acceptedMaintenanceOnce())) return { expired: true };
    if (abandoned || reapedByok || expired) return { expired: true };
    if (!this.storage || signal?.aborted) return null;
    // When an operator drain is active, keep running accepted-job polling and
    // maintenance above, but stop claiming new queued submissions so in-flight
    // provider submits reach zero before worker restart.
    if (await this.isWorkerDraining(this.pool)) return null;
    await this.assertExecutionScopeTransition();
    // Bounded scan skips full supply instead of letting its head job block all
    // other suppliers. Accepted polling above never acquires a generation slot.
    const candidates = hasFeeColumns
      ? await this.pool.query<JobRow>(
          `SELECT * FROM mr_jobs WHERE status='queued' AND next_poll_at<=clock_timestamp()
          AND ($1 OR fee_admission IS NULL)
          AND (lease_until IS NULL OR lease_until<clock_timestamp()) ORDER BY next_poll_at,created_at,id LIMIT 32`,
          [Boolean(this.commercialHooks?.feePolicy)],
        )
      : await this.pool.query<JobRow>(
          `SELECT * FROM mr_jobs WHERE status='queued' AND next_poll_at<=clock_timestamp()
          AND (lease_until IS NULL OR lease_until<clock_timestamp()) ORDER BY next_poll_at,created_at,id LIMIT 32`,
        );
    for (const candidate of candidates.rows) {
      if (signal?.aborted || (await this.isWorkerDraining(this.pool)) || signal?.aborted) {
        return null;
      }
      if (!(await this.scopeAllowsQueued(this.pool, candidate)))
        throw new EngineError(
          'execution_scope_transition_required',
          'Queued work requires operator review before new dispatch. Original jobs and holds are unchanged.',
          503,
        );
      if (await this.expireBeforePreparation(candidate)) return { expired: true };
      let preparedInput: GenerateInput;
      const measuredInputs: MeasuredInput[] = [];
      let previousUpstreamId: string | undefined;
      let draftHasVideoInput: boolean | undefined;
      let expiredKling45Draft = false;
      try {
        // This can read storage/sign capabilities. It deliberately runs with NO
        // workspace/job/pool lock and BEFORE capacity or submit intent exists.
        preparedInput = await this.resolveInput(candidate.workspace_id, candidate.input, {
          forDispatch: true,
          jobId: candidate.id,
          measured: measuredInputs,
        });
        if (candidate.input.previousJobId) {
          previousUpstreamId =
            (await this.internalJob(candidate.workspace_id, candidate.input.previousJobId))
              ?.upstreamId ?? undefined;
        } else if (candidate.input.input.draftJobId) {
          const previousDraft = await this.privateJobRow(
            candidate.workspace_id,
            candidate.input.input.draftJobId,
          );
          const validSeedanceDraft =
            previousDraft?.input.modelId === 'bytedance/seedance-2.5' &&
            previousDraft.input.input.draft === true;
          const validKling45Draft =
            previousDraft?.input.modelId === 'kling/kling-4.5-preview' &&
            !previousDraft.input.input.draftJobId &&
            (previousDraft.input.input.draft === true ||
              previousDraft.input.input.resolution?.toLowerCase() === '480p');
          if (
            previousDraft &&
            previousDraft.status === 'succeeded' &&
            previousDraft.input.modelId === candidate.input.modelId &&
            validKling45Draft &&
            isKling45DraftExpired(previousDraft)
          ) {
            expiredKling45Draft = true;
          } else if (
            previousDraft &&
            previousDraft.status === 'succeeded' &&
            previousDraft.input.modelId === candidate.input.modelId &&
            (validSeedanceDraft || validKling45Draft) &&
            previousDraft.provider_draft_id
          ) {
            previousUpstreamId = previousDraft.provider_draft_id;
            draftHasVideoInput = this.draftHasVideoInputFromRow(previousDraft);
          }
        }
      } catch (cause) {
        // An outage may cross a deadline. Close a never-submitted expired job
        // before rescheduling; neither path manufactures unknown acceptance.
        if (await this.expireBeforePreparation(candidate)) return { expired: true };
        if (
          refusesStoredInput(cause) &&
          Date.now() - candidate.created_at.getTime() > NEWER_VERSION_GRACE_MS &&
          (await this.closeBeforePreparation(
            candidate,
            jobError('invalid_input', { message: cause.message }),
          ))
        )
          return { expired: true };
        const error = jobError('input_preparation_unavailable');
        await this.pool.query(
          `UPDATE mr_jobs SET next_poll_at=clock_timestamp()+interval '1 second',error=$7,execution_error=$8,updated_at=now()
          WHERE workspace_id=$1 AND id=$2 AND status='queued' AND attempt_count=$3 AND request_hash=$4
          AND route_snapshot->>'id'=$5 AND deployment_snapshot->>'id'=$6
          AND (lease_until IS NULL OR lease_until<clock_timestamp())`,
          [
            candidate.workspace_id,
            candidate.id,
            candidate.attempt_count,
            candidate.request_hash,
            candidate.route_snapshot.id,
            candidate.deployment_snapshot.id,
            error.message,
            JSON.stringify(error),
          ],
        );
        continue;
      }
      if (expiredKling45Draft) {
        if (await this.closeBeforePreparation(candidate, jobError('draft_expired')))
          return { expired: true };
        continue;
      }
      if (signal?.aborted) return null;
      let claimFailureObservation: TerminalFailureObservation | null = null;
      let claim:
        | {
            row: JobRow;
            isSubmit: true;
            preparedInput: GenerateInput;
            measuredInputs: readonly MeasuredInput[];
            previousUpstreamId?: string;
            draftHasVideoInput?: boolean;
          }
        | { expired: true }
        | null;
      try {
        claim = await this.transaction(async (client) => {
          await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
            candidate.workspace_id,
          ]);
          const row = (
            await client.query<JobRow>(
              "SELECT * FROM mr_jobs WHERE id=$1 AND status='queued' AND (lease_until IS NULL OR lease_until<clock_timestamp()) FOR UPDATE SKIP LOCKED",
              [candidate.id],
            )
          ).rows[0];
          // Cancellation, another worker, fallback or a cutover input change may
          // have won while preparation was outside locks. Discard its stale URL.
          if (
            !row ||
            row.request_hash !== candidate.request_hash ||
            row.attempt_count !== candidate.attempt_count ||
            row.route_snapshot.id !== candidate.route_snapshot.id ||
            row.deployment_snapshot.id !== candidate.deployment_snapshot.id ||
            requestHash(row.input) !== requestHash(candidate.input)
          )
            return null;
          // Re-check shutdown and acquire a shared lock on mr_worker_control inside the
          // claim transaction so an operator drain cannot race with an in-progress claim
          // and no new provider submission starts after SIGTERM/drain.
          if (
            signal?.aborted ||
            (await this.isWorkerDraining(client, { lockShare: true })) ||
            signal?.aborted
          ) {
            return null;
          }
          if (!(await this.scopeAllowsQueued(client, row)))
            throw new EngineError(
              'execution_scope_transition_required',
              'Queued work changed outside the qualification scope before dispatch.',
              503,
            );
          const attemptNumber = row.attempt_count + 1;
          let identity = await this.currentDispatch(client, row, attemptNumber);
          if (!identity) {
            // Legacy queued work has never sent this attempt. Adopt only that
            // unsubmitted boundary; do not infer active legacy account occupancy.
            const identities = await this.configureDispatchPools(
              client,
              row.workspace_id,
              [{ route: row.route_snapshot, deployment: row.deployment_snapshot }],
              row.input.billing,
            );
            identity = { ...identities[0]!, jobId: row.id, attemptNumber };
            await enqueueDispatchInTransaction(client, {
              ...identity,
              startDeadlineAt: row.queue_start_deadline_at?.toISOString() ?? null,
            });
          }
          if (await expireQueuedDispatchInTransaction(client, identity)) {
            await this.settleNeverDispatched(client, row, true);
            const error = jobError('start_deadline_exceeded');
            const updatedExpired = await client.query<JobRow>(
              "UPDATE mr_jobs SET status='failed',delivery_status='failed',error=$2,execution_error=$3,execution_progress=$4,lease_until=NULL,completed_at=now(),updated_at=now() WHERE id=$1 RETURNING *",
              [
                row.id,
                error.message,
                JSON.stringify(error),
                JSON.stringify({
                  phase: 'complete',
                  percent: null,
                  source: 'gateway',
                  observedAt: new Date().toISOString(),
                }),
              ],
            );
            await this.ownedAssets?.releaseJobPins(client, row.workspace_id, row.id);
            await this.emitJobTerminalInTransaction(client, row, 'failed', 'failed');
            claimFailureObservation = this.buildTerminalFailureObservation(
              updatedExpired.rows[0]!,
              'failed',
              false,
            );
            return { expired: true as const };
          }
          // A fence after expiry allows due never-submitted jobs to release their
          // reservation even while unresolved legacy provider work blocks supply.
          const legacy = await client.query(
            `SELECT 1 FROM mr_jobs j WHERE j.status IN ('submitting','running','submission-unknown') AND NOT EXISTS(SELECT 1 FROM mr_dispatch_slots s WHERE s.job_id=j.id AND s.attempt_number=j.attempt_count AND s.state IN ('occupied','unknown')) LIMIT 1`,
          );
          if (legacy.rowCount) {
            await client.query(
              "UPDATE mr_jobs SET next_poll_at=clock_timestamp()+interval '1 second' WHERE id=$1",
              [row.id],
            );
            return null;
          }
          if (signal?.aborted) throw new WorkerClaimAbortedError();
          const permit = await beginDispatchInTransaction(client, identity);
          if (permit === 'blocked') {
            await client.query(
              "UPDATE mr_jobs SET next_poll_at=clock_timestamp()+interval '1 second',execution_error=$2 WHERE id=$1",
              [row.id, JSON.stringify(jobError('capacity_full'))],
            );
            return null;
          }
          if (permit === 'expired') {
            // beginDispatch can cross the boundary while waiting for pool locks.
            await this.settleNeverDispatched(client, row, true);
            const error = jobError('start_deadline_exceeded');
            const updatedExpired = await client.query<JobRow>(
              "UPDATE mr_jobs SET status='failed',delivery_status='failed',error=$2,execution_error=$3,execution_progress=$4,lease_until=NULL,completed_at=now(),updated_at=now() WHERE id=$1 RETURNING *",
              [
                row.id,
                error.message,
                JSON.stringify(error),
                JSON.stringify({
                  phase: 'complete',
                  percent: null,
                  source: 'gateway',
                  observedAt: new Date().toISOString(),
                }),
              ],
            );
            await this.ownedAssets?.releaseJobPins(client, row.workspace_id, row.id);
            await this.emitJobTerminalInTransaction(client, row, 'failed', 'failed');
            claimFailureObservation = this.buildTerminalFailureObservation(
              updatedExpired.rows[0]!,
              'failed',
              false,
            );
            return { expired: true as const };
          }
          if (permit !== 'acquired') return null; // A replayed intent never authorizes submit.
          if (signal?.aborted) throw new WorkerClaimAbortedError();
          const started = (
            await client.query(
              'SELECT submission_intent_at FROM mr_dispatch_slots WHERE job_id=$1 AND attempt_number=$2',
              [row.id, attemptNumber],
            )
          ).rows[0].submission_intent_at as Date;
          const timings = gatewayJobTimings({
            createdAt: row.created_at.toISOString(),
            dispatchStartedAt: started.toISOString(),
          });
          const updated = await client.query<JobRow>(
            `UPDATE mr_jobs SET status='submitting',attempt_count=$2,lease_until=clock_timestamp()+($3*interval '1 millisecond'),error=NULL,execution_error=NULL,
          execution_progress=$4,execution_timings=COALESCE(execution_timings,'{}')::jsonb || $5::jsonb,updated_at=now() WHERE id=$1 RETURNING *`,
            [
              row.id,
              attemptNumber,
              this.leaseMs,
              JSON.stringify({
                phase: 'submitting',
                percent: null,
                source: 'gateway',
                observedAt: started.toISOString(),
              }),
              JSON.stringify({ queue: timings.queue }),
            ],
          );
          await client.query(
            "INSERT INTO mr_attempts(id,job_id,number,route_id,deployment_id,state) VALUES($1,$2,$3,$4,$5,'submitting')",
            [
              randomUUID(),
              row.id,
              attemptNumber,
              row.route_snapshot.id,
              row.deployment_snapshot.id,
            ],
          );
          await this.freezeAttemptCredentials(client, updated.rows[0]!);
          // Final shutdown check immediately before COMMIT: if SIGTERM arrived while
          // waiting on dispatch-pool locks or freezing credentials, roll back the
          // uncommitted claim so the job stays queued with zero slot/attempt residue.
          if (signal?.aborted) throw new WorkerClaimAbortedError();
          return {
            row: updated.rows[0]!,
            isSubmit: true as const,
            preparedInput,
            measuredInputs,
            previousUpstreamId,
            ...(draftHasVideoInput !== undefined ? { draftHasVideoInput } : {}),
          };
        });
      } catch (error) {
        if (error instanceof WorkerClaimAbortedError) return null;
        throw error;
      }
      this.emitTerminalFailure(claimFailureObservation);
      if (claim) return claim;
    }
    return null;
  }

  async workOnce(options?: { signal?: AbortSignal }): Promise<boolean> {
    // A disabled runtime must not claim leases, expire work or manufacture releases.
    if (!this.providerExecutionEnabled || options?.signal?.aborted) return false;
    const claimed = await this.claimGenerationWork(options?.signal);
    if (!claimed) {
      if (options?.signal?.aborted) return false;
      const cleanedAssets = await this.cleanupPendingProviderAssets();
      if (options?.signal?.aborted) return Boolean(cleanedAssets);
      const cleanedLegacyComparison = await this.cleanupLegacyComparisonDrafts();
      if (options?.signal?.aborted) return Boolean(cleanedAssets || cleanedLegacyComparison);
      return Boolean(
        cleanedAssets || (await this.ownedAssets?.cleanup(10)) || cleanedLegacyComparison,
      );
    }
    if ('expired' in claimed) return true;
    const { row, isSubmit } = claimed;
    let adapters: ProviderAdapter[] = [];
    try {
      // Injected fixtures may safely acquire a missing legacy binding. Real old
      // credentials are never inferred from a mutable current connection.
      if (this.injectedAdapters && row.input.billing !== 'byok')
        await this.transaction((client) => this.freezeAttemptCredentials(client, row));
      adapters = await this.adaptersForAttempt(row);
    } catch {
      /* Credentials are unavailable; never substitute another account. */
    }
    const adapter = adapters.find((value) => value.id === row.route_snapshot.adapter);
    if (!adapter) {
      const billing = row.input.billing === 'byok' ? 'byok' : 'managed';
      const credError = jobError('credentials_unavailable', { billing });
      if (isSubmit)
        await this.applyProviderResult(
          row.workspace_id,
          row.id,
          {
            status: 'failed',
            failureCategory: 'invalid',
            structuredError: credError,
            error: credError.message,
            billedCostMicros: 0,
            verifiedZeroBill: true,
          },
          undefined,
          {
            ...this.resultAttempt(row),
            verifiedZeroBillFailure: true,
            requireNoUpstreamIdForZeroBill: true,
          },
        );
      else if (
        (row.status === 'failed' || row.status === 'cancelled') &&
        row.billing_poll_pending &&
        this.isDeferredBillingFallbackDue(row)
      ) {
        await this.pool.query(
          "UPDATE mr_jobs SET billing_poll_pending=false,lease_until=NULL,updated_at=now() WHERE id=$1 AND workspace_id=$2 AND attempt_count=$3 AND upstream_id IS NOT DISTINCT FROM $4 AND date_trunc('milliseconds',lease_until)=$5::timestamptz AND billing_poll_pending=true",
          [row.id, row.workspace_id, row.attempt_count, row.upstream_id, row.lease_until],
        );
      } else if (!(
        row.status === 'succeeded' &&
        row.billing_poll_pending &&
        !row.fee_admission &&
        this.isDeferredBillingFallbackDue(row) &&
        (await this.trySettleExpiredDeferredBilling(row.workspace_id, row.id))
      ))
        await this.pool.query(
          "UPDATE mr_jobs SET lease_until=NULL,next_poll_at=now()+($2 * interval '1 millisecond'),error=$4,execution_error=$3,updated_at=now() WHERE id=$1",
          [
            row.id,
            this.resolvePollDelayMs(row.created_at.getTime()),
            JSON.stringify(credError),
            credError.message,
          ],
        );
      return true;
    }
    const context = {
      jobId: row.id,
      workspaceId: row.workspace_id,
      attempt: row.attempt_count,
      providerConnectionId: (await this.attemptCredentials.read(this.credentialScope(row)))
        .identity,
      input: row.input,
      route: row.route_snapshot,
      deployment: row.deployment_snapshot,
    };
    if (claimed.isSubmit) {
      let adapterSubmitReturned = false;
      this.activeSubmissionJobIds.add(row.id);
      try {
        // Use exactly the ephemeral package prepared before intent. No storage,
        // continuation lookup or signing is repeated after the paid boundary.
        const costEvidenceScope = row.fee_admission
          ? await this.generationCostScope(row, this.pool, { allowMissingUpstreamId: true })
          : null;
        const existingAssetEntries = parseProviderAssetEntries(
          row.provider_asset_ids,
          row.attempt_count,
        );
        let activeLeaseUntil = row.lease_until;
        let leaseRenewQueue: Promise<void> = Promise.resolve();
        const renewSubmissionLease = (options?: { timeoutMs?: number }): Promise<void> => {
          const boundMs = Math.max(1, Math.min(Math.floor(options?.timeoutMs ?? 10_000), 30_000));
          const deadlineAt = Date.now() + boundMs;
          let timedOut = false;
          const runRenewal = async (): Promise<void> => {
            if (timedOut || Date.now() >= deadlineAt) {
              throw new Error('Submission lease renewal timed out.');
            }
            if (!activeLeaseUntil) throw new SubmissionLeaseLost();
            const connectRemaining = deadlineAt - Date.now();
            if (connectRemaining <= 0) throw new Error('Submission lease renewal timed out.');

            await withPoolClient(
              this.pool,
              async (client, state) => {
                let inTx = false;
                try {
                  const sqlRemaining = deadlineAt - Date.now();
                  if (timedOut || sqlRemaining <= 0) {
                    throw new Error('Submission lease renewal timed out.');
                  }
                  try {
                    await client.query('BEGIN');
                    inTx = true;
                  } catch (error) {
                    state.markBroken(error);
                    throw error;
                  }
                  const timeoutSetting = `${Math.max(1, Math.floor(sqlRemaining))}ms`;
                  await client.query(
                    "SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $1, true)",
                    [timeoutSetting],
                  );
                  const renewed = await client.query<{ lease_until: Date }>(
                    `UPDATE mr_jobs
                        SET lease_until = clock_timestamp() + ($5 * interval '1 millisecond'),
                            updated_at = now()
                      WHERE id = $1
                        AND workspace_id = $2
                        AND attempt_count = $3
                        AND status = 'submitting'
                        AND date_trunc('milliseconds', lease_until) = date_trunc('milliseconds', $4::timestamptz)
                        AND lease_until >= clock_timestamp()
                      RETURNING lease_until`,
                    [row.id, row.workspace_id, row.attempt_count, activeLeaseUntil, this.leaseMs],
                  );
                  if (timedOut || Date.now() >= deadlineAt) {
                    throw new Error('Submission lease renewal timed out.');
                  }
                  if (!renewed.rowCount || !renewed.rows[0]?.lease_until) {
                    await client.query('COMMIT');
                    inTx = false;
                    activeLeaseUntil = null;
                    throw new SubmissionLeaseLost();
                  }
                  await client.query('COMMIT');
                  inTx = false;
                  activeLeaseUntil = renewed.rows[0].lease_until;
                } catch (error) {
                  if (inTx && !state.hasClientError()) {
                    try {
                      await client.query('ROLLBACK');
                    } catch (rollbackError) {
                      state.markBroken(rollbackError);
                    }
                  }
                  throw error;
                }
              },
              {
                connect: async () => {
                  let connectTimer: ReturnType<typeof setTimeout> | undefined;
                  const connectPromise = this.pool.connect();
                  try {
                    return await Promise.race([
                      connectPromise,
                      new Promise<never>((_, reject) => {
                        connectTimer = setTimeout(() => {
                          timedOut = true;
                          reject(
                            new Error('Submission lease renewal timed out waiting for database.'),
                          );
                        }, connectRemaining);
                      }),
                    ]);
                  } catch (error) {
                    void connectPromise.then((lateClient) => lateClient.release()).catch(() => {});
                    throw error;
                  } finally {
                    if (connectTimer !== undefined) clearTimeout(connectTimer);
                  }
                },
              },
            );
          };

          const queued = leaseRenewQueue.then(runRenewal);
          leaseRenewQueue = queued.catch(() => {});

          let overallTimer: ReturnType<typeof setTimeout> | undefined;
          return Promise.race([
            queued,
            new Promise<never>((_, reject) => {
              overallTimer = setTimeout(() => {
                timedOut = true;
                reject(new Error('Submission lease renewal timed out.'));
              }, boundMs);
            }),
          ]).finally(() => {
            if (overallTimer !== undefined) clearTimeout(overallTimer);
          });
        };
        const recordedProviderAssetIdsDuringSubmit = new Set<string>();
        const prepared = {
          ...context,
          input: claimed.preparedInput,
          measuredInputs: claimed.measuredInputs,
          previousUpstreamId: claimed.previousUpstreamId,
          ...(claimed.draftHasVideoInput !== undefined
            ? { draftHasVideoInput: claimed.draftHasVideoInput }
            : {}),
          ...(costEvidenceScope ? { costEvidenceScope } : {}),
          renewSubmissionLease,
          submissionLeaseMs: this.leaseMs,
          recordProviderAssetIds: async (assetIds: readonly string[]) => {
            const normalized = normalizeProviderAssetIds(assetIds);
            if (!normalized) return;
            const combined = [...new Set([...recordedProviderAssetIdsDuringSubmit, ...normalized])];
            const merged = serializeProviderAssetEntries(
              mergeProviderAssetEntries(existingAssetEntries, row.attempt_count, combined),
              row.attempt_count,
            );
            const recorded = await this.pool.query(
              `UPDATE mr_jobs
                  SET provider_asset_ids=$2, updated_at=now()
                WHERE id=$1 AND workspace_id=$3 AND attempt_count=$4
                  AND status IN ('submitting', 'submission-unknown')`,
              [row.id, JSON.stringify(merged), row.workspace_id, row.attempt_count],
            );
            if (!recorded.rowCount) {
              throw new Error(
                'Attempt is no longer eligible to persist temporary provider assets.',
              );
            }
            for (const id of normalized) recordedProviderAssetIdsDuringSubmit.add(id);
          },
        };
        this.assertProviderExecutionEnabled();
        const submitted = await adapter.submit(prepared);
        adapterSubmitReturned = true;
        if (submitted.immediateResult) {
          const submittedAssets = normalizeProviderAssetIds(submitted.providerAssetIds);
          const immediate = submitted.immediateResult;
          const normalizedImmediateError = normalizeJobError(immediate.structuredError);
          const immediateProviderCode = normalizedImmediateError?.providerCode;
          if (
            immediate.status === 'failed' &&
            immediate.verifiedZeroBill === true &&
            immediate.billedCostMicros === 0 &&
            (immediate.supplierCostMicros === undefined || immediate.supplierCostMicros === 0) &&
            immediate.failureCategory === 'technical' &&
            !(immediate.outputs && immediate.outputs.length > 0) &&
            !row.upstream_id &&
            !submitted.upstreamId &&
            typeof immediateProviderCode === 'string' &&
            AUTOMATIC_FAILOVER_PROVIDER_CODES.has(immediateProviderCode)
          ) {
            const combinedRemainingAssets = [
              ...new Set([...recordedProviderAssetIdsDuringSubmit, ...(submittedAssets ?? [])]),
            ];
            throw new SubmissionRejected(immediate.error ?? 'Provider rejected submission.', {
              failureCategory: 'technical',
              providerCode: immediateProviderCode,
              ...(normalizedImmediateError?.field ? { field: normalizedImmediateError.field } : {}),
              verifiedZeroBill: true,
              ...(combinedRemainingAssets.length > 0
                ? { remainingProviderAssetIds: combinedRemainingAssets }
                : {}),
            });
          }
          const hasNewSubmittedAssets = Boolean(
            submittedAssets?.some((id) => !recordedProviderAssetIdsDuringSubmit.has(id)),
          );
          if (submittedAssets && hasNewSubmittedAssets) {
            const mergedImmediateAssets = serializeProviderAssetEntries(
              mergeProviderAssetEntries(existingAssetEntries, row.attempt_count, [
                ...new Set([...recordedProviderAssetIdsDuringSubmit, ...submittedAssets]),
              ]),
              row.attempt_count,
            );
            if (mergedImmediateAssets) {
              await this.pool.query(
                `UPDATE mr_jobs
                    SET provider_asset_ids=$2, updated_at=now()
                  WHERE id=$1 AND workspace_id=$3 AND attempt_count=$4
                    AND status IN ('submitting', 'submission-unknown')`,
                [
                  row.id,
                  JSON.stringify(mergedImmediateAssets),
                  row.workspace_id,
                  row.attempt_count,
                ],
              );
            }
          }
          await this.applyProviderResult(
            row.workspace_id,
            row.id,
            submitted.immediateResult,
            undefined,
            {
              ...this.resultAttempt(row),
              verifiedZeroBillFailure:
                submitted.immediateResult.status === 'failed' &&
                submitted.immediateResult.verifiedZeroBill === true,
            },
          );
          if (submitted.immediateResult.status === 'succeeded' && row.input.billing !== 'byok') {
            await this.clearManagedCooldown(this.pool, row).catch(() => {});
          }
          if (
            existingAssetEntries.length ||
            recordedProviderAssetIdsDuringSubmit.size ||
            submittedAssets?.length
          ) {
            const fresh = await this.privateJobRow(row.workspace_id, row.id);
            if (fresh && terminal.has(fresh.status) && fresh.provider_asset_ids?.length) {
              await this.cleanupJobProviderAssets(fresh);
            }
          }
          return true;
        }
        if (!submitted.upstreamId) throw new Error('Missing upstream task ID.');
        const providerAssetIds = normalizeProviderAssetIds(submitted.providerAssetIds);
        const mergedAcceptedAssets = serializeProviderAssetEntries(
          mergeProviderAssetEntries(
            existingAssetEntries,
            row.attempt_count,
            providerAssetIds ?? [],
          ),
          row.attempt_count,
        );
        await this.transaction(async (client) => {
          await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
            row.workspace_id,
          ]);
          const accepted = await client.query(
            "UPDATE mr_jobs SET status='running',upstream_id=$2,provider_asset_ids=COALESCE($8,provider_asset_ids),lease_until=NULL,next_poll_at=now()+($3 * interval '1 millisecond'),execution_progress=$4,error=NULL,execution_error=NULL,updated_at=now() WHERE id=$1 AND attempt_count=$5 AND route_snapshot->>'id'=$6 AND deployment_snapshot->>'id'=$7 AND status IN ('submitting','submission-unknown','running') AND (upstream_id IS NULL OR upstream_id=$2) RETURNING id",
            [
              row.id,
              submitted.upstreamId,
              this.resolvePollDelayMs(Date.now()),
              JSON.stringify({
                phase: 'running',
                percent: null,
                source: 'gateway',
                observedAt: new Date().toISOString(),
              }),
              row.attempt_count,
              row.route_snapshot.id,
              row.deployment_snapshot.id,
              mergedAcceptedAssets ? JSON.stringify(mergedAcceptedAssets) : null,
            ],
          );
          if (accepted.rowCount) {
            await client.query(
              "UPDATE mr_dispatch_slots SET state='occupied' WHERE job_id=$1 AND attempt_number=$2 AND workspace_id=$3 AND state='unknown'",
              [row.id, row.attempt_count, row.workspace_id],
            );
            await client.query(
              "UPDATE mr_attempts SET state='running' WHERE job_id=$1 AND number=$2 AND state IN ('submitting','submission-unknown')",
              [row.id, row.attempt_count],
            );
            await this.clearManagedCooldown(client, row);
            await this.emitJobStartedInTransaction(client, row);
          }
        });
      } catch (error) {
        if (error instanceof SubmissionLeaseLost) {
          const remainingLateIds = normalizeProviderAssetIds(error.remainingProviderAssetIds);
          if (remainingLateIds) {
            await this.appendLateProviderAssetIds(
              row.workspace_id,
              row.id,
              row.attempt_count,
              remainingLateIds,
            );
          }
          return true;
        }
        if (error instanceof SubmissionRejected) {
          const remainingForAttempt = normalizeProviderAssetIds(error.remainingProviderAssetIds);
          const mergedOnReject = mergeProviderAssetEntries(
            parseProviderAssetEntries(row.provider_asset_ids, row.attempt_count),
            row.attempt_count,
            remainingForAttempt ?? [],
          );
          const cooldownEligibleRejection =
            row.input.billing !== 'byok' &&
            error.failureCategory === 'technical' &&
            error.verifiedZeroBill === true &&
            !row.upstream_id &&
            typeof error.providerCode === 'string' &&
            AUTOMATIC_FAILOVER_PROVIDER_CODES.has(error.providerCode);
          if (cooldownEligibleRejection) {
            await this.recordManagedCooldown(row, error.providerCode!);
          }
          const explicitFallback = row.input.routing?.fallback === true;
          const implicitManagedFailover =
            row.input.routing?.fallback === undefined &&
            !row.input.routeId &&
            row.input.billing !== 'byok' &&
            row.effective_policy?.fallback !== false &&
            cooldownEligibleRejection;
          const fellBack =
            explicitFallback || implicitManagedFailover
              ? await this.safeFallback(
                  row,
                  serializeProviderAssetEntries(mergedOnReject, row.attempt_count + 1),
                  {
                    verifiedZeroBill: error.verifiedZeroBill === true,
                    implicit: !explicitFallback,
                  },
                )
              : false;
          if (fellBack) return true;
          const serializedOnFailure = serializeProviderAssetEntries(
            mergedOnReject,
            row.attempt_count,
          );
          const updatedRejectedAssets = await this.pool.query(
            "UPDATE mr_jobs SET provider_asset_ids=$3, updated_at=now() WHERE id=$1 AND workspace_id=$2 AND attempt_count=$4 AND status IN ('submitting', 'submission-unknown')",
            [
              row.id,
              row.workspace_id,
              serializedOnFailure ? JSON.stringify(serializedOnFailure) : null,
              row.attempt_count,
            ],
          );
          if (!updatedRejectedAssets.rowCount && remainingForAttempt) {
            await this.appendLateProviderAssetIds(
              row.workspace_id,
              row.id,
              row.attempt_count,
              remainingForAttempt,
            );
          }
        }
        const billing = row.input.billing === 'byok' ? 'byok' : 'managed';
        const alternativeRoute =
          error instanceof SubmissionRejected &&
          error.failureCategory === 'technical' &&
          error.verifiedZeroBill === true &&
          !row.upstream_id &&
          typeof error.providerCode === 'string' &&
          ALTERNATIVE_ROUTE_HINT_PROVIDER_CODES.has(error.providerCode)
            ? await this.findAlternativeRouteHint(row)
            : undefined;
        const rejectedStructuredError =
          error instanceof SubmissionRejected
            ? error.failureCategory
              ? providerFailureError(
                  error.failureCategory,
                  error.providerCode,
                  error.field,
                  alternativeRoute,
                  { billing },
                )
              : jobError('submission_rejected', {
                  field: error.field,
                  providerCode: error.providerCode,
                  alternativeRoute,
                  billing,
                })
            : null;
        const isZeroHoldByokUnknown =
          !adapterSubmitReturned &&
          error instanceof SubmissionUnknown &&
          isZeroHoldByokUnconfirmedSubmission(row);
        const byokUnknownError = isZeroHoldByokUnknown ? jobError('byok_submission_unknown') : null;
        await this.applyProviderResult(
          row.workspace_id,
          row.id,
          error instanceof SubmissionRejected
            ? {
                status: 'failed',
                failureCategory: error.failureCategory ?? 'unknown',
                structuredError: rejectedStructuredError,
                error: rejectedStructuredError!.message,
                billedCostMicros: 0,
              }
            : isZeroHoldByokUnknown
              ? {
                  status: 'failed',
                  failureCategory: 'unknown',
                  structuredError: byokUnknownError,
                  error: byokUnknownError!.message,
                  billedCostMicros: null,
                  supplierCostMicros: null,
                }
              : {
                  status: 'unknown',
                  error:
                    'Provider submission acceptance is unknown. No automatic retry was sent; credit remains reserved.',
                },
          undefined,
          {
            ...this.resultAttempt(row),
            unverifiedSubmissionRejection:
              error instanceof SubmissionRejected && error.verifiedZeroBill !== true,
            verifiedZeroBillFailure:
              error instanceof SubmissionRejected && error.verifiedZeroBill === true,
            requireNoUpstreamIdForZeroBill: true,
            ...(isZeroHoldByokUnknown ? { byokUnconfirmedTimeout: true } : {}),
          },
        );
        if (isZeroHoldByokUnknown) {
          await this.cleanupReconciledProviderAssets(row.workspace_id, row.id);
        }
      } finally {
        this.activeSubmissionJobIds.delete(row.id);
      }
    } else {
      let providerReadSucceeded = false;
      let attemptStartedAtMs: number | null = null;
      try {
        if (!row.upstream_id) throw new Error('Missing upstream task ID.');
        const costEvidenceScope = row.fee_admission
          ? await this.generationCostScope(row, this.pool)
          : null;
        const attemptStartedAt = await this.attemptStartedAt(row);
        attemptStartedAtMs = Date.parse(attemptStartedAt);
        const draftHasVideoInput = row.input.input.draftJobId
          ? this.draftHasVideoInputFromRow(
              await this.privateJobRow(row.workspace_id, row.input.input.draftJobId),
            )
          : undefined;
        this.assertProviderExecutionEnabled();
        const pollContext = {
          ...context,
          upstreamId: row.upstream_id,
          attemptStartedAt,
          pollPurpose: 'worker' as const,
          ...(draftHasVideoInput !== undefined ? { draftHasVideoInput } : {}),
          ...(costEvidenceScope ? { costEvidenceScope } : {}),
        };
        let cancelOutcome: ProviderCancelResult | null = null;
        if (row.status === 'running' && row.cancellation_state === 'requested' && adapter.cancel) {
          const attemptCancel = (
            await this.pool.query<{
              cancel_attempt_count: number;
              cancel_response_status: string | null;
            }>(
              'SELECT cancel_attempt_count, cancel_response_status FROM mr_attempts WHERE job_id=$1 AND number=$2',
              [row.id, row.attempt_count],
            )
          ).rows[0];
          const shouldDispatchCancel =
            (!attemptCancel?.cancel_response_status ||
              attemptCancel.cancel_response_status === 'error') &&
            (attemptCancel?.cancel_attempt_count ?? 0) < 3;
          if (shouldDispatchCancel) {
            try {
              this.assertProviderExecutionEnabled();
              cancelOutcome = await adapter.cancel(pollContext);
              await this.pool.query(
                `UPDATE mr_attempts
                    SET cancel_requested_at=COALESCE(cancel_requested_at, now()),
                        cancel_attempt_count=cancel_attempt_count + 1,
                        cancel_response_status=$3
                  WHERE job_id=$1 AND number=$2`,
                [row.id, row.attempt_count, cancelOutcome.status],
              );
              if (cancelOutcome.status === 'unsupported') {
                await this.pool.query(
                  "UPDATE mr_jobs SET cancellation_state='unsupported', updated_at=now() WHERE id=$1 AND status='running' AND cancellation_state='requested'",
                  [row.id],
                );
              }
            } catch {
              await this.pool.query(
                `UPDATE mr_attempts
                    SET cancel_requested_at=COALESCE(cancel_requested_at, now()),
                        cancel_attempt_count=cancel_attempt_count + 1,
                        cancel_response_status='error'
                  WHERE job_id=$1 AND number=$2`,
                [row.id, row.attempt_count],
              );
            }
          }
        }
        const result: ProviderResult =
          terminal.has(row.status) && row.billing_poll_pending && adapter.pollBilling
            ? {
                status: row.status as 'succeeded' | 'failed' | 'cancelled',
                ...(await adapter.pollBilling({
                  ...pollContext,
                  terminalStatus: row.status as 'succeeded' | 'failed' | 'cancelled',
                })),
              }
            : await adapter.poll(pollContext);
        if (
          cancelOutcome?.nonBillableConfirmed &&
          result.status === 'cancelled' &&
          (result.billedCostMicros === undefined || result.billedCostMicros === null)
        ) {
          result.billedCostMicros = 0;
          result.supplierCostMicros = 0;
          result.verifiedZeroBill = true;
        }
        providerReadSucceeded = true;
        if (result.status === 'failed' && result.billedCostMicros === 0) {
          const billing = row.input.billing === 'byok' ? 'byok' : 'managed';
          const normalizedPollError = normalizeJobError(result.structuredError, { billing });
          if (
            normalizedPollError &&
            !normalizedPollError.alternativeRoute &&
            normalizedPollError.providerCode &&
            ALTERNATIVE_ROUTE_HINT_PROVIDER_CODES.has(normalizedPollError.providerCode)
          ) {
            const alternativeRoute = await this.findAlternativeRouteHint(row);
            if (alternativeRoute) {
              const enriched = jobError(normalizedPollError.code, {
                ...normalizedPollError,
                billing,
                alternativeRoute,
              });
              result.structuredError = enriched;
              result.error = enriched.message;
            }
          }
        }
        await this.applyProviderResult(row.workspace_id, row.id, result, undefined, {
          ...this.resultAttempt(row),
          leaseUntil: row.lease_until,
          attemptStartedAtMs,
          verifiedZeroBillFailure:
            (result.status === 'failed' || result.status === 'cancelled') &&
            result.verifiedZeroBill === true,
        });
        if (result.status !== 'unknown' && terminal.has(result.status)) {
          const fresh = await this.privateJobRow(row.workspace_id, row.id);
          if (fresh && fresh.provider_asset_ids?.length) {
            await this.cleanupJobProviderAssets(fresh);
          }
        }
      } catch (error) {
        // A status-read failure does not establish generation failure or refundability.
        // Only fall back to listed price when the provider read itself failed; a DB persistence
        // error after a successful read must reschedule so the next poll stores exact supplier cost.
        const pollStartedAtMs = attemptStartedAtMs ?? row.created_at.getTime();
        const elapsedMs = Math.max(0, Date.now() - pollStartedAtMs);
        if (
          !providerReadSucceeded &&
          row.status === 'running' &&
          error instanceof ProviderPollHttpError &&
          (error.httpStatus === 410 ||
            (error.httpStatus === 404 && elapsedMs >= POLL_NOT_FOUND_GRACE_MS))
        ) {
          try {
            await this.applyProviderResult(
              row.workspace_id,
              row.id,
              {
                status: 'unknown',
                error: `The provider can no longer resolve this task (HTTP ${error.httpStatus}). Keep its ID for reconciliation.`,
              },
              undefined,
              {
                ...this.resultAttempt(row),
                leaseUntil: row.lease_until,
                requireLeaseMatch: true,
                attemptStartedAtMs,
              },
            );
          } catch (applyError) {
            if (applyError instanceof EngineError && applyError.code === 'result_lease_mismatch') {
              return true;
            }
            throw applyError;
          }
          return true;
        }
        if (
          !providerReadSucceeded &&
          row.status === 'succeeded' &&
          row.billing_poll_pending &&
          !row.fee_admission &&
          this.isDeferredBillingFallbackDue(row) &&
          (await this.trySettleExpiredDeferredBilling(row.workspace_id, row.id))
        )
          return true;
        if (
          !providerReadSucceeded &&
          (row.status === 'failed' || row.status === 'cancelled') &&
          row.billing_poll_pending &&
          this.isDeferredBillingFallbackDue(row)
        ) {
          await this.pool.query(
            "UPDATE mr_jobs SET billing_poll_pending=false,lease_until=NULL,updated_at=now() WHERE id=$1 AND workspace_id=$2 AND attempt_count=$3 AND upstream_id IS NOT DISTINCT FROM $4 AND date_trunc('milliseconds',lease_until)=$5::timestamptz AND billing_poll_pending=true",
            [row.id, row.workspace_id, row.attempt_count, row.upstream_id, row.lease_until],
          );
          return true;
        }
        const retryAfterMs =
          error instanceof ProviderPollHttpError ? error.retryAfterMs : undefined;
        const nextDelayMs = this.resolvePollErrorDelayMs(pollStartedAtMs, retryAfterMs);
        if (terminal.has(row.status)) {
          await this.pool.query(
            "UPDATE mr_jobs SET lease_until=NULL,next_poll_at=now()+($2 * interval '1 millisecond') WHERE id=$1 AND workspace_id=$3 AND attempt_count=$4 AND upstream_id IS NOT DISTINCT FROM $5 AND date_trunc('milliseconds',lease_until)=$6::timestamptz AND billing_poll_pending=true",
            [
              row.id,
              nextDelayMs,
              row.workspace_id,
              row.attempt_count,
              row.upstream_id,
              row.lease_until,
            ],
          );
        } else {
          const statusErr = jobError('status_unavailable');
          await this.pool.query(
            "UPDATE mr_jobs SET lease_until=NULL,next_poll_at=now()+($2 * interval '1 millisecond'),error=$8,execution_error=$3,updated_at=now() WHERE id=$1 AND workspace_id=$4 AND attempt_count=$5 AND upstream_id IS NOT DISTINCT FROM $6 AND date_trunc('milliseconds',lease_until)=$7::timestamptz AND status='running'",
            [
              row.id,
              nextDelayMs,
              JSON.stringify(statusErr),
              row.workspace_id,
              row.attempt_count,
              row.upstream_id,
              row.lease_until,
              statusErr.message,
            ],
          );
        }
        this.emitPollUnavailable({
          jobId: row.id,
          routeId: row.route_snapshot.id,
          adapter: row.route_snapshot.adapter ?? null,
          status: row.status,
          httpStatus: error instanceof ProviderPollHttpError ? error.httpStatus : null,
          elapsedMs,
          billingPollPending: Boolean(row.billing_poll_pending),
        });
      }
    }
    return true;
  }

  async routeMetrics(configuration?: GenerateInput): Promise<RouteMetrics[]> {
    const canonicalIds = new Set(this.catalog.routes.map((route) => route.id));
    const aliasEntries = new Map<string, { routeId: string; operation: string | null }>();
    for (const alias of this.catalog.routeAliases ?? []) {
      if (
        canonicalIds.has(alias.routeId) &&
        !canonicalIds.has(alias.id) &&
        !aliasEntries.has(alias.id)
      ) {
        aliasEntries.set(alias.id, {
          routeId: alias.routeId,
          operation: alias.operation ?? null,
        });
      }
    }
    const aliasIds = [...aliasEntries.keys()];
    const aliasTargets = [...aliasEntries.values()].map((entry) => entry.routeId);
    const aliasOperations = [...aliasEntries.values()].map((entry) => entry.operation);
    const { rows } = await this.pool.query(
      `WITH route_aliases(alias_id,canonical_id,alias_operation) AS (
      SELECT * FROM unnest($4::text[],$5::text[],$6::text[])
    ), attempts AS (
      SELECT coalesce(ra.canonical_id,a.route_id) AS route_id,count(*)::int AS samples,
        count(*) FILTER (WHERE a.state='succeeded')::int AS succeeded,
        count(*) FILTER (WHERE a.state IN ('failed','rejected'))::int AS failed,
        count(*) FILTER (WHERE a.state IN ('failed','rejected') AND (a.failure_category IS NULL OR a.failure_category='unknown'))::int AS unclassified_failures,
        count(*) FILTER (WHERE a.state='failed' AND a.failure_category='technical')::int AS technical_failures,
        count(*) FILTER (WHERE a.state IN ('submitting','running','submission-unknown'))::int AS unresolved,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM a.completed_at-a.started_at)*1000) FILTER (WHERE a.state='succeeded') AS p50,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY extract(epoch FROM a.completed_at-a.started_at)*1000) FILTER (WHERE a.state='succeeded') AS p75,
        percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM a.completed_at-a.started_at)*1000) FILTER (WHERE a.state='succeeded') AS p90,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM a.completed_at-a.started_at)*1000) FILTER (WHERE a.state='succeeded') AS p95,
        percentile_cont(0.99) WITHIN GROUP (ORDER BY extract(epoch FROM a.completed_at-a.started_at)*1000) FILTER (WHERE a.state='succeeded') AS p99
      FROM mr_attempts a JOIN mr_jobs j ON j.id=a.job_id
      LEFT JOIN route_aliases ra
        ON ra.alias_id=a.route_id
        AND (ra.alias_operation IS NULL OR j.input->>'operation'=ra.alias_operation)
      WHERE a.started_at>=now()-interval '7 days'
        AND ($1::text IS NULL OR (j.input->>'operation'=$1 AND j.input->'input'->>'resolution' IS NOT DISTINCT FROM $2::text AND j.input->'input'->>'duration' IS NOT DISTINCT FROM $3::text))
      GROUP BY coalesce(ra.canonical_id,a.route_id)
    ), delivery_observations AS (
      SELECT coalesce(ra.canonical_id,j.route_snapshot->>'id') AS route_id,j.status,j.delivery_status,
        j.status='succeeded' AND j.delivery_status='available' AND coalesce(receipt.available,false) AS delivery_available,
        CASE WHEN j.status='succeeded' AND j.delivery_status='available' AND coalesce(receipt.available,false)
          AND j.delivery_updated_at IS NOT NULL AND isfinite(j.delivery_updated_at) AND isfinite(j.created_at)
          AND j.delivery_updated_at>=j.created_at AND j.delivery_updated_at<=clock_timestamp()
          THEN extract(epoch FROM j.delivery_updated_at-j.created_at)*1000 END AS delivery_ms
      FROM mr_jobs j
      LEFT JOIN route_aliases ra
        ON ra.alias_id=j.route_snapshot->>'id'
        AND (ra.alias_operation IS NULL OR j.input->>'operation'=ra.alias_operation)
      LEFT JOIN LATERAL (
        SELECT count(*)>0 AND bool_and(coalesce(r.state='available' AND r.sha256 ~ '^[a-f0-9]{64}$'
          AND r.byte_length>0 AND r.object_key LIKE ('outputs/' || j.id::text || '/%'),false)) AS available
        FROM mr_output_receipts r WHERE r.workspace_id=j.workspace_id AND r.job_id=j.id AND r.attempt=j.attempt_count
          AND r.route_id=j.route_snapshot->>'id' AND r.deployment_id=j.deployment_snapshot->>'id'
          AND r.upstream_id IS NOT DISTINCT FROM j.upstream_id
      ) receipt ON true
      WHERE j.attempt_count>0 AND j.created_at>=now()-interval '7 days'
        AND ($1::text IS NULL OR (j.input->>'operation'=$1 AND j.input->'input'->>'resolution' IS NOT DISTINCT FROM $2::text AND j.input->'input'->>'duration' IS NOT DISTINCT FROM $3::text))
    ), jobs AS (
      SELECT route_id,count(*)::int AS job_samples,
        count(*) FILTER (WHERE delivery_available)::int AS delivery_available,
        count(*) FILTER (WHERE status='succeeded' AND delivery_status IN ('failed','expired'))::int AS delivery_failed,
        count(*) FILTER (WHERE status='succeeded' AND NOT coalesce(delivery_available,false)
          AND coalesce(delivery_status,'unverified') NOT IN ('failed','expired'))::int AS delivery_unresolved,
        count(delivery_ms)::int AS end_to_end_samples,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY delivery_ms) AS job_p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY delivery_ms) AS job_p95
      FROM delivery_observations GROUP BY route_id
    ) SELECT attempts.*,jobs.job_samples,jobs.delivery_available,jobs.delivery_failed,jobs.delivery_unresolved,
      jobs.end_to_end_samples,jobs.job_p50,jobs.job_p95
      FROM attempts LEFT JOIN jobs ON jobs.route_id=attempts.route_id`,
      [
        configuration?.operation ?? null,
        configuration?.input.resolution ?? null,
        configuration?.input.duration === undefined ? null : String(configuration.input.duration),
        aliasIds,
        aliasTargets,
        aliasOperations,
      ],
    );
    return this.catalog.routes.map((route) => {
      const row = rows.find((value) => value.route_id === route.id);
      const resolved = row ? row.succeeded + row.technical_failures : 0;
      return {
        routeId: route.id,
        jobSampleCount: row?.job_samples ?? 0,
        deliveryAvailableJobCount: row?.delivery_available ?? 0,
        deliveryFailedJobCount: row?.delivery_failed ?? 0,
        deliveryUnresolvedJobCount: row?.delivery_unresolved ?? 0,
        endToEndSampleCount: row?.end_to_end_samples ?? 0,
        trafficProvenance: 'mixed-unclassified' as const,
        p50EndToEndMs:
          row?.job_p50 === null || row?.job_p50 === undefined ? null : Number(row.job_p50),
        p95EndToEndMs:
          row?.job_p95 === null || row?.job_p95 === undefined ? null : Number(row.job_p95),
        technicalOutcomeCount: resolved,
        ...(configuration
          ? {
              configuration: {
                operation: configuration.operation,
                resolution: configuration.input.resolution,
                duration: configuration.input.duration,
              },
            }
          : {}),
        sampleCount: row?.samples ?? 0,
        succeeded: row?.succeeded ?? 0,
        failed: row?.failed ?? 0,
        unclassifiedFailures: row?.unclassified_failures ?? 0,
        unresolved: row?.unresolved ?? 0,
        technicalSuccessRate:
          resolved && !row.unclassified_failures ? row.succeeded / resolved : null,
        p50CompletionMs: row?.p50 === null || row?.p50 === undefined ? null : Number(row.p50),
        p75CompletionMs: row?.p75 === null || row?.p75 === undefined ? null : Number(row.p75),
        p90CompletionMs: row?.p90 === null || row?.p90 === undefined ? null : Number(row.p90),
        p95CompletionMs: row?.p95 === null || row?.p95 === undefined ? null : Number(row.p95),
        p99CompletionMs: row?.p99 === null || row?.p99 === undefined ? null : Number(row.p99),
        window: '7 days',
        benchmarkOrigin: process.env.METRICS_ORIGIN_REGION ?? 'undisclosed',
      };
    });
  }
}

export function createEngine(options: EngineOptions): Engine {
  return new Engine(options);
}
