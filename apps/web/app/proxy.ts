import { createHmac } from 'node:crypto';
import { normalizeMcpAcceptHeader } from '@media-router/contracts';
import { webEdition } from '@opengen/web-edition';
import {
  PUBLIC_CDN_CACHE_CONTROL,
  isPublicCdnCacheablePath,
  pathSegments,
  publicCorsAllowMethods,
  publicCorsHeaders,
  registeredBackendPath,
} from './registered-http';
import { normalizeProxyClientIp, visitorAddress } from './visitor-address';
export { normalizeMcpAcceptHeader } from '@media-router/contracts';
export {
  PUBLIC_CDN_CACHE_CONTROL,
  isPublicCdnCacheablePath,
  publicCorsAllowMethods,
  publicCorsHeaders,
} from './registered-http';

function mergeVaryHeader(existing: string | null, additions: readonly string[]): string {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const addTokens = (raw: string) => {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      tokens.push(trimmed);
    }
  };
  if (existing) addTokens(existing);
  for (const addition of additions) addTokens(addition);
  return tokens.join(', ');
}

const OAUTH_AND_WELL_KNOWN_CORS_PATHS = new Set([
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource/mpc',
  '/.well-known/oauth-protected-resource/mcp/readonly',
  '/.well-known/webhook-jwks.json',
  '/oauth/token',
  '/oauth/register',
  '/oauth/revoke',
  '/oauth/device_authorization',
]);

function allowsPublicCorsPassthrough(pathname: string): boolean {
  return OAUTH_AND_WELL_KNOWN_CORS_PATHS.has(pathname) || publicCorsAllowMethods(pathname) !== null;
}

function isRateLimitAnnotatedEdgePath(pathname: string): boolean {
  return (
    pathname === '/v1' ||
    pathname.startsWith('/v1/') ||
    pathname === '/openapi.json' ||
    pathname === '/health'
  );
}

function applyFallbackRateLimitHeaders(
  request: Request,
  response: Response,
  pathname: string,
  headers: Headers,
): boolean {
  if (!isRateLimitAnnotatedEdgePath(pathname) || request.method === 'OPTIONS') return false;
  const hasAuthOrCookie = request.headers.has('authorization') || request.headers.has('cookie');
  const policy =
    (pathname === '/v1/pricing/estimate' || pathname === '/v1/pricing/estimate/batch') &&
    request.method === 'POST'
      ? { name: 'public-estimate', quota: 120, windowSeconds: 60 }
      : ['GET', 'HEAD'].includes(request.method)
        ? hasAuthOrCookie
          ? { name: 'v1-read', quota: 120, windowSeconds: 60 }
          : { name: 'public-read', quota: 300, windowSeconds: 60 }
        : { name: 'v1-write', quota: 60, windowSeconds: 60 };
  let mutated = false;
  if (!headers.has('ratelimit-policy')) {
    headers.set('ratelimit-policy', `"${policy.name}";q=${policy.quota};w=${policy.windowSeconds}`);
    mutated = true;
  }
  if (!headers.has('ratelimit')) {
    const retryAfterRaw = headers.get('retry-after')?.trim() ?? '';
    const retryAfterSec = /^\d+$/.test(retryAfterRaw) ? Number(retryAfterRaw) : undefined;
    const remaining = response.status === 429 ? 0 : policy.quota;
    const resetSec =
      response.status === 429 ? (retryAfterSec ?? policy.windowSeconds) : policy.windowSeconds;
    headers.set('ratelimit', `"${policy.name}";r=${remaining};t=${resetSec}`);
    mutated = true;
  }
  return mutated;
}

