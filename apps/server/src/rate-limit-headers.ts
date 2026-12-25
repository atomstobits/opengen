import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isPublicCdnCacheablePath } from './public-http.js';

export interface RateLimitPolicySpec {
  readonly name: string;
  readonly quota: number;
  readonly windowSeconds: number;
}

export type RateLimitPolicyKey =
  | 'publicRead'
  | 'publicEstimate'
  | 'authenticatedRead'
  | 'write'
  | 'trialCredit'
  | 'worldSessionCreate'
  | 'worldSessionSignal';

export interface RateLimitHeaderOptions {
  now?: () => number;
  maxTrackedClients?: number;
  policies?: Partial<Record<RateLimitPolicyKey, RateLimitPolicySpec>>;
}

export const DEFAULT_RATE_LIMIT_POLICIES: Readonly<
  Record<RateLimitPolicyKey, RateLimitPolicySpec>
> = Object.freeze({
  publicRead: Object.freeze({ name: 'public-read', quota: 300, windowSeconds: 60 }),
  publicEstimate: Object.freeze({ name: 'public-estimate', quota: 120, windowSeconds: 60 }),
  authenticatedRead: Object.freeze({ name: 'v1-read', quota: 120, windowSeconds: 60 }),
  write: Object.freeze({ name: 'v1-write', quota: 60, windowSeconds: 60 }),
  trialCredit: Object.freeze({ name: 'trial-credit', quota: 30, windowSeconds: 60 }),
  worldSessionCreate: Object.freeze({ name: 'world-session-create', quota: 15, windowSeconds: 60 }),
  worldSessionSignal: Object.freeze({ name: 'world-session-signal', quota: 30, windowSeconds: 60 }),
});

const SAFE_POLICY_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function sanitizePolicyName(name: string): string {
  return SAFE_POLICY_NAME.test(name) ? name : 'default';
}

/**
 * Formats an IETF RFC structured-field `RateLimit-Policy` header:
 * `"<policy>";q=<quota>;w=<windowSeconds>`.
 */
export function formatRateLimitPolicyHeader(policy: RateLimitPolicySpec): string {
  const safeName = sanitizePolicyName(policy.name);
  const quota = Math.max(1, Math.floor(policy.quota));
  const windowSeconds = Math.max(1, Math.floor(policy.windowSeconds));
  return `"${safeName}";q=${quota};w=${windowSeconds}`;
}

/**
 * Formats an IETF RFC structured-field `RateLimit` header:
 * `"<policy>";r=<remaining>;t=<resetSeconds>`.
 */
export function formatRateLimitHeader(
  name: string,
  remaining: number,
  resetSeconds: number,
): string {
  const safeName = sanitizePolicyName(name);
  const safeRemaining = Math.max(0, Math.floor(remaining));
  const safeReset = Math.max(0, Math.floor(resetSeconds));
  return `"${safeName}";r=${safeRemaining};t=${safeReset}`;
}

function parseHeaderInt(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
    }
  }
  return undefined;
}

function hasPublicCacheControl(header: unknown): boolean {
  return typeof header === 'string' && /(?:^|,)\s*public\s*(?:,|$)/i.test(header);
}

function hasPrivateOrNoStoreCacheControl(header: unknown): boolean {
  return typeof header === 'string' && /(?:^|,)\s*(?:no-store|private)\s*(?:,|$)/i.test(header);
}

function selectPolicy(
  pathname: string,
  method: string,
  hasAuthOrCookie: boolean,
  policies: Record<RateLimitPolicyKey, RateLimitPolicySpec>,
): RateLimitPolicySpec {
  if (pathname === '/v1/billing/trial-credit') {
    return policies.trialCredit;
  }
  if (pathname === '/v1/world-sessions' && method === 'POST') {
    return policies.worldSessionCreate;
  }
  if (/^\/v1\/world-sessions\/[^/]+\/signal$/.test(pathname) && method === 'POST') {
    return policies.worldSessionSignal;
  }
  if (pathname === '/v1/pricing/estimate' && method === 'POST') {
    return policies.publicEstimate;
  }
  if (method === 'GET' || method === 'HEAD') {
    return hasAuthOrCookie ? policies.authenticatedRead : policies.publicRead;
  }
  return policies.write;
}

