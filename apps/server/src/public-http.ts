import type { FastifyInstance } from 'fastify';

export const PUBLIC_CORS_ALLOW_HEADERS =
  'Authorization, Content-Type, Accept, Idempotency-Key, Prefer, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID, X-OpenGen-Client';

export const PUBLIC_CORS_EXPOSE_HEADERS =
  'Mcp-Session-Id, Mcp-Protocol-Version, X-Next-Cursor, Preference-Applied, WWW-Authenticate, Retry-After, RateLimit, RateLimit-Policy, Deprecation, Sunset, Link';

export const PUBLIC_CDN_CACHE_CONTROL = 'public, max-age=60, s-maxage=300';

const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,199}$/;

function safePathSegments(pathname: string): string[] | null {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('#')) return null;
  if (pathname === '/') return [];
  const rawSegments = pathname.split('/').slice(1);
  const decoded: string[] = [];
  for (const segment of rawSegments) {
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (!SAFE_SEGMENT.test(value) || value === '.' || value === '..') return null;
    decoded.push(value);
  }
  return decoded;
}

export function publicCorsAllowMethods(pathname: string): string | null {
  if (pathname === '/mcp' || pathname === '/mcp/readonly' || pathname === '/mpc')
    return 'POST, OPTIONS';
  if (pathname === '/sse') return 'GET, POST, DELETE, OPTIONS';
  if (pathname === '/openapi.json' || pathname === '/health') return 'GET, HEAD, OPTIONS';
  if (pathname === '/v1/pricing/estimate' || pathname === '/v1/pricing/estimate/batch')
    return 'POST, OPTIONS';
  const segments = safePathSegments(pathname);
  if (!segments || segments[0] !== 'v1') return null;
  if (
    (segments.length === 2 &&
      (segments[1] === 'models' ||
        segments[1] === 'collections' ||
        segments[1] === 'routes' ||
        segments[1] === 'pricing')) ||
    (segments.length === 3 && segments[1] === 'models' && segments[2] === 'schema') ||
    (segments.length === 4 && segments[1] === 'models') ||
    (segments.length === 3 && segments[1] === 'collections')
  ) {
    return 'GET, HEAD, OPTIONS';
  }
  return null;
}

export function isPublicCorsPostPath(pathname: string): boolean {
  return publicCorsAllowMethods(pathname) === 'POST, OPTIONS';
}

export function isPublicCdnCacheablePath(pathname: string): boolean {
  if (pathname === '/openapi.json') return true;
  const segments = safePathSegments(pathname);
  if (!segments || segments[0] !== 'v1') return false;
  return (
    (segments.length === 2 &&
      (segments[1] === 'models' ||
        segments[1] === 'collections' ||
        segments[1] === 'routes' ||
        segments[1] === 'pricing')) ||
    (segments.length === 3 && segments[1] === 'models' && segments[2] === 'schema') ||
    (segments.length === 4 && segments[1] === 'models') ||
    (segments.length === 3 && segments[1] === 'collections')
  );
}

export function publicCorsHeaders(
  pathname: string,
  options: { preflight?: boolean } = {},
): Record<string, string> | null {
  const allowMethods = publicCorsAllowMethods(pathname);
  if (!allowMethods) return null;
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': allowMethods,
    'Access-Control-Allow-Headers': PUBLIC_CORS_ALLOW_HEADERS,
    'Access-Control-Expose-Headers': PUBLIC_CORS_EXPOSE_HEADERS,
    ...(options.preflight ? { 'Access-Control-Max-Age': '600' } : {}),
  };
}

export function mergeVaryHeader(existing: unknown, additions: readonly string[]): string {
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
  if (typeof existing === 'string') {
    addTokens(existing);
  } else if (Array.isArray(existing)) {
    for (const entry of existing) {
      if (typeof entry === 'string') addTokens(entry);
    }
  }
  for (const addition of additions) {
    addTokens(addition);
  }
  return tokens.join(', ');
}