export function applyPublicEdgeHeaders(request: Request, response: Response): Response {
  const pathname = new URL(request.url).pathname;
  const cors = publicCorsHeaders(pathname);
  const cacheablePath = isPublicCdnCacheablePath(pathname);
  const existingCache = response.headers.get('cache-control');
  const existingHasNoStore = Boolean(
    existingCache && /(?:^|,)\s*no-store\s*(?:,|$)/i.test(existingCache),
  );
  if (!cors && !cacheablePath) {
    const needsNoStore = response.status !== 200 && !existingHasNoStore;
    const headers = new Headers(response.headers);
    if (needsNoStore) headers.set('cache-control', 'no-store');
    const addedRateLimit = applyFallbackRateLimitHeaders(request, response, pathname, headers);
    if (!needsNoStore && !addedRateLimit) return response;
    return new Response(
      request.method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : response.body,
      { status: response.status, statusText: response.statusText, headers },
    );
  }

  const headers = new Headers(response.headers);
  if (cors) {
    for (const [name, value] of Object.entries(cors)) {
      if (!headers.has(name)) headers.set(name, value);
    }
    headers.delete('access-control-allow-credentials');
  }

  const hasAuthOrCookie = request.headers.has('authorization') || request.headers.has('cookie');
  const hasSetCookie = headers.getSetCookie().length > 0;
  const existingPrivateOrNoStore = Boolean(
    existingCache && /(?:^|,)\s*(?:no-store|private)\s*(?:,|$)/i.test(existingCache),
  );

  if (hasAuthOrCookie || hasSetCookie) {
    if (!existingHasNoStore) headers.set('cache-control', 'no-store');
    if (cacheablePath) {
      headers.set('vary', mergeVaryHeader(headers.get('vary'), ['Authorization', 'Cookie']));
    }
  } else if (
    cacheablePath &&
    ['GET', 'HEAD'].includes(request.method) &&
    response.status === 200 &&
    !existingPrivateOrNoStore
  ) {
    headers.set('cache-control', PUBLIC_CDN_CACHE_CONTROL);
    headers.set('vary', mergeVaryHeader(headers.get('vary'), ['Authorization', 'Cookie']));
  } else {
    if (!existingHasNoStore) headers.set('cache-control', 'no-store');
  }

  applyFallbackRateLimitHeaders(request, response, pathname, headers);

  return new Response(
    request.method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : response.body,
    { status: response.status, statusText: response.statusText, headers },
  );
}

const CLIENT_IP_PROOF_HEADER = 'x-opengen-client-ip-proof';
/** The OAuth requests the API limits by address. Without a proof, all callers share one limit. */
const OAUTH_ADDRESS_LIMITED_PATHS = new Set([
  '/oauth/authorize',
  '/oauth/device',
  '/oauth/device_authorization',
  '/oauth/register',
  '/oauth/revoke',
  '/oauth/token',
]);
const TRUSTED_SINGLE_IP_HEADERS = new Set([
  'x-vercel-forwarded-for',
  'cf-connecting-ip',
  'fly-client-ip',
  'x-real-ip',
]);

function extractPlatformTrustedClientIp(
  request: Request,
  env: Readonly<Record<string, string | undefined>>,
  injectedClientIp?: string | ((request: Request) => string | null),
): string | null {
  if (injectedClientIp !== undefined) {
    const raw =
      typeof injectedClientIp === 'function' ? injectedClientIp(request) : injectedClientIp;
    return normalizeProxyClientIp(raw);
  }
  const explicitHeader = env.OPENGEN_TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase() ?? '';
  if (explicitHeader) {
    const raw = request.headers.get(explicitHeader);
    if (!raw) return null;
    if (TRUSTED_SINGLE_IP_HEADERS.has(explicitHeader)) {
      return raw.includes(',') ? null : normalizeProxyClientIp(raw);
    }
    if (explicitHeader === 'x-forwarded-for') {
      const parts = raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      return parts.length > 0 ? normalizeProxyClientIp(parts.at(-1)) : null;
    }
    return null;
  }
  if (env.VERCEL === '1') {
    const vercelIp = request.headers.get('x-vercel-forwarded-for');
    if (!vercelIp) return null;
    const parts = vercelIp
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const caller = normalizeProxyClientIp(parts.at(-1));
    return caller && visitorAddress(caller, request.headers.get('cf-connecting-ip'));
  }
  return null;
}

function signProxyClientIpProof(params: {
  secret: string;
  ip: string;
  method: string;
  pathname: string;
  nowMs: number;
}): string {
  const timestampSec = Math.floor(params.nowMs / 1000);
  const ipB64 = Buffer.from(params.ip, 'utf8').toString('base64url');
  const sig = createHmac('sha256', params.secret)
    .update(
      `opengen-client-ip-v1\n${timestampSec}\n${params.ip}\n${params.method.toUpperCase()}\n${params.pathname}`,
    )
    .digest('base64url');
  return `v1.${timestampSec}.${ipB64}.${sig}`;
}

