import type {
  Deployment,
  GenerateInput,
  Route,
  WorldSessionIceServer,
  WorldSessionProtocol,
} from '@media-router/contracts';
import type { PublicWebSocketConnector } from './public-websocket.js';
import { createFalWorldSessionAdapter } from './world-session-fal.js';
import { createGoogleWorldSessionAdapter } from './world-session-google.js';

export interface WorldSessionAdapterContext {
  sessionId: string;
  workspaceId: string;
  route: Route;
  deployment: Deployment;
  input: GenerateInput;
  env: NodeJS.ProcessEnv;
  upstreamSessionId?: string | null;
  upstreamRequestId?: string | null;
  activatedAt?: Date | null;
  endedAt?: Date | null;
}

export interface WorldSessionIceResult {
  iceServers: WorldSessionIceServer[];
  status?: string;
}

export interface WorldSessionOfferResult {
  answerSdp: string;
  upstreamSessionId: string;
  upstreamRequestId?: string | null;
  iceServers?: WorldSessionIceServer[];
}

export interface WorldSessionCreatedUpstream {
  upstreamSessionId: string;
  upstreamRequestId?: string | null;
}

export interface WorldSessionTokenResult {
  ephemeralToken: string;
  tokenExpiresAt: string;
}

export interface WorldSessionHeartbeatResult {
  alive: boolean;
}

export interface WorldSessionTeardownResult {
  confirmed: boolean;
  retryable?: boolean;
  /** Authoritative customer-facing cost in micro-USD if immediately reported on teardown. */
  billedCostMicros?: number | null;
  /** Private supplier cost in micro-USD if immediately reported on teardown. */
  supplierCostMicros?: number | null;
}

export type WorldSessionBillingPollResult =
  | {
      status: 'settled';
      billedCostMicros: number;
      supplierCostMicros: number | null;
    }
  | {
      status: 'pending';
    }
  | {
      status: 'unavailable';
    };

/**
 * Explicit real-time interactive world session adapter contract.
 * Implementations MUST enforce hardcoded HTTPS provider origin allowlists and
 * never leak provider secrets into return values or thrown error messages.
 */
export interface WorldSessionAdapter {
  readonly id: string;
  readonly defaultProtocol: WorldSessionProtocol;
  readonly heartbeatIntervalSeconds: number;
  /** Optional per-route provider concurrency ceiling (e.g., Genie 4 Tier-1 cap of 2). */
  providerMaxActive?(route: Route, deployment: Deployment, env: NodeJS.ProcessEnv): number | null;
  /**
   * How long the provider itself lets one session run before it stops it. Once that has safely
   * passed, a teardown the provider never confirmed can no longer be hiding a running session.
   * Omit it when the provider publishes no hard cap.
   */
  maxUpstreamLifetimeMs?(route: Route): number | null;
  isConfigured(route: Route, deployment: Deployment, env?: NodeJS.ProcessEnv): boolean;
  preflight?(
    context: Omit<WorldSessionAdapterContext, 'sessionId' | 'workspaceId' | 'env'>,
  ): string | null;
  fetchIce?(context: WorldSessionAdapterContext): Promise<WorldSessionIceResult>;
  startWithOffer?(
    context: WorldSessionAdapterContext,
    offerSdp: string,
  ): Promise<WorldSessionOfferResult>;
  createUpstreamSession?(context: WorldSessionAdapterContext): Promise<WorldSessionCreatedUpstream>;
  mintAuthToken?(
    context: WorldSessionAdapterContext,
    options: { expireTimeIso: string },
  ): Promise<WorldSessionTokenResult>;
  revokeAuthToken?(context: WorldSessionAdapterContext, tokenId: string): Promise<void>;
  heartbeat?(context: WorldSessionAdapterContext): Promise<WorldSessionHeartbeatResult>;
  teardown(context: WorldSessionAdapterContext): Promise<WorldSessionTeardownResult>;
  pollBilling?(context: WorldSessionAdapterContext): Promise<WorldSessionBillingPollResult>;
}

export function createDefaultWorldSessionAdapters(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    connectWebSocket?: PublicWebSocketConnector;
  } = {},
): WorldSessionAdapter[] {
  return [createFalWorldSessionAdapter(options), createGoogleWorldSessionAdapter(options)];
}