const PRIVATE_NO_STORE_PATH =
  /^\/(auth|media|v1\/(session|keys|policies|connections|assets|generations|world-sessions|comparisons|ledger|balance|analytics|activity|workspaces|billing|alerts|notifications|members|teams|operator|oauth|governance|doctor|feedback))(?:\/|$)/;

const PREFLIGHT_ROUTES = [
  '/mcp',
  '/mcp/readonly',
  '/mpc',
  '/sse',
  '/openapi.json',
  '/health',
  '/v1/models',
  '/v1/models/schema',
  '/v1/models/:provider/:model',
  '/v1/collections',
  '/v1/collections/:slug',
  '/v1/routes',
  '/v1/pricing',
  '/v1/pricing/estimate',
  '/v1/pricing/estimate/batch',
] as const;

export function registerPublicHttp(app: FastifyInstance): void {
  for (const route of PREFLIGHT_ROUTES) {
    app.options(route, async (request, reply) => {
      const pathname = request.url.split('?')[0] ?? '';
      const allowMethods = publicCorsAllowMethods(pathname);
      const cors = publicCorsHeaders(pathname, { preflight: true });
      if (!allowMethods || !cors) {
        return reply
          .code(404)
          .header('Cache-Control', 'no-store')
          .send({ error: { code: 'not_found', message: 'Not found.' } });
      }
      reply.header('Allow', allowMethods).header('Cache-Control', 'no-store');
      for (const [name, value] of Object.entries(cors)) {
        reply.header(name, value);
      }
      return reply.code(204).send();
    });
  }

  app.addHook('onSend', async (request, reply, payload) => {
    const pathname = request.url.split('?')[0] ?? '';
    const cors = publicCorsHeaders(pathname);
    if (cors) {
      for (const [name, value] of Object.entries(cors)) {
        if (reply.getHeader(name) === undefined) {
          reply.header(name, value);
        }
      }
      // Wildcard CORS must never be combined with credentials.
      if (reply.getHeader('access-control-allow-credentials') !== undefined) {
        reply.removeHeader('access-control-allow-credentials');
      }
    }

    const hasAuthOrCookie =
      request.headers.authorization !== undefined || request.headers.cookie !== undefined;
    const hasSetCookie = reply.getHeader('set-cookie') !== undefined;
    const existingCache = reply.getHeader('cache-control');
    const hasNoStore =
      typeof existingCache === 'string' && /(?:^|,)\s*no-store\s*(?:,|$)/i.test(existingCache);
    const hasPrivate =
      typeof existingCache === 'string' && /(?:^|,)\s*private\s*(?:,|$)/i.test(existingCache);
    const cacheablePath = isPublicCdnCacheablePath(pathname);

    if (hasAuthOrCookie || hasSetCookie) {
      if (!hasNoStore) {
        reply.header('Cache-Control', 'no-store');
      }
      if (cacheablePath) {
        reply.header('Vary', mergeVaryHeader(reply.getHeader('vary'), ['Authorization', 'Cookie']));
      }
    } else if (
      cacheablePath &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      reply.statusCode === 200 &&
      !hasNoStore &&
      !hasPrivate
    ) {
      reply.header('Cache-Control', PUBLIC_CDN_CACHE_CONTROL);
      reply.header('Vary', mergeVaryHeader(reply.getHeader('vary'), ['Authorization', 'Cookie']));
    } else if (
      reply.statusCode !== 200 ||
      cacheablePath ||
      pathname === '/health' ||
      pathname === '/mcp' ||
      pathname === '/mcp/readonly' ||
      pathname === '/mpc' ||
      pathname === '/sse' ||
      PRIVATE_NO_STORE_PATH.test(pathname)
    ) {
      if (!hasNoStore) {
        reply.header('Cache-Control', 'no-store');
      }
    }

    return payload;
  });
}
