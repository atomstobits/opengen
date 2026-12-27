import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import {
  GENIE_MAX_STEERING_INPUT_TOKENS,
  GENIE_MAX_STEERING_MESSAGE_BYTES,
  GENIE_MAX_USER_ACTION_EVENTS,
  closedRouteNotice,
  getPublishedRate,
  type InputMediaHints,
} from '@media-router/catalog';
import {
  canonicalModelId,
  resolveCatalogRoute,
  worldSessionCreateRequestSchema,
  worldSessionListQuerySchema,
  worldSessionSignalRequestSchema,
  type Catalog,
  type Deployment,
  type GenerateInput,
  type GenerationFeeSettlement,
  type GenerationFeeTerms,
  type GenerationPlan,
  type Route,
  type WorldSessionCreateRequest,
  type WorldSessionEndReason,
  type WorldSessionEndResponse,
  type WorldSessionHeartbeatResponse,
  type WorldSessionListPage,
  type WorldSessionListQuery,
  type WorldSessionProtocol,
  type WorldSessionSignalRequest,
  type WorldSessionSignalResponse,
  type WorldSessionStatus,
  type WorldSessionSteeringBudget,
  type WorldSessionView,
} from '@media-router/contracts';
import {
  getGenerationDefinition,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import { AccountStore, type Principal } from './accounts.js';
import { isPublicHttpsAssetUrl, SubmissionRejected, SubmissionUnknown } from './adapters.js';
import { connectionEnvironment, snapshotCredentialEnvironment } from './attempt-credentials.js';
import {
  generationFeeSettlementView,
  sanitizeCustomerSettlementDetails,
} from './delivery-projection.js';
import {
  configurePoolInTransaction,
  providerPoolId,
  workspacePoolId,
} from './dispatch-capacity.js';
import { EventStore } from './events.js';
import {
  executionScopeAllows,
  executionScopeReason,
  type ExecutionScope,
} from './execution-scope.js';
import { jobError } from './execution-telemetry.js';
import { observedGoogleWorldCostMicros } from './google-usage.js';
import {
  attributionForPrincipal,
  parseGenerationMetadata,
  revalidateGovernanceAuthority,
} from './governance-authority.js';
import { readPublicInput } from './input-download.js';
import { KeyBudgetStore } from './key-budgets.js';
import {
  assertGovernedRoutes,
  constrainGovernedInput,
  materializeRoutingPolicy,
} from './routing-governance.js';
import type { AssetStore } from './storage.js';
import { openVault, sealVault } from './vault.js';
import type {
  WorldSessionAdapter,
  WorldSessionAdapterContext,
  WorldSessionTeardownResult,
} from './world-session-adapters.js';
import { createDefaultWorldSessionAdapters } from './world-session-adapters.js';
import {
  GOOGLE_GENIE_API_REVISION,
  GOOGLE_GENIE_LIVE_WS_URL,
  isGoogleTerminalLiveEvent,
} from './world-session-google.js';
import type { PublicWebSocketConnector } from './public-websocket.js';
import type {
  EngineCommercialHooks,
  EngineFeeAdmission,
  EngineFeeAdmissionSnapshot,
  EngineOptions,
} from './index.js';

export const DEFAULT_WORLD_SESSION_CREATING_TTL_MS = 300_000;
export const DEFAULT_WORLD_SESSION_WORKSPACE_MAX_ACTIVE = 2;
export const DEFAULT_WORLD_SESSION_PROVIDER_MAX_ACTIVE = 8;
const WORLD_SESSION_LEASE_MS = 60_000;
const DEFAULT_BYOK_UNKNOWN_SUBMISSION_TIMEOUT_MS = 15 * 60_000;
const MAX_TOKEN_MINTS_PER_SESSION = 3;
const TEARDOWN_RECONCILE_GRACE_MS = 5 * 60_000;
const HELD_TEARDOWN_RETRY_MS = 15 * 60_000;
const PROVIDER_LIFETIME_MARGIN_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RELAY_TICKET_PATTERN = /^[a-f0-9]{64}$/i;
const GOOGLE_SEED_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const PENDING_GOOGLE_SETUP_TTL_MS = 120_000;
const MAX_PENDING_GOOGLE_SETUPS = 256;

export interface ManagedGoogleRelayClaim {
  sessionId: string;
  workspaceId: string;
  upstreamSessionId: string;
  upstreamWsUrl: string;
  upstreamHeaders: Record<string, string>;
  deadlineAt: Date;
  worldSetupEvent: Record<string, unknown> | null;
  steeringBudget: WorldSessionSteeringBudget;
}

/** What the server-metered relay saw when a managed Genie 4 session stopped. */
export interface ManagedRelayOutcome {
  /** When the relay stopped serving the client. Waiting for the provider after that is not billed. */
  endedAt: Date;
  /** The provider's own terminal event, when it arrived on the relay's connection. */
  terminalEvent?: Record<string, unknown>;
}

export interface CreateWorldSessionArgs {
  workspaceId: string;
  idempotencyKey: string;
  input: WorldSessionCreateRequest;
  principal?: Principal;
}

export interface WorldSessionEngineOptions {
  pool: Pool;
  catalog: Catalog;
  adapters: WorldSessionAdapter[];
  injectedAdapters: boolean;
  adapterCredentialIdentity?: string;
  vaultKey?: string;
  providerEnv: NodeJS.ProcessEnv;
  providerFetch?: typeof fetch;
  connectWebSocket?: PublicWebSocketConnector;
  publicOrigin: string | null;
  providerExecutionEnabled: boolean;
  executionScope: ExecutionScope;
  commercialHooks?: EngineCommercialHooks;
  events: EventStore;
  storage?: AssetStore;
  readPublicInput?: typeof readPublicInput;
  accounts: AccountStore;
  planGeneration: (
    input: GenerateInput,
    options: {
      executableRouteIds: string[];
      scopeInput?: GenerateInput;
      inputMedia?: InputMediaHints;
    },
  ) => { plan: GenerationPlan; snapshot: EngineFeeAdmissionSnapshot | null };
  clock?: () => Date;
  creatingTtlMs?: number;
  byokUnknownSubmissionTimeoutMs?: number;
  deferredBillingFallbackMs?: number;
  workspaceMaxActive?: number;
  providerMaxActive?: number;
  supplyId?: NonNullable<EngineOptions['execution']>['supplyId'];
}

interface WorldSessionRow extends QueryResultRow {
  id: string;
  workspace_id: string;
  idempotency_key: string;
  request_hash: string;
  input: GenerateInput;
  route_snapshot: Route;
  deployment_snapshot: Deployment;
  status: WorldSessionStatus;
  protocol: WorldSessionProtocol;
  upstream_session_id: string | null;
  upstream_request_id: string | null;
  max_duration_seconds: number;
  min_billable_seconds: number;
  creating_expires_at: Date;
  activated_at: Date | null;
  deadline_at: Date | null;
  last_heartbeat_at: Date | null;
  heartbeat_timeout_seconds: number | null;
  closing_requested_at: Date | null;
  ended_at: Date | null;
  closed_at: Date | null;
  settled_at: Date | null;
  end_reason: WorldSessionEndReason | null;
  token_mint_count: number;
  relay_ticket_hash: string | null;
  relay_connected_at: Date | null;
  reserved_micros: string | number;
  settled_micros: string | number | null;
  upstream_cost_micros: string | number | null;
  billing_poll_pending: boolean;
  billing_poll_deadline_at: Date | null;
  reconciliation_required: boolean;
  teardown_attempts: number;
  lease_until: Date | null;
  next_poll_at: Date;
  attribution: WorldSessionView['attribution'];
  metadata: WorldSessionView['metadata'];
  effective_policy: unknown;
  error: string | null;
  structured_error: WorldSessionView['structuredError'];
  fee_admission?: EngineFeeAdmission | null;
  fee_settlement?: GenerationFeeSettlement | null;
  created_at: Date;
  updated_at: Date;
}

interface CredentialRow extends QueryResultRow {
  kind: 'injected' | 'managed' | 'byok';
  identity: string;
  ciphertext: string | null;
}

function makeError(code: string, message: string, statusCode = 400) {
  return Object.assign(new Error(message), { name: 'EngineError', code, statusCode });
}

function assertMicros(value: unknown): number {
  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string' && /^\d+$/.test(value)) {
    num = Number(value);
  } else {
    throw makeError('invalid_money', 'Amounts must be nonnegative integer micro-USD.', 400);
  }
  if (!Number.isSafeInteger(num) || num < 0) {
    throw makeError('invalid_money', 'Amounts must be nonnegative integer micro-USD.', 400);
  }
  return num;
}

function validateUuid(id: string): void {
  if (!UUID_PATTERN.test(id)) {
    throw makeError('not_found', 'World session not found.', 404);
  }
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
}

function sha256Hex(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function feeTermsFromSnapshot(snapshot: EngineFeeAdmissionSnapshot): GenerationFeeTerms {
  return {
    policyId: snapshot.policy.id,
    policyVersion: snapshot.policy.version,
    service: snapshot.service === 'smart' ? 'smart' : 'direct',
    basisPoints: snapshot.appliedBasisPoints,
  };
}

function decodeCursor(cursor: string, workspaceId: string): { createdAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      v?: unknown;
      ws?: unknown;
      at?: unknown;
      id?: unknown;
    };
    if (
      parsed.v !== 1 ||
      parsed.ws !== workspaceId ||
      typeof parsed.at !== 'string' ||
      !Number.isFinite(Date.parse(parsed.at)) ||
      typeof parsed.id !== 'string' ||
      !UUID_PATTERN.test(parsed.id)
    ) {
      throw new Error();
    }
    return { createdAt: parsed.at, id: parsed.id };
  } catch {
    throw makeError('invalid_cursor', 'Invalid world session pagination cursor.', 400);
  }
}

function encodeCursor(workspaceId: string, createdAt: Date | string, id: string): string {
  return Buffer.from(
    JSON.stringify({ v: 1, ws: workspaceId, at: toIso(createdAt), id }),
    'utf8',
  ).toString('base64url');
}

function managedGoogleSteeringBudget(): WorldSessionSteeringBudget {
  return {
    maxSteeringInputTokens: GENIE_MAX_STEERING_INPUT_TOKENS,
    maxSteeringMessageBytes: GENIE_MAX_STEERING_MESSAGE_BYTES,
    maxUserActionEvents: GENIE_MAX_USER_ACTION_EVENTS,
  };
}

