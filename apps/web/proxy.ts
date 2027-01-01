import { isBrowserHtmlNavigation } from '@media-router/contracts';
import { webEdition } from '@opengen/web-edition';
import type { WebLegacyPrefixRedirect } from './app/edition-contract';
import { markdownResponse } from './app/markdown-response';
import { isMistypedMcpAddress, resolveGuideAlias } from './app/docs/clients/connect-aliases';
import { connectPageRedirect } from './app/mcp/handlers';
import { signInEntryPath } from './app/share-links';
import { galleryPaths } from './app/skills/publication';
import { playgroundDestination } from './app/playground/targets';
import { NextResponse, type NextRequest } from 'next/server';
import {
  appendVaryToken,
  isBypassedPath,
  isKnownWebRoute,
  prefersMarkdown,
  renderNotFoundMarkdown,
  resolveLegacyHomeQuery,
  resolveLegacyRedirect,
  resolveMarkdownRoute,
  resolveSeriesVariantQuery,
} from './app/agentic-markdown';
import { canonicalUrl, siteOrigin } from './app/origin';

const INDEXNOW_KEY_RE = /^[A-Za-z0-9-]{8,128}$/;

const UNSAFE_REDIRECT_SEGMENT_RE = /^(?:\.{1,2})$|(?:%2e|%2f|%5c|\\)/i;

function normalizeRedirectPrefix(prefix: string): string {
  const trimmed = prefix.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '';
  return trimmed.endsWith('/') && trimmed.length > 1 ? trimmed.slice(0, -1) : trimmed;
}

export function resolveEditionRedirect(
  pathname: string,
  redirects: ReadonlyMap<string, string> | undefined = webEdition.extraLegacyRedirects,
  prefixRedirects: readonly WebLegacyPrefixRedirect[] | undefined = redirects ===
  webEdition.extraLegacyRedirects
    ? webEdition.extraLegacyPrefixRedirects
    : undefined,
): string | null {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.endsWith('.md/')) {
    return null;
  }
  const normalized =
    pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  if (redirects?.size) {
    const exact = redirects.get(normalized);
    if (exact) return exact;
  }
  if (!prefixRedirects?.length) return null;
  for (const rule of prefixRedirects) {
    const from = normalizeRedirectPrefix(rule.from);
    const to = normalizeRedirectPrefix(rule.to);
    if (!from || !to) continue;
    if (!normalized.startsWith(`${from}/`)) continue;
    const remainder = normalized.slice(from.length + 1);
    if (!remainder) continue;
    const segments = remainder.split('/');
    if (
      segments.some(
        (segment) =>
          segment.length === 0 ||
          UNSAFE_REDIRECT_SEGMENT_RE.test(segment) ||
          /[\u0000-\u001f\u007f]/.test(segment),
      )
    ) {
      return null;
    }
    const suffix = rule.trailingSlash ? '/' : '';
    return `${to}/${segments.join('/')}${suffix}`;
  }
  return null;
}

function isPlaygroundPath(pathname: string): boolean {
  return pathname === '/playground' || pathname.startsWith('/playground/');
}

function normalizeHostHeader(raw: string | null | undefined): string {
  if (!raw) return '';
  const first = raw.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return '';
  if (first.startsWith('[')) {
    const closeIdx = first.indexOf(']');
    return closeIdx === -1 ? first : first.slice(0, closeIdx + 1);
  }
  const colonIdx = first.indexOf(':');
  return colonIdx === -1 ? first : first.slice(0, colonIdx);
}

/**
 * Returns true on Vercel production deployments when a request arrives on an auto-assigned
 * `*.vercel.app` mirror hostname instead of the configured canonical custom domain.
 */
export function isNonCanonicalVercelProductionHost(request: NextRequest): boolean {
  if (process.env.VERCEL_ENV !== 'production') return false;
  const incomingHost = normalizeHostHeader(
    request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host,
  );
  if (!incomingHost || !incomingHost.endsWith('.vercel.app')) return false;
  const canonicalHost = new URL(siteOrigin()).hostname.toLowerCase();
  return incomingHost !== canonicalHost;
}

/**
 * Returns true only when the incoming request targets the configured canonical host
 * (never on Vercel preview deployments or non-canonical `*.vercel.app` mirrors).
 */
export function isCanonicalRequestHost(request: NextRequest): boolean {
  if (process.env.VERCEL_ENV === 'preview') return false;
  if (isNonCanonicalVercelProductionHost(request)) return false;
  const incomingHost = normalizeHostHeader(
    request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host,
  );
  if (!incomingHost) return false;
  const canonicalHost = new URL(siteOrigin()).hostname.toLowerCase();
  return incomingHost === canonicalHost;
}

