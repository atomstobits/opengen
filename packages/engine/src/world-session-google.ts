import type { Deployment, Route } from '@media-router/contracts';
import { SubmissionRejected, SubmissionUnknown } from './adapters.js';
import { observedGoogleWorldCostMicros } from './google-usage.js';
import { pollProviderJson, providerJson, submitProviderJson } from './provider-http.js';
import {
  createPublicPinnedWebSocket,
  WebSocketHandshakeError,
  type PublicWebSocketConnector,
} from './public-websocket.js';
import type {
  WorldSessionAdapter,
  WorldSessionAdapterContext,
  WorldSessionBillingPollResult,
  WorldSessionCreatedUpstream,
  WorldSessionTeardownResult,
  WorldSessionTokenResult,
} from './world-session-adapters.js';

const GOOGLE_API_ORIGIN = 'https://generativelanguage.googleapis.com';
export const GOOGLE_GENIE_API_REVISION = '2026-05-20';
export const GOOGLE_GENIE_LIVE_WS_URL =
  'wss://generativelanguage.googleapis.com/v1beta/interactions/live';
const SUPPORTED_GOOGLE_WORLD_MODELS = new Set(['genie-4']);
const DEFAULT_GENIE_TIER1_MAX_CONCURRENT = 2;
const GOOGLE_WS_TEARDOWN_CONNECT_TIMEOUT_MS = 8_000;
const GOOGLE_WS_TEARDOWN_ACK_TIMEOUT_MS = 4_000;
/** Google stops every Genie 4 session after 120 seconds. */
const GENIE_HARD_CAP_MS = 120_000;
const SAFE_ERROR_CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
const TERMINAL_INTERACTION_STATUSES = new Set([
  'completed',
  'cancelled',
  'canceled',
  'failed',
  'incomplete',
  'budget_exceeded',
]);
const TERMINAL_LIVE_EVENT_TYPES = new Set([
  'interaction.completed',
  'interaction.cancelled',
  'interaction.canceled',
]);

/** Google's own statement that an interaction has ended and accepts no more input. */
export function isGoogleTerminalLiveEvent(event: Record<string, unknown>): boolean {
  return typeof event.event_type === 'string' && TERMINAL_LIVE_EVENT_TYPES.has(event.event_type);
}

function resolveGoogleApiKey(deployment: Deployment, env: NodeJS.ProcessEnv): string | null {
  const fromDeployment = deployment.credentialEnv ? env[deployment.credentialEnv]?.trim() : '';
  if (fromDeployment) return fromDeployment;
  const key = env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim();
  return key || null;
}

function parseGenieConcurrencyEnv(env: NodeJS.ProcessEnv): number {
  const raw = env.OPENGEN_GENIE_MAX_CONCURRENT?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_GENIE_TIER1_MAX_CONCURRENT;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 1_000) {
    return DEFAULT_GENIE_TIER1_MAX_CONCURRENT;
  }
  return parsed;
}

function assertGoogleOrigin(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.origin !== GOOGLE_API_ORIGIN) {
    throw new SubmissionRejected(
      'Upstream Google world URL is outside the allowlisted API origin.',
    );
  }
  return parsed.href;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseLiveFrameEvents(rawText: string): Record<string, unknown>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return [];
  }
  if (!isPlainRecord(parsed)) return [];
  return Array.isArray(parsed.events) ? parsed.events.filter(isPlainRecord) : [parsed];
}

/**
 * Google DeepMind Genie 4 (`v1beta/interactions`) real-time interactive world adapter.
 *
 * Security & billing safety:
 * - Creates interactions and mints single-session ephemeral `auth_tokens` strictly server-side
 *   using frozen `GEMINI_API_KEY` / workspace BYOK keys — the browser NEVER sees the API key.
 * - Binds a hard `expire_time` onto minted ephemeral auth tokens.
 * - Enforces explicit non-destructive server-side teardown across REST `/cancel`, authoritative
 *   `GET` status inspection, and Live WebSocket `interaction.connect` + `interaction.complete`
 *   (falling back to `interaction.cancel` on WS error) so billing evidence stays intact on Google
 *   while halting Genie 4 server-side frame billing even after browser tab or WebRTC disconnect.
 * - Settles authoritatively via `GET /v1beta/interactions/{id}` + `observedGoogleWorldCostMicros`.
 */