function callerFingerprint(request: FastifyRequest): string {
  const auth =
    typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
  const sessionCookie =
    typeof request.cookies?.og_session === 'string' ? request.cookies.og_session : '';
  const seed = auth
    ? `auth:${auth}`
    : sessionCookie
      ? `session:${sessionCookie}`
      : `ip:${request.ip || 'unknown'}`;
  return createHash('sha256').update(seed).digest('hex').slice(0, 16);
}

interface AdvisoryWindow {
  count: number;
  resetAtMs: number;
}

function isRateLimitAnnotatedPath(pathname: string): boolean {
  return (
    pathname === '/v1' ||
    pathname.startsWith('/v1/') ||
    pathname === '/openapi.json' ||
    pathname === '/health'
  );
}

/**
 * Registers standard RFC `RateLimit-Policy` and `RateLimit` headers on `/v1`, `/v1/*`,
 * `/openapi.json`, and `/health` REST API responses without altering `Cache-Control`,
 * `Retry-After`, or CORS semantics.
 *
 * - When a route-specific rate limiter (such as `@fastify/rate-limit` on `/v1/billing/trial-credit`)
 *   sets `x-ratelimit-*` headers, the real enforced quota/remaining/reset counts are emitted verbatim.
 * - On `429 Too Many Requests`, `r=0` and `t=<Retry-After>` are emitted while preserving `Retry-After`.
 * - On unauthenticated public CDN-cacheable `GET`/`HEAD` responses (`/openapi.json`, `/v1/models*`,
 *   `/v1/collections*`, `/v1/routes`, `/v1/pricing`), stateless documented policy headers are emitted
 *   so zero per-caller state can ever leak into a shared CDN cache.
 * - On non-cacheable authenticated, mutating, error, or `/health` responses (already `no-store`),
 *   a bounded in-memory advisory window reports remaining quota and reset seconds so agents can self-throttle.
 */
