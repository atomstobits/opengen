import type { Deployment, Route } from '@media-router/contracts';
import { SubmissionRejected, SubmissionUnknown } from './adapters.js';
import { observedGoogleWorldCostMicros } from './google-usage.js';
import { pollProviderJson, providerJson, submitProviderJson } from './provider-http.js';
import type {
  WorldSessionAdapter,
  WorldSessionAdapterContext,
  WorldSessionBillingPollResult,
  WorldSessionCreatedUpstream,
  WorldSessionTeardownResult,
  WorldSessionTokenResult,
} from './world-session-adapters.js';

const GOOGLE_API_ORIGIN = 'https://generativelanguage.googleapis.com';
const GOOGLE_API_REVISION = '2026-05-20';
const SUPPORTED_GOOGLE_WORLD_MODELS = new Set(['genie-4']);
const DEFAULT_GENIE_TIER1_MAX_CONCURRENT = 2;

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

/**
 * Google DeepMind Genie 4 (`v1beta/interactions`) real-time interactive world adapter.
 *
 * Security & billing safety:
 * - Creates interactions and mints single-session ephemeral `auth_tokens` strictly server-side
 *   using frozen `GEMINI_API_KEY` / workspace BYOK keys — the browser NEVER sees the API key.
 * - Binds a hard `expire_time` onto minted ephemeral auth tokens.
 * - Enforces explicit server-side teardown via `POST /v1beta/interactions/{id}/cancel` because
 *   closing a browser tab or WebRTC connection does NOT halt Genie 4 server-side frame billing.
 * - Settles authoritatively via `GET /v1beta/interactions/{id}` + `observedGoogleWorldCostMicros`.
 */
export function createGoogleWorldSessionAdapter(
  options: {
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
  } = {},
): WorldSessionAdapter {
  const defaultEnv = options.env ?? process.env;
  const request = options.fetch ?? fetch;

  function authHeaders(deployment: Deployment, env: NodeJS.ProcessEnv): Record<string, string> {
    const key = resolveGoogleApiKey(deployment, env);
    if (!key) {
      throw new SubmissionRejected('Configure GEMINI_API_KEY to start Google Genie 4 sessions.');
    }
    return {
      'x-goog-api-key': key,
      'Api-Revision': GOOGLE_API_REVISION,
    };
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
      try {
        const response = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(10_000),
        });
        if (response.status === 404 || response.status === 409) {
          await response.body?.cancel().catch(() => {});
          return { confirmed: true };
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return { confirmed: false, retryable: response.status >= 500 || response.status === 429 };
        }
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
      } catch {
        return { confirmed: false, retryable: true };
      }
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
        if (status === 'in_progress' || status === 'active' || status === 'running') {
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