export function createGoogleWorldSessionAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    connectWebSocket?: PublicWebSocketConnector;
  } = {},
): WorldSessionAdapter {
  const defaultEnv = options.env ?? process.env;
  const request = options.fetch ?? fetch;
  const connectWebSocket = options.connectWebSocket ?? createPublicPinnedWebSocket();

  function authHeaders(deployment: Deployment, env: NodeJS.ProcessEnv): Record<string, string> {
    const key = resolveGoogleApiKey(deployment, env);
    if (!key) {
      throw new SubmissionRejected('Configure GEMINI_API_KEY to start Google Genie 4 sessions.');
    }
    return {
      'x-goog-api-key': key,
      'api-revision': GOOGLE_GENIE_API_REVISION,
    };
  }

  async function inspectInteraction(
    interactionId: string,
    headers: Record<string, string>,
  ): Promise<
    | { kind: 'not_found'; httpStatus: 404 }
    | { kind: 'ok'; httpStatus: number; status: string; body: Record<string, unknown> }
    | { kind: 'error'; httpStatus: number | null; retryable: boolean }
  > {
    const url = assertGoogleOrigin(
      `${GOOGLE_API_ORIGIN}/v1beta/interactions/${encodeURIComponent(interactionId)}`,
    );
    let httpStatus: number | null = null;
    try {
      const response = await request(url, {
        method: 'GET',
        redirect: 'error',
        headers: { ...headers, Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      httpStatus = response.status;
      if (response.status === 404) {
        await response.body?.cancel().catch(() => {});
        return { kind: 'not_found', httpStatus: 404 };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return {
          kind: 'error',
          httpStatus,
          retryable: response.status >= 500 || response.status === 429,
        };
      }
      const body = await providerJson(response, 2_000_000);
      const status = typeof body.status === 'string' ? body.status.toLowerCase() : '';
      return { kind: 'ok', httpStatus, status, body };
    } catch {
      return { kind: 'error', httpStatus, retryable: true };
    }
  }

  async function completeViaLiveWebSocket(
    interactionId: string,
    headers: Record<string, string>,
    upstreamModelId: string,
  ): Promise<
    | { kind: 'terminal'; billedCostMicros: number | null; wsEventTypes: string[] }
    | { kind: 'closed'; wsEventTypes: string[]; wsErrorCode?: string }
    | { kind: 'error'; wsEventTypes: string[]; wsErrorCode?: string }
  > {
    const ackAbort = new AbortController();
    let ws: Awaited<ReturnType<PublicWebSocketConnector>>;
    try {
      ws = await connectWebSocket(
        GOOGLE_GENIE_LIVE_WS_URL,
        { ...headers },
        { timeoutMs: GOOGLE_WS_TEARDOWN_CONNECT_TIMEOUT_MS, signal: ackAbort.signal },
      );
    } catch (error) {
      // /v1beta/interactions/live is a shared endpoint (interaction ID travels in interaction.connect),
      // so any handshake failure — including 404 — cannot confirm interaction disappearance; fall back
      // to interaction-specific GET recheck.
      return {
        kind: 'error',
        wsEventTypes: [],
        ...(error instanceof WebSocketHandshakeError ? { wsErrorCode: String(error.status) } : {}),
      };
    }

    let ackTimer: ReturnType<typeof setTimeout> | null = null;
    const wsEventTypes: string[] = [];
    let wsErrorCode: string | undefined;
    const closed = () => ({
      kind: 'closed' as const,
      wsEventTypes,
      ...(wsErrorCode ? { wsErrorCode } : {}),
    });
    try {
      // Wait for Google's `interaction.connected` ack (direct or inside ServerEventBatch `{ events }`)
      // before sending `interaction.complete`, matching @google/genai live session protocol.
      ws.sendText(JSON.stringify({ event_type: 'interaction.connect', id: interactionId }));
      let completeSent = false;
      let cancelFallbackSent = false;

      const timeoutPromise = new Promise<'timeout'>((resolve) => {
        ackTimer = setTimeout(() => {
          ackAbort.abort();
          resolve('timeout');
        }, GOOGLE_WS_TEARDOWN_ACK_TIMEOUT_MS);
        ackTimer.unref?.();
      });

      const iterator = ws.messages()[Symbol.asyncIterator]();
      while (true) {
        const nextPromise = iterator.next();
        nextPromise.catch(() => {});
        const next = await Promise.race([nextPromise, timeoutPromise]);
        if (next === 'timeout' || next.done) {
          return closed();
        }
        const msg = next.value;
        const rawText =
          msg.type === 'text'
            ? msg.data
            : (() => {
                try {
                  return new TextDecoder('utf-8', { fatal: true }).decode(msg.data);
                } catch {
                  return null;
                }
              })();
        if (rawText === null) continue;
        const events = parseLiveFrameEvents(rawText);
        let sawConnected = false;
        let sawErrorEvent = false;
        for (const event of events) {
          const eventType = typeof event.event_type === 'string' ? event.event_type : '';
          if (eventType && wsEventTypes.length < 8) {
            wsEventTypes.push(eventType.slice(0, 48));
          }
          if (isGoogleTerminalLiveEvent(event)) {
            const cost = observedGoogleWorldCostMicros(event, upstreamModelId);
            return { kind: 'terminal', billedCostMicros: cost, wsEventTypes };
          }
          if (eventType === 'interaction.connected') {
            sawConnected = true;
          } else if (eventType === 'error') {
            sawErrorEvent = true;
            const code = isPlainRecord(event.error) ? event.error.code : undefined;
            if (SAFE_ERROR_CODE_PATTERN.test(String(code ?? ''))) wsErrorCode = String(code);
          }
        }
        if (sawConnected && !completeSent) {
          completeSent = true;
          try {
            ws.sendText(JSON.stringify({ event_type: 'interaction.complete' }));
          } catch {
            return closed();
          }
        }
        if (sawErrorEvent && !cancelFallbackSent) {
          cancelFallbackSent = true;
          if (!completeSent) {
            // Connection itself was rejected before interaction.connected; fall back to GET recheck.
            return closed();
          }
          try {
            ws.sendText(JSON.stringify({ event_type: 'interaction.cancel' }));
          } catch {
            return closed();
          }
        }
      }
    } catch {
      return closed();
    } finally {
      if (ackTimer) {
        clearTimeout(ackTimer);
        ackTimer = null;
      }
      try {
        ws.close(1000);
      } catch {
        // Ignore close errors during teardown cleanup.
      }
    }
  }

  return {
    id: 'google',
    defaultProtocol: 'google-interactions-webrtc',
    heartbeatIntervalSeconds: 10,

    providerMaxActive(route, _deployment, env): number | null {
      if (route.upstreamModelId === 'genie-4') {
        return parseGenieConcurrencyEnv(env);
      }
      return null;
    },

    maxUpstreamLifetimeMs(route): number | null {
      return route.upstreamModelId === 'genie-4' ? GENIE_HARD_CAP_MS : null;
    },

    isConfigured(route: Route, deployment: Deployment, env = defaultEnv): boolean {
      return (
        route.adapter === 'google' &&
        deployment.providerId === 'google' &&
        route.operations.includes('world-session') &&
        SUPPORTED_GOOGLE_WORLD_MODELS.has(route.upstreamModelId) &&
        resolveGoogleApiKey(deployment, env) !== null
      );
    },

    preflight({ route, deployment, input }): string | null {
      if (
        route.adapter !== 'google' ||
        deployment.providerId !== 'google' ||
        !SUPPORTED_GOOGLE_WORLD_MODELS.has(route.upstreamModelId)
      ) {
        return 'Unsupported Google Genie world model or deployment.';
      }
      if (input.operation !== 'world-session') {
        return 'Google Genie world adapter handles world-session operations only.';
      }
      const maxDur = input.input.maxDurationSeconds;
      if (maxDur !== undefined && (!Number.isInteger(maxDur) || maxDur < 1 || maxDur > 120)) {
        return 'Google Genie 4 sessions support a hard maximum duration of 1–120 seconds.';
      }
      return null;
    },

    async createUpstreamSession(
      context: WorldSessionAdapterContext,
    ): Promise<WorldSessionCreatedUpstream> {
      const headers = authHeaders(context.deployment, context.env);
      const url = assertGoogleOrigin(`${GOOGLE_API_ORIGIN}/v1beta/interactions`);
      const body = await submitProviderJson(
        request,
        'Google Genie 4',
        url,
        headers,
        { model: context.route.upstreamModelId },
        { timeoutMs: 20_000, maxBytes: 1_000_000 },
      );
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        throw new SubmissionUnknown('Google Genie 4 did not return an interaction ID.');
      }
      return { upstreamSessionId: id, upstreamRequestId: id };
    },

    async mintAuthToken(
      context: WorldSessionAdapterContext,
      { expireTimeIso }: { expireTimeIso: string },
    ): Promise<WorldSessionTokenResult> {
      const interactionId = context.upstreamSessionId?.trim();
      if (!interactionId) {
        throw new SubmissionRejected('Cannot mint Genie 4 auth token before interaction exists.');
      }
      const headers = authHeaders(context.deployment, context.env);
      const url = assertGoogleOrigin(
        `${GOOGLE_API_ORIGIN}/v1beta/interactions/${encodeURIComponent(interactionId)}/auth_tokens`,
      );
      const body = await submitProviderJson(
        request,
        'Google Genie 4 auth token',
        url,
        headers,
        { expire_time: expireTimeIso },
        { timeoutMs: 15_000, maxBytes: 256_000 },
      );
      const token = typeof body.auth_token === 'string' ? body.auth_token.trim() : '';
      if (!token) {
        throw new SubmissionUnknown('Google Genie 4 did not return an ephemeral auth token.');
      }
      const expiresAt =
        typeof body.expires_at === 'string' && Number.isFinite(Date.parse(body.expires_at))
          ? new Date(body.expires_at).toISOString()
          : expireTimeIso;
      return {
        ephemeralToken: token,
        tokenExpiresAt: expiresAt,
      };
    },

    async revokeAuthToken(context: WorldSessionAdapterContext, tokenId: string): Promise<void> {
      const interactionId = context.upstreamSessionId?.trim();
      const trimmedToken = tokenId.trim().replace(/^auth_tokens\//, '');
      if (!interactionId || !trimmedToken) return;
      const headers = authHeaders(context.deployment, context.env);
      const url = assertGoogleOrigin(
        `${GOOGLE_API_ORIGIN}/v1beta/interactions/${encodeURIComponent(interactionId)}/auth_tokens/${encodeURIComponent(trimmedToken)}`,
      );
      try {
        const res = await request(url, {
          method: 'DELETE',
          redirect: 'error',
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        await res.body?.cancel().catch(() => {});
      } catch {
        // Best-effort revocation; server-side interaction cancel remains authoritative.
      }
    },

    async teardown(context: WorldSessionAdapterContext): Promise<WorldSessionTeardownResult> {
      const interactionId = context.upstreamSessionId?.trim();
      if (!interactionId) return { confirmed: true };
      const headers = authHeaders(context.deployment, context.env);
      const url = assertGoogleOrigin(
        `${GOOGLE_API_ORIGIN}/v1beta/interactions/${encodeURIComponent(interactionId)}/cancel`,
      );
      let cancelRejected4xx = false;
      let cancelStatus: number | null = null;
      try {
        // Match @google/genai@3.12.0 cancelInteractionById: POST with no body and no Content-Type.
        const response = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers: { ...headers, Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        });
        cancelStatus = response.status;
        if (response.status === 404) {
          await response.body?.cancel().catch(() => {});
          return { confirmed: true };
        }
        if (response.ok) {
          let billedCostMicros: number | null = null;
          try {
            const body = await providerJson(response, 1_000_000);
            billedCostMicros = observedGoogleWorldCostMicros(body, context.route.upstreamModelId);
          } catch {
            // Usage will be fetched on the subsequent GET poll.
          }
          return {
            confirmed: true,
            ...(billedCostMicros !== null
              ? { billedCostMicros, supplierCostMicros: billedCostMicros }
              : {}),
          };
        }
        await response.body?.cancel().catch(() => {});
        if (response.status >= 500 || response.status === 429) {
          return { confirmed: false, retryable: true };
        }
        // REST /cancel applies only to running background interactions per @google/genai@3.12.0;
        // live, unstarted idle, or already-ended Genie 4 interactions return 4xx (e.g. 400/409/412/422).
        cancelRejected4xx = true;
      } catch {
        return { confirmed: false, retryable: true };
      }

      if (!cancelRejected4xx) {
        return { confirmed: false, retryable: true };
      }

      // Step 2: Inspect authoritative interaction state via GET /v1beta/interactions/{id}.
      const inspected = await inspectInteraction(interactionId, headers);
      if (inspected.kind === 'not_found') {
        return { confirmed: true };
      }
      if (inspected.kind === 'error' && !inspected.retryable) {
        console.warn(
          JSON.stringify({
            event: 'world_session.google_teardown_incomplete',
            sessionId: context.sessionId,
            cancelStatus,
            getStatus: inspected.httpStatus,
            interactionStatus: null,
            hasUsage: false,
            wsOutcome: 'skipped',
          }),
        );
        return { confirmed: false, retryable: false };
      }

      // A status Google cannot report (5xx, 429, unreadable body) says nothing about the session, so
      // it is treated like a live one: only the live connection below can still end it.
      const observedCost =
        inspected.kind === 'ok'
          ? observedGoogleWorldCostMicros(inspected.body, context.route.upstreamModelId)
          : null;
      if (inspected.kind === 'ok' && TERMINAL_INTERACTION_STATUSES.has(inspected.status)) {
        return {
          confirmed: true,
          ...(observedCost !== null
            ? { billedCostMicros: observedCost, supplierCostMicros: observedCost }
            : {}),
        };
      }

      // Step 3: Non-terminal interaction (idle/queued/in_progress/active/requires_action):
      // dial /v1beta/interactions/live, send interaction.connect, await interaction.connected,
      // then send interaction.complete (falling back to interaction.cancel on WS error), wait
      // briefly for terminal ack, and re-verify via GET.
      // Never call destructive DELETE here so Google's interaction & usage evidence stays intact.
      const wsResult = await completeViaLiveWebSocket(
        interactionId,
        headers,
        context.route.upstreamModelId,
      );
      if (wsResult.kind === 'terminal') {
        if (wsResult.billedCostMicros !== null) {
          return {
            confirmed: true,
            billedCostMicros: wsResult.billedCostMicros,
            supplierCostMicros: wsResult.billedCostMicros,
          };
        }
        const postWs = await inspectInteraction(interactionId, headers);
        if (postWs.kind === 'ok') {
          const postCost = observedGoogleWorldCostMicros(
            postWs.body,
            context.route.upstreamModelId,
          );
          if (postCost !== null) {
            return {
              confirmed: true,
              billedCostMicros: postCost,
              supplierCostMicros: postCost,
            };
          }
        }
        return { confirmed: true };
      }

      const recheck = await inspectInteraction(interactionId, headers);
      if (recheck.kind === 'not_found') {
        return { confirmed: true };
      }
      if (recheck.kind === 'ok') {
        const recheckCost = observedGoogleWorldCostMicros(
          recheck.body,
          context.route.upstreamModelId,
        );
        if (TERMINAL_INTERACTION_STATUSES.has(recheck.status)) {
          return {
            confirmed: true,
            ...(recheckCost !== null
              ? { billedCostMicros: recheckCost, supplierCostMicros: recheckCost }
              : {}),
          };
        }
      }
      console.warn(
        JSON.stringify({
          event: 'world_session.google_teardown_incomplete',
          sessionId: context.sessionId,
          cancelStatus,
          getStatus: inspected.httpStatus,
          interactionStatus: inspected.kind === 'ok' ? inspected.status || null : null,
          hasUsage:
            inspected.kind === 'ok' &&
            (observedCost !== null || isPlainRecord(inspected.body.usage)),
          wsOutcome: wsResult.kind,
          wsEventTypes: wsResult.wsEventTypes,
          ...(wsResult.wsErrorCode ? { wsErrorCode: wsResult.wsErrorCode } : {}),
          recheckStatus: recheck.httpStatus,
          recheckInteractionStatus: recheck.kind === 'ok' ? recheck.status || null : null,
        }),
      );
      return { confirmed: false, retryable: true };
    },

    async pollBilling(context: WorldSessionAdapterContext): Promise<WorldSessionBillingPollResult> {
      const interactionId = context.upstreamSessionId?.trim();
      if (!interactionId) return { status: 'unavailable' };
      const headers = authHeaders(context.deployment, context.env);
      const url = assertGoogleOrigin(
        `${GOOGLE_API_ORIGIN}/v1beta/interactions/${encodeURIComponent(interactionId)}`,
      );
      try {
        const body = await pollProviderJson(request, 'Google Genie 4', url, headers, 2_000_000);
        const status = typeof body.status === 'string' ? body.status.toLowerCase() : '';
        if (
          status === 'in_progress' ||
          status === 'active' ||
          status === 'running' ||
          status === 'queued' ||
          status === 'idle'
        ) {
          return { status: 'pending' };
        }
        const costMicros = observedGoogleWorldCostMicros(body, context.route.upstreamModelId);
        if (costMicros === null) return { status: 'pending' };
        return {
          status: 'settled',
          billedCostMicros: costMicros,
          supplierCostMicros: costMicros,
        };
      } catch {
        return { status: 'pending' };
      }
    },
  };
}
