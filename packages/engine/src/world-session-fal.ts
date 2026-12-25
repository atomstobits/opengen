import {
  resolveRouteUpstreamModelId,
  type Deployment,
  type Route,
  type WorldSessionIceServer,
} from '@media-router/contracts';
import { SubmissionRejected, SubmissionUnknown } from './adapters.js';
import { observedFalBillingEventCosts } from './fal.js';
import { pollProviderJson, providerJson, providerObject } from './provider-http.js';
import type {
  WorldSessionAdapter,
  WorldSessionAdapterContext,
  WorldSessionBillingPollResult,
  WorldSessionHeartbeatResult,
  WorldSessionIceResult,
  WorldSessionOfferResult,
  WorldSessionTeardownResult,
} from './world-session-adapters.js';

const WMA_ORIGIN = 'https://wma.fal.run';
const FAL_RUN_ORIGIN = 'https://fal.run';
const FAL_API_ORIGIN = 'https://api.fal.ai';
const FALLBACK_STUN: WorldSessionIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const SAFE_APP_ID = /^[a-z0-9][a-z0-9._-]{0,80}(?:\/[a-z0-9][a-z0-9._-]{0,80}){1,4}$/i;

function resolveFalKey(deployment: Deployment, env: NodeJS.ProcessEnv): string | null {
  const fromDeployment = deployment.credentialEnv ? env[deployment.credentialEnv]?.trim() : '';
  if (fromDeployment) return fromDeployment;
  const fallback = env.FAL_KEY?.trim();
  return fallback || null;
}

function resolveFalBillingKey(env: NodeJS.ProcessEnv): string | null {
  const key = env.FAL_BILLING_KEY?.trim();
  return key || null;
}

function resolveSafeFalAppId(route: Route): string | null {
  const appId = resolveRouteUpstreamModelId(route, 'world-session').trim();
  if (!appId || appId.includes('..') || !SAFE_APP_ID.test(appId)) return null;
  return appId;
}

function assertAllowedOrigin(url: string, allowedOrigins: readonly string[]): string {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !allowedOrigins.includes(parsed.origin)) {
    throw new SubmissionRejected(
      'Upstream world session URL is outside the allowlisted provider origin.',
    );
  }
  return parsed.href;
}

function normalizeIceServers(raw: unknown): WorldSessionIceServer[] {
  if (!Array.isArray(raw)) return [];
  const servers: WorldSessionIceServer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const urls = obj.urls;
    let validUrls: string | string[] | null = null;
    if (typeof urls === 'string' && /^(?:stuns?|turns?):/i.test(urls.trim())) {
      validUrls = urls.trim();
    } else if (
      Array.isArray(urls) &&
      urls.length > 0 &&
      urls.every((u) => typeof u === 'string' && /^(?:stuns?|turns?):/i.test(u.trim()))
    ) {
      validUrls = urls.map((u) => (u as string).trim());
    }
    if (!validUrls) continue;
    const server: WorldSessionIceServer = { urls: validUrls };
    if (typeof obj.username === 'string' && obj.username.length <= 512) {
      server.username = obj.username;
    }
    if (typeof obj.credential === 'string' && obj.credential.length <= 2048) {
      server.credential = obj.credential;
    }
    servers.push(server);
    if (servers.length >= 16) break;
  }
  return servers;
}

/**
 * fal Worlds WMA (World Model Accelerator) real-time WebRTC signaling broker adapter.
 *
 * Strictly proxies ONLY the 3 allowlisted WMA routes on `https://wma.fal.run`
 * (`/ice`, `/session`, `/session/heartbeat`) plus `https://fal.run/<appId>/ice` fallback
 * using server-held `FAL_KEY` / workspace BYOK keys — the browser never sees provider keys.
 * Stopping server-side heartbeat forwarding is the hard kill switch on WMA sessions.
 */