const KNOWN_AUTH_CRAWLER_UA_PATTERN =
  /\b(?:googlebot|google-inspectiontool|google-extended|bingbot|applebot|applebot-extended|duckduckbot|duckassistbot|baiduspider|yandexbot|slurp|petalbot|bytespider|ahrefsbot|semrushbot|mj12bot|dotbot|barkrowler|dataforseobot|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-web|claude-user|anthropic-ai|perplexitybot|perplexity-user|mistralai-user|amazonbot|meta-externalagent|meta-externalfetcher|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|pinterestbot|ccbot|screaming frog|sitebulb|seznambot|sogou|exabot|rogerbot|blexbot|prongbot|crawler|spider|scraper|bot)\b|\b[a-z0-9_-]+bot\/\d/i;
const SPOOFED_ANCIENT_CHROMIUM_UA_PATTERN = /\b(?:Chrome|Chromium)\/(\d+)\./i;
const MIN_HUMAN_CHROMIUM_MAJOR = 80;
const LOGIN_START_COOKIE_PATTERN = /(?:^|;\s*)(?:og_login_intent|og_oidc|og_email_otp)=/;

function hasLoginStartCookie(cookieHeader: string | null | undefined): boolean {
  return typeof cookieHeader === 'string' && LOGIN_START_COOKIE_PATTERN.test(cookieHeader);
}

function configuredPublicOrigin(env: NodeJS.ProcessEnv): string | null {
  const configured = env.OPENGEN_PUBLIC_URL ?? env.MEDIA_ROUTER_PUBLIC_URL;
  if (!configured) return null;
  try {
    const parsed = new URL(configured);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function hasSameOriginLoginNavigationHint(request: Request, env: NodeJS.ProcessEnv): boolean {
  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin') return false;
  const fetchMode = request.headers.get('sec-fetch-mode')?.trim().toLowerCase();
  if (fetchMode && fetchMode !== 'navigate') return false;
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const parsedReferer = new URL(referer);
      const allowedOrigins = new Set<string>([new URL(request.url).origin]);
      const publicOrigin = configuredPublicOrigin(env);
      if (publicOrigin) allowedOrigins.add(publicOrigin);
      return allowedOrigins.has(parsedReferer.origin) && parsedReferer.pathname === '/auth/login';
    } catch {
      return false;
    }
  }
  // When privacy settings strip Referer, require an explicit same-origin document navigation.
  return fetchSite === 'same-origin' && fetchMode === 'navigate';
}

export function isKnownAuthCrawlerUserAgent(userAgent: string | null | undefined): boolean {
  if (typeof userAgent !== 'string' || !userAgent) return false;
  if (KNOWN_AUTH_CRAWLER_UA_PATTERN.test(userAgent)) return true;
  const chromiumMatch = SPOOFED_ANCIENT_CHROMIUM_UA_PATTERN.exec(userAgent);
  if (chromiumMatch) {
    const major = Number(chromiumMatch[1]);
    if (Number.isFinite(major) && major < MIN_HUMAN_CHROMIUM_MAJOR) return true;
  }
  return false;
}

const unavailable = () =>
  Response.json(
    {
      error:
        'The gateway is not reachable. Start the API service and configure this installation before submitting a generation.',
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );

/** No connection was made, so the server cannot have seen the request. Any other error leaves that open. */
const neverConnected = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
]);
const mayHaveArrived = (error: unknown) =>
  !neverConnected.has(String((error as { cause?: { code?: unknown } } | null)?.cause?.code));

/** The answer is lost, and the server may have accepted the work. An assistant or a script reads this. */
const answerLost = (mcp: boolean) =>
  Response.json(
    {
      error: mcp
        ? 'No answer in time. The request may have been accepted. If it was a generation, call job_get with the same idempotencyKey to find the job. If job_get finds none, send the same request again with the same idempotencyKey. Never send it with a new key.'
        : 'No answer in time. The request may have been accepted. Look for the job with GET /v1/generations/lookup and the same Idempotency-Key as idempotencyKey. If it finds none, send the same request again with the same Idempotency-Key. Never use a new key.',
    },
    { status: 504, headers: { 'Cache-Control': 'no-store' } },
  );

