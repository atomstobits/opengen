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

function disallowRobotsResponse(method: string): NextResponse {
  const body = 'User-Agent: *\nDisallow: /\n';
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    'X-Robots-Tag': 'noindex, nofollow',
  });
  if (method === 'HEAD') {
    headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
    return new NextResponse(null, { status: 200, headers });
  }
  return new NextResponse(body, { status: 200, headers });
}

function markdownResponse(
  body: string,
  method: string,
  status: number,
  cacheControl: string,
  options?: { canonicalPath?: string; noindex?: boolean },
): NextResponse {
  const headers = new Headers({
    'Content-Type': 'text/markdown; charset=utf-8',
    Vary: 'Accept',
    'Cache-Control': cacheControl,
  });
  if (options?.canonicalPath) {
    headers.set('Link', `<${canonicalUrl(options.canonicalPath)}>; rel="canonical"`);
  }
  if (options?.noindex) {
    headers.set('X-Robots-Tag', 'noindex, follow');
  }
  if (method === 'HEAD') {
    headers.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
    return new NextResponse(null, { status, headers });
  }
  return new NextResponse(body, { status, headers });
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
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page Not Found | OpenGen</title><meta name="robots" content="noindex, nofollow"></head><body><h1>Page not found</h1><p><a href="/">Home</a> · <a href="/models">Model catalog</a> · <a href="/providers">Providers</a> · <a href="/docs">Documentation</a></p></body></html>';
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
  const nonCanonicalMirror = isNonCanonicalVercelProductionHost(request);
  const finalize = (response: NextResponse): NextResponse => {
    if (nonCanonicalMirror) {
      response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return response;
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return finalize(NextResponse.next());
  }

  const { pathname, searchParams } = request.nextUrl;
  if (nonCanonicalMirror && pathname === '/robots.txt') {
    return disallowRobotsResponse(request.method);
  }

  if (isBypassedPath(pathname)) {
    return finalize(NextResponse.next());
  }

  if (pathname === '/playground') {
    const target = playgroundDestination(searchParams);
    if (target) {
      const destination = request.nextUrl.clone();
      destination.pathname = target;
      return finalize(NextResponse.rewrite(destination));
    }
  }

  const legacyRedirect = resolveLegacyRedirect(pathname);
  if (legacyRedirect) {
    const targetUrl = new URL(legacyRedirect, request.url);
    targetUrl.search = request.nextUrl.search;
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
      response.headers.set(
        'Link',
        `<${canonicalUrl('/')}>; rel="canonical", ${alternateMdLink}`,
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

  if (wantsMarkdown) {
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
    '/((?!_next/static|_next/image|v1/|api/|oauth/|auth/|media/|\\.well-known/|webhooks/).*)',
  ],
};