export function createFalWorldSessionAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
  } = {},
): WorldSessionAdapter {
  const defaultEnv = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function authHeaders(deployment: Deployment, env: NodeJS.ProcessEnv): Record<string, string> {
    const key = resolveFalKey(deployment, env);
    if (!key) throw new SubmissionRejected('Configure FAL_KEY to start fal Worlds sessions.');
    return {
      Authorization: `Key ${key}`,
      'Content-Type': 'application/json',
    };
  }

  return {
    id: 'fal',
    defaultProtocol: 'fal-wma-webrtc-proxy',
    heartbeatIntervalSeconds: 5,

    isConfigured(route, deployment, env = defaultEnv): boolean {
      return (
        route.adapter === 'fal' &&
        deployment.providerId === 'fal' &&
        route.operations.includes('world-session') &&
        resolveSafeFalAppId(route) !== null &&
        resolveFalKey(deployment, env) !== null
      );
    },

    preflight({ route, deployment, input }): string | null {
      if (route.adapter !== 'fal' || deployment.providerId !== 'fal') {
        return 'Unsupported fal Worlds deployment.';
      }
      if (input.operation !== 'world-session') {
        return 'fal WMA world session adapter handles world-session operations only.';
      }
      if (!resolveSafeFalAppId(route)) {
        return 'Unsupported fal WMA upstream application ID.';
      }
      return null;
    },

    async fetchIce(context: WorldSessionAdapterContext): Promise<WorldSessionIceResult> {
      const appId = resolveSafeFalAppId(context.route);
      if (!appId) throw new SubmissionRejected('Unsupported fal WMA upstream application ID.');
      const headers = authHeaders(context.deployment, context.env);

      const primaryUrl = assertAllowedOrigin(`${WMA_ORIGIN}/ice`, [WMA_ORIGIN]);
      try {
        const res = await request(primaryUrl, {
          method: 'POST',
          redirect: 'error',
          headers,
          body: JSON.stringify({ app_id: appId }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          const body = await providerJson(res, 256_000);
          const status = typeof body.status === 'string' ? body.status : undefined;
          const iceServers = normalizeIceServers(body.ice_servers);
          if (status !== 'app_managed' && iceServers.length > 0) {
            return { iceServers, ...(status ? { status } : {}) };
          }
        } else {
          await res.body?.cancel().catch(() => {});
        }
      } catch {
        // Fall through to app-managed ICE endpoint and then public STUN fallback.
      }

      const fallbackUrl = assertAllowedOrigin(`${FAL_RUN_ORIGIN}/${appId}/ice`, [FAL_RUN_ORIGIN]);
      try {
        const res = await request(fallbackUrl, {
          method: 'POST',
          redirect: 'error',
          headers,
          body: JSON.stringify({}),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          const body = await providerJson(res, 256_000);
          const iceServers = normalizeIceServers(body.ice_servers);
          if (iceServers.length > 0) {
            return { iceServers, status: 'app_managed' };
          }
        } else {
          await res.body?.cancel().catch(() => {});
        }
      } catch {
        // Fall through to public STUN fallback.
      }

      return { iceServers: FALLBACK_STUN, status: 'fallback_stun' };
    },

    async startWithOffer(
      context: WorldSessionAdapterContext,
      offerSdp: string,
    ): Promise<WorldSessionOfferResult> {
      const appId = resolveSafeFalAppId(context.route);
      if (!appId) throw new SubmissionRejected('Unsupported fal WMA upstream application ID.');
      const headers = authHeaders(context.deployment, context.env);
      const url = assertAllowedOrigin(`${WMA_ORIGIN}/session`, [WMA_ORIGIN]);

      let response: Response;
      try {
        response = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers,
          body: JSON.stringify({
            app_id: appId,
            sdp: offerSdp,
            type: 'offer',
          }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new SubmissionUnknown('fal WMA session handshake could not be confirmed.');
      }

      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      ) {
        await response.body?.cancel().catch(() => {});
        throw new SubmissionRejected(`fal WMA rejected session offer (HTTP ${response.status}).`);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SubmissionUnknown(`fal WMA session offer failed (HTTP ${response.status}).`);
      }

      const falRequestIdHeader = response.headers.get('x-fal-request-id')?.trim() || null;
      let body: Record<string, unknown>;
      try {
        body = await providerJson(response, 512_000);
      } catch {
        throw new SubmissionUnknown('fal WMA returned an unreadable session answer.');
      }

      const answerSdp = typeof body.sdp === 'string' ? body.sdp : '';
      const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
      if (!answerSdp.startsWith('v=0') || !sessionId) {
        throw new SubmissionUnknown(
          'fal WMA returned an incomplete SDP answer or missing session_id.',
        );
      }
      const upstreamRequestId =
        falRequestIdHeader ||
        (typeof body.request_id === 'string' && body.request_id.trim()
          ? body.request_id.trim()
          : sessionId);
      const iceServers = normalizeIceServers(body.ice_servers);
      return {
        answerSdp,
        upstreamSessionId: sessionId,
        upstreamRequestId,
        ...(iceServers.length ? { iceServers } : {}),
      };
    },

    async heartbeat(context: WorldSessionAdapterContext): Promise<WorldSessionHeartbeatResult> {
      const upstreamSessionId = context.upstreamSessionId?.trim();
      if (!upstreamSessionId) return { alive: false };
      const headers = authHeaders(context.deployment, context.env);
      const url = assertAllowedOrigin(`${WMA_ORIGIN}/session/heartbeat`, [WMA_ORIGIN]);
      try {
        const response = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers,
          body: JSON.stringify({ session_id: upstreamSessionId }),
          signal: AbortSignal.timeout(4_000),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return { alive: response.status >= 500 };
        }
        const body = providerObject(await providerJson(response, 64_000));
        return { alive: body.alive !== false };
      } catch {
        // Transient network hiccup does not immediately prove provider ended the session.
        return { alive: true };
      }
    },

    async teardown(_context: WorldSessionAdapterContext): Promise<WorldSessionTeardownResult> {
      // On fal WMA, refusing/stopping server-side `/session/heartbeat` forwarding terminates the
      // WMA bridge lease and triggers the runner's `stop_and_join` + `cap_billing` settlement.
      return { confirmed: true };
    },

    async pollBilling(context: WorldSessionAdapterContext): Promise<WorldSessionBillingPollResult> {
      const billingKey = resolveFalBillingKey(context.env);
      const requestId = context.upstreamRequestId?.trim();
      if (!billingKey || !requestId) return { status: 'unavailable' };

      const startDate = context.activatedAt
        ? new Date(context.activatedAt.getTime() - 5 * 60_000)
        : new Date(Date.now() - 60 * 60_000);
      const endDate = new Date((context.endedAt?.getTime() ?? Date.now()) + 15 * 60_000);
      const params = new URLSearchParams({
        request_id: requestId,
        start: startDate.toISOString(),
        end: endDate.toISOString(),
      });
      const url = assertAllowedOrigin(
        `${FAL_API_ORIGIN}/v1/models/billing-events?${params.toString()}`,
        [FAL_API_ORIGIN],
      );
      try {
        const body = await pollProviderJson(
          request,
          'fal billing',
          url,
          { Authorization: `Key ${billingKey}` },
          2_000_000,
        );
        const costs = observedFalBillingEventCosts(body, requestId);
        if (!costs) return { status: 'pending' };
        return {
          status: 'settled',
          billedCostMicros: costs.preDiscountMicros,
          supplierCostMicros: costs.netCostMicros,
        };
      } catch {
        return { status: 'pending' };
      }
    },
  };
}
