import { resolveTrustedClientIp } from './client-ip.js';
import rateLimit from '@fastify/rate-limit';
import { governancePolicySchema } from './governance.js';
import { sessionRecoveryScope } from './session-recovery.js';
import { assertBrowserRecoveryScope } from './browser-recovery.js';
import { isPublicCorsPostPath } from './public-http.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import { timingSafeEqual } from 'node:crypto';
import * as oidc from 'openid-client';
import { z } from 'zod';
import {
  keyScopes,
  normalizeAlibabaEndpoint,
  resolvePublicTarget,
  AccountGovernanceStore,
  RoutingPolicyStore,
  revalidateGovernanceAuthority,
  type Principal,
  type PublicResolver,
  type KeyScope,
  type AccountStore,
  type AssetStore,
  type McpOAuthStore,
} from '@media-router/engine';
import { catalog } from '@media-router/catalog';
import { authorizationAssistant } from './mcp-authorization.js';
import { createOAuthResource } from './oauth.js';
import { missingCredentialMessage, rejectedCredentialMessage } from './unauthorized.js';
import type {
  AuthProviderExtension,
  AuthProvidersSummary,
  ServerTelemetryEvent,
} from './extensions.js';

export type { AuthProvidersSummary } from './extensions.js';

export const MAX_RETURN_TO_LENGTH = 512;
const BLOCKED_RETURN_TO_PREFIX = /^\/(?:api|auth|oauth|webhooks|v1|mcp|\.well-known)(?:\/|$)/i;

/**
 * Validates a same-origin relative return path (e.g. /playground?..., /billing, /app#...).
 * Strictly rejects protocol-relative //, external URLs, backslashes, whitespace, path traversal,
 * control characters, oversized strings, and internal API/auth/OAuth routes.
 */
export function validateSafeReturnTo(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_RETURN_TO_LENGTH)
    return null;
  if (/[\u0000-\u001f\u007f\s\\]/.test(value)) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  const rawPathname = value.split(/[?#]/)[0]!;
  if (/%(?:2f|5c|00|2e)/i.test(rawPathname)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value, 'https://opengen.invalid');
  } catch {
    return null;
  }
  if (
    parsed.origin !== 'https://opengen.invalid' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== rawPathname
  )
    return null;
  if (BLOCKED_RETURN_TO_PREFIX.test(parsed.pathname)) return null;
  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  if (normalized.length > MAX_RETURN_TO_LENGTH) return null;
  return normalized;
}

export const sessionWorkspaceSchema = z
  .object({ workspaceId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/) })
  .strict();

export interface AccountsEngine {
  accounts?: AccountStore;
  mcpOAuth?: McpOAuthStore;
  storage?: AssetStore;
  ensureWorkspace?(id: string, balance?: number): Promise<unknown>;
  creditWorkspace?(id: string, amount: number, reference: string): Promise<unknown>;
}

const unauthorized = (message = rejectedCredentialMessage) =>
  Object.assign(new Error(message), {
    statusCode: 401,
    code: 'unauthorized',
  });

const coreLoginInvalid = () =>
  Object.assign(new Error('This sign-in request is invalid or expired. Start sign-in again.'), {
    statusCode: 401,
    code: 'login_intent_invalid',
  });

export interface VerifiedOAuthCallbackError {
  kind: 'cancelled' | 'provider_error';
  error: string;
}

const OAUTH_CALLBACK_ERROR_CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/;

const OIDC_CALLBACK_CLIENT_ERROR_CODES = new Set([
  'OAUTH_INVALID_RESPONSE',
  'OAUTH_INVALID_REQUEST',
  'OAUTH_UNSUPPORTED_OPERATION',
  'OAUTH_JWT_CLAIM_COMPARISON_FAILED',
  'OAUTH_JWT_TIMESTAMP_CHECK_FAILED',
  'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED',
]);