function indexNowKeyResponse(key: string, method: string): NextResponse {
  const body = `${key}\n`;
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'public, max-age=3600',
  });
  if (method === 'HEAD') {
    headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
    return new NextResponse(null, { status: 200, headers });
  }
  return new NextResponse(body, { status: 200, headers });
}

function disallowRobotsResponse(method: string): NextResponse {
  const body = 'User-Agent: *\nDisallow: /\n';
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    'CDN-Cache-Control': 'public, max-age=300',
    'Vercel-CDN-Cache-Control': 'public, max-age=300',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (method === 'HEAD') {
    headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
    return new NextResponse(null, { status: 200, headers });
  }
  return new NextResponse(body, { status: 200, headers });
}

function respondFromMarkdownRoute(
  upstream: Response,
  method: string,
  canonicalPath: string,
): NextResponse {
  const headers = new Headers(upstream.headers);
  appendVaryToken(headers, 'Accept');
  if (!headers.has('Link')) {
    headers.set('Link', `<${canonicalUrl(canonicalPath)}>; rel="canonical"`);
  }
  if (method === 'HEAD') {
    void upstream.body?.cancel().catch(() => {});
    return new NextResponse(null, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  }
  return new NextResponse(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

function htmlNotFoundResponse(method: string): NextResponse {
  const body =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page Not Found | OpenGen</title><meta name="robots" content="noindex, nofollow"></head><body><h1>Page not found</h1><p><a href="/skills/reverse-video">Reverse Video</a> · <a href="/skills">Skills</a> · <a href="/playground">Playground</a></p><p><a href="/">Home</a> · <a href="/models">Model catalog</a> · <a href="/providers">Providers</a> · <a href="/docs">Documentation</a></p></body></html>';
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (method === 'HEAD') {
    headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
    return new NextResponse(null, { status: 404, headers });
  }
  return new NextResponse(body, { status: 404, headers });
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, searchParams } = request.nextUrl;
  const nonCanonicalMirror = isNonCanonicalVercelProductionHost(request);
  const playgroundPath = isPlaygroundPath(pathname);
  const finalize = (response: NextResponse): NextResponse => {
    if (nonCanonicalMirror) {
      response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    } else if (playgroundPath && !response.headers.has('X-Robots-Tag')) {
      response.headers.set('X-Robots-Tag', 'noindex, follow');
    }
    return response;
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return finalize(NextResponse.next());
  }

  if (nonCanonicalMirror && pathname === '/robots.txt') {
    return disallowRobotsResponse(request.method);
  }

  // The address copied with a mark after it. Only a person's browser is sent on: an assistant must
  // see that the address is wrong.
  if (isMistypedMcpAddress(pathname) && isBrowserHtmlNavigation(request.headers)) {
    // The same answer as /mcp itself, with the full address that Next needs here.
    const { status, headers } = connectPageRedirect();
    headers.set('Location', new URL(headers.get('Location')!, request.url).href);
    return finalize(new NextResponse(null, { status, headers }));
  }

  if (isBypassedPath(pathname)) {
    return finalize(NextResponse.next());
  }

  const indexNowKey = process.env.OPENGEN_INDEXNOW_KEY?.trim();
  if (
    indexNowKey &&
    INDEXNOW_KEY_RE.test(indexNowKey) &&
    isCanonicalRequestHost(request) &&
    pathname === `/${indexNowKey}.txt`
  ) {
    return finalize(indexNowKeyResponse(indexNowKey, request.method));
  }

  if (pathname === '/playground') {
    const target = playgroundDestination(searchParams);
    if (target) {
      const destination = request.nextUrl.clone();
      destination.pathname = target;
      return finalize(NextResponse.rewrite(destination));
    }
  }

  const guideAlias = resolveGuideAlias(pathname);
  if (guideAlias) {
    const targetUrl = new URL(guideAlias, request.url);
    targetUrl.search = request.nextUrl.search;
    // Temporary, so a guide can still be written at this address.
    return finalize(NextResponse.redirect(targetUrl, 307));
  }

  const legacyRedirect = resolveLegacyRedirect(pathname) ?? resolveEditionRedirect(pathname);
  if (legacyRedirect) {
    const targetUrl = new URL(legacyRedirect, request.url);
    targetUrl.search = request.nextUrl.search;
    if (legacyRedirect === signInEntryPath) {
      const response = NextResponse.redirect(targetUrl, 307);
      response.headers.set('X-Robots-Tag', 'noindex');
      return finalize(response);
    }
    return finalize(NextResponse.redirect(targetUrl, 308));
  }

  const wantsMarkdown = prefersMarkdown(request.headers.get('accept'));

  if (pathname === '/') {
    const legacyHome = resolveLegacyHomeQuery(searchParams);
    if (legacyHome.type === 'redirect') {
      return finalize(NextResponse.redirect(new URL(legacyHome.destination, request.url), 308));
    }
    if (legacyHome.type === 'not-found') {
      return finalize(
        wantsMarkdown
          ? markdownResponse(renderNotFoundMarkdown(pathname), request.method, 404, 'no-store')
          : htmlNotFoundResponse(request.method),
      );
    }
  }

  const isFilteredModelsQuery =
    (pathname === '/models' || pathname === '/models/') && searchParams.size > 0;

  if (webEdition.loadSkillExamples && galleryPaths.test(pathname)) {
    if (wantsMarkdown || pathname.endsWith('.md')) {
      const target = request.nextUrl.clone();
      target.pathname = '/api/skill-markdown';
      target.search = '';
      target.searchParams.set('path', pathname);
      return finalize(NextResponse.rewrite(target));
    }
    // Dynamic examples may have been published after this deployment.
    const response = NextResponse.next();
    appendVaryToken(response.headers, 'Accept');
    response.headers.set(
      'Link',
      [
        `<${canonicalUrl(pathname.replace(/\/$/, '') + '.md')}>; rel="alternate"; type="text/markdown"`,
        '<https://media.opengen.dev>; rel="preconnect"',
      ].join(', '),
    );
    return finalize(response);
  }

  const markdownMatch = resolveMarkdownRoute(pathname, searchParams);

  if (markdownMatch) {
    if (markdownMatch.explicitMd || wantsMarkdown) {
      if (markdownMatch.respond) {
        return finalize(
          respondFromMarkdownRoute(
            markdownMatch.respond(),
            request.method,
            markdownMatch.canonicalPath,
          ),
        );
      }
      return finalize(
        markdownResponse(markdownMatch.render(), request.method, 200, 'public, max-age=300', {
          canonicalPath: markdownMatch.canonicalPath,
          noindex: markdownMatch.explicitMd || isFilteredModelsQuery,
        }),
      );
    }
    const seriesQuery = resolveSeriesVariantQuery(pathname, searchParams);
    if (seriesQuery.type === 'redirect') {
      return finalize(NextResponse.redirect(new URL(seriesQuery.destination, request.url), 308));
    }
    if (seriesQuery.type === 'not-found') {
      return finalize(htmlNotFoundResponse(request.method));
    }
    const response = NextResponse.next();
    appendVaryToken(response.headers, 'Accept');
    const markdownTwinPath =
      markdownMatch.canonicalPath === '/' ? '/index.md' : `${markdownMatch.canonicalPath}.md`;
    const alternateMdLink = `<${canonicalUrl(markdownTwinPath)}>; rel="alternate"; type="text/markdown"`;
    if (pathname === '/') {
      response.headers.set('Link', `<${canonicalUrl('/')}>; rel="canonical", ${alternateMdLink}`);
    } else if (webEdition.edition === 'ee' && galleryPaths.test(pathname)) {
      response.headers.set(
        'Link',
        `${alternateMdLink}, <https://media.opengen.dev>; rel="preconnect"`,
      );
    } else {
      response.headers.set('Link', alternateMdLink);
    }
    if (isFilteredModelsQuery) {
      response.headers.set('X-Robots-Tag', 'noindex, follow');
    }
    return finalize(response);
  }

  const seriesQuery = resolveSeriesVariantQuery(pathname, searchParams);
  if (seriesQuery.type === 'redirect') {
    return finalize(NextResponse.redirect(new URL(seriesQuery.destination, request.url), 308));
  }
  if (seriesQuery.type === 'not-found') {
    return finalize(
      wantsMarkdown
        ? markdownResponse(renderNotFoundMarkdown(pathname), request.method, 404, 'no-store')
        : htmlNotFoundResponse(request.method),
    );
  }

  if (isKnownWebRoute(pathname, searchParams)) {
    return finalize(NextResponse.next());
  }

  if (wantsMarkdown && !/\.xml$/i.test(pathname)) {
    return finalize(
      markdownResponse(renderNotFoundMarkdown(pathname), request.method, 404, 'no-store'),
    );
  }

  const response = NextResponse.next();
  appendVaryToken(response.headers, 'Accept');
  return finalize(response);
}

export const config = {
  matcher: [
    /*
     * Run Proxy on web routes while skipping Next.js static/image internals and
     * dedicated API/auth/media/webhook/well-known path prefixes. Exact prefix
     * roots (e.g. /mcp, /v1) and static assets are also guarded inside proxy().
     */
    '/((?!_next/static|_next/image|v1/|api/|oauth/|auth/|billing/pay/|media/|\\.well-known/|mcp/\\.well-known/|mcp/readonly/\\.well-known/|webhooks/).*)',
  ],
};
