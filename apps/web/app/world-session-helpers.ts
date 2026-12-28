import type {
  Catalog,
  GenerateInput,
  Model,
  Route,
  WorldSessionCapabilities,
  WorldSessionView,
} from '@media-router/contracts';

export type WorldSessionPlayerPhase =
  | 'idle'
  | 'loading-session'
  | 'creating'
  | 'signaling'
  | 'live'
  | 'stopping'
  | 'ended'
  | 'settled'
  | 'error';

export interface WorldSessionPreStartQuote {
  minBillableSeconds: number;
  maxAllowedSeconds: number;
  defaultDurationSeconds: number;
  effectiveDurationSeconds: number;
  rateMicrosPerSecond: number | null;
  rateLabel: string;
  estimatedCostMicros: number | null;
  maxHoldMicros: number | null;
  presets: number[];
  capabilities: WorldSessionCapabilities | null;
}

export interface WorldSessionPlayerHandle {
  startSession: () => Promise<void>;
  stopSession: () => Promise<void>;
}

export interface WorldSessionControlSnapshot {
  phase: WorldSessionPlayerPhase;
  session: WorldSessionView | null;
  effectiveModel: Model;
  effectiveRoutes: readonly Route[];
  preStartQuote: WorldSessionPreStartQuote;
  canStart: boolean;
  startReason: string | null;
  error: string;
  isLiveOrConnecting: boolean;
}

/**
 * Pure pre-start consent guard: ensures billable world sessions never auto-start
 * and always require explicit user action, valid session state, and generate permission.
 */
export function canStartWorldSession({
  phase,
  authenticated,
  canGenerate,
  existingSession,
  promptRequired,
  prompt,
}: {
  phase: WorldSessionPlayerPhase;
  authenticated: boolean;
  canGenerate: boolean;
  existingSession: WorldSessionView | null;
  promptRequired: boolean;
  prompt?: string;
}): { allowed: boolean; reason: string | null } {
  if (!authenticated) {
    return { allowed: false, reason: 'Sign in to start an interactive world session.' };
  }
  if (!canGenerate) {
    return { allowed: false, reason: 'This workspace session lacks generate permission.' };
  }
  if (phase === 'creating' || phase === 'signaling' || phase === 'live' || phase === 'stopping') {
    return { allowed: false, reason: 'A world session is already active or transitioning.' };
  }
  if (existingSession) {
    if (existingSession.status === 'creating') {
      return { allowed: true, reason: null };
    }
    return {
      allowed: false,
      reason: `Loaded session is already ${existingSession.status}. Start a new session instead.`,
    };
  }
  if (promptRequired && !prompt?.trim()) {
    return { allowed: false, reason: 'Enter a world prompt before starting a live session.' };
  }
  return { allowed: true, reason: null };
}

/**
 * Align the pricing/player draft with a loaded deep-linked world session so non-default
 * models (e.g. `robbyant/lingbot-world-2` opened from `/playground?worldSession=<uuid>`)
 * never carry stale fallback `modelId`, `routeId`, or `routing.deploymentIds` from `google/genie-4`.
 */
export function buildWorldPricingDraft({
  draft,
  effectiveModel,
  effectiveRoutes,
  session,
}: {
  draft: GenerateInput;
  effectiveModel: Model;
  effectiveRoutes: readonly Route[];
  session: WorldSessionView | null;
}): GenerateInput {
  if (!session) return draft;
  const effectiveDeploymentIds = [...new Set(effectiveRoutes.map((route) => route.deploymentId))];
  const { endpointRegions: _endpointRegions, ...restRouting } = draft.routing ?? {};
  return {
    ...draft,
    modelId: effectiveModel.id,
    operation: 'world-session',
    routeId: session.routeId,
    input:
      session.modelId === draft.modelId
        ? { ...draft.input, maxDurationSeconds: session.maxDurationSeconds }
        : { ...session.input, maxDurationSeconds: session.maxDurationSeconds },
    routing: {
      ...restRouting,
      ...(effectiveDeploymentIds.length > 0 ? { deploymentIds: effectiveDeploymentIds } : {}),
    },
  };
}

/** Reserved and still connectable. With an `error`, nobody knows whether the provider took it. */
export function isUnclaimedWorldSession(
  session: WorldSessionView | null | undefined,
): session is WorldSessionView {
  return session?.status === 'creating' && !session.error;
}
