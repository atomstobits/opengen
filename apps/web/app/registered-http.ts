import { operationTargets, type OperationId } from '@media-router/contracts';
import { webEdition } from '@opengen/web-edition';
export { worldSessionPaths } from './world-session-paths';

export const WORLD_SESSION_OPERATION_IDS = [
  'worldSessions.create',
  'worldSessions.list',
  'worldSessions.lookup',
  'worldSessions.get',
  'worldSessions.signal',
  'worldSessions.heartbeat',
  'worldSessions.end',
] as const satisfies readonly OperationId[];

export function isWorldSessionPath(pathname: string): boolean {
  const segments = pathSegments(pathname);
  return Boolean(segments && segments[0] === 'v1' && segments[1] === 'world-sessions');
}

const coreProtocolTargets = [
  { method: 'GET', path: '/v1/operator/reconciliations/pending' },
  { method: 'GET', path: '/v1/session' },
  { method: 'POST', path: '/v1/session' },
  { method: 'DELETE', path: '/v1/session' },
  { method: 'POST', path: '/v1/session/workspace' },
  { method: 'GET', path: '/v1/oauth/grants' },
  { method: 'DELETE', path: '/v1/oauth/grants/:id' },
  { method: 'GET', path: '/v1/generations/:id/events' },
] as const;

const targets = [
  ...Object.values(operationTargets),
  ...Object.values(webEdition.extraOperationTargets),
  ...coreProtocolTargets,
  ...webEdition.extraProtocolTargets,
];

export function pathSegments(path: string): string[] | undefined {
  try {
    const result = path.split('/').slice(1).map(decodeURIComponent);
    return result.every(
      (value) =>
        /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,199}$/.test(value) && value !== '.' && value !== '..',
    )
      ? result
      : undefined;
  } catch {
    return undefined;
  }
}

/** Registry matching is shared by the public routes and private frontend proxies. */
export function nativeRoute(pathname: string) {
  const input = pathSegments(pathname);
  if (!input) return undefined;
  const matching = targets.filter((target) => {
    const template = target.path.split('/').slice(1);
    return (
      template.length === input.length &&
      template.every((part, index) => part.startsWith(':') || part === input[index])
    );
  });
  if (!matching.length) return undefined;
  return {
    methods: [...new Set<string>(matching.map((target) => target.method))],
    path: '/' + input.map(encodeURIComponent).join('/'),
  };
}

export const PUBLIC_CORS_ALLOW_HEADERS =
  'Authorization, Content-Type, Accept, Idempotency-Key, Prefer, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID, X-OpenGen-Client';

export const PUBLIC_CORS_EXPOSE_HEADERS =
  'Mcp-Session-Id, Mcp-Protocol-Version, X-Next-Cursor, Preference-Applied, WWW-Authenticate, Retry-After, RateLimit, RateLimit-Policy, Deprecation, Sunset, Link';

export const PUBLIC_CDN_CACHE_CONTROL = 'public, max-age=60, s-maxage=300';

export function publicCorsAllowMethods(pathname: string): string | null {
  if (pathname === '/mcp' || pathname === '/mcp/readonly' || pathname === '/mpc')
    return 'POST, OPTIONS';
  if (pathname === '/openapi.json' || pathname === '/health') return 'GET, HEAD, OPTIONS';
  if (pathname === '/v1/pricing/estimate' || pathname === '/v1/pricing/estimate/batch')
    return 'POST, OPTIONS';
  const segments = pathSegments(pathname);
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

export function isPublicCdnCacheablePath(pathname: string): boolean {
  if (pathname === '/openapi.json') return true;
  const segments = pathSegments(pathname);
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

export function registeredBackendPath(path: string, method: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('#')) return false;
  const url = new URL(path, 'https://registered.invalid');
  if (url.origin !== 'https://registered.invalid' || url.pathname !== path.split('?')[0])
    return false;
  const native = nativeRoute(url.pathname);
  if (native) {
    const exactMatch = webEdition.isExactRegisteredPath?.(native.path, path, method);
    if (exactMatch !== undefined) return exactMatch;
    if (method === 'OPTIONS') return publicCorsAllowMethods(native.path) !== null;
    return native.methods.includes(method === 'HEAD' ? 'GET' : method);
  }
  const segments = pathSegments(url.pathname);
  if (
    ['GET', 'HEAD'].includes(method) &&
    segments?.[0] === 'media' &&
    (segments.length === 2 || (segments.length === 3 && segments[2] === 'download'))
  )
    return true;
  if (
    method === 'GET' &&
    segments?.[0] === 'billing' &&
    segments[1] === 'pay' &&
    segments.length === 3
  )
    return true;
  return (
    (['GET', 'HEAD', 'OPTIONS'].includes(method) &&
      [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
        '/.well-known/oauth-protected-resource/mpc',
        '/.well-known/oauth-protected-resource/mcp/readonly',
        '/.well-known/oauth-authorization-server',
        '/.well-known/webhook-jwks.json',
      ].includes(url.pathname)) ||
    (['GET', 'HEAD', 'OPTIONS'].includes(method) &&
      ['/openapi.json', '/health'].includes(url.pathname)) ||
    (method === 'GET' &&
      [
        '/auth/login',
        '/auth/billing-handoff',
        '/auth/start/oidc',
        '/auth/start/google',
        '/auth/start/github',
        '/auth/callback',
        '/oauth/authorize',
        '/oauth/login',
        '/oauth/consent',
      ].includes(url.pathname)) ||
    (['POST', 'OPTIONS'].includes(method) &&
      ['/oauth/token', '/oauth/register', '/oauth/revoke', '/oauth/device_authorization'].includes(
        url.pathname,
      )) ||
    (method === 'POST' &&
      (url.pathname === '/auth/login' || url.pathname === '/auth/billing-handoff')) ||
    (method === 'POST' && ['/oauth/consent', '/oauth/device'].includes(url.pathname)) ||
    (['POST', 'OPTIONS'].includes(method) &&
      (url.pathname === '/mcp' || url.pathname === '/mcp/readonly' || url.pathname === '/mpc'))
  );
}