async function requestBody(
  request: Request,
  path: string,
  useRawBody: boolean,
): Promise<{ body: string | ArrayBuffer; contentType: string } | undefined> {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return undefined;
  const pathname = path.split('?')[0]!;
  const loginForm =
    (pathname === '/auth/login' || pathname === '/auth/billing-handoff') &&
    request.method === 'POST';
  const inputType = request.headers.get('content-type') ?? '';
  if (
    loginForm &&
    !/^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(
      inputType,
    )
  )
    throw Object.assign(new Error('Invalid sign-in form media type.'), { status: 415 });
  if (!request.body) return loginForm ? { body: '', contentType: inputType } : undefined;
  const assetPost = pathname === '/v1/assets' && request.method === 'POST';
  const multipart = assetPost && /^multipart\/form-data\s*;/i.test(inputType);
  const bodyLimit = loginForm
    ? 2048
    : assetPost
      ? 4 * 1024 * 1024 + 64 * 1024
      : pathname.startsWith('/oauth/')
        ? 16384
        : 1_000_000;
  const reader = request.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel();
        throw Object.assign(new Error('Request exceeds the gateway body limit.'), { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!size && !loginForm) return undefined;
  const form =
    loginForm ||
    (['/oauth/token', '/oauth/revoke', '/oauth/device_authorization'].includes(pathname) &&
      /^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(inputType));
  if (!multipart && !form && !/^application\/json(?:\s*;|$)/i.test(inputType))
    throw Object.assign(
      new Error('Registered gateway operations accept application/json bodies only.'),
      { status: 415 },
    );
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (loginForm) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw Object.assign(new Error('Invalid UTF-8 sign-in form.'), { status: 400 });
    }
  }
  return {
    // Login action fields and signed webhooks stay byte-for-byte intact.
    body: useRawBody || multipart || loginForm ? bytes.buffer : new TextDecoder().decode(bytes),
    contentType:
      useRawBody || multipart || loginForm
        ? inputType
        : form
          ? 'application/x-www-form-urlencoded'
          : 'application/json',
  };
}

const COMPACT_STATUS_PATH_RE = /^\/v1\/generations\/[a-f0-9-]{36}\/status$/i;
const STATUS_EVENTS_PATH_RE = /^\/v1\/generations\/[a-f0-9-]{36}\/events$/i;
const MEDIA_TASK_STATUS_PATH_RE = /^\/v1\/media\/tasks\/[a-f0-9-]{36}$/i;
const MEDIA_TASK_SUBMIT_PATHS = new Set([
  '/v1/media/inspect',
  '/v1/media/prepare-clip',
  '/v1/media/render',
  '/v1/media/diff',
  '/v1/media/check-script',
]);
const MCP_PATHS = new Set(['/mcp', '/mcp/readonly', '/mpc']);
const WORLD_SESSION_SIGNAL_PATH_RE = /^\/v1\/world-sessions\/[a-f0-9-]{36}\/signal$/i;

export function proxyUpstreamTimeoutMs(
  request: Pick<Request, 'method' | 'headers'>,
  pathname: string,
): number {
  const normalizedPath = pathname.split('?')[0]!;
  if (STATUS_EVENTS_PATH_RE.test(normalizedPath)) return 55_000;
  // The function that serves these paths ends after 60 seconds. generate answers within 43 seconds
  // of reaching the server, so the rest is for a server that still has to start.
  if (MCP_PATHS.has(normalizedPath)) return 57_000;
  const isGenerationPost = normalizedPath === '/v1/generations' && request.method === 'POST';
  const isMediaSubmitPost =
    MEDIA_TASK_SUBMIT_PATHS.has(normalizedPath) && request.method === 'POST';
  const isWorldSessionPost = normalizedPath === '/v1/world-sessions' && request.method === 'POST';
  const isWorldSessionSignal =
    WORLD_SESSION_SIGNAL_PATH_RE.test(normalizedPath) && request.method === 'POST';
  if (
    COMPACT_STATUS_PATH_RE.test(normalizedPath) ||
    MEDIA_TASK_STATUS_PATH_RE.test(normalizedPath) ||
    isWorldSessionSignal ||
    (isGenerationPost && request.headers.has('prefer')) ||
    (isMediaSubmitPost && request.headers.has('prefer')) ||
    (normalizedPath === '/v1/assets' && request.method === 'POST') ||
    normalizedPath.startsWith('/media/')
  ) {
    return 52_000;
  }
  if (isGenerationPost || isMediaSubmitPost || isWorldSessionPost) return 30_000;
  return 15_000;
}