function buildRelayWsUrl(publicOrigin: string | null, sessionId: string): string {
  const relayPath = `/v1/world-sessions/${encodeURIComponent(sessionId)}/relay`;
  const base = (publicOrigin ?? 'http://127.0.0.1:4310').replace(/\/$/, '');
  const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsBase}${relayPath}`;
}

export class WorldSessionController {
  private readonly clock: () => Date;
  private readonly creatingTtlMs: number;
  private readonly byokUnknownSubmissionTimeoutMs: number;
  private readonly deferredBillingFallbackMs: number;
  private readonly workspaceMaxActive: number;
  private readonly providerMaxActive: number;
  private hasFeeColumns: boolean | null = null;
  private readonly pendingGoogleSetups = new Map<
    string,
    { referenceImage?: { mimeType: string; data: string }; expiresAtMs: number }
  >();

  constructor(private readonly opts: WorldSessionEngineOptions) {
    this.clock = opts.clock ?? (() => new Date());
    this.creatingTtlMs = opts.creatingTtlMs ?? DEFAULT_WORLD_SESSION_CREATING_TTL_MS;
    this.byokUnknownSubmissionTimeoutMs =
      opts.byokUnknownSubmissionTimeoutMs ?? DEFAULT_BYOK_UNKNOWN_SUBMISSION_TIMEOUT_MS;
    this.deferredBillingFallbackMs = opts.deferredBillingFallbackMs ?? 10 * 60_000;
    this.workspaceMaxActive = opts.workspaceMaxActive ?? DEFAULT_WORLD_SESSION_WORKSPACE_MAX_ACTIVE;
    this.providerMaxActive = opts.providerMaxActive ?? DEFAULT_WORLD_SESSION_PROVIDER_MAX_ACTIVE;
  }

  private now(): Date {
    return this.clock();
  }

  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.opts.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async supportsFeeColumns(client: Pick<PoolClient, 'query'>): Promise<boolean> {
    if (this.hasFeeColumns !== null) return this.hasFeeColumns;
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = 'mr_world_sessions'
          AND column_name IN ('fee_admission', 'fee_settlement', 'fee_cost_evidence')`,
    );
    this.hasFeeColumns = Number(rows[0]?.count ?? 0) === 3;
    return this.hasFeeColumns;
  }

  private credentialContext(workspaceId: string, sessionId: string, deploymentId: string): string {
    return `world-session:${workspaceId}:${sessionId}:${deploymentId}`;
  }

  private async freezeCredentialInTransaction(
    client: PoolClient,
    scope: {
      workspaceId: string;
      sessionId: string;
      deployment: Deployment;
      billing: 'managed' | 'byok';
    },
  ): Promise<string> {
    let row: CredentialRow;
    if (scope.billing === 'byok') {
      const connection = (
        await client.query<{ ciphertext: string }>(
          'SELECT ciphertext FROM mr_connections WHERE workspace_id=$1 AND deployment_id=$2 FOR SHARE',
          [scope.workspaceId, scope.deployment.id],
        )
      ).rows[0];
      if (!connection) {
        throw makeError(
          'byok_connection_missing',
          'Configure a workspace provider connection for this deployment before starting a BYOK world session.',
          422,
        );
      }
      const values = openVault<Record<string, string>>(
        connection.ciphertext,
        this.opts.vaultKey,
        `${scope.workspaceId}:${scope.deployment.id}`,
      );
      row = {
        kind: 'byok',
        identity: `byok:${sha256Hex(connection.ciphertext)}`,
        ciphertext: sealVault(
          connectionEnvironment(scope.deployment, values),
          this.opts.vaultKey,
          this.credentialContext(scope.workspaceId, scope.sessionId, scope.deployment.id),
        ),
      };
    } else if (this.opts.injectedAdapters) {
      row = {
        kind: 'injected',
        identity: `injected:${sha256Hex([this.opts.adapterCredentialIdentity ?? 'fixture', scope.deployment.providerId])}`,
        ciphertext: null,
      };
    } else {
      const env = snapshotCredentialEnvironment(scope.deployment, this.opts.providerEnv);
      row = {
        kind: 'managed',
        identity: `managed:${sha256Hex(env)}`,
        ciphertext: sealVault(
          env,
          this.opts.vaultKey,
          this.credentialContext(scope.workspaceId, scope.sessionId, scope.deployment.id),
        ),
      };
    }

    await client.query(
      `INSERT INTO mr_world_session_credentials(world_session_id, workspace_id, deployment_id, kind, identity, ciphertext)
       VALUES($1, $2, $3, $4, $5, $6)`,
      [
        scope.sessionId,
        scope.workspaceId,
        scope.deployment.id,
        row.kind,
        row.identity,
        row.ciphertext,
      ],
    );
    return row.identity;
  }

  private async readFrozenEnv(
    row: Pick<WorldSessionRow, 'id' | 'workspace_id' | 'deployment_snapshot'>,
  ): Promise<NodeJS.ProcessEnv> {
    const cred = (
      await this.opts.pool.query<CredentialRow>(
        'SELECT kind, identity, ciphertext FROM mr_world_session_credentials WHERE world_session_id=$1 AND workspace_id=$2 AND deployment_id=$3',
        [row.id, row.workspace_id, row.deployment_snapshot.id],
      )
    ).rows[0];
    if (!cred) {
      throw makeError(
        'original_credentials_unavailable',
        'Original world session credentials are unavailable.',
        409,
      );
    }
    if (cred.kind === 'injected') {
      return { ...this.opts.providerEnv };
    }
    if (!cred.ciphertext) {
      throw makeError(
        'original_credentials_unavailable',
        'Original world session credentials are unavailable.',
        409,
      );
    }
    return openVault<NodeJS.ProcessEnv>(
      cred.ciphertext,
      this.opts.vaultKey,
      this.credentialContext(row.workspace_id, row.id, row.deployment_snapshot.id),
    );
  }

  private findAdapter(
    route: Route,
    deployment: Deployment,
    env?: NodeJS.ProcessEnv,
    billing: 'managed' | 'byok' = 'managed',
  ): WorldSessionAdapter | undefined {
    if (this.opts.injectedAdapters) {
      return this.opts.adapters.find((adapter) => adapter.id === route.adapter);
    }
    if (billing === 'byok' && env) {
      const byokAdapters = createDefaultWorldSessionAdapters({
        env,
        fetch: this.opts.providerFetch,
        connectWebSocket: this.opts.connectWebSocket,
      });
      return byokAdapters.find(
        (adapter) => adapter.id === route.adapter && adapter.isConfigured(route, deployment, env),
      );
    }
    return this.opts.adapters.find((adapter) => adapter.id === route.adapter);
  }

  /** Configured executable route IDs for `world-session` operations (used by both `/v1/pricing/estimate` and admission). */
  getConfiguredWorldRouteIds(input?: GenerateInput): string[] {
    if (!this.opts.providerExecutionEnabled) return [];
    if (!this.opts.injectedAdapters && !/^[a-f0-9]{64}$/i.test(this.opts.vaultKey ?? '')) {
      return [];
    }
    return this.opts.catalog.routes
      .filter((route) => {
        if (route.status === 'retired' || !route.adapter) return false;
        if (!route.operations.includes('world-session')) return false;
        if (input && (route.modelId !== input.modelId || input.operation !== 'world-session')) {
          return false;
        }
        if (input && !executionScopeAllows(this.opts.executionScope, route, input)) return false;
        const deployment = this.opts.catalog.deployments.find((d) => d.id === route.deploymentId);
        if (!deployment) return false;
        const adapter = this.opts.adapters.find((a) => a.id === route.adapter);
        if (!adapter || !adapter.isConfigured(route, deployment, this.opts.providerEnv)) {
          return false;
        }
        if (input && adapter.preflight) {
          return adapter.preflight({ route, deployment, input }) === null;
        }
        return true;
      })
      .map((route) => route.id);
  }

  async getExecutableWorldRouteIdsForWorkspace(
    workspaceId: string,
    input: GenerateInput,
  ): Promise<string[]> {
    if (!this.opts.providerExecutionEnabled) return [];
    if (input.billing !== 'byok') {
      return this.getConfiguredWorldRouteIds(input);
    }
    if (!/^[a-f0-9]{64}$/i.test(this.opts.vaultKey ?? '')) return [];
    const routes = this.opts.catalog.routes.filter(
      (route) =>
        route.status !== 'retired' &&
        route.adapter !== null &&
        route.modelId === input.modelId &&
        route.operations.includes('world-session'),
    );
    const matching: string[] = [];
    for (const route of routes) {
      const deployment = this.opts.catalog.deployments.find((d) => d.id === route.deploymentId);
      if (!deployment) continue;
      const connection = await this.opts.accounts.getConnection(workspaceId, deployment.id);
      if (!connection) continue;
      const env = connectionEnvironment(deployment, connection);
      const adapter = this.findAdapter(route, deployment, env, 'byok');
      if (
        adapter &&
        (!adapter.preflight || adapter.preflight({ route, deployment, input }) === null)
      ) {
        matching.push(route.id);
      }
    }
    return matching;
  }

  private playgroundUrl(sessionId: string): string {
    const path = `/playground?worldSession=${encodeURIComponent(sessionId)}`;
    return this.opts.publicOrigin ? `${this.opts.publicOrigin}${path}` : path;
  }

  private projectView(row: WorldSessionRow): WorldSessionView {
    const def = getGenerationDefinition(row.route_snapshot.modelId, 'world-session');
    const billingView = row.fee_settlement
      ? generationFeeSettlementView(row.fee_settlement)
      : row.fee_admission
        ? { ...feeTermsFromSnapshot(row.fee_admission.snapshot), costStatus: 'pending' as const }
        : undefined;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      modelId: row.route_snapshot.modelId,
      operation: 'world-session',
      routeId: row.route_snapshot.id,
      deploymentId: row.deployment_snapshot.id,
      status: row.status,
      protocol: row.protocol,
      maxDurationSeconds: row.max_duration_seconds,
      minBillableSeconds: row.min_billable_seconds,
      heartbeatTimeoutSeconds: row.heartbeat_timeout_seconds,
      creatingExpiresAt: toIso(row.creating_expires_at)!,
      activatedAt: toIso(row.activated_at),
      deadlineAt: toIso(row.deadline_at),
      lastHeartbeatAt: toIso(row.last_heartbeat_at),
      endedAt: toIso(row.ended_at),
      closedAt: toIso(row.closed_at),
      settledAt: toIso(row.settled_at),
      endReason: row.end_reason,
      reservedMicros: assertMicros(row.reserved_micros),
      settledMicros: row.settled_micros === null ? null : assertMicros(row.settled_micros),
      ...(billingView ? { billing: billingView } : {}),
      playgroundUrl: this.playgroundUrl(row.id),
      ...(def?.capabilities.session ? { capabilities: def.capabilities.session } : {}),
      input: row.input.input,
      attribution: row.attribution ?? null,
      metadata: row.metadata ?? {},
      error: row.error,
      structuredError: row.structured_error ?? null,
      createdAt: toIso(row.created_at)!,
      updatedAt: toIso(row.updated_at)!,
    };
  }

  private resolvePoolIds(
    workspaceId: string,
    route: Route,
    deployment: Deployment,
    billing: 'managed' | 'byok',
  ): { workspacePool: string; providerPool: string } {
    const workspacePool = workspacePoolId(`world:${workspaceId}`);
    if (billing === 'byok') {
      return {
        workspacePool,
        providerPool: providerPoolId({
          mode: 'byok',
          workspaceId,
          connectionId: `world:${deployment.id}`,
        }),
      };
    }
    const baseSupply =
      this.opts.supplyId?.({ workspaceId, route, deployment, billing }) ??
      `${deployment.providerId}:${deployment.id}:${route.upstreamModelId}`;
    return {
      workspacePool,
      providerPool: providerPoolId({ mode: 'managed', supplyId: `world:${baseSupply}` }),
    };
  }

  private async releaseSlotInTransaction(
    client: PoolClient,
    sessionId: string,
    evidence: string,
    now: Date,
  ): Promise<void> {
    if (evidence === 'byok_unconfirmed_timeout') {
      // Managed slots must NEVER be released on unconfirmed timeout.
      const res = await client.query<{ provider_pool_id: string }>(
        `UPDATE mr_world_session_slots
            SET state='released', released_at=$2, release_evidence=$3
          WHERE world_session_id=$1
            AND state IN ('occupied', 'unknown')
            AND provider_pool_id LIKE 'byok:%'
        RETURNING provider_pool_id`,
        [sessionId, now, evidence],
      );
      if (!res.rowCount) {
        const existing = await client.query<{ state: string; provider_pool_id: string }>(
          'SELECT state, provider_pool_id FROM mr_world_session_slots WHERE world_session_id=$1',
          [sessionId],
        );
        const slotRow = existing.rows[0];
        if (
          slotRow &&
          slotRow.state !== 'released' &&
          !slotRow.provider_pool_id.startsWith('byok:')
        ) {
          throw makeError(
            'dispatch_identity_conflict',
            'Managed world-session slots cannot be released with byok_unconfirmed_timeout.',
            409,
          );
        }
      }
      return;
    }
    await client.query(
      `UPDATE mr_world_session_slots
          SET state='released', released_at=$2, release_evidence=$3
        WHERE world_session_id=$1 AND state IN ('occupied', 'unknown')`,
      [sessionId, now, evidence],
    );
  }

  private isZeroHoldByokUnconfirmedSession(row: WorldSessionRow): boolean {
    return (
      row.input.billing === 'byok' &&
      Number(row.reserved_micros) === 0 &&
      !row.fee_admission &&
      !row.upstream_session_id &&
      row.settled_micros === null
    );
  }

  async createWorldSession(args: CreateWorldSessionArgs): Promise<WorldSessionView> {
    const { workspaceId, idempotencyKey, principal } = args;
    if (principal && principal.workspaceId !== workspaceId) {
      throw makeError(
        'policy_denied',
        'The authenticated workspace does not match admission.',
        403,
      );
    }
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw makeError(
        'idempotency_required',
        'Provide an Idempotency-Key of 1–200 characters.',
        400,
      );
    }

    const parsedOuter = worldSessionCreateRequestSchema.parse(args.input);
    const metadata = parseGenerationMetadata(parsedOuter.metadata);
    const normalizedRequest = parseGenerationRequest({
      modelId: canonicalModelId(parsedOuter.modelId),
      operation: 'world-session',
      input: parsedOuter.input,
      ...(parsedOuter.billing ? { billing: parsedOuter.billing } : {}),
      ...(parsedOuter.feeAcceptance ? { feeAcceptance: parsedOuter.feeAcceptance } : {}),
      ...(parsedOuter.routing ? { routing: parsedOuter.routing } : {}),
      ...(parsedOuter.routeId ? { routeId: parsedOuter.routeId } : {}),
      ...(parsedOuter.maxCostMicros !== undefined
        ? { maxCostMicros: parsedOuter.maxCostMicros }
        : {}),
      ...(Object.keys(metadata).length ? { metadata } : {}),
    });

    const hash = sha256Hex({
      request: normalizedRequest,
      ...(parsedOuter.heartbeatTimeoutSeconds !== undefined
        ? { heartbeatTimeoutSeconds: parsedOuter.heartbeatTimeoutSeconds }
        : {}),
    });

    // Idempotent replay returns original accepted session even if credits/keys changed afterward.
    const existing = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE workspace_id=$1 AND idempotency_key=$2',
        [workspaceId, idempotencyKey],
      )
    ).rows[0];
    if (existing) {
      if (existing.request_hash !== hash) {
        throw makeError(
          'idempotency_conflict',
          'This idempotency key already belongs to a different world session request.',
          409,
        );
      }
      return this.projectView(existing);
    }

    if (!this.opts.providerExecutionEnabled) {
      throw makeError(
        'provider_execution_disabled',
        'Provider execution is disabled on this gateway.',
        503,
      );
    }
    const billing: 'managed' | 'byok' = normalizedRequest.billing === 'byok' ? 'byok' : 'managed';
    const feePolicy = this.opts.commercialHooks?.feePolicy;
    if (normalizedRequest.feeAcceptance && !feePolicy) {
      throw makeError('fee_policy_unavailable', 'The accepted fee policy is unavailable.', 503);
    }
    if (
      normalizedRequest.feeAcceptance &&
      (normalizedRequest.feeAcceptance.policyId !== feePolicy?.id ||
        normalizedRequest.feeAcceptance.policyVersion !== feePolicy?.version)
    ) {
      throw makeError(
        'fee_policy_mismatch',
        'Review the current fee policy before submitting.',
        409,
      );
    }
    if (normalizedRequest.feeAcceptance && billing === 'byok') {
      throw makeError(
        'fee_managed_only',
        'The fee fixture supports managed world sessions only.',
        422,
      );
    }
    const validateWorldAssetInput = async (
      asset: { url?: unknown; assetKey?: unknown },
      expectedType: 'image' | 'audio' | 'video' | 'mesh' | 'document',
      label: string,
    ) => {
      if ('url' in asset && typeof asset.url === 'string') {
        if (!isPublicHttpsAssetUrl(asset.url)) {
          throw makeError(
            'invalid_input_url',
            `World session ${label} URL must be a public HTTPS URL.`,
            400,
          );
        }
      } else if ('assetKey' in asset && typeof asset.assetKey === 'string') {
        if (!this.opts.storage) {
          throw makeError(
            'storage_not_configured',
            `Private asset storage must be configured to use owned ${label} assets.`,
            503,
          );
        }
        const uploaded = await this.opts.storage.inspectUpload(workspaceId, asset.assetKey);
        const matches =
          expectedType === 'mesh'
            ? uploaded.mediaType === 'model/gltf-binary'
            : expectedType === 'document'
              ? uploaded.mediaType === 'application/pdf' || uploaded.mediaType.startsWith('text/')
              : uploaded.mediaType.startsWith(`${expectedType}/`);
        if (!matches) {
          throw makeError(
            'invalid_input_media_type',
            `World session ${label} asset must be ${expectedType === 'mesh' ? 'model/gltf-binary' : `a ${expectedType}`} (received ${uploaded.mediaType}).`,
            422,
          );
        }
      }
    };
    if (normalizedRequest.input.firstFrame) {
      await validateWorldAssetInput(
        normalizedRequest.input.firstFrame,
        'image',
        'firstFrame seed image',
      );
    }
    if (Array.isArray(normalizedRequest.input.references)) {
      for (const [index, ref] of normalizedRequest.input.references.entries()) {
        if (ref && typeof ref === 'object' && ref.asset && typeof ref.asset === 'object') {
          await validateWorldAssetInput(
            ref.asset as { url?: unknown; assetKey?: unknown },
            ref.type,
            `references[${index}]`,
          );
        }
      }
    }
    if (
      (!this.opts.injectedAdapters || billing === 'byok') &&
      !/^[a-f0-9]{64}$/i.test(this.opts.vaultKey ?? '')
    ) {
      throw makeError(
        'vault_not_configured',
        'Encrypted provider credentials must be configured before starting a world session.',
        503,
      );
    }
    if (
      await (this.opts.commercialHooks?.hasActiveBillingHold(this.opts.pool, workspaceId) ?? false)
    ) {
      throw makeError('billing_hold', 'Billing needs review before starting a world session.', 409);
    }

    const executableRouteIds = await this.getExecutableWorldRouteIdsForWorkspace(
      workspaceId,
      normalizedRequest,
    );
    // Pre-validate against the initial principal before taking the reservation lock;
    // the authoritative plan is always recomputed under FOR UPDATE after revalidating live governance.
    const initialGoverned = this.applyGovernanceConstraints(normalizedRequest, principal);
    this.resolveSessionAdmissionPlan(
      initialGoverned,
      executableRouteIds,
      billing,
      parsedOuter.heartbeatTimeoutSeconds,
      principal,
    );

    const insertedRow = await this.transaction(async (client) => {
      // 1. Lock workspace financial row FIRST (global lock-ordering invariant).
      const ws = (
        await client.query<{ id: string; available_micros: string; reserved_micros: string }>(
          'SELECT id, available_micros, reserved_micros FROM mr_workspaces WHERE id=$1 FOR UPDATE',
          [workspaceId],
        )
      ).rows[0];
      if (!ws) throw makeError('workspace_not_found', 'Workspace not found.', 404);

      // Recheck idempotency under lock.
      const raced = (
        await client.query<WorldSessionRow>(
          'SELECT * FROM mr_world_sessions WHERE workspace_id=$1 AND idempotency_key=$2',
          [workspaceId, idempotencyKey],
        )
      ).rows[0];
      if (raced) {
        if (raced.request_hash !== hash) {
          throw makeError(
            'idempotency_conflict',
            'This idempotency key already belongs to a different world session request.',
            409,
          );
        }
        return raced;
      }

      if (await (this.opts.commercialHooks?.hasActiveBillingHold(client, workspaceId) ?? false)) {
        throw makeError(
          'billing_hold',
          'Billing needs review before starting a world session.',
          409,
        );
      }

      // Revalidate live key/policy/budget authority under the authoritative reservation lock,
      // then reapply routing + spending caps and validate the selected plan before reserving.
      const currentPrincipal = principal
        ? await revalidateGovernanceAuthority(client, principal, 'generate')
        : undefined;
      const governed = this.applyGovernanceConstraints(normalizedRequest, currentPrincipal);
      const {
        route,
        deployment,
        protocol,
        baseReserve,
        feeSnapshot,
        maxDurationSeconds,
        minBillableSeconds,
        heartbeatTimeoutSeconds,
        providerMaxActive,
      } = this.resolveSessionAdmissionPlan(
        governed,
        executableRouteIds,
        billing,
        parsedOuter.heartbeatTimeoutSeconds,
        currentPrincipal,
      );
      const effectivePolicy = currentPrincipal?.policy
        ? materializeRoutingPolicy(this.opts.catalog, currentPrincipal.policy, route.modelId)
        : null;

      const availableMicros = assertMicros(ws.available_micros);
      if (billing === 'managed' && availableMicros < baseReserve) {
        throw makeError(
          'insufficient_balance',
          `Insufficient available balance: session requires up to $${(baseReserve / 1_000_000).toFixed(2)} held, available $${(availableMicros / 1_000_000).toFixed(2)}.`,
          402,
        );
      }

      // 2. Acquire dedicated world-session concurrency slots (workspace -> provider lock order).
      const { workspacePool, providerPool } = this.resolvePoolIds(
        workspaceId,
        route,
        deployment,
        billing,
      );
      await configurePoolInTransaction(client, {
        id: workspacePool,
        kind: 'workspace',
        maxActive: this.workspaceMaxActive,
        maxQueued: 0,
      });
      await configurePoolInTransaction(client, {
        id: providerPool,
        kind: 'provider',
        maxActive: providerMaxActive,
        maxQueued: 0,
      });
      await client.query('SELECT id FROM mr_execution_pools WHERE id=$1 FOR UPDATE', [
        workspacePool,
      ]);
      await client.query('SELECT id FROM mr_execution_pools WHERE id=$1 FOR UPDATE', [
        providerPool,
      ]);

      const wsActive = Number(
        (
          await client.query<{ active: string }>(
            `SELECT count(*)::int AS active FROM mr_world_session_slots
              WHERE workspace_pool_id=$1 AND state IN ('occupied','unknown')`,
            [workspacePool],
          )
        ).rows[0]?.active ?? 0,
      );
      if (wsActive >= this.workspaceMaxActive) {
        throw makeError(
          'world_session_concurrency_limit',
          `Workspace already has the maximum of ${this.workspaceMaxActive} active world session(s). End an existing session before starting another.`,
          429,
        );
      }

      const provActive = Number(
        (
          await client.query<{ active: string }>(
            `SELECT count(*)::int AS active FROM mr_world_session_slots
              WHERE provider_pool_id=$1 AND state IN ('occupied','unknown')`,
            [providerPool],
          )
        ).rows[0]?.active ?? 0,
      );
      if (provActive >= providerMaxActive) {
        throw makeError(
          'world_session_concurrency_limit',
          `Provider deployment currently has ${provActive}/${providerMaxActive} active world sessions. Retry once an active session ends.`,
          429,
        );
      }

      const now = this.now();
      const creatingExpiresAt = new Date(now.getTime() + this.creatingTtlMs);
      const id = randomUUID();
      const storedInput: GenerateInput = {
        ...governed,
        input: {
          ...governed.input,
          maxDurationSeconds,
        },
      };
      const attribution = currentPrincipal ? attributionForPrincipal(currentPrincipal) : null;
      const feeAdmission: EngineFeeAdmission | null = feeSnapshot
        ? {
            schemaVersion: 1,
            snapshot: feeSnapshot,
            customerCeilingMicros: baseReserve,
          }
        : null;

      const hasFeeCols = await this.supportsFeeColumns(client);
      const inserted = (
        hasFeeCols
          ? await client.query<WorldSessionRow>(
              `INSERT INTO mr_world_sessions (
                id, workspace_id, idempotency_key, request_hash, input, route_snapshot,
                deployment_snapshot, status, protocol, max_duration_seconds, min_billable_seconds,
                creating_expires_at, heartbeat_timeout_seconds, reserved_micros, next_poll_at,
                attribution, metadata, effective_policy, fee_admission, created_at, updated_at
              ) VALUES (
                $1,$2,$3,$4,$5,$6,$7,'creating',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19
              ) RETURNING *`,
              [
                id,
                workspaceId,
                idempotencyKey,
                hash,
                JSON.stringify(storedInput),
                JSON.stringify(route),
                JSON.stringify(deployment),
                protocol,
                maxDurationSeconds,
                minBillableSeconds,
                creatingExpiresAt,
                heartbeatTimeoutSeconds,
                baseReserve,
                creatingExpiresAt,
                attribution ? JSON.stringify(attribution) : null,
                JSON.stringify(metadata),
                effectivePolicy ? JSON.stringify(effectivePolicy) : null,
                feeAdmission ? JSON.stringify(feeAdmission) : null,
                now,
              ],
            )
          : await client.query<WorldSessionRow>(
              `INSERT INTO mr_world_sessions (
                id, workspace_id, idempotency_key, request_hash, input, route_snapshot,
                deployment_snapshot, status, protocol, max_duration_seconds, min_billable_seconds,
                creating_expires_at, heartbeat_timeout_seconds, reserved_micros, next_poll_at,
                attribution, metadata, effective_policy, created_at, updated_at
              ) VALUES (
                $1,$2,$3,$4,$5,$6,$7,'creating',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18
              ) RETURNING *`,
              [
                id,
                workspaceId,
                idempotencyKey,
                hash,
                JSON.stringify(storedInput),
                JSON.stringify(route),
                JSON.stringify(deployment),
                protocol,
                maxDurationSeconds,
                minBillableSeconds,
                creatingExpiresAt,
                heartbeatTimeoutSeconds,
                baseReserve,
                creatingExpiresAt,
                attribution ? JSON.stringify(attribution) : null,
                JSON.stringify(metadata),
                effectivePolicy ? JSON.stringify(effectivePolicy) : null,
                now,
              ],
            )
      ).rows[0]!;

      // 3. Freeze encrypted credentials for this session.
      await this.freezeCredentialInTransaction(client, {
        workspaceId,
        sessionId: id,
        deployment,
        billing,
      });

      // 4. Occupy world session concurrency slot.
      await client.query(
        `INSERT INTO mr_world_session_slots(world_session_id, workspace_id, workspace_pool_id, provider_pool_id, state, acquired_at)
         VALUES($1, $2, $3, $4, 'occupied', $5)`,
        [id, workspaceId, workspacePool, providerPool, now],
      );

      // 5. Enforce API key monthly budget cap (shares mr_key_months with batch jobs!).
      await new KeyBudgetStore(this.clock).reserveWorldSessionInTransaction(client, {
        workspaceId,
        worldSessionId: id,
        keyId: currentPrincipal?.keyKind === 'browser' ? null : (currentPrincipal?.keyId ?? null),
        billing,
        reservedMicros: baseReserve,
      });

      // 6. Atomically move reserved funds from available -> reserved and record ledger entry.
      await client.query(
        'UPDATE mr_workspaces SET available_micros=available_micros-$2, reserved_micros=reserved_micros+$2 WHERE id=$1',
        [workspaceId, baseReserve],
      );
      await client.query(
        `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros, details)
         VALUES($1, $2, $3, 'reserve', $4::bigint, -($4::bigint), $4::bigint, $5)`,
        [
          randomUUID(),
          workspaceId,
          id,
          baseReserve,
          JSON.stringify({ billing, modelId: route.modelId, routeId: route.id }),
        ],
      );

      return inserted;
    });

    return this.projectView(insertedRow);
  }

  private applyGovernanceConstraints(
    request: GenerateInput,
    principal: Principal | undefined,
  ): GenerateInput {
    if (!principal) return request;
    const constrained = constrainGovernedInput(this.opts.catalog, principal.policy, request);
    if (principal.maxCostMicros === undefined) return constrained;
    return {
      ...constrained,
      maxCostMicros: Math.min(request.maxCostMicros ?? Infinity, principal.maxCostMicros),
    };
  }

  private resolveSessionAdmissionPlan(
    governed: GenerateInput,
    executableRouteIds: string[],
    billing: 'managed' | 'byok',
    requestedHeartbeatTimeoutSeconds: number | undefined,
    principal: Principal | undefined,
  ) {
    if (
      !executableRouteIds.length ||
      (governed.routeId && !executableRouteIds.includes(governed.routeId))
    ) {
      throw makeError(
        'no_executable_route',
        closedRouteNotice(governed.modelId, this.opts.catalog, governed.routeId) ??
          'No configured, compatible world session route can execute this request.',
        422,
      );
    }

    const { plan, snapshot: feeSnapshot } = this.opts.planGeneration(governed, {
      executableRouteIds,
      scopeInput: governed,
    });
    if (!plan.selectedRouteId) {
      const candidateReason = plan.candidates[0]?.reason;
      const budgetHit =
        governed.maxCostMicros !== undefined &&
        typeof candidateReason === 'string' &&
        /budget|maxCostMicros|exceeds/i.test(candidateReason);
      throw makeError(
        budgetHit ? 'budget_exceeded' : 'no_executable_route',
        candidateReason || 'No configured, compatible world session route is eligible.',
        budgetHit ? 402 : 422,
      );
    }

    const resolvedRoute = resolveCatalogRoute(this.opts.catalog, plan.selectedRouteId);
    const route = resolvedRoute?.route;
    if (!route || !route.operations.includes('world-session')) {
      throw makeError(
        'no_executable_route',
        'Selected route does not support world sessions.',
        422,
      );
    }
    const deployment = this.opts.catalog.deployments.find((d) => d.id === route.deploymentId);
    if (!deployment) {
      throw makeError('no_executable_route', 'Selected deployment is unavailable.', 422);
    }
    const def = getGenerationDefinition(route.modelId, 'world-session');
    const sessionCaps = def?.capabilities.session;
    if (!sessionCaps) {
      throw makeError('unsupported_operation', 'Selected model has no world session profile.', 422);
    }

    if (principal?.policy) {
      assertGovernedRoutes(this.opts.catalog, principal.policy, route.modelId, [route.id]);
    }

    const maxDurationSeconds = Math.max(
      sessionCaps.minBillableSeconds,
      Math.min(
        sessionCaps.maxDurationSeconds,
        governed.input.maxDurationSeconds ?? sessionCaps.defaultMaxDurationSeconds,
      ),
    );
    const minBillableSeconds = sessionCaps.minBillableSeconds;
    const heartbeatTimeoutSeconds =
      requestedHeartbeatTimeoutSeconds ?? sessionCaps.defaultHeartbeatTimeoutSeconds;

    const adapter =
      this.findAdapter(route, deployment, this.opts.providerEnv, 'managed') ??
      createDefaultWorldSessionAdapters({
        env: this.opts.providerEnv,
        fetch: this.opts.providerFetch,
        connectWebSocket: this.opts.connectWebSocket,
      }).find((a) => a.id === route.adapter);
    if (!adapter) {
      throw makeError(
        'no_executable_route',
        'No world session adapter is registered for this route.',
        422,
      );
    }

    const protocol: WorldSessionProtocol = adapter.defaultProtocol;
    let baseReserve = 0;
    if (billing === 'managed') {
      if (plan.reservationMicros === null || plan.reservationMicros === undefined) {
        throw makeError(
          'managed_pricing_unavailable',
          'Managed reservation quote is unavailable for this world session.',
          422,
        );
      }
      baseReserve = assertMicros(plan.reservationMicros);
      if (baseReserve <= 0) {
        throw makeError(
          'managed_pricing_unavailable',
          'Managed world session reservation must be positive.',
          422,
        );
      }
      if (governed.maxCostMicros !== undefined && baseReserve > governed.maxCostMicros) {
        throw makeError(
          'budget_exceeded',
          `World session reservation ($${(baseReserve / 1_000_000).toFixed(2)}) exceeds maxCostMicros cap ($${(governed.maxCostMicros / 1_000_000).toFixed(2)}).`,
          402,
        );
      }
    }
    const providerMaxActive =
      adapter.providerMaxActive?.(route, deployment, this.opts.providerEnv) ??
      this.providerMaxActive;

    return {
      route,
      deployment,
      adapter,
      protocol,
      baseReserve,
      feeSnapshot,
      maxDurationSeconds,
      minBillableSeconds,
      heartbeatTimeoutSeconds,
      providerMaxActive,
    };
  }

  private async resolveAdapterAndContext(
    row: WorldSessionRow,
  ): Promise<{ adapter: WorldSessionAdapter; context: WorldSessionAdapterContext }> {
    const env = await this.readFrozenEnv(row);
    const billing: 'managed' | 'byok' = row.input.billing === 'byok' ? 'byok' : 'managed';
    const adapter = this.findAdapter(row.route_snapshot, row.deployment_snapshot, env, billing);
    if (!adapter) {
      throw makeError(
        'adapter_unavailable',
        'World session adapter is unavailable for this deployment.',
        503,
      );
    }
    return {
      adapter,
      context: {
        sessionId: row.id,
        workspaceId: row.workspace_id,
        route: row.route_snapshot,
        deployment: row.deployment_snapshot,
        input: row.input,
        env,
        upstreamSessionId: row.upstream_session_id,
        upstreamRequestId: row.upstream_request_id,
        activatedAt: toDate(row.activated_at),
        endedAt: toDate(row.ended_at),
      },
    };
  }

  private async resolveWorldAssetUrl(
    workspaceId: string,
    asset: { url?: unknown; assetKey?: unknown },
    expectedType: 'image' | 'audio',
    label: string,
  ): Promise<string> {
    if (typeof asset.url === 'string' && asset.url.trim()) {
      const trimmed = asset.url.trim();
      if (!isPublicHttpsAssetUrl(trimmed)) {
        throw new SubmissionRejected(`World session ${label} URL must be a public HTTPS URL.`);
      }
      return trimmed;
    }
    if (typeof asset.assetKey === 'string' && asset.assetKey.trim()) {
      if (!this.opts.storage) {
        throw new SubmissionRejected(
          `Private asset storage is unavailable to resolve world session ${label}.`,
        );
      }
      const key = asset.assetKey.trim();
      let info: { mediaType: string };
      try {
        info = await this.opts.storage.inspectUpload(workspaceId, key);
      } catch {
        throw new SubmissionRejected(`World session ${label} asset is no longer available.`);
      }
      if (!info.mediaType.startsWith(`${expectedType}/`)) {
        throw new SubmissionRejected(
          `World session ${label} asset must be ${expectedType}/* (received ${info.mediaType}).`,
        );
      }
      let signed: { url: string };
      try {
        signed = await this.opts.storage.sign(key, info.mediaType, 600);
      } catch {
        throw new SubmissionRejected(`World session ${label} asset URL could not be signed.`);
      }
      if (!isPublicHttpsAssetUrl(signed.url)) {
        throw new SubmissionRejected(
          `Signed URL for world session ${label} must be a public HTTPS URL.`,
        );
      }
      return signed.url;
    }
    throw new SubmissionRejected(`World session ${label} must provide a valid asset reference.`);
  }

  private async buildFalConfigurePayload(
    row: WorldSessionRow,
  ): Promise<Record<string, unknown> | undefined> {
    const args = row.input.input;
    const modelId = canonicalModelId(row.route_snapshot.modelId);
    const prompt = typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt.trim() : '';
    const resolution =
      typeof args.resolution === 'string' && args.resolution.trim()
        ? args.resolution.trim()
        : undefined;
    const aspectRatio =
      typeof args.aspectRatio === 'string' && args.aspectRatio.trim()
        ? args.aspectRatio.trim()
        : undefined;
    const seed =
      typeof args.seed === 'number' && Number.isInteger(args.seed) ? args.seed : undefined;
    const worldPreset =
      typeof args.worldPreset === 'string' && args.worldPreset.trim()
        ? args.worldPreset.trim()
        : undefined;

    const imageUrl = args.firstFrame
      ? await this.resolveWorldAssetUrl(
          row.workspace_id,
          args.firstFrame as { url?: unknown; assetKey?: unknown },
          'image',
          'firstFrame seed image',
        )
      : undefined;

    const refImageUrls: string[] = [];
    const refAudioUrls: string[] = [];
    if (Array.isArray(args.references)) {
      for (const [index, ref] of args.references.entries()) {
        if (!ref || typeof ref !== 'object' || !ref.asset || typeof ref.asset !== 'object') {
          continue;
        }
        if (ref.type === 'image') {
          refImageUrls.push(
            await this.resolveWorldAssetUrl(
              row.workspace_id,
              ref.asset as { url?: unknown; assetKey?: unknown },
              'image',
              `references[${index}]`,
            ),
          );
        } else if (ref.type === 'audio') {
          refAudioUrls.push(
            await this.resolveWorldAssetUrl(
              row.workspace_id,
              ref.asset as { url?: unknown; assetKey?: unknown },
              'audio',
              `references[${index}]`,
            ),
          );
        }
      }
    }

    if (modelId === 'minimax/h3-max-director') {
      return {
        type: 'configure',
        protocol_version: 1,
        prompt_version: 1,
        prompt,
        ...(resolution ? { resolution } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(seed !== undefined ? { seed } : {}),
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    }

    if (modelId === 'minimax/h3-max-reference-director') {
      return {
        type: 'configure',
        protocol_version: 1,
        prompt_version: 1,
        prompt,
        ...(resolution ? { resolution } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(seed !== undefined ? { seed } : {}),
        ...(imageUrl ? { image_url: imageUrl } : {}),
        ...(refImageUrls.length ? { reference_image_urls: refImageUrls } : {}),
        ...(refAudioUrls.length ? { reference_audio_urls: refAudioUrls } : {}),
      };
    }

    if (modelId === 'vast/eden-live-14b-game' || modelId === 'vast/eden-live-5b-game') {
      const payload: Record<string, unknown> = {
        type: 'configure',
        ...(worldPreset ? { game: worldPreset } : {}),
        ...(prompt ? { prompt } : {}),
        ...(imageUrl ? { image_url: imageUrl } : {}),
        ...(seed !== undefined ? { seed } : {}),
      };
      return Object.keys(payload).length > 1 ? payload : undefined;
    }

    if (modelId === 'alibaba/abot-world-0' || modelId === 'robbyant/lingbot-world-2') {
      const payload: Record<string, unknown> = {
        type: 'configure',
        ...(prompt ? { prompt } : {}),
        ...(imageUrl ? { image_url: imageUrl } : {}),
        ...(worldPreset ? { preset: worldPreset } : {}),
      };
      return Object.keys(payload).length > 1 ? payload : undefined;
    }

    const fallback: Record<string, unknown> = {
      type: 'configure',
      ...(prompt ? { prompt } : {}),
      ...(imageUrl ? { image_url: imageUrl } : {}),
      ...(resolution ? { resolution } : {}),
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...(worldPreset ? { preset: worldPreset } : {}),
      ...(refImageUrls.length ? { reference_image_urls: refImageUrls } : {}),
      ...(refAudioUrls.length ? { reference_audio_urls: refAudioUrls } : {}),
    };
    return Object.keys(fallback).length > 1 ? fallback : undefined;
  }

  private async resolveGoogleWorldSetup(row: WorldSessionRow): Promise<{
    referenceImage?: { mimeType: string; data: string };
  }> {
    const firstFrame = row.input.input.firstFrame;
    if (!firstFrame) return {};
    if ('assetKey' in firstFrame && typeof firstFrame.assetKey === 'string') {
      const key = firstFrame.assetKey.trim();
      if (!key) {
        throw new SubmissionRejected(
          'World session firstFrame seed image assetKey must be non-empty.',
        );
      }
      if (!this.opts.storage || typeof this.opts.storage.readInput !== 'function') {
        throw new SubmissionRejected(
          'Private asset storage is unavailable to resolve Google world session firstFrame seed image.',
        );
      }
      let facts: Awaited<ReturnType<AssetStore['readInput']>>;
      try {
        facts = await this.opts.storage.readInput(row.workspace_id, key);
      } catch {
        throw new SubmissionRejected(
          'World session firstFrame seed image could not be read from private storage.',
        );
      }
      if (!facts.mediaType.startsWith('image/')) {
        throw new SubmissionRejected(
          `World session firstFrame seed image must be image/* (received ${facts.mediaType}).`,
        );
      }
      if (facts.bytes.byteLength < 1 || facts.bytes.byteLength > GOOGLE_SEED_IMAGE_MAX_BYTES) {
        throw new SubmissionRejected(
          'World session firstFrame seed image must be non-empty and at most 4 MiB for real-time setup.',
        );
      }
      return {
        referenceImage: {
          mimeType: facts.mediaType,
          data: facts.bytes.toString('base64'),
        },
      };
    }
    if ('url' in firstFrame && typeof firstFrame.url === 'string') {
      const trimmed = firstFrame.url.trim();
      if (!isPublicHttpsAssetUrl(trimmed)) {
        throw new SubmissionRejected(
          'World session firstFrame seed image URL must be a public HTTPS URL.',
        );
      }
      const download = this.opts.readPublicInput ?? readPublicInput;
      let imported: Awaited<ReturnType<typeof readPublicInput>>;
      try {
        imported = await download(trimmed, {
          maxBytes: GOOGLE_SEED_IMAGE_MAX_BYTES,
          maxRedirects: 3,
        });
      } catch {
        throw new SubmissionRejected(
          'World session firstFrame seed image URL could not be downloaded for real-time setup.',
        );
      }
      if (!imported.mediaType.startsWith('image/')) {
        throw new SubmissionRejected(
          `World session firstFrame seed image URL must resolve to image/* (received ${imported.mediaType}).`,
        );
      }
      if (
        imported.bytes.byteLength < 1 ||
        imported.bytes.byteLength > GOOGLE_SEED_IMAGE_MAX_BYTES
      ) {
        throw new SubmissionRejected(
          'World session firstFrame seed image must be non-empty and at most 4 MiB for real-time setup.',
        );
      }
      return {
        referenceImage: {
          mimeType: imported.mediaType,
          data: imported.bytes.toString('base64'),
        },
      };
    }
    throw new SubmissionRejected(
      'World session firstFrame seed image must provide a valid asset reference.',
    );
  }

  private rememberPendingGoogleSetup(
    sessionId: string,
    setup: { referenceImage?: { mimeType: string; data: string } },
  ): void {
    const nowMs = Date.now();
    for (const [key, entry] of this.pendingGoogleSetups) {
      if (entry.expiresAtMs <= nowMs) this.pendingGoogleSetups.delete(key);
    }
    while (this.pendingGoogleSetups.size >= MAX_PENDING_GOOGLE_SETUPS) {
      const oldest = this.pendingGoogleSetups.keys().next().value;
      if (!oldest) break;
      this.pendingGoogleSetups.delete(oldest);
    }
    this.pendingGoogleSetups.set(sessionId, {
      ...setup,
      expiresAtMs: nowMs + PENDING_GOOGLE_SETUP_TTL_MS,
    });
  }

  private consumePendingGoogleSetup(
    sessionId: string,
  ): { referenceImage?: { mimeType: string; data: string } } | null {
    const entry = this.pendingGoogleSetups.get(sessionId);
    if (!entry) return null;
    this.pendingGoogleSetups.delete(sessionId);
    if (entry.expiresAtMs <= Date.now()) return null;
    return entry.referenceImage ? { referenceImage: entry.referenceImage } : {};
  }

  async signalWorldSession(
    workspaceId: string,
    id: string,
    rawSignal: WorldSessionSignalRequest,
  ): Promise<WorldSessionSignalResponse> {
    validateUuid(id);
    const signal = worldSessionSignalRequestSchema.parse(rawSignal);
    const row = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2',
        [id, workspaceId],
      )
    ).rows[0];
    if (!row) throw makeError('not_found', 'World session not found.', 404);

    const now = this.now();
    const { adapter, context } = await this.resolveAdapterAndContext(row);

    // 1. fal WMA: fetch ICE / TURN servers before creating local SDP offer.
    if (signal.action === 'ice') {
      if (row.protocol !== 'fal-wma-webrtc-proxy' || !adapter.fetchIce) {
        throw makeError(
          'invalid_signal_action',
          'ICE discovery is only supported for fal WMA sessions.',
          400,
        );
      }
      if (row.status !== 'creating' && row.status !== 'active') {
        throw makeError(
          'world_session_not_active',
          `Session is ${row.status} and cannot negotiate ICE.`,
          409,
        );
      }
      if (row.status === 'creating' && now >= toDate(row.creating_expires_at)!) {
        throw makeError('world_session_expired', 'World session handshake window expired.', 409);
      }
      const ice = await adapter.fetchIce(context);
      return {
        protocol: 'fal-wma-webrtc-proxy',
        action: 'ice',
        iceServers: ice.iceServers,
        ...(ice.status ? { status: ice.status } : {}),
      };
    }

    // 2. fal WMA: submit non-trickle SDP offer -> receive SDP answer & transition creating -> active.
    if (signal.action === 'offer') {
      if (row.protocol !== 'fal-wma-webrtc-proxy' || !adapter.startWithOffer) {
        throw makeError(
          'invalid_signal_action',
          'SDP offer exchange is only supported for fal WMA sessions.',
          400,
        );
      }
      const leaseUntil = new Date(now.getTime() + WORLD_SESSION_LEASE_MS);
      // Durable pre-call fence: mark reconciliation_required=true BEFORE calling upstream HTTP
      // so neither a slow start, mid-wire crash, concurrent end(), nor reaper Step 1 can double-start or auto-refund.
      const claimed = (
        await this.opts.pool.query<WorldSessionRow>(
          `UPDATE mr_world_sessions
              SET lease_until=$3,
                  reconciliation_required=true,
                  updated_at=$4
            WHERE id=$1 AND workspace_id=$2 AND status='creating'
              AND reconciliation_required = false
              AND settled_micros IS NULL
              AND creating_expires_at > $4
              AND (lease_until IS NULL OR lease_until < $4)
          RETURNING *`,
          [id, workspaceId, leaseUntil, now],
        )
      ).rows[0];
      if (!claimed) {
        throw makeError(
          'world_session_not_creatable',
          'World session is no longer awaiting an SDP offer.',
          409,
        );
      }

      try {
        // Resolve accepted prompt, seed image, references & parameters BEFORE opening upstream compute
        // so missing/expired owned assets fail closed with $0 settled instead of starting an unconfigured run.
        const configurePayload = await this.buildFalConfigurePayload(claimed);
        const result = await adapter.startWithOffer(context, signal.sdp);
        const activatedAt = this.now();
        const deadlineAt = new Date(activatedAt.getTime() + claimed.max_duration_seconds * 1000);
        const upstreamRequestId = result.upstreamRequestId ?? result.upstreamSessionId;
        const activated = await this.opts.pool.query<{ id: string }>(
          `UPDATE mr_world_sessions
              SET status='active',
                  reconciliation_required=false,
                  upstream_session_id=$3,
                  upstream_request_id=$4,
                  activated_at=$5,
                  deadline_at=$6,
                  last_heartbeat_at=$5,
                  lease_until=NULL,
                  next_poll_at=$6,
                  updated_at=$5
            WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL
          RETURNING id`,
          [id, workspaceId, result.upstreamSessionId, upstreamRequestId, activatedAt, deadlineAt],
        );
        if (!activated.rowCount) {
          await adapter
            .teardown({
              ...context,
              upstreamSessionId: result.upstreamSessionId,
              upstreamRequestId,
            })
            .catch(() => {});
          throw makeError(
            'world_session_state_changed',
            'World session state changed while negotiating upstream SDP offer.',
            409,
          );
        }
        return {
          protocol: 'fal-wma-webrtc-proxy',
          action: 'offer',
          answerSdp: result.answerSdp,
          ...(result.iceServers?.length ? { iceServers: result.iceServers } : {}),
          activatedAt: activatedAt.toISOString(),
          deadlineAt: deadlineAt.toISOString(),
          heartbeatIntervalSeconds: adapter.heartbeatIntervalSeconds,
          ...(configurePayload ? { configurePayload } : {}),
        };
      } catch (error) {
        if (error instanceof SubmissionRejected) {
          await this.settleZeroFailure(workspaceId, id, 'admission_failed', error.message, {
            allowReconciliationClear: true,
          });
          throw makeError('world_session_rejected', error.message, 422);
        }
        if ((error as { code?: string })?.code === 'world_session_state_changed') {
          throw error;
        }
        await this.opts.pool.query(
          `UPDATE mr_world_sessions
              SET reconciliation_required=true,
                  lease_until=NULL,
                  error='Upstream session acceptance could not be confirmed.',
                  updated_at=$3
            WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL`,
          [id, workspaceId, this.now()],
        );
        throw makeError(
          'world_session_start_unknown',
          error instanceof SubmissionUnknown
            ? error.message
            : 'Upstream session acceptance could not be confirmed.',
          502,
        );
      }
    }

    // 3. Google Genie 4: activate (create interaction -> persist ID -> managed server relay ticket OR BYOK direct auth token).
    if (signal.action === 'activate') {
      if (
        !row.protocol.startsWith('google-interactions-') ||
        !adapter.createUpstreamSession ||
        !adapter.mintAuthToken
      ) {
        throw makeError(
          'invalid_signal_action',
          'Activation with ephemeral auth tokens is only supported for Google Genie sessions.',
          400,
        );
      }
      const billing: 'managed' | 'byok' = row.input.billing === 'byok' ? 'byok' : 'managed';
      if (billing === 'managed' && signal.transport === 'webrtc') {
        throw makeError(
          'managed_transport_unsupported',
          'Managed Google Genie 4 sessions require the server-metered WebSocket relay so cumulative steering input tokens stay strictly within the reserved credit hold. Omit transport or pass transport: "websocket", or use billing: "byok" for direct WebRTC.',
          422,
        );
      }
      const nextProtocol: WorldSessionProtocol =
        billing === 'managed' || signal.transport === 'websocket'
          ? 'google-interactions-ws'
          : 'google-interactions-webrtc';
      const leaseUntil = new Date(now.getTime() + WORLD_SESSION_LEASE_MS);
      // Durable pre-call fence: mark reconciliation_required=true BEFORE upstream interaction creation.
      const claimed = (
        await this.opts.pool.query<WorldSessionRow>(
          `UPDATE mr_world_sessions
              SET lease_until=$3,
                  protocol=$4,
                  reconciliation_required=true,
                  updated_at=$5
            WHERE id=$1 AND workspace_id=$2 AND status='creating'
              AND reconciliation_required = false
              AND settled_micros IS NULL
              AND creating_expires_at > $5
              AND (lease_until IS NULL OR lease_until < $5)
          RETURNING *`,
          [id, workspaceId, leaseUntil, nextProtocol, now],
        )
      ).rows[0];
      if (!claimed) {
        throw makeError(
          'world_session_not_creatable',
          'World session is no longer awaiting activation.',
          409,
        );
      }

      // Resolve accepted Google seed conditioning BEFORE creating upstream compute so missing or
      // unreadable owned or URL-backed seed images fail closed with 422 and $0 settled instead of
      // starting paid prompt-only runs.
      let googleSetup: {
        referenceImage?: { mimeType: string; data: string };
      };
      try {
        googleSetup = await this.resolveGoogleWorldSetup(claimed);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'World session firstFrame seed image could not be resolved.';
        await this.settleZeroFailure(workspaceId, id, 'admission_failed', message, {
          allowReconciliationClear: true,
        });
        throw makeError('world_session_rejected', message, 422);
      }

      let upstreamSessionId = claimed.upstream_session_id;
      if (!upstreamSessionId) {
        try {
          const created = await adapter.createUpstreamSession(context);
          upstreamSessionId = created.upstreamSessionId;
          const upstreamRequestId = created.upstreamRequestId ?? upstreamSessionId;
          // Persist upstream interaction ID immediately BEFORE activation so any crash is recoverable.
          const persisted = await this.opts.pool.query<{ id: string }>(
            `UPDATE mr_world_sessions
                SET upstream_session_id=$3, upstream_request_id=$4, updated_at=$5
              WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL
            RETURNING id`,
            [id, workspaceId, upstreamSessionId, upstreamRequestId, this.now()],
          );
          if (!persisted.rowCount) {
            await adapter
              .teardown({ ...context, upstreamSessionId, upstreamRequestId })
              .catch(() => {});
            throw makeError(
              'world_session_state_changed',
              'World session state changed while creating upstream interaction.',
              409,
            );
          }
        } catch (error) {
          if (error instanceof SubmissionRejected) {
            await this.settleZeroFailure(workspaceId, id, 'admission_failed', error.message, {
              allowReconciliationClear: true,
            });
            throw makeError('world_session_rejected', error.message, 422);
          }
          if ((error as { code?: string })?.code === 'world_session_state_changed') {
            throw error;
          }
          await this.opts.pool.query(
            `UPDATE mr_world_sessions
                SET reconciliation_required=true,
                    lease_until=NULL,
                    error='Upstream interaction creation could not be confirmed.',
                    updated_at=$3
              WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL`,
            [id, workspaceId, this.now()],
          );
          throw makeError(
            'world_session_start_unknown',
            'Upstream interaction creation could not be confirmed.',
            502,
          );
        }
      }

      const activatedAt = this.now();
      const deadlineAt = new Date(activatedAt.getTime() + claimed.max_duration_seconds * 1000);
      // Match googleGenie4BoundedQuote's +2s video headroom so token expiry never exceeds reserved budget.
      const expireTimeIso = new Date(
        Math.min(deadlineAt.getTime() + 2_000, activatedAt.getTime() + 122_000),
      ).toISOString();

      // Managed Google Genie 4 NEVER exposes raw upstream Google ephemeral tokens to untrusted clients:
      // Google auth_tokens have no upstream input-token cap, so managed sessions connect strictly through
      // OpenGen's single-use server-metered WebSocket relay which enforces the exact quoted steering budget.
      if (billing === 'managed') {
        const relayToken = randomBytes(32).toString('hex');
        const relayTicketHash = createHash('sha256').update(relayToken).digest('hex');
        const activated = await this.opts.pool.query<{ id: string }>(
          `UPDATE mr_world_sessions
              SET status='active',
                  reconciliation_required=false,
                  activated_at=$3,
                  deadline_at=$4,
                  last_heartbeat_at=$3,
                  token_mint_count=1,
                  relay_ticket_hash=$5,
                  lease_until=NULL,
                  next_poll_at=$4,
                  updated_at=$3
            WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL
          RETURNING id`,
          [id, workspaceId, activatedAt, deadlineAt, relayTicketHash],
        );
        if (!activated.rowCount) {
          await adapter
            .teardown({ ...context, upstreamSessionId, upstreamRequestId: upstreamSessionId })
            .catch(() => {});
          throw makeError(
            'world_session_state_changed',
            'World session state changed while issuing managed relay ticket.',
            409,
          );
        }
        this.rememberPendingGoogleSetup(id, googleSetup);
        const relayPath = `/v1/world-sessions/${encodeURIComponent(id)}/relay`;
        return {
          protocol: 'google-interactions-ws',
          action: 'activate',
          relayMode: 'server-metered',
          relayPath,
          relayUrl: buildRelayWsUrl(this.opts.publicOrigin, id),
          relayToken,
          tokenExpiresAt: expireTimeIso,
          activatedAt: activatedAt.toISOString(),
          deadlineAt: deadlineAt.toISOString(),
          heartbeatIntervalSeconds: adapter.heartbeatIntervalSeconds,
          steeringBudget: managedGoogleSteeringBudget(),
        };
      }

      try {
        const minted = await adapter.mintAuthToken(
          { ...context, upstreamSessionId, upstreamRequestId: upstreamSessionId },
          { expireTimeIso },
        );
        const activated = await this.opts.pool.query<{ id: string }>(
          `UPDATE mr_world_sessions
              SET status='active',
                  reconciliation_required=false,
                  activated_at=$3,
                  deadline_at=$4,
                  last_heartbeat_at=$3,
                  token_mint_count=token_mint_count+1,
                  lease_until=NULL,
                  next_poll_at=$4,
                  updated_at=$3
            WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL
          RETURNING id`,
          [id, workspaceId, activatedAt, deadlineAt],
        );
        if (!activated.rowCount) {
          await adapter
            .teardown({ ...context, upstreamSessionId, upstreamRequestId: upstreamSessionId })
            .catch(() => {});
          throw makeError(
            'world_session_state_changed',
            'World session state changed while minting ephemeral session token.',
            409,
          );
        }
        return {
          protocol: nextProtocol as 'google-interactions-webrtc' | 'google-interactions-ws',
          action: 'activate',
          relayMode: 'byok-direct',
          interactionId: upstreamSessionId,
          ephemeralToken: minted.ephemeralToken,
          tokenExpiresAt: minted.tokenExpiresAt,
          activatedAt: activatedAt.toISOString(),
          deadlineAt: deadlineAt.toISOString(),
          heartbeatIntervalSeconds: adapter.heartbeatIntervalSeconds,
          ...(claimed.input.input.prompt || googleSetup.referenceImage
            ? {
                worldSetupPayload: {
                  ...(claimed.input.input.prompt
                    ? { worldPrompt: claimed.input.input.prompt }
                    : {}),
                  ...(googleSetup.referenceImage
                    ? { referenceImage: googleSetup.referenceImage }
                    : {}),
                },
              }
            : {}),
        };
      } catch (error) {
        if ((error as { code?: string })?.code === 'world_session_state_changed') {
          throw error;
        }
        // Interaction was created upstream; move to closing so the reaper immediately calls /cancel.
        await this.opts.pool.query(
          `UPDATE mr_world_sessions
              SET status='closing',
                  reconciliation_required=false,
                  end_reason='provider_failed',
                  closing_requested_at=$3,
                  ended_at=$3,
                  lease_until=NULL,
                  next_poll_at=$3,
                  error='Failed to mint ephemeral session token; cancelling upstream interaction.',
                  updated_at=$3
            WHERE id=$1 AND workspace_id=$2 AND status='creating' AND settled_micros IS NULL`,
          [id, workspaceId, this.now()],
        );
        throw makeError(
          'world_session_token_failed',
          'Failed to mint ephemeral session auth token.',
          502,
        );
      }
    }

    // 4. Google Genie 4: bounded reconnect token refresh (BYOK only; managed uses single-use server relay).
    if (signal.action === 'refresh-token') {
      if (!row.protocol.startsWith('google-interactions-') || !adapter.mintAuthToken) {
        throw makeError(
          'invalid_signal_action',
          'Token refresh is only supported for Google Genie sessions.',
          400,
        );
      }
      if ((row.input.billing ?? 'managed') !== 'byok') {
        throw makeError(
          'managed_relay_single_session',
          'Managed Google Genie 4 sessions use a single server-metered relay connection and cannot mint direct upstream Google tokens.',
          409,
        );
      }
      if (
        row.status !== 'active' ||
        !row.upstream_session_id ||
        !row.deadline_at ||
        !row.activated_at
      ) {
        throw makeError('world_session_not_active', 'World session is not active.', 409);
      }
      const deadlineAt = toDate(row.deadline_at)!;
      if (deadlineAt.getTime() - now.getTime() <= 5_000) {
        throw makeError(
          'world_session_expiring',
          'World session is too close to its hard deadline to mint another token.',
          409,
        );
      }
      const bumped = (
        await this.opts.pool.query<WorldSessionRow>(
          `UPDATE mr_world_sessions
              SET token_mint_count=token_mint_count+1, updated_at=$3
            WHERE id=$1 AND workspace_id=$2 AND status='active' AND token_mint_count < $4
          RETURNING *`,
          [id, workspaceId, now, MAX_TOKEN_MINTS_PER_SESSION],
        )
      ).rows[0];
      if (!bumped) {
        throw makeError(
          'token_refresh_limit_exceeded',
          'Maximum ephemeral token refreshes reached for this session.',
          429,
        );
      }
      const expireTimeIso = new Date(
        Math.min(deadlineAt.getTime() + 2_000, now.getTime() + 122_000),
      ).toISOString();
      const minted = await adapter.mintAuthToken(context, { expireTimeIso });
      return {
        protocol: row.protocol as 'google-interactions-webrtc' | 'google-interactions-ws',
        action: 'refresh-token',
        relayMode: 'byok-direct',
        interactionId: row.upstream_session_id,
        ephemeralToken: minted.ephemeralToken,
        tokenExpiresAt: minted.tokenExpiresAt,
        activatedAt: toIso(row.activated_at)!,
        deadlineAt: deadlineAt.toISOString(),
        heartbeatIntervalSeconds: adapter.heartbeatIntervalSeconds,
      };
    }

    throw makeError('invalid_signal_action', 'Unsupported world session signal action.', 400);
  }

  /**
   * Atomically consumes a single-use managed Google Genie 4 relay ticket on WebSocket upgrade,
   * mints a server-internal Google auth_token (never revealed to the client), and prepares the
   * initial `world_setup` event plus server-enforced steering budget.
   */
  async claimManagedGoogleRelay(
    sessionId: string,
    relayToken: string,
  ): Promise<ManagedGoogleRelayClaim | null> {
    if (!UUID_PATTERN.test(sessionId) || !RELAY_TICKET_PATTERN.test(relayToken)) {
      return null;
    }
    const now = this.now();
    const ticketHash = createHash('sha256').update(relayToken).digest('hex');
    const claimed = (
      await this.opts.pool.query<WorldSessionRow>(
        `UPDATE mr_world_sessions
            SET relay_ticket_hash=NULL,
                relay_connected_at=$3,
                updated_at=$3
          WHERE id=$1
            AND relay_ticket_hash=$2
            AND relay_connected_at IS NULL
            AND status='active'
            AND protocol='google-interactions-ws'
            AND upstream_session_id IS NOT NULL
            AND deadline_at > $3
        RETURNING *`,
        [sessionId, ticketHash, now],
      )
    ).rows[0];
    if (!claimed) return null;

    const deadlineAt = toDate(claimed.deadline_at)!;
    try {
      const { adapter, context } = await this.resolveAdapterAndContext(claimed);
      if (!adapter.mintAuthToken) {
        throw makeError('adapter_unavailable', 'Google Genie relay adapter unavailable.', 503);
      }
      const cachedSetup = this.consumePendingGoogleSetup(sessionId);
      const googleSetup = cachedSetup ?? (await this.resolveGoogleWorldSetup(claimed));
      const expireTimeIso = new Date(
        Math.min(deadlineAt.getTime() + 2_000, now.getTime() + 122_000),
      ).toISOString();
      const minted = await adapter.mintAuthToken(context, { expireTimeIso });
      const worldSetupEvent: Record<string, unknown> = { event_type: 'world_setup' };
      const prompt = claimed.input.input.prompt?.trim();
      if (prompt) {
        worldSetupEvent.world_prompt = { text: prompt };
      }
      if (googleSetup.referenceImage) {
        worldSetupEvent.reference_image = {
          mime_type: googleSetup.referenceImage.mimeType,
          data: googleSetup.referenceImage.data,
        };
      }
      const upstreamSessionId = claimed.upstream_session_id?.trim();
      if (!upstreamSessionId) {
        throw makeError(
          'world_session_missing_upstream',
          'Google Genie 4 interaction ID is missing for managed relay.',
          409,
        );
      }
      // Match @google/genai@3.12.0 server WebSocket transport:
      // connect to wss://generativelanguage.googleapis.com/v1beta/interactions/live with no
      // credentials in the query string, authenticating via x-goog-api-key + api-revision headers.
      return {
        sessionId: claimed.id,
        workspaceId: claimed.workspace_id,
        upstreamSessionId,
        upstreamWsUrl: GOOGLE_GENIE_LIVE_WS_URL,
        upstreamHeaders: {
          'x-goog-api-key': minted.ephemeralToken,
          'api-revision': GOOGLE_GENIE_API_REVISION,
        },
        deadlineAt,
        worldSetupEvent: Object.keys(worldSetupEvent).length > 1 ? worldSetupEvent : null,
        steeringBudget: managedGoogleSteeringBudget(),
      };
    } catch (error) {
      // The relay never reached Google, so its service ended when it began.
      await this.endWorldSession(claimed.workspace_id, claimed.id, { endedAt: now }).catch(
        () => {},
      );
      throw error;
    }
  }

  async heartbeatWorldSession(
    workspaceId: string,
    id: string,
  ): Promise<WorldSessionHeartbeatResponse> {
    validateUuid(id);
    const row = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2',
        [id, workspaceId],
      )
    ).rows[0];
    if (!row) throw makeError('not_found', 'World session not found.', 404);

    const now = this.now();
    const { adapter, context } = await this.resolveAdapterAndContext(row);
    const interval = adapter.heartbeatIntervalSeconds;

    if (row.status !== 'active' || !row.deadline_at) {
      return {
        id: row.id,
        status: row.status,
        serverNow: now.toISOString(),
        deadlineAt: toIso(row.deadline_at),
        remainingSeconds: 0,
        heartbeatIntervalSeconds: interval,
        alive: false,
      };
    }

    const deadlineAt = toDate(row.deadline_at)!;
    // Hard deadline kill switch: refuse heartbeat forwarding once deadline_at is reached!
    if (now.getTime() >= deadlineAt.getTime()) {
      await this.opts.pool.query(
        `UPDATE mr_world_sessions
            SET status='closing',
                end_reason='deadline_reached',
                closing_requested_at=$3,
                ended_at=$4,
                next_poll_at=$3,
                updated_at=$3
          WHERE id=$1 AND workspace_id=$2 AND status='active'`,
        [id, workspaceId, now, deadlineAt],
      );
      return {
        id: row.id,
        status: 'closing',
        serverNow: now.toISOString(),
        deadlineAt: deadlineAt.toISOString(),
        remainingSeconds: 0,
        heartbeatIntervalSeconds: interval,
        alive: false,
      };
    }

    if (adapter.heartbeat) {
      const hb = await adapter.heartbeat(context);
      if (!hb.alive) {
        await this.opts.pool.query(
          `UPDATE mr_world_sessions
              SET status='closing',
                  end_reason='provider_ended',
                  closing_requested_at=$3,
                  ended_at=$3,
                  next_poll_at=$3,
                  updated_at=$3
            WHERE id=$1 AND workspace_id=$2 AND status='active'`,
          [id, workspaceId, now],
        );
        return {
          id: row.id,
          status: 'closing',
          serverNow: now.toISOString(),
          deadlineAt: deadlineAt.toISOString(),
          remainingSeconds: 0,
          heartbeatIntervalSeconds: interval,
          alive: false,
        };
      }
    }

    await this.opts.pool.query(
      `UPDATE mr_world_sessions
          SET last_heartbeat_at=$3, updated_at=$3
        WHERE id=$1 AND workspace_id=$2 AND status='active'`,
      [id, workspaceId, now],
    );

    const remainingSeconds = Math.max(0, Math.ceil((deadlineAt.getTime() - now.getTime()) / 1000));
    return {
      id: row.id,
      status: 'active',
      serverNow: now.toISOString(),
      deadlineAt: deadlineAt.toISOString(),
      remainingSeconds,
      heartbeatIntervalSeconds: interval,
      alive: true,
    };
  }

  async endWorldSession(
    workspaceId: string,
    id: string,
    relay?: ManagedRelayOutcome,
  ): Promise<WorldSessionEndResponse> {
    validateUuid(id);
    this.pendingGoogleSetups.delete(id);
    const now = this.now();
    const terminalEvent =
      relay?.terminalEvent && isGoogleTerminalLiveEvent(relay.terminalEvent)
        ? relay.terminalEvent
        : null;
    // Atomic workspace-first lock eliminates any race between end() settling $0 and an in-flight signal().
    const decision = await this.transaction(
      async (client): Promise<{ mode: 'return' | 'closing'; row: WorldSessionRow }> => {
        await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
        let row = (
          await client.query<WorldSessionRow>(
            'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
            [id, workspaceId],
          )
        ).rows[0];
        if (!row) throw makeError('not_found', 'World session not found.', 404);

        if (row.status === 'settled' || row.status === 'failed') {
          return { mode: 'return', row };
        }
        // The deadline or another caller may have closed the row while the relay was waiting for
        // the provider. The relay knows when it really stopped serving.
        if (relay && (row.status === 'closing' || row.status === 'ended')) {
          row = (
            await client.query<WorldSessionRow>(
              `UPDATE mr_world_sessions SET ended_at=LEAST(ended_at, $3), updated_at=$4
                WHERE id=$1 AND workspace_id=$2
              RETURNING *`,
              [id, workspaceId, relay.endedAt, now],
            )
          ).rows[0]!;
        }
        // The provider's own word that the session ended also resolves one that is held or that
        // another teardown already closed without learning its cost.
        if (terminalEvent && (row.status === 'closing' || row.status === 'ended')) {
          return { mode: 'closing', row };
        }

        const leaseUntil = toDate(row.lease_until);
        const leaseExpired = !leaseUntil || leaseUntil.getTime() <= now.getTime();
        // A creating session that crashed AFTER persisting upstream_session_id stays fenced with
        // reconciliation_required=true until its activation lease expires; once the lease expires,
        // its upstream ID is known and recoverable through explicit teardown, whereas unknown
        // upstream acceptance (upstream_session_id IS NULL) keeps its reconciliation fence intact.
        const recoverableOrphanedCreating =
          row.reconciliation_required &&
          row.status === 'creating' &&
          Boolean(row.upstream_session_id) &&
          leaseExpired;
        if (row.reconciliation_required && !recoverableOrphanedCreating) {
          return { mode: 'return', row };
        }

        // Never started upstream AND no in-flight activation fence: atomically settle $0 and release hold!
        if (row.status === 'creating' && !row.upstream_session_id) {
          if (!leaseExpired) {
            return { mode: 'return', row };
          }
          const settled = await this.settleZeroFailureInTransaction(
            client,
            row,
            'client_ended',
            null,
            now,
          );
          return { mode: 'return', row: settled };
        }

        if (row.status === 'creating' || row.status === 'active') {
          const deadlineAt = toDate(row.deadline_at);
          const stoppedAt = relay && relay.endedAt.getTime() < now.getTime() ? relay.endedAt : now;
          const endedAt =
            deadlineAt && deadlineAt.getTime() < stoppedAt.getTime() ? deadlineAt : stoppedAt;
          const updated = (
            await client.query<WorldSessionRow>(
              `UPDATE mr_world_sessions
                  SET status='closing',
                      reconciliation_required=false,
                      end_reason=COALESCE(end_reason, 'client_ended'),
                      closing_requested_at=COALESCE(closing_requested_at, $3),
                      ended_at=COALESCE(ended_at, $4),
                      lease_until=NULL,
                      next_poll_at=$3,
                      updated_at=$3
                WHERE id=$1 AND workspace_id=$2 AND status IN ('creating', 'active')
              RETURNING *`,
              [id, workspaceId, now, endedAt],
            )
          ).rows[0]!;
          return { mode: 'closing', row: updated };
        }

        return { mode: row.status === 'closing' ? 'closing' : 'return', row };
      },
    );

    if (decision.mode === 'return') {
      return this.toEndResponse(decision.row);
    }

    if (terminalEvent) {
      const cost = observedGoogleWorldCostMicros(
        terminalEvent,
        decision.row.route_snapshot.upstreamModelId,
      );
      await this.finishClosingSession(
        decision.row,
        { billedCostMicros: cost, supplierCostMicros: cost },
        'confirmed_terminal',
      );
    } else {
      // Attempt synchronous teardown right away so active provider compute halts immediately.
      await this.driveClosingSession(decision.row);
    }

    const finalRow = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2',
        [id, workspaceId],
      )
    ).rows[0]!;
    return this.toEndResponse(finalRow);
  }

  private toEndResponse(row: WorldSessionRow): WorldSessionEndResponse {
    return {
      id: row.id,
      status: row.status,
      endReason: row.end_reason,
      endedAt: toIso(row.ended_at),
      settledMicros: row.settled_micros === null ? null : assertMicros(row.settled_micros),
      reservedMicros: assertMicros(row.reserved_micros),
    };
  }

  async getWorldSession(workspaceId: string, id: string): Promise<WorldSessionView | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const row = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2',
        [id, workspaceId],
      )
    ).rows[0];
    return row ? this.projectView(row) : null;
  }

  async lookupWorldSession(
    workspaceId: string,
    idempotencyKey: string,
  ): Promise<WorldSessionView | null> {
    if (!idempotencyKey || idempotencyKey.length > 200) return null;
    const row = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE workspace_id=$1 AND idempotency_key=$2',
        [workspaceId, idempotencyKey],
      )
    ).rows[0];
    return row ? this.projectView(row) : null;
  }

  async listWorldSessions(
    workspaceId: string,
    rawQuery: WorldSessionListQuery = {},
  ): Promise<WorldSessionListPage> {
    const query = worldSessionListQuerySchema.parse(rawQuery);
    const limit = query.limit ?? 25;
    const conditions: string[] = ['workspace_id = $1'];
    const params: unknown[] = [workspaceId];

    if (query.modelId) {
      params.push(canonicalModelId(query.modelId));
      conditions.push(`route_snapshot->>'modelId' = $${params.length}`);
    }
    if (query.providerId) {
      params.push(query.providerId);
      conditions.push(`deployment_snapshot->>'providerId' = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      conditions.push(`status = $${params.length}`);
    }
    if (query.project) {
      params.push(query.project);
      conditions.push(`metadata->>'project' = $${params.length}`);
    }
    if (query.cursor) {
      const decoded = decodeCursor(query.cursor, workspaceId);
      params.push(decoded.createdAt, decoded.id);
      conditions.push(
        `(created_at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`,
      );
    }
    params.push(limit + 1);

    const { rows } = await this.opts.pool.query<WorldSessionRow>(
      `SELECT * FROM mr_world_sessions
        WHERE ${conditions.join(' AND ')}
        ORDER BY created_at DESC, id DESC
        LIMIT $${params.length}`,
      params,
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => this.projectView(row)),
      nextCursor:
        rows.length > limit && last ? encodeCursor(workspaceId, last.created_at, last.id) : null,
    };
  }

  /**
   * Computes deterministic fallback cost based strictly on server-observed active duration,
   * never over-flooring a short session to `maxDurationSeconds`.
   */
  private computeObservedDurationFallback(row: WorldSessionRow): {
    micros: number;
    tariff?: { resolution?: string; unitRateMicros: number; quantity: number };
  } {
    if ((row.input.billing ?? 'managed') === 'byok') return { micros: 0 };
    // A managed Genie 4 world only starts once the relay connects. Before that nothing was served.
    const servedFrom = toDate(
      row.protocol === 'google-interactions-ws' ? row.relay_connected_at : row.activated_at,
    );
    const endedAt = toDate(row.ended_at);
    if (!servedFrom || !endedAt) return { micros: 0 };
    const elapsedMs = Math.max(0, endedAt.getTime() - servedFrom.getTime());
    if (elapsedMs === 0) return { micros: 0 };
    const observedSeconds = Math.ceil(elapsedMs / 1000);
    const billableSeconds = Math.max(
      row.min_billable_seconds,
      Math.min(row.max_duration_seconds, observedSeconds),
    );
    const reserved = assertMicros(row.reserved_micros);

    // Token-billed Genie 4 fallback: 5,760 video output tok/s * $17.50/1M = 100,800 µUSD/s.
    if (
      row.route_snapshot.modelId === 'google/genie-4' &&
      row.route_snapshot.adapter === 'google'
    ) {
      const promptLen = row.input.input.prompt?.length ?? 0;
      const inputTokens = Math.ceil(promptLen / 4) + (row.input.input.firstFrame ? 1_120 : 0);
      const nanoUsd = BigInt(billableSeconds) * 5_760n * 17_500n + BigInt(inputTokens) * 1_500n;
      const micros = Number((nanoUsd + 999n) / 1_000n);
      return { micros: Math.min(reserved, micros) };
    }

    const resolution = row.input.input.resolution ?? row.route_snapshot.resolutions[0];
    const rate = getPublishedRate(row.route_snapshot, 'world-session', resolution);
    if (rate && rate.unit === 'session-second') {
      const computed = Math.ceil(rate.usdMicros * billableSeconds);
      return {
        micros: Math.min(reserved, computed),
        ...(computed <= reserved
          ? {
              tariff: {
                ...(resolution ? { resolution } : {}),
                unitRateMicros: rate.usdMicros,
                quantity: billableSeconds,
              },
            }
          : {}),
      };
    }
    return { micros: reserved };
  }

  private async settleZeroFailureInTransaction(
    client: PoolClient,
    row: WorldSessionRow,
    endReason: WorldSessionEndReason,
    errorMessage: string | null,
    now: Date,
    options: { allowReconciliationClear?: boolean } = {},
  ): Promise<WorldSessionRow> {
    if (row.settled_micros !== null) return row;
    if (row.reconciliation_required && !options.allowReconciliationClear) return row;

    const workspaceId = row.workspace_id;
    const sessionId = row.id;
    const reservation = assertMicros(row.reserved_micros);
    await new KeyBudgetStore(this.clock).settleWorldSessionInTransaction(
      client,
      workspaceId,
      sessionId,
      0,
    );
    await client.query(
      'UPDATE mr_workspaces SET available_micros=available_micros+$2, reserved_micros=reserved_micros-$2 WHERE id=$1',
      [workspaceId, reservation],
    );
    const hasFeeCols = await this.supportsFeeColumns(client);
    const feeSettlement: GenerationFeeSettlement | null = row.fee_admission
      ? {
          ...feeTermsFromSnapshot(row.fee_admission.snapshot),
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          customerProviderDebitMicros: 0,
          nominalFeeMicros: 0,
          collectedFeeMicros: 0,
          waivedFeeMicros: 0,
          operatorOverrunMicros: 0,
          customerTotalMicros: 0,
        }
      : null;

    const updated = (
      hasFeeCols
        ? await client.query<WorldSessionRow>(
            `UPDATE mr_world_sessions
                SET status='failed',
                    reconciliation_required=false,
                    end_reason=COALESCE(end_reason, $3),
                    ended_at=COALESCE(ended_at, $4),
                    closed_at=COALESCE(closed_at, $4),
                    settled_at=$4,
                    settled_micros=0,
                    upstream_cost_micros=0,
                    billing_poll_pending=false,
                    lease_until=NULL,
                    fee_settlement=$6,
                    fee_cost_evidence=NULL,
                    error=COALESCE($5, error),
                    updated_at=$4
              WHERE id=$1 AND workspace_id=$2
            RETURNING *`,
            [
              sessionId,
              workspaceId,
              endReason,
              now,
              errorMessage,
              feeSettlement ? JSON.stringify(feeSettlement) : null,
            ],
          )
        : await client.query<WorldSessionRow>(
            `UPDATE mr_world_sessions
                SET status='failed',
                    reconciliation_required=false,
                    end_reason=COALESCE(end_reason, $3),
                    ended_at=COALESCE(ended_at, $4),
                    closed_at=COALESCE(closed_at, $4),
                    settled_at=$4,
                    settled_micros=0,
                    upstream_cost_micros=0,
                    billing_poll_pending=false,
                    lease_until=NULL,
                    error=COALESCE($5, error),
                    updated_at=$4
              WHERE id=$1 AND workspace_id=$2
            RETURNING *`,
            [sessionId, workspaceId, endReason, now, errorMessage],
          )
    ).rows[0]!;
    await this.releaseSlotInTransaction(client, sessionId, endReason, now);
    await client.query(
      `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros, details)
       VALUES($1, $2, $3, 'settle', 0, 0, 0, $4)`,
      [
        randomUUID(),
        workspaceId,
        sessionId,
        JSON.stringify({
          billing: row.input.billing ?? 'managed',
          endReason,
          upstreamCostMicros: 0,
          operatorOverrunMicros: 0,
          ...(feeSettlement ? { fee: feeSettlement } : {}),
        }),
      ],
    );
    await client.query(
      `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros)
       VALUES($1, $2, $3, 'release', $4::bigint, $4::bigint, -($4::bigint))`,
      [randomUUID(), workspaceId, sessionId, reservation],
    );
    await this.opts.events.enqueue(client, {
      workspaceId,
      type: 'billing.settled',
      dedupeKey: `world-session:${sessionId}`,
      data: {
        worldSessionId: sessionId,
        chargedMicros: 0,
        billing: row.input.billing ?? 'managed',
        endReason,
      },
    });
    return updated;
  }

  private async settleZeroFailure(
    workspaceId: string,
    sessionId: string,
    endReason: WorldSessionEndReason,
    errorMessage: string | null,
    options: { allowReconciliationClear?: boolean } = {},
  ): Promise<WorldSessionRow | null> {
    const now = this.now();
    return this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
      const row = (
        await client.query<WorldSessionRow>(
          'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
          [sessionId, workspaceId],
        )
      ).rows[0];
      if (!row) return null;
      return this.settleZeroFailureInTransaction(
        client,
        row,
        endReason,
        errorMessage,
        now,
        options,
      );
    });
  }

  private async settleSession(
    workspaceId: string,
    sessionId: string,
    /** Null charges the observed duration, read under the row lock: a relay may still correct it. */
    knownChargeMicros: number | null,
    upstreamCostMicros: number | null,
    details: Record<string, unknown> = {},
  ): Promise<WorldSessionRow | null> {
    const now = this.now();
    return this.transaction(async (client) => {
      // Workspace-first lock order matches mr_jobs and EE mr_ledger_record_posting trigger.
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [workspaceId]);
      const row = (
        await client.query<WorldSessionRow>(
          'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2 FOR UPDATE',
          [sessionId, workspaceId],
        )
      ).rows[0];
      if (!row || row.settled_micros !== null) return row ?? null;

      const { micros: chargedMicros, tariff: tariffEvidence } =
        knownChargeMicros === null
          ? this.computeObservedDurationFallback(row)
          : { micros: knownChargeMicros, tariff: undefined };
      const reservation = assertMicros(row.reserved_micros);
      const billing: 'managed' | 'byok' = row.input.billing === 'byok' ? 'byok' : 'managed';
      const providerCharge = billing === 'byok' ? 0 : assertMicros(chargedMicros);
      let charge = billing === 'byok' ? 0 : Math.min(providerCharge, reservation);
      const supplierMicros = upstreamCostMicros === null ? null : assertMicros(upstreamCostMicros);

      let feeSettlement: GenerationFeeSettlement | null = null;
      let feeCostEvidence: Record<string, unknown> | null = null;
      if (row.fee_admission) {
        const feePolicy = this.opts.commercialHooks?.feePolicy;
        if (!feePolicy) {
          const held = (
            await client.query<WorldSessionRow>(
              `UPDATE mr_world_sessions
                  SET reconciliation_required=true,
                      lease_until=NULL,
                      error='Fee policy hook unavailable for fee-bearing world session settlement.',
                      updated_at=$3
                WHERE id=$1 AND workspace_id=$2
              RETURNING *`,
              [sessionId, workspaceId, now],
            )
          ).rows[0]!;
          return held;
        }
        const expected = {
          attemptId: row.id,
          providerId: row.deployment_snapshot.providerId,
          deploymentId: row.deployment_snapshot.id,
          upstreamReference: row.upstream_request_id ?? row.upstream_session_id ?? row.id,
        };
        const costBasis = details.costBasis;
        const evidence: Record<string, unknown> =
          costBasis === 'provider-authoritative' || costBasis === 'provider-teardown'
            ? {
                ...expected,
                reference: `world-session:${row.id}`,
                basis: 'provider-billed-usd',
                currency: 'USD',
                amountMicros: providerCharge,
              }
            : costBasis === 'observed-duration-fallback' && tariffEvidence
              ? {
                  ...expected,
                  reference: `published-tariff:world-session:${row.id}`,
                  basis: 'verified-delivery-published-tariff',
                  deliveryVerified: true,
                  currency: 'USD',
                  tariffRouteId: row.route_snapshot.id,
                  operation: 'world-session',
                  ...(tariffEvidence.resolution ? { resolution: tariffEvidence.resolution } : {}),
                  unit: 'session-second',
                  unitRateMicros: tariffEvidence.unitRateMicros,
                  quantity: tariffEvidence.quantity,
                  amountMicros: providerCharge,
                }
              : { basis: 'unknown', reason: 'world-session-cost-unverified' };

        const decision = feePolicy.settleVerifiedCost(row.fee_admission.snapshot, {
          reservedMicros: reservation,
          customerCeilingMicros: row.fee_admission.customerCeilingMicros,
          evidence,
          expected,
          outcome: 'succeeded',
          billableAttemptCount: 1,
        });
        if (decision.status !== 'settled' || !('statement' in decision)) {
          const held = (
            await client.query<WorldSessionRow>(
              `UPDATE mr_world_sessions
                  SET reconciliation_required=true,
                      lease_until=NULL,
                      error='Fee-bearing world session settlement requires verified provider cost evidence.',
                      updated_at=$3
                WHERE id=$1 AND workspace_id=$2
              RETURNING *`,
              [sessionId, workspaceId, now],
            )
          ).rows[0]!;
          return held;
        }
        const stmt = decision.statement;
        charge = stmt.customerTotalMicros;
        feeSettlement = {
          ...feeTermsFromSnapshot(row.fee_admission.snapshot),
          costStatus:
            stmt.evidence.basis === 'verified-delivery-published-tariff'
              ? 'published-tariff'
              : 'verified',
          providerCostMicros: stmt.providerCostMicros,
          customerProviderDebitMicros: stmt.customerProviderDebitMicros,
          nominalFeeMicros: stmt.nominalFeeMicros,
          collectedFeeMicros: stmt.collectedFeeMicros,
          waivedFeeMicros: stmt.waivedFeeMicros,
          operatorOverrunMicros: stmt.operatorOverrunMicros,
          customerTotalMicros: stmt.customerTotalMicros,
        };
        feeCostEvidence = { ...stmt.evidence };
      }

      const release = reservation - charge;
      await new KeyBudgetStore(this.clock).settleWorldSessionInTransaction(
        client,
        workspaceId,
        sessionId,
        charge,
      );
      await client.query(
        'UPDATE mr_workspaces SET available_micros=available_micros+$2, reserved_micros=reserved_micros-$3 WHERE id=$1',
        [workspaceId, release, reservation],
      );
      const hasFeeCols = await this.supportsFeeColumns(client);
      const updated = (
        hasFeeCols
          ? await client.query<WorldSessionRow>(
              `UPDATE mr_world_sessions
                  SET status='settled',
                      settled_micros=$3,
                      upstream_cost_micros=$4,
                      settled_at=$5,
                      closed_at=COALESCE(closed_at, $5),
                      billing_poll_pending=false,
                      lease_until=NULL,
                      fee_settlement=$6,
                      fee_cost_evidence=$7,
                      updated_at=$5
                WHERE id=$1 AND workspace_id=$2
              RETURNING *`,
              [
                sessionId,
                workspaceId,
                charge,
                supplierMicros,
                now,
                feeSettlement ? JSON.stringify(feeSettlement) : null,
                feeCostEvidence ? JSON.stringify(feeCostEvidence) : null,
              ],
            )
          : await client.query<WorldSessionRow>(
              `UPDATE mr_world_sessions
                  SET status='settled',
                      settled_micros=$3,
                      upstream_cost_micros=$4,
                      settled_at=$5,
                      closed_at=COALESCE(closed_at, $5),
                      billing_poll_pending=false,
                      lease_until=NULL,
                      updated_at=$5
                WHERE id=$1 AND workspace_id=$2
              RETURNING *`,
              [sessionId, workspaceId, charge, supplierMicros, now],
            )
      ).rows[0]!;
      await this.releaseSlotInTransaction(client, sessionId, 'confirmed_terminal', now);

      const ledgerDetails = {
        ...details,
        billing,
        endReason: row.end_reason,
        upstreamCostMicros: supplierMicros,
        operatorOverrunMicros:
          feeSettlement !== null
            ? feeSettlement.operatorOverrunMicros
            : billing === 'byok'
              ? 0
              : supplierMicros === null
                ? null
                : Math.max(0, supplierMicros - charge),
        ...(feeSettlement ? { fee: feeSettlement } : {}),
      };
      await client.query(
        `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros, details)
         VALUES($1, $2, $3, 'settle', $4::bigint, 0, -($4::bigint), $5)`,
        [randomUUID(), workspaceId, sessionId, charge, JSON.stringify(ledgerDetails)],
      );
      await client.query(
        `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros)
         VALUES($1, $2, $3, 'release', $4::bigint, $4::bigint, -($4::bigint))`,
        [randomUUID(), workspaceId, sessionId, release],
      );
      await this.opts.events.enqueue(client, {
        workspaceId,
        type: 'billing.settled',
        dedupeKey: `world-session:${sessionId}`,
        data: {
          ...sanitizeCustomerSettlementDetails(details),
          worldSessionId: sessionId,
          chargedMicros: charge,
          billing,
          endReason: row.end_reason,
        },
      });
      return updated;
    });
  }

  private async driveClosingSession(
    row: WorldSessionRow,
    options: { attemptSettlement?: boolean } = {},
  ): Promise<void> {
    const attemptSettlement = options.attemptSettlement ?? true;
    const now = this.now();
    const { adapter, context } = await this.resolveAdapterAndContext(row);
    const result = await adapter.teardown(context);
    if (result.confirmed) {
      await this.finishClosingSession(row, result, 'confirmed_terminal', { attemptSettlement });
      return;
    }

    const attempts = row.teardown_attempts + 1;
    const lifetimeMs = adapter.maxUpstreamLifetimeMs?.(row.route_snapshot) ?? null;
    // Count the provider's cap from the last moment the session could still have been started.
    const lastStart = toDate(row.deadline_at) ?? toDate(row.closing_requested_at) ?? now;
    const lifetimeEndsMs =
      lifetimeMs === null ? null : lastStart.getTime() + lifetimeMs + PROVIDER_LIFETIME_MARGIN_MS;
    if (lifetimeEndsMs !== null && now.getTime() >= lifetimeEndsMs) {
      console.warn(
        JSON.stringify({
          event: 'world_session.provider_lifetime_elapsed',
          sessionId: row.id,
          teardownAttempts: attempts,
        }),
      );
      await this.finishClosingSession(row, {}, 'provider_lifetime_elapsed', { attemptSettlement });
      return;
    }

    const referenceMs = (toDate(row.deadline_at) ?? toDate(row.created_at) ?? now).getTime();
    const held =
      now.getTime() > referenceMs + TEARDOWN_RECONCILE_GRACE_MS || result.retryable !== true;
    const retryMs = held
      ? HELD_TEARDOWN_RETRY_MS
      : Math.min(15_000, 1_000 * Math.pow(2, Math.min(attempts, 4)));
    const nextTryMs = Math.min(now.getTime() + retryMs, lifetimeEndsMs ?? Infinity);
    await this.opts.pool.query(
      `UPDATE mr_world_sessions
          SET teardown_attempts=$3,
              reconciliation_required=$4,
              lease_until=NULL,
              next_poll_at=$5,
              error=CASE WHEN $4 THEN 'Upstream session teardown could not be confirmed; held for operator reconciliation.' ELSE error END,
              updated_at=$6
        WHERE id=$1 AND workspace_id=$2 AND status='closing'`,
      [row.id, row.workspace_id, attempts, held, new Date(nextTryMs), now],
    );
  }

  /** Records that the provider no longer runs this session: frees its place, then settles it. */
  private async finishClosingSession(
    row: WorldSessionRow,
    cost: Pick<WorldSessionTeardownResult, 'billedCostMicros' | 'supplierCostMicros'>,
    evidence: 'confirmed_terminal' | 'provider_lifetime_elapsed',
    options: { attemptSettlement?: boolean } = {},
  ): Promise<void> {
    const closedAt = this.now();
    const billingPollDeadline = new Date(closedAt.getTime() + this.deferredBillingFallbackMs);
    await this.transaction(async (client) => {
      await client.query(
        `UPDATE mr_world_sessions
            SET status='ended',
                closed_at=$3,
                billing_poll_pending=true,
                billing_poll_deadline_at=$4,
                error=CASE WHEN reconciliation_required THEN NULL ELSE error END,
                reconciliation_required=false,
                lease_until=NULL,
                next_poll_at=$3,
                updated_at=$3
          WHERE id=$1 AND workspace_id=$2 AND status='closing'`,
        [row.id, row.workspace_id, closedAt, billingPollDeadline],
      );
      await this.releaseSlotInTransaction(client, row.id, evidence, closedAt);
    });

    if (typeof cost.billedCostMicros === 'number') {
      await this.settleSession(
        row.workspace_id,
        row.id,
        cost.billedCostMicros,
        cost.supplierCostMicros ?? cost.billedCostMicros,
        { costBasis: 'provider-teardown' },
      );
      return;
    }

    if (options.attemptSettlement === false) return;

    // Immediately attempt settlement (opaque fal routes without FAL_BILLING_KEY settle right away).
    const endedRow = (
      await this.opts.pool.query<WorldSessionRow>(
        'SELECT * FROM mr_world_sessions WHERE id=$1 AND workspace_id=$2',
        [row.id, row.workspace_id],
      )
    ).rows[0];
    if (endedRow && endedRow.status === 'ended' && endedRow.settled_micros === null) {
      await this.driveEndedSettlement(endedRow);
    }
  }

  private async driveEndedSettlement(row: WorldSessionRow): Promise<void> {
    if (row.settled_micros !== null) return;
    const now = this.now();
    if ((row.input.billing ?? 'managed') === 'byok') {
      await this.settleSession(row.workspace_id, row.id, 0, 0, { costBasis: 'byok' });
      return;
    }

    const { adapter, context } = await this.resolveAdapterAndContext(row);
    const poll = adapter.pollBilling
      ? await adapter.pollBilling(context)
      : { status: 'unavailable' as const };
    if (poll.status === 'settled') {
      await this.settleSession(
        row.workspace_id,
        row.id,
        poll.billedCostMicros,
        poll.supplierCostMicros,
        { costBasis: 'provider-authoritative' },
      );
      return;
    }

    const fallbackDeadline = toDate(row.billing_poll_deadline_at);
    const fallbackDue =
      poll.status === 'unavailable' ||
      (fallbackDeadline !== null && now.getTime() >= fallbackDeadline.getTime());
    if (fallbackDue) {
      await this.settleSession(row.workspace_id, row.id, null, null, {
        costBasis: 'observed-duration-fallback',
        deferredBillingFallback: poll.status === 'pending',
      });
      return;
    }

    // Wait for provider billing event before fallback window expires.
    await this.opts.pool.query(
      `UPDATE mr_world_sessions
          SET lease_until=NULL, next_poll_at=$3, updated_at=$4
        WHERE id=$1 AND workspace_id=$2 AND status='ended' AND settled_micros IS NULL`,
      [row.id, row.workspace_id, new Date(now.getTime() + 5_000), now],
    );
  }

  /**
   * Fast deadline & expiry enforcement lane: runs independently of slow billing polls and
   * closing-session teardown retries so a stalled provider billing or cancel call can never
   * delay deadline cancellation of another active world session.
   */
  async reapWorldSessionDeadlinesOnce(
    options: {
      dispatchTeardown?: (task: Promise<void>) => void;
      maxConcurrentTeardowns?: number;
      activeTeardowns?: number;
    } = {},
  ): Promise<boolean> {
    const now = this.now();
    const leaseUntil = new Date(now.getTime() + WORLD_SESSION_LEASE_MS);
    const maxConcurrent = options.maxConcurrentTeardowns ?? 16;
    const availableSlots = Math.max(0, maxConcurrent - (options.activeTeardowns ?? 0));
    let didWork = false;

    // 1. Unclaimed creating expiry (zero upstream cost -> immediate 100% SQL refund).
    const expiredCreating = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id FROM mr_world_sessions
            WHERE status='creating'
              AND upstream_session_id IS NULL
              AND reconciliation_required = false
              AND creating_expires_at <= $1
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY creating_expires_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT 16
         )
         UPDATE mr_world_sessions s SET lease_until=$2
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil],
      )
    ).rows;
    for (const row of expiredCreating) {
      didWork = true;
      await this.settleZeroFailure(
        row.workspace_id,
        row.id,
        'handshake_timeout',
        'World session handshake was not completed before expiration.',
      );
    }

    if (availableSlots === 0) {
      return didWork;
    }

    // 2. Reap active sessions whose hard deadline OR idle heartbeat timeout elapsed (highest priority).
    const expiredActive = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id,
                  CASE
                    WHEN deadline_at <= $1 THEN 'deadline_reached'
                    ELSE 'heartbeat_timeout'
                  END AS computed_reason,
                  LEAST($1::timestamptz, deadline_at) AS computed_ended_at
             FROM mr_world_sessions
            WHERE status='active'
              AND (
                deadline_at <= $1
                OR (
                  heartbeat_timeout_seconds IS NOT NULL
                  AND COALESCE(last_heartbeat_at, activated_at) + (heartbeat_timeout_seconds * interval '1 second') <= $1
                )
              )
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY deadline_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT $3
         )
         UPDATE mr_world_sessions s
            SET status='closing',
                end_reason=candidate.computed_reason,
                closing_requested_at=$1,
                ended_at=candidate.computed_ended_at,
                lease_until=$2,
                next_poll_at=$1,
                updated_at=$1
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil, availableSlots],
      )
    ).rows;

    const remainingSlots = Math.max(0, availableSlots - expiredActive.length);
    // 3. Recover crashed creating sessions with persisted upstream_session_id once their lease expires.
    const orphanedCreating =
      remainingSlots > 0
        ? (
            await this.opts.pool.query<WorldSessionRow>(
              `WITH candidate AS (
                 SELECT id FROM mr_world_sessions
                  WHERE status='creating'
                    AND upstream_session_id IS NOT NULL
                    AND settled_micros IS NULL
                    AND (lease_until IS NULL OR lease_until < $1)
                  ORDER BY created_at ASC, id ASC
                  FOR UPDATE SKIP LOCKED LIMIT $3
               )
               UPDATE mr_world_sessions s
                  SET status='closing',
                      reconciliation_required=false,
                      end_reason='provider_failed',
                      closing_requested_at=$1,
                      ended_at=$1,
                      lease_until=$2,
                      next_poll_at=$1,
                      updated_at=$1
                 FROM candidate WHERE s.id = candidate.id
               RETURNING s.*`,
              [now, leaseUntil, remainingSlots],
            )
          ).rows
        : [];

    const toTeardown = [...expiredActive, ...orphanedCreating];
    if (toTeardown.length > 0) {
      didWork = true;
      if (options.dispatchTeardown) {
        for (const row of toTeardown) {
          options.dispatchTeardown(this.driveClosingSession(row, { attemptSettlement: false }));
        }
      } else {
        await Promise.allSettled(
          toTeardown.map((row) => this.driveClosingSession(row, { attemptSettlement: false })),
        );
      }
    }

    return didWork;
  }

  /**
   * Slow settlement, closing-retry, and BYOK unknown-reap lane: runs independently of
   * `reapWorldSessionDeadlinesOnce()` so slow provider billing polls (20s timeout) and
   * teardown retry backoffs never block deadline enforcement.
   */
  async workWorldSessionSettlementsOnce(): Promise<boolean> {
    const now = this.now();
    const leaseUntil = new Date(now.getTime() + WORLD_SESSION_LEASE_MS);

    // 1. Drive teardown retries for closing sessions. A held one with a known upstream ID is tried
    //    again too, after the others and rarely: teardown starts nothing and costs nothing.
    const closingSession = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id FROM mr_world_sessions
            WHERE status='closing'
              AND (reconciliation_required = false OR upstream_session_id IS NOT NULL)
              AND next_poll_at <= $1
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY reconciliation_required ASC, next_poll_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE mr_world_sessions s
            SET lease_until=$2,
                next_poll_at=CASE WHEN s.reconciliation_required THEN $3 ELSE s.next_poll_at END
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil, new Date(now.getTime() + HELD_TEARDOWN_RETRY_MS)],
      )
    ).rows[0];
    if (closingSession) {
      await this.driveClosingSession(closingSession);
      return true;
    }

    // 2. Poll authoritative billing / settle ended sessions.
    const endedSession = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id FROM mr_world_sessions
            WHERE status='ended'
              AND settled_micros IS NULL
              AND reconciliation_required = false
              AND next_poll_at <= $1
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY next_poll_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE mr_world_sessions s SET lease_until=$2
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil],
      )
    ).rows[0];
    if (endedSession) {
      await this.driveEndedSettlement(endedSession);
      return true;
    }

    // 3. Bounded terminalization for abandoned $0-hold BYOK unconfirmed activations (#202).
    if (await this.reapExpiredByokUnknownWorldSession(now)) {
      return true;
    }

    return false;
  }

  /**
   * Single deterministic reaper unit-of-work executed by `workServerOnce` and SQL tests:
   * 1. Expire unclaimed `creating` sessions -> settle $0 & release 100% hold + slot.
   * 2. Recover crashed `creating` sessions that already persisted `upstream_session_id` -> `closing`.
   * 3. Reap `active` sessions past hard `deadline_at` OR idle `heartbeat_timeout_seconds` -> `closing` + teardown.
   * 4. Retry upstream teardown on `closing` sessions with exponential backoff, and every 15 minutes
   *    on held ones. After the provider's own hard cap an unconfirmed session counts as ended.
   * 5. Settle `ended` sessions via authoritative usage/billing or observed-duration fallback.
   */
  async workWorldSessionsOnce(): Promise<boolean> {
    const now = this.now();
    const leaseUntil = new Date(now.getTime() + WORLD_SESSION_LEASE_MS);

    // 1. Unclaimed creating expiry (zero upstream cost -> immediate 100% refund).
    const expiredCreating = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id FROM mr_world_sessions
            WHERE status='creating'
              AND upstream_session_id IS NULL
              AND reconciliation_required = false
              AND creating_expires_at <= $1
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY creating_expires_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE mr_world_sessions s SET lease_until=$2
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil],
      )
    ).rows[0];
    if (expiredCreating) {
      await this.settleZeroFailure(
        expiredCreating.workspace_id,
        expiredCreating.id,
        'handshake_timeout',
        'World session handshake was not completed before expiration.',
      );
      return true;
    }

    // 2. Recover crashed creating sessions with persisted upstream_session_id once their lease expires.
    // Activation sets reconciliation_required=true before upstream creation and clears it on active;
    // once upstream_session_id is persisted, a post-lease crash is safely recoverable via teardown
    // while genuinely unknown acceptance (upstream_session_id IS NULL) keeps its reconciliation fence.
    const orphanedCreating = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id FROM mr_world_sessions
            WHERE status='creating'
              AND upstream_session_id IS NOT NULL
              AND settled_micros IS NULL
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY created_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE mr_world_sessions s
            SET status='closing',
                reconciliation_required=false,
                end_reason='provider_failed',
                closing_requested_at=$1,
                ended_at=$1,
                lease_until=$2,
                next_poll_at=$1,
                updated_at=$1
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil],
      )
    ).rows[0];
    if (orphanedCreating) {
      await this.driveClosingSession(orphanedCreating);
      return true;
    }

    // 3. Reap active sessions whose hard deadline OR idle heartbeat timeout elapsed.
    const expiredActive = (
      await this.opts.pool.query<WorldSessionRow>(
        `WITH candidate AS (
           SELECT id,
                  CASE
                    WHEN deadline_at <= $1 THEN 'deadline_reached'
                    ELSE 'heartbeat_timeout'
                  END AS computed_reason,
                  LEAST($1::timestamptz, deadline_at) AS computed_ended_at
             FROM mr_world_sessions
            WHERE status='active'
              AND (
                deadline_at <= $1
                OR (
                  heartbeat_timeout_seconds IS NOT NULL
                  AND COALESCE(last_heartbeat_at, activated_at) + (heartbeat_timeout_seconds * interval '1 second') <= $1
                )
              )
              AND (lease_until IS NULL OR lease_until < $1)
            ORDER BY deadline_at ASC, id ASC
            FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE mr_world_sessions s
            SET status='closing',
                end_reason=candidate.computed_reason,
                closing_requested_at=$1,
                ended_at=candidate.computed_ended_at,
                lease_until=$2,
                next_poll_at=$1,
                updated_at=$1
           FROM candidate WHERE s.id = candidate.id
         RETURNING s.*`,
        [now, leaseUntil],
      )
    ).rows[0];
    if (expiredActive) {
      await this.driveClosingSession(expiredActive);
      return true;
    }

    return this.workWorldSessionSettlementsOnce();
  }

  private async reapExpiredByokUnknownWorldSession(now: Date): Promise<boolean> {
    const hasFeeCols = await this.supportsFeeColumns(this.opts.pool);
    const candidate = (
      await this.opts.pool.query<{ id: string; workspace_id: string }>(
        `SELECT id, workspace_id
           FROM mr_world_sessions
          WHERE status = 'creating'
            AND reconciliation_required = true
            AND settled_micros IS NULL
            AND reserved_micros = 0
            AND upstream_session_id IS NULL
            AND COALESCE(input->>'billing', 'managed') = 'byok'
            ${hasFeeCols ? 'AND fee_admission IS NULL' : ''}
            AND updated_at <= $1::timestamptz - ($2 * interval '1 millisecond')
            AND (lease_until IS NULL OR lease_until < $1)
          ORDER BY updated_at ASC, id ASC
          LIMIT 1`,
        [now, this.byokUnknownSubmissionTimeoutMs],
      )
    ).rows[0];
    if (!candidate) return false;

    return this.transaction(async (client) => {
      await client.query('SELECT id FROM mr_workspaces WHERE id=$1 FOR UPDATE', [
        candidate.workspace_id,
      ]);
      const row = (
        await client.query<WorldSessionRow>(
          `SELECT *
             FROM mr_world_sessions
            WHERE id = $1
              AND workspace_id = $2
              AND status = 'creating'
              AND reconciliation_required = true
              AND settled_micros IS NULL
              AND reserved_micros = 0
              AND upstream_session_id IS NULL
              AND COALESCE(input->>'billing', 'managed') = 'byok'
              ${hasFeeCols ? 'AND fee_admission IS NULL' : ''}
              AND updated_at <= $3::timestamptz - ($4 * interval '1 millisecond')
              AND (lease_until IS NULL OR lease_until < $3)
            FOR UPDATE SKIP LOCKED`,
          [candidate.id, candidate.workspace_id, now, this.byokUnknownSubmissionTimeoutMs],
        )
      ).rows[0];
      if (!row || !this.isZeroHoldByokUnconfirmedSession(row)) return false;

      const byokError = jobError('byok_submission_unknown');
      await new KeyBudgetStore(this.clock).settleWorldSessionInTransaction(
        client,
        row.workspace_id,
        row.id,
        0,
      );
      await this.releaseSlotInTransaction(client, row.id, 'byok_unconfirmed_timeout', now);
      await client.query(
        `UPDATE mr_world_sessions
            SET status = 'failed',
                end_reason = 'provider_failed',
                settled_micros = 0,
                upstream_cost_micros = NULL,
                reconciliation_required = false,
                billing_poll_pending = false,
                ended_at = COALESCE(ended_at, $3),
                closed_at = COALESCE(closed_at, $3),
                settled_at = $3,
                lease_until = NULL,
                error = $4,
                structured_error = $5,
                updated_at = $3
          WHERE id = $1 AND workspace_id = $2`,
        [row.id, row.workspace_id, now, byokError.message, JSON.stringify(byokError)],
      );
      await client.query(
        `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros, details)
         VALUES($1, $2, $3, 'settle', 0, 0, 0, $4)`,
        [
          randomUUID(),
          row.workspace_id,
          row.id,
          JSON.stringify({
            billing: 'byok',
            endReason: 'provider_failed',
            reason: 'byok_unconfirmed_timeout',
            upstreamCostMicros: null,
          }),
        ],
      );
      await client.query(
        `INSERT INTO mr_ledger(id, workspace_id, world_session_id, kind, amount_micros, available_delta_micros, reserved_delta_micros)
         VALUES($1, $2, $3, 'release', 0, 0, 0)`,
        [randomUUID(), row.workspace_id, row.id],
      );
      return true;
    });
  }
}