function safeEqualUtf8(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Inspects an OAuth/OIDC authorization callback URL for a provider-reported `error`
 * parameter (RFC 6749 §4.1.2.1). Returns `null` when no `error` parameter is present.
 * When `error` is present, requires a single valid error token, no `code` parameter,
 * a constant-time `state` match against the signed login transaction, and (when sent
 * per RFC 9207) an exact `iss` match — failing closed with 401 otherwise.
 */
export function parseVerifiedOAuthCallbackError(
  callbackUrl: URL,
  expectedState: string,
  expectedIssuer?: string,
): VerifiedOAuthCallbackError | null {
  const params = callbackUrl.searchParams;
  const errors = params.getAll('error');
  if (errors.length === 0) return null;
  if (errors.length !== 1 || params.has('code')) throw coreLoginInvalid();
  const error = errors[0]!;
  if (!OAUTH_CALLBACK_ERROR_CODE_RE.test(error)) throw coreLoginInvalid();
  const states = params.getAll('state');
  if (
    states.length !== 1 ||
    !states[0] ||
    states[0].length > 512 ||
    !safeEqualUtf8(states[0], expectedState)
  ) {
    throw coreLoginInvalid();
  }
  const issuers = params.getAll('iss');
  if (issuers.length > 1) throw coreLoginInvalid();
  if (issuers.length === 1) {
    const normalizedExpected = expectedIssuer?.trim();
    if (!normalizedExpected || !safeEqualUtf8(issuers[0]!, normalizedExpected)) {
      throw coreLoginInvalid();
    }
  }
  return {
    kind: error === 'access_denied' ? 'cancelled' : 'provider_error',
    error,
  };
}

function classifyOidcCallbackError(error: unknown): never {
  if (error instanceof oidc.AuthorizationResponseError) {
    if (error.error === 'server_error' || error.error === 'temporarily_unavailable') {
      throw error;
    }
    throw unauthorized();
  }
  if (error instanceof oidc.ResponseBodyError) {
    if (
      error.status >= 400 &&
      error.status < 500 &&
      error.error !== 'server_error' &&
      error.error !== 'temporarily_unavailable'
    ) {
      throw unauthorized();
    }
    throw error;
  }
  if (
    error instanceof oidc.ClientError &&
    typeof error.code === 'string' &&
    OIDC_CALLBACK_CLIENT_ERROR_CODES.has(error.code)
  ) {
    throw unauthorized();
  }
  throw error;
}

const coreOidcTransactionSchema = z
  .object({
    verifier: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    state: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
    expires: z.number().int().positive(),
    consentRequest: z
      .string()
      .regex(/^og_req_[A-Za-z0-9_-]{43}$/)
      .nullable(),
    returnTo: z
      .string()
      .max(MAX_RETURN_TO_LENGTH)
      .refine((value) => validateSafeReturnTo(value) === value, 'Unsafe returnTo path.')
      .nullable()
      .optional(),
  })
  .strict();

function coreLoginError(error: unknown, _request: FastifyRequest, reply: FastifyReply) {
  const cause = error as { code?: string; statusCode?: number; retryAfterSeconds?: number };
  const status =
    cause.code === 'login_intent_invalid' || cause.code === 'unauthorized'
      ? 401
      : cause.statusCode === 429
        ? 429
        : [400, 403, 413, 415].includes(cause.statusCode ?? 0)
          ? cause.statusCode!
          : 503;
  const code =
    status === 401
      ? 'login_intent_invalid'
      : status === 429
        ? 'rate_limited'
        : status < 500
          ? 'invalid_request'
          : 'sign_in_unavailable';
  if (status === 401) {
    reply.clearCookie('og_oidc', { path: '/' });
    reply.clearCookie('og_mcp_consent', { path: '/' });
  }
  if (
    status === 429 &&
    typeof cause.retryAfterSeconds === 'number' &&
    Number.isSafeInteger(cause.retryAfterSeconds) &&
    cause.retryAfterSeconds > 0
  ) {
    reply.header('Retry-After', String(cause.retryAfterSeconds));
  }
  return reply
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', 'no-referrer')
    .code(status)
    .send({
      error: {
        code,
        message:
          status === 429
            ? 'Too many sign-in attempts. Wait a few minutes and try again.'
            : status < 500
              ? 'This sign-in request is invalid or expired. Start sign-in again.'
              : 'Sign-in could not be completed. Please start again.',
      },
    });
}

function deriveOidcLabel(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const explicit = env.OPENGEN_OIDC_DISPLAY_NAME?.trim();
  if (explicit && explicit.length <= 40 && !/[\u0000-\u001f\u007f]/.test(explicit)) return explicit;
  const issuer = env.OIDC_ISSUER?.trim();
  if (!issuer) return undefined;
  try {
    const host = new URL(issuer).hostname.toLowerCase();
    if (host === 'accounts.google.com') return 'Google';
    if (host === 'login.microsoftonline.com') return 'Microsoft';
    if (host === 'appleid.apple.com') return 'Apple';
  } catch {
    return undefined;
  }
  return undefined;
}

export async function registerAccounts(
  app: FastifyInstance,
  options: {
    engine?: AccountsEngine;
    apiToken?: string;
    workspaceId?: string;
    publicUrl?: string;
    env?: Readonly<Record<string, string | undefined>>;
    /** Optional DNS resolver seam for tests validating BYOK provider endpoints. */
    resolvePublicEndpoint?: PublicResolver;
    /** Optional extension for commercial auth providers, Terms assent, and post-sign-in hooks. */
    authExtension?: AuthProviderExtension;
    /** Optional fire-and-forget non-PII telemetry sink. */
    onTelemetryEvent?: (event: ServerTelemetryEvent) => void | Promise<void>;
  },
) {
  const emit = (event: ServerTelemetryEvent) => {
    try {
      void Promise.resolve(options.onTelemetryEvent?.(event)).catch(() => {
        // Async telemetry sinks must never produce unhandled rejections.
      });
    } catch {
      // Telemetry must never disrupt account routes.
    }
  };
  const env = options.env ?? process.env;
  await app.register(cookie, { secret: env.MR_SESSION_SECRET });
  const publicUrl = new URL(options.publicUrl ?? env.OPENGEN_PUBLIC_URL ?? 'http://localhost:4320');
  const secure = publicUrl.protocol === 'https:';
  const cookieOptions = {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    maxAge: 43200,
  };
  const oidcProviderEnabled = Boolean(
    env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET && env.MR_SESSION_SECRET,
  );
  const oidcLabel = oidcProviderEnabled ? deriveOidcLabel(env) : undefined;
  const extraProviders = options.authExtension?.getProviders?.(env, publicUrl) ?? {};
  const githubEnabled = Boolean(extraProviders.github);
  const emailOtpEnabled = Boolean(extraProviders.emailOtp);
  const oidcEnabled = oidcProviderEnabled || githubEnabled || emailOtpEnabled;
  const authProviders: AuthProvidersSummary = {
    oidc: oidcProviderEnabled,
    ...(oidcLabel ? { oidcLabel } : {}),
    github: githubEnabled,
    emailOtp: emailOtpEnabled,
  };

  const oauth = createOAuthResource(env);
  if (oauth && oauth.metadata.resource !== new URL('/mcp', publicUrl).href)
    throw new Error('OIDC_API_AUDIENCE must match the canonical public /mcp URL.');
  if (oidcProviderEnabled && env.MR_SESSION_SECRET!.length < 32)
    throw new Error('MR_SESSION_SECRET must contain at least 32 characters for OIDC.');
  const store = () => {
    if (!options.engine?.accounts)
      throw Object.assign(new Error('The account database is not configured.'), {
        statusCode: 503,
        code: 'database_not_configured',
      });
    return options.engine.accounts;
  };
  const bootstrap = (token: string) => {
    if (!options.apiToken) return false;
    const a = Buffer.from(token),
      b = Buffer.from(options.apiToken);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const authenticate = async (
    request: Pick<FastifyRequest, 'headers' | 'cookies'>,
    scope: KeyScope | null = 'read',
  ): Promise<Principal> => {
    const header = request.headers.authorization;
    const token = header?.match(/^Bearer +([^\s]+)$/i)?.[1];
    // An explicitly supplied credential must never select a different paying cookie session.
    if (header !== undefined && !token) throw unauthorized();
    let principal: Principal | null = null;
    if (token && bootstrap(token))
      principal = {
        workspaceId: options.workspaceId ?? 'local',
        scopes: [...keyScopes],
        bootstrap: true,
      };
    else if (token) {
      principal = (await options.engine?.accounts?.authenticate(token)) ?? null;
      if (!principal) principal = (await options.engine?.mcpOAuth?.authenticate(token)) ?? null;
      if (!principal && oauth && !token.startsWith('og_mcp_')) {
        try {
          const identity = await oauth.verify(token);
          principal = await store().identity(
            identity.issuer,
            identity.subject,
            identity.scopes,
            false,
          );
          principal.keyKind = 'oauth';
          principal.externalOAuth = true;
          principal.authorityExpiresAt = identity.expiresAt;
        } catch {
          throw unauthorized();
        }
      }
    } else if (request.cookies?.og_session)
      principal =
        (await options.engine?.accounts?.session(request.cookies.og_session, options.apiToken)) ??
        null;
    if (!principal) {
      if (!options.apiToken && !options.engine?.accounts)
        throw Object.assign(
          new Error('Configure database and authentication before enabling private operations.'),
          { statusCode: 503, code: 'authentication_not_configured' },
        );
      throw unauthorized(
        token || request.cookies?.og_session ? rejectedCredentialMessage : missingCredentialMessage,
      );
    }
    assertBrowserRecoveryScope(principal, request.headers);
    if (scope && !principal.scopes.includes(scope))
      throw Object.assign(new Error(`This key requires the ${scope} scope.`), {
        statusCode: 403,
        code: 'insufficient_scope',
      });
    return principal;
  };
  const originExemptPostPaths = new Set([
    '/oauth/token',
    '/oauth/register',
    '/oauth/revoke',
    ...(options.authExtension?.originExemptPostPaths ?? []),
  ]);
  app.addHook('onRequest', async (request) => {
    const pathname = request.url.split('?')[0]!;
    const publicProtocol = originExemptPostPaths.has(pathname);
    const crossOriginPublicOrBearerPost =
      request.headers.cookie === undefined && isPublicCorsPostPath(pathname);
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) &&
      !(request.method === 'POST' && (publicProtocol || crossOriginPublicOrBearerPost)) &&
      request.headers.origin &&
      request.headers.origin !== publicUrl.origin
    )
      throw Object.assign(new Error('Cross-origin mutation is not allowed.'), {
        statusCode: 403,
        code: 'origin_denied',
      });
  });
  const sessionByokDeployments = async (p: Principal): Promise<string[] | undefined> => {
    if (
      !options.engine?.accounts ||
      (!p.scopes.includes('generate') && !p.scopes.includes('connections:write'))
    ) {
      return undefined;
    }
    try {
      return (await options.engine.accounts.listConnections(p.workspaceId)).map(
        (entry) => entry.deployment_id,
      );
    } catch {
      return undefined;
    }
  };
  const sessionProfile = async (p: Principal) => {
    if (!p.identity) return undefined;
    if (p.profile) return p.profile;
    try {
      return await options.engine?.accounts?.getIdentityProfile(p.identity);
    } catch {
      return undefined;
    }
  };
  app.get('/v1/session', async (request) => {
    try {
      const p = await authenticate(request, null);
      const [byokDeploymentIds, profile] = await Promise.all([
        sessionByokDeployments(p),
        sessionProfile(p),
      ]);
      return {
        authenticated: true,
        workspaceId: p.workspaceId,
        recoveryScope: sessionRecoveryScope(p),
        membershipId: p.membershipId,
        scopes: p.scopes,
        identity: p.identity,
        ...(profile ? { profile } : {}),
        role: p.role,
        canSwitchWorkspace: p.keyKind === 'browser' && p.scopes.includes('generate'),
        isOperator: p.bootstrap === true,
        oidcEnabled,
        authProviders,
        ...(byokDeploymentIds !== undefined ? { byokDeploymentIds } : {}),
      };
    } catch {
      return { authenticated: false, oidcEnabled, authProviders };
    }
  });
  app.post('/v1/session', async (request, reply) => {
    const { token } = z
      .object({ token: z.string().min(1).max(512) })
      .strict()
      .parse(request.body);
    let principal = await authenticate(
      {
        headers: { authorization: `Bearer ${token}` },
        cookies: {},
      },
      null,
    );
    if (principal.keyKind === 'oauth' || (!principal.keyId && !principal.bootstrap))
      throw Object.assign(new Error('Use browser OIDC sign-in to create a browser session.'), {
        statusCode: 400,
      });
    const session = await store().createSession(principal, options.apiToken);
    const current = await store().session(session, options.apiToken);
    if (!current)
      throw Object.assign(
        new Error('Authorization changed before the session could be returned.'),
        {
          code: 'policy_denied',
          statusCode: 403,
        },
      );
    principal = current;
    const [byokDeploymentIds, profile] = await Promise.all([
      sessionByokDeployments(principal),
      sessionProfile(principal),
    ]);
    reply.setCookie('og_session', session, cookieOptions).header('Cache-Control', 'no-store');
    return {
      authenticated: true,
      isOperator: principal.bootstrap === true,
      identity: principal.identity,
      ...(profile ? { profile } : {}),
      role: principal.role,
      canSwitchWorkspace: principal.keyKind === 'browser' && principal.scopes.includes('generate'),
      workspaceId: principal.workspaceId,
      recoveryScope: sessionRecoveryScope(principal),
      membershipId: principal.membershipId,
      scopes: principal.scopes,
      oidcEnabled,
      authProviders,
      ...(byokDeploymentIds !== undefined ? { byokDeploymentIds } : {}),
    };
  });
  app.delete('/v1/session', async (request, reply) => {
    if (request.cookies.og_session)
      await options.engine?.accounts?.deleteSession(request.cookies.og_session);
    reply.clearCookie('og_session', { path: '/' });
    return { authenticated: false, oidcEnabled, authProviders };
  });
  app.get('/v1/workspaces', async (request) => ({
    data: await store().listWorkspaces(await authenticate(request)),
  }));
  app.post('/v1/session/workspace', async (request) => {
    const principal = await authenticate(request);
    if (!request.cookies.og_session || request.headers.authorization)
      throw Object.assign(new Error('Select a workspace through your signed-in browser session.'), {
        statusCode: 403,
        code: 'browser_session_required',
      });
    const { workspaceId } = sessionWorkspaceSchema.parse(request.body);
    const selected = await store().switchSession(
      request.cookies.og_session,
      principal,
      workspaceId,
    );
    const byokDeploymentIds = await sessionByokDeployments(selected);
    return {
      authenticated: true,
      workspaceId: selected.workspaceId,
      recoveryScope: sessionRecoveryScope(selected),
      membershipId: selected.membershipId,
      scopes: selected.scopes,
      identity: selected.identity,
      role: selected.role,
      canSwitchWorkspace: true,
      isOperator: false,
      oidcEnabled,
      authProviders,
      ...(byokDeploymentIds !== undefined ? { byokDeploymentIds } : {}),
    };
  });
  app.get('/v1/keys', async (request) => ({
    data: await store().listKeys((await authenticate(request, 'keys:write')).workspaceId),
  }));
  app.post('/v1/keys', async (request, reply) => {
    const p = await authenticate(request, 'keys:write');
    // A restricted key cannot mint a child key that escapes its policy or scope.
    if (p.policy || p.maxCostMicros !== undefined || p.monthlyCapMicros !== undefined)
      throw Object.assign(
        new Error('Use an unrestricted workspace administration session to create keys.'),
        { statusCode: 403 },
      );
    const input = z
      .object({
        name: z.string().min(1).max(80),
        scopes: z.array(z.enum(keyScopes)).min(1).max(keyScopes.length),
        policyId: z.uuid().optional(),
        monthlyCapMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        expiresAt: z.iso
          .datetime()
          .refine((v) => Date.parse(v) > Date.now(), 'Expiry must be in the future')
          .optional(),
      })
      .strict()
      .parse(request.body);
    if (input.scopes.some((s) => !p.scopes.includes(s)))
      throw Object.assign(new Error('Cannot grant scopes this key does not hold.'), {
        statusCode: 403,
      });
    reply.code(201).header('Cache-Control', 'no-store');
    const created = await new AccountGovernanceStore(store().pool).createKey(p, input);
    emit({
      name: 'api_key_created',
      distinctId: p.workspaceId,
      properties: {
        scopes: [...input.scopes].sort().join(','),
        has_spend_cap: input.monthlyCapMicros !== undefined,
        has_policy: input.policyId !== undefined,
        has_expiry: input.expiresAt !== undefined,
      },
    });
    return created;
  });
  app.delete<{ Params: { id: string } }>('/v1/keys/:id', async (request) => ({
    revoked: await new AccountGovernanceStore(store().pool).revokeKey(
      await authenticate(request, 'keys:write'),
      z.uuid().parse(request.params.id),
    ),
  }));
  app.get('/v1/policies', async (request) => ({
    data: await store().listPolicies((await authenticate(request, 'read')).workspaceId),
  }));
  app.post('/v1/policies', async (request, reply) => {
    const p = await authenticate(request, 'policies:write');
    if (p.policy || p.maxCostMicros !== undefined || p.monthlyCapMicros !== undefined)
      throw Object.assign(new Error('Restricted keys cannot administer routing policies.'), {
        statusCode: 403,
      });
    const input = z
      .object({
        name: z.string().min(1).max(80),
        policy: governancePolicySchema,
        maxCostMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      })
      .strict()
      .parse(request.body);
    reply.code(201);
    return new RoutingPolicyStore(store().pool, catalog, revalidateGovernanceAuthority).create(
      p,
      input,
    );
  });
  app.post('/v1/workspaces', async (request, reply) => {
    if (!(await authenticate(request, 'keys:write')).bootstrap)
      throw Object.assign(
        new Error('Only the installation operator can create funded workspaces.'),
        { statusCode: 403 },
      );
    const input = z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        openingBalanceMicros: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER)
          .default(0),
      })
      .strict()
      .parse(request.body);
    if (!options.engine?.ensureWorkspace)
      throw Object.assign(new Error('Database unavailable.'), { statusCode: 503 });
    reply.code(201);
    return options.engine.ensureWorkspace(input.id, input.openingBalanceMicros);
  });
  app.post<{ Params: { id: string } }>('/v1/workspaces/:id/credits', async (request) => {
    if (!(await authenticate(request, 'keys:write')).bootstrap)
      throw Object.assign(
        new Error('Only the installation operator can credit managed balances.'),
        { statusCode: 403 },
      );
    const input = z
      .object({
        amountMicros: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        reference: z.string().min(1).max(200),
      })
      .strict()
      .parse(request.body);
    if (!options.engine?.creditWorkspace)
      throw Object.assign(new Error('Database unavailable.'), { statusCode: 503 });
    return options.engine.creditWorkspace(request.params.id, input.amountMicros, input.reference);
  });
  app.get('/v1/connections', async (request) => ({
    data: await store().listConnections(
      (await authenticate(request, 'connections:write')).workspaceId,
    ),
  }));
  app.put<{ Params: { deploymentId: string } }>(
    '/v1/connections/:deploymentId',
    async (request) => {
      const p = await authenticate(request, 'connections:write');
      const deployment = catalog.deployments.find((d) => d.id === request.params.deploymentId);
      if (!deployment?.credentialEnv)
        throw Object.assign(new Error('Unknown or unsupported deployment.'), { statusCode: 404 });
      const input = z
        .object({
          apiKey: z.string().min(1).max(2000),
          endpoint: z.string().min(1).max(2048).optional(),
        })
        .strict()
        .parse(request.body);
      if (deployment.endpointEnv) {
        const endpoint = normalizeAlibabaEndpoint(input.endpoint);
        if (!endpoint)
          throw Object.assign(
            new Error(
              'This deployment requires a valid public HTTPS regional workspace endpoint URL.',
            ),
            { statusCode: 400 },
          );
        await resolvePublicTarget(endpoint, options.resolvePublicEndpoint, {
          label: 'Provider endpoint',
          allowIpLiteral: false,
        });
        await store().putConnection(p.workspaceId, deployment.id, {
          apiKey: input.apiKey,
          endpoint,
        });
      } else {
        if (input.endpoint !== undefined)
          throw Object.assign(
            new Error(
              'This deployment uses a fixed provider endpoint and does not accept a custom endpoint URL.',
            ),
            { statusCode: 400 },
          );
        await store().putConnection(p.workspaceId, deployment.id, { apiKey: input.apiKey });
      }
      emit({
        name: 'byok_connection_added',
        distinctId: p.workspaceId,
        properties: {
          deployment_id: deployment.id,
          provider_id: deployment.providerId,
        },
      });
      return { deploymentId: deployment.id, configured: true };
    },
  );
  app.delete<{ Params: { deploymentId: string } }>(
    '/v1/connections/:deploymentId',
    async (request) => ({
      deleted: await store().deleteConnection(
        (await authenticate(request, 'connections:write')).workspaceId,
        request.params.deploymentId,
      ),
    }),
  );

  // Library handles issuer validation, code exchange, PKCE, nonce and ID-token verification.
  let oidcConfig: Promise<oidc.Configuration> | undefined;
  const config = () =>
    (oidcConfig ??= oidc.discovery(
      new URL(env.OIDC_ISSUER!),
      env.OIDC_CLIENT_ID!,
      env.OIDC_CLIENT_SECRET!,
    ));
  const authenticateBrowser = (request: Pick<FastifyRequest, 'cookies'>) =>
    authenticate({ headers: {}, cookies: request.cookies }, null);
  const resolveClientIp = (request: FastifyRequest) => resolveTrustedClientIp(request, env).ip;

  const exchangeOidcCode = async (
    callbackUrl: URL,
    checks: { pkceCodeVerifier: string; expectedState: string; expectedNonce: string },
  ): Promise<Record<string, unknown> & { iss: string; sub: string }> => {
    let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
    try {
      tokens = await oidc.authorizationCodeGrant(await config(), callbackUrl, {
        pkceCodeVerifier: checks.pkceCodeVerifier,
        expectedState: checks.expectedState,
        expectedNonce: checks.expectedNonce,
        idTokenExpected: true,
      });
    } catch (error) {
      classifyOidcCallbackError(error);
    }
    const claims = tokens.claims();
    if (typeof claims?.sub !== 'string' || !claims.sub || typeof claims.iss !== 'string')
      throw unauthorized();
    return claims as Record<string, unknown> & { iss: string; sub: string };
  };

  const handledByExtension = options.authExtension?.registerLoginRoutes
    ? await options.authExtension.registerLoginRoutes({
        app,
        publicUrl,
        env,
        cookieOptions,
        engine: options.engine,
        oidcProviderEnabled,
        oidcLabel,
        authProviders,
        authenticate,
        authenticateBrowser,
        unauthorized,
        requireAccountStore: store,
        pendingMcpAuthorization: async (id: string) =>
          options.engine?.mcpOAuth?.pendingAuthorization(id),
        pendingMcpAuthorizationSummary: async (id: string) =>
          (await options.engine?.mcpOAuth?.pendingAuthorizationSummary?.(id)) ?? null,
        autoApproveMcpCombinedLogin: async (id: string, actor: Principal) =>
          (await options.engine?.mcpOAuth?.tryAutoApproveFromCombinedLogin?.(id, actor)) ?? null,
        mcpAssistant: (id: string) => authorizationAssistant(options.engine?.mcpOAuth, id),
        buildOidcAuthorizationUrl: async ({ redirectUri, state, nonce, codeChallenge }) =>
          oidc.buildAuthorizationUrl(await config(), {
            redirect_uri: redirectUri,
            scope: 'openid profile email',
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            state,
            nonce,
          }),
        exchangeOidcCallback: exchangeOidcCode,
        validateSafeReturnTo,
      })
    : false;

  if (!handledByExtension && oidcProviderEnabled) {
    await app.register(async (coreAuth) => {
      await coreAuth.register(rateLimit, {
        global: true,
        max: 60,
        timeWindow: '1 minute',
        keyGenerator: resolveClientIp,
        errorResponseBuilder: (_request, context) =>
          Object.assign(new Error('Too many sign-in attempts. Wait a few minutes and try again.'), {
            statusCode: 429,
            code: 'rate_limited',
            retryAfterSeconds: Math.max(1, Math.ceil(context.ttl / 1000)),
          }),
      });
      coreAuth.setErrorHandler(coreLoginError);

      coreAuth.get('/auth/login', async (request, reply) => {
        reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
        // Other keys are ignored: chat apps and ad networks add their own to shared links.
        const query = (request.query ?? {}) as Record<string, unknown>;
        let returnTo: string | null = null;
        if ('returnTo' in query) {
          if (typeof query.returnTo !== 'string') throw coreLoginInvalid();
          const validated = validateSafeReturnTo(query.returnTo);
          if (!validated) throw coreLoginInvalid();
          returnTo = validated;
        }
        const consentRequest = request.cookies.og_mcp_consent ?? null;
        if (
          consentRequest &&
          (!/^og_req_[A-Za-z0-9_-]{43}$/.test(consentRequest) ||
            !(await options.engine?.mcpOAuth?.pendingAuthorization(consentRequest)))
        ) {
          throw coreLoginInvalid();
        }
        const verifier = oidc.randomPKCECodeVerifier();
        const state = oidc.randomState();
        const nonce = oidc.randomNonce();
        const tx = coreOidcTransactionSchema.parse({
          verifier,
          state,
          nonce,
          expires: Date.now() + 600_000,
          consentRequest,
          returnTo,
        });
        reply.setCookie('og_oidc', Buffer.from(JSON.stringify(tx)).toString('base64url'), {
          ...cookieOptions,
          maxAge: 600,
          signed: true,
        });
        const authUrl = oidc.buildAuthorizationUrl(await config(), {
          redirect_uri: new URL('/auth/callback', publicUrl).href,
          scope: 'openid profile email',
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: 'S256',
          state,
          nonce,
        });
        return reply.redirect(authUrl.href, 302);
      });

      coreAuth.get('/auth/callback', async (request, reply) => {
        reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
        const rawCookie = request.cookies.og_oidc;
        if (!rawCookie || rawCookie.length > 4096) throw coreLoginInvalid();
        const unsigned = reply.unsignCookie(rawCookie);
        if (!unsigned.valid || !unsigned.value || !/^[A-Za-z0-9_-]+$/.test(unsigned.value))
          throw coreLoginInvalid();
        let tx: z.infer<typeof coreOidcTransactionSchema>;
        try {
          tx = coreOidcTransactionSchema.parse(
            JSON.parse(Buffer.from(unsigned.value, 'base64url').toString('utf8')),
          );
        } catch {
          throw coreLoginInvalid();
        }
        if (
          tx.expires <= Date.now() ||
          tx.expires > Date.now() + 600_000 ||
          (request.cookies.og_mcp_consent ?? null) !== tx.consentRequest ||
          (tx.returnTo != null && validateSafeReturnTo(tx.returnTo) !== tx.returnTo)
        ) {
          throw coreLoginInvalid();
        }
        if (
          tx.consentRequest &&
          !(await options.engine?.mcpOAuth?.pendingAuthorization(tx.consentRequest))
        ) {
          throw coreLoginInvalid();
        }
        reply.clearCookie('og_oidc', { path: '/' });
        const callbackUrl = new URL(request.url, publicUrl);
        const oauthError = parseVerifiedOAuthCallbackError(callbackUrl, tx.state, env.OIDC_ISSUER);
        if (oauthError) {
          if (oauthError.kind === 'cancelled') {
            if (!tx.consentRequest) {
              reply.clearCookie('og_mcp_consent', { path: '/' });
            }
            const safeFallback =
              !tx.consentRequest && tx.returnTo && validateSafeReturnTo(tx.returnTo)
                ? tx.returnTo
                : '/';
            return reply.redirect(new URL(safeFallback, publicUrl).href, 303);
          }
          if (
            oauthError.error === 'server_error' ||
            oauthError.error === 'temporarily_unavailable'
          ) {
            throw Object.assign(new Error('Sign-in provider returned an authorization error.'), {
              statusCode: 503,
              code: 'sign_in_unavailable',
            });
          }
          throw coreLoginInvalid();
        }
        reply.clearCookie('og_mcp_consent', { path: '/' });
        const typedClaims = await exchangeOidcCode(callbackUrl, {
          pkceCodeVerifier: tx.verifier,
          expectedState: tx.state,
          expectedNonce: tx.nonce,
        });
        const principal = await store().identity(typedClaims.iss, typedClaims.sub);
        // Persist non-secret verified display profile (email, handle, avatar) best-effort.
        {
          const profileEmail =
            typedClaims.email_verified === true && typeof typedClaims.email === 'string'
              ? typedClaims.email
              : undefined;
          const rawHandle =
            typeof typedClaims.login === 'string'
              ? typedClaims.login
              : typeof typedClaims.preferred_username === 'string'
                ? typedClaims.preferred_username
                : typeof typedClaims.name === 'string'
                  ? typedClaims.name
                  : undefined;
          const rawAvatar =
            typeof typedClaims.avatar_url === 'string'
              ? typedClaims.avatar_url
              : typeof typedClaims.picture === 'string'
                ? typedClaims.picture
                : undefined;
          if (profileEmail || rawHandle || rawAvatar) {
            try {
              await store().updateIdentityProfile(typedClaims.iss, typedClaims.sub, {
                email: profileEmail,
                handle: rawHandle,
                avatarUrl: rawAvatar,
              });
            } catch {
              // Display profile persistence is non-fatal to sign-in authority.
            }
          }
        }
        await options.authExtension?.onVerifiedIdentitySignIn?.({
          request,
          principal,
          claims: typedClaims,
          verificationMethod: 'oidc-verified',
          engine: options.engine,
        });
        const session = await store().createSession(principal);
        reply.setCookie('og_session', session, cookieOptions);
        if (tx.consentRequest) {
          return reply.redirect(
            new URL(`/oauth/consent?request=${encodeURIComponent(tx.consentRequest)}`, publicUrl)
              .href,
            302,
          );
        }
        const safeReturn =
          tx.returnTo && validateSafeReturnTo(tx.returnTo) ? tx.returnTo : '/app#start';
        return reply.redirect(new URL(safeReturn, publicUrl).href, 302);
      });
    });
  }

  return {
    authenticate,
    authenticateBrowser,
    oauthEnabled: Boolean(options.engine?.mcpOAuth || oauth),
    oidcEnabled,
    authProviders,
  };
}