export function createForwarder(
  options: {
    env?: NodeJS.ProcessEnv;
    request?: typeof fetch;
    transport?: (backend: string) => Promise<string | undefined>;
    clientIp?: string | ((request: Request) => string | null);
    now?: () => number;
  } = {},
) {
  const env = options.env ?? process.env;
  const requestBackend = options.request ?? fetch;
  const transport =
    options.transport ??
    webEdition.createBackendTransport?.({ env, request: requestBackend }) ??
    (async () => undefined);
  const hooks = webEdition.proxyHooks;
  const now = options.now ?? Date.now;
  return async (request: Request, path: string): Promise<Response> => {
    if (!registeredBackendPath(path, request.method))
      return Response.json(
        { error: 'Unregistered backend operation.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    const pathname = path.split('?')[0]!;
    const loginNotice = pathname === '/auth/login';
    const billingHandoff = pathname === '/auth/billing-handoff';
    const pathnameSegments = pathSegments(pathname);
    const billingPay = Boolean(
      pathnameSegments &&
      pathnameSegments.length === 3 &&
      pathnameSegments[0] === 'billing' &&
      pathnameSegments[1] === 'pay',
    );
    const loginStart =
      pathname === '/auth/start/oidc' ||
      pathname === '/auth/start/google' ||
      pathname === '/auth/start/github';
    const loginCallback = pathname === '/auth/callback';
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      (loginNotice || loginStart || billingHandoff || billingPay) &&
      isKnownAuthCrawlerUserAgent(request.headers.get('user-agent'))
    ) {
      const headers = {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      };
      if (request.method === 'HEAD') {
        return new Response(null, { status: 403, headers });
      }
      return Response.json(
        {
          error: billingPay
            ? 'Automated crawlers cannot access payment links.'
            : 'Automated crawlers cannot access sign-in endpoints.',
        },
        { status: 403, headers },
      );
    }
    if (
      loginStart &&
      request.method === 'GET' &&
      !hasLoginStartCookie(request.headers.get('cookie')) &&
      !hasSameOriginLoginNavigationHint(request, env)
    ) {
      return Response.json(
        {
          error: {
            code: 'origin_denied',
            message: 'Sign-in continuation requires an active login session from /auth/login.',
          },
        },
        {
          status: 403,
          headers: {
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        },
      );
    }
    const preflight = hooks?.preflightRequest?.({ request, path, pathname, env, unavailable });
    if (preflight) return preflight;
    const mcpPost = request.method === 'POST' && MCP_PATHS.has(pathname);
    const startTimeout = () => AbortSignal.timeout(proxyUpstreamTimeoutMs(request, pathname));
    // Its limit is close to that of the function, so what happens before the request counts too.
    const mcpTimeout = mcpPost ? startTimeout() : undefined;
    const submits = mcpPost || (request.method === 'POST' && pathname === '/v1/generations');
    let sent = false;
    try {
      const backend = new URL(env.MEDIA_ROUTER_API_URL ?? 'http://127.0.0.1:4310');
      if (
        !['http:', 'https:'].includes(backend.protocol) ||
        backend.username ||
        backend.password ||
        backend.pathname !== '/' ||
        backend.search ||
        backend.hash
      )
        return unavailable();
      const useRawBody = Boolean(hooks?.useRawBody?.(pathname, request.method));
      const body = await requestBody(request, path, useRawBody);
      const statusEvents = STATUS_EVENTS_PATH_RE.test(pathname);
      const mediaCapability = pathname.startsWith('/media/');
      const headers = new Headers();
      const hookRequestHeaders = hooks?.requestHeaders?.({ path, pathname });
      for (const name of hookRequestHeaders ??
        (mediaCapability
          ? ['accept', 'range']
          : billingPay
            ? [
                'accept',
                'accept-language',
                'user-agent',
                'sec-purpose',
                'purpose',
                'sec-fetch-mode',
                'sec-fetch-dest',
                'sec-fetch-user',
                'sec-gpc',
              ]
            : [
                'authorization',
                'idempotency-key',
                'prefer',
                'last-event-id',
                'x-opengen-workspace',
                'x-opengen-recovery-scope',
                'x-opengen-client',
                'cookie',
                'origin',
                'accept',
                'mcp-protocol-version',
                'mcp-session-id',
                'mcp-method',
                'mcp-name',
                ...(loginNotice || loginStart || billingHandoff ? ['sec-purpose', 'purpose'] : []),
                ...(loginNotice || loginStart || billingHandoff
                  ? [
                      'user-agent',
                      'accept-language',
                      'sec-fetch-mode',
                      'sec-fetch-dest',
                      'sec-fetch-user',
                    ]
                  : []),
                ...(loginNotice || loginStart || loginCallback || billingHandoff
                  ? ['sec-gpc']
                  : []),
                ...(loginStart ? ['sec-fetch-site', 'referer'] : []),
              ])) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
      }
      if (body !== undefined) headers.set('content-type', body.contentType);
      if (mcpPost) {
        headers.set('accept', normalizeMcpAcceptHeader(headers.get('accept')));
      }
      const proxyClientSecret = env.OPENGEN_PROXY_CLIENT_SECRET?.trim() ?? '';
      const nowMs = now();
      if (
        proxyClientSecret.length >= 32 &&
        (loginNotice ||
          loginStart ||
          loginCallback ||
          billingHandoff ||
          billingPay ||
          OAUTH_ADDRESS_LIMITED_PATHS.has(pathname))
      ) {
        const trustedClientIp = extractPlatformTrustedClientIp(request, env, options.clientIp);
        if (trustedClientIp) {
          headers.set(
            CLIENT_IP_PROOF_HEADER,
            signProxyClientIpProof({
              secret: proxyClientSecret,
              ip: trustedClientIp,
              method: request.method,
              pathname,
              nowMs,
            }),
          );
        }
      }
      hooks?.decorateHeaders?.({
        request,
        headers,
        path,
        pathname,
        env,
        nowMs,
        extractClientIp: (req, currentEnv) =>
          extractPlatformTrustedClientIp(req, currentEnv, options.clientIp),
        signClientIpProof: signProxyClientIpProof,
        clientIpProofHeader: CLIENT_IP_PROOF_HEADER,
      });
      const identity = await transport(backend.origin);
      if (hooks?.requiresTransportIdentity?.(pathname) && !identity) return unavailable();
      if (identity) headers.set('X-Serverless-Authorization', `Bearer ${identity}`);
      const backendPath = mediaCapability || billingPay ? pathname : path;
      const timeoutSignal = mcpTimeout ?? startTimeout();
      const upstreamSignal = request.signal
        ? AbortSignal.any([request.signal, timeoutSignal])
        : timeoutSignal;
      sent = true;
      const response = await requestBackend(`${backend.origin}${backendPath}`, {
        method: request.method,
        headers,
        ...(body === undefined ? {} : { body: body.body }),
        signal: upstreamSignal,
        cache: 'no-store',
        redirect: 'manual',
      });
      if (hooks?.isTransportStatusFailure?.(pathname, response.status)) return unavailable();
      const responseContentType = response.headers.get('content-type');
      const isEventStream = Boolean(
        responseContentType && /^text\/event-stream\b/i.test(responseContentType),
      );
      const outputHeaders = new Headers({
        'cache-control': mediaCapability ? 'private, no-store' : 'no-store',
      });
      if (responseContentType) outputHeaders.set('content-type', responseContentType);
      else if (!(
        (mediaCapability || loginStart || billingHandoff || billingPay) &&
        response.status >= 300 &&
        response.status < 400
      ))
        outputHeaders.set('content-type', 'application/json');
      if (statusEvents || isEventStream) outputHeaders.set('x-accel-buffering', 'no');
      const hookResponsePolicy = hooks?.responsePolicy?.({ path, pathname });
      const forwardSetCookie = hookResponsePolicy
        ? hookResponsePolicy.forwardSetCookie
        : !mediaCapability && !billingPay;
      if (forwardSetCookie)
        for (const cookie of response.headers.getSetCookie())
          outputHeaders.append('set-cookie', cookie);
      for (const name of hookResponsePolicy?.headers ?? [
        'content-disposition',
        'x-next-cursor',
        'x-accel-buffering',
        'location',
        'preference-applied',
        'www-authenticate',
        'mcp-session-id',
        'mcp-protocol-version',
        'retry-after',
        'ratelimit',
        'ratelimit-policy',
        'deprecation',
        'sunset',
        'link',
        'allow',
        ...(loginNotice || loginStart || billingHandoff || billingPay
          ? ['content-security-policy', 'x-content-type-options', 'x-robots-tag']
          : []),
        ...(loginNotice || loginStart || loginCallback || billingHandoff || billingPay
          ? ['referrer-policy']
          : []),
        ...(mediaCapability
          ? [
              'accept-ranges',
              'content-length',
              'content-security-policy',
              'x-content-type-options',
              'referrer-policy',
              'x-robots-tag',
              'cross-origin-resource-policy',
            ]
          : []),
        ...(allowsPublicCorsPassthrough(pathname)
          ? [
              'access-control-allow-origin',
              'access-control-allow-methods',
              'access-control-allow-headers',
              'access-control-expose-headers',
              'access-control-max-age',
            ]
          : []),
        ...(pathname === '/mcp' ||
        pathname === '/mcp/readonly' ||
        pathname === '/mpc' ||
        isPublicCdnCacheablePath(pathname)
          ? ['vary']
          : []),
      ]) {
        const value = response.headers.get(name);
        if (value) outputHeaders.set(name, value);
      }
      const upstreamCache = response.headers.get('cache-control');
      const hasAuthOrCookie = request.headers.has('authorization') || request.headers.has('cookie');
      const hasSetCookie = response.headers.getSetCookie().length > 0;
      const upstreamPrivateOrNoStore = Boolean(
        upstreamCache && /(?:^|,)\s*(?:no-store|private)\s*(?:,|$)/i.test(upstreamCache),
      );
      if (
        (loginNotice ||
          loginStart ||
          billingHandoff ||
          billingPay ||
          mediaCapability ||
          statusEvents ||
          isEventStream) &&
        upstreamCache &&
        /(?:^|,)\s*no-store\s*(?:,|$)/i.test(upstreamCache)
      )
        outputHeaders.set('cache-control', upstreamCache);
      if (
        pathname === '/.well-known/webhook-jwks.json' &&
        response.ok &&
        upstreamCache &&
        !hasAuthOrCookie &&
        !hasSetCookie &&
        !upstreamPrivateOrNoStore
      )
        outputHeaders.set('cache-control', upstreamCache);
      if (isPublicCdnCacheablePath(pathname)) {
        if (
          ['GET', 'HEAD'].includes(request.method) &&
          response.status === 200 &&
          !hasAuthOrCookie &&
          !hasSetCookie &&
          !upstreamPrivateOrNoStore
        ) {
          outputHeaders.set(
            'cache-control',
            upstreamCache && /(?:^|,)\s*public\s*(?:,|$)/i.test(upstreamCache)
              ? upstreamCache
              : PUBLIC_CDN_CACHE_CONTROL,
          );
          outputHeaders.set(
            'vary',
            mergeVaryHeader(outputHeaders.get('vary'), ['Authorization', 'Cookie']),
          );
        } else if (hasAuthOrCookie) {
          outputHeaders.set(
            'vary',
            mergeVaryHeader(outputHeaders.get('vary'), ['Authorization', 'Cookie']),
          );
        }
      }
      return new Response(
        request.method === 'HEAD' || [204, 205, 304].includes(response.status)
          ? null
          : response.body,
        { status: response.status, headers: outputHeaders },
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        ([413, 415].includes(Number(error.status)) ||
          ((loginNotice || billingHandoff) && Number(error.status) === 400))
      )
        return Response.json(
          {
            error:
              Number(error.status) === 413
                ? path.split('?')[0] === '/v1/assets' && request.method === 'POST'
                  ? 'Direct upload is limited to 4 MiB (3 MiB for JSON base64). Use POST /v1/assets with { mediaType, size } (presigned PUT) for files up to 100 MiB.'
                  : 'Request exceeds the gateway body limit.'
                : loginNotice || billingHandoff
                  ? Number(error.status) === 400
                    ? 'The sign-in form must contain valid UTF-8.'
                    : 'The sign-in form requires application/x-www-form-urlencoded with UTF-8.'
                  : 'Registered gateway operations accept application/json bodies only.',
          },
          { status: Number(error.status), headers: { 'Cache-Control': 'no-store' } },
        );
      if (mcpTimeout?.aborted || (submits && sent && mayHaveArrived(error)))
        return answerLost(mcpPost);
      return unavailable();
    }
  };
}

// Callers supply their own workspace authorization; installation/provider credentials are never injected.
export const forward = createForwarder();