export function registerRateLimitHeaders(
  app: FastifyInstance,
  options: RateLimitHeaderOptions = {},
): void {
  const now = options.now ?? Date.now;
  const maxTrackedClients = Math.max(64, Math.floor(options.maxTrackedClients ?? 10_000));
  const policies: Record<RateLimitPolicyKey, RateLimitPolicySpec> = {
    publicRead: options.policies?.publicRead ?? DEFAULT_RATE_LIMIT_POLICIES.publicRead,
    publicEstimate: options.policies?.publicEstimate ?? DEFAULT_RATE_LIMIT_POLICIES.publicEstimate,
    authenticatedRead:
      options.policies?.authenticatedRead ?? DEFAULT_RATE_LIMIT_POLICIES.authenticatedRead,
    write: options.policies?.write ?? DEFAULT_RATE_LIMIT_POLICIES.write,
    trialCredit: options.policies?.trialCredit ?? DEFAULT_RATE_LIMIT_POLICIES.trialCredit,
    worldSessionCreate:
      options.policies?.worldSessionCreate ?? DEFAULT_RATE_LIMIT_POLICIES.worldSessionCreate,
    worldSessionSignal:
      options.policies?.worldSessionSignal ?? DEFAULT_RATE_LIMIT_POLICIES.worldSessionSignal,
  };

  const windows = new Map<string, AdvisoryWindow>();

  const recordAdvisoryHit = (
    policy: RateLimitPolicySpec,
    fingerprint: string,
    currentMs: number,
  ): { remaining: number; resetSeconds: number } => {
    const windowMs = Math.max(1, Math.floor(policy.windowSeconds)) * 1000;
    const key = `${policy.name}:${fingerprint}`;
    const existing = windows.get(key);

    if (existing && existing.resetAtMs > currentMs) {
      existing.count += 1;
      const remaining = Math.max(0, Math.floor(policy.quota) - existing.count);
      const resetSeconds = Math.max(1, Math.ceil((existing.resetAtMs - currentMs) / 1000));
      return { remaining, resetSeconds };
    }

    if (windows.size >= maxTrackedClients) {
      for (const [entryKey, entry] of windows) {
        if (entry.resetAtMs <= currentMs) {
          windows.delete(entryKey);
        }
      }
      if (windows.size >= maxTrackedClients) {
        const oldestKey = windows.keys().next().value;
        if (oldestKey !== undefined) windows.delete(oldestKey);
      }
    }

    const resetAtMs = currentMs + windowMs;
    windows.set(key, { count: 1, resetAtMs });
    return {
      remaining: Math.max(0, Math.floor(policy.quota) - 1),
      resetSeconds: Math.max(1, Math.floor(policy.windowSeconds)),
    };
  };

  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.sent || reply.raw.headersSent) return payload;
    const pathname = request.url.split('?')[0] ?? '';
    if (!isRateLimitAnnotatedPath(pathname)) return payload;
    if (request.method === 'OPTIONS') return payload;

    const hasPolicyHeader = reply.getHeader('ratelimit-policy') !== undefined;
    const hasRateLimitHeader = reply.getHeader('ratelimit') !== undefined;
    if (hasPolicyHeader && hasRateLimitHeader) return payload;

    const hasAuthOrCookie =
      request.headers.authorization !== undefined || request.headers.cookie !== undefined;
    const hasSetCookie = reply.getHeader('set-cookie') !== undefined;
    const policy = selectPolicy(pathname, request.method, hasAuthOrCookie, policies);

    const enforcedLimit = parseHeaderInt(reply.getHeader('x-ratelimit-limit'));
    const enforcedRemaining = parseHeaderInt(reply.getHeader('x-ratelimit-remaining'));
    const enforcedReset = parseHeaderInt(reply.getHeader('x-ratelimit-reset'));
    const retryAfter = parseHeaderInt(reply.getHeader('retry-after'));

    let effectivePolicy: RateLimitPolicySpec = policy;
    let remaining: number;
    let resetSeconds: number;

    if (enforcedLimit !== undefined && enforcedLimit > 0) {
      const effectiveWindow = Math.max(policy.windowSeconds, enforcedReset ?? 0, retryAfter ?? 0);
      effectivePolicy = {
        name: policy.name,
        quota: enforcedLimit,
        windowSeconds: effectiveWindow,
      };
      remaining =
        reply.statusCode === 429 ? 0 : Math.min(enforcedLimit, enforcedRemaining ?? enforcedLimit);
      resetSeconds =
        reply.statusCode === 429
          ? (retryAfter ?? enforcedReset ?? effectiveWindow)
          : (enforcedReset ?? effectiveWindow);
    } else if (reply.statusCode === 429) {
      remaining = 0;
      resetSeconds = retryAfter ?? policy.windowSeconds;
    } else {
      const cacheControl = reply.getHeader('cache-control');
      const isPublicCacheable =
        !hasAuthOrCookie &&
        !hasSetCookie &&
        (request.method === 'GET' || request.method === 'HEAD') &&
        reply.statusCode === 200 &&
        !hasPrivateOrNoStoreCacheControl(cacheControl) &&
        (isPublicCdnCacheablePath(pathname) || hasPublicCacheControl(cacheControl));

      if (isPublicCacheable) {
        // Never embed caller-specific remaining counts inside a shared CDN-cacheable response.
        remaining = policy.quota;
        resetSeconds = policy.windowSeconds;
      } else {
        const snapshot = recordAdvisoryHit(policy, callerFingerprint(request), now());
        remaining = snapshot.remaining;
        resetSeconds = snapshot.resetSeconds;
      }
    }

    if (!hasPolicyHeader) {
      reply.header('RateLimit-Policy', formatRateLimitPolicyHeader(effectivePolicy));
    }
    if (!hasRateLimitHeader) {
      reply.header(
        'RateLimit',
        formatRateLimitHeader(effectivePolicy.name, remaining, resetSeconds),
      );
    }

    return payload;
  });
}
