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
import { canonicalUrl } from './app/origin';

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
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return NextResponse.next();
  }

  const { pathname, searchParams } = request.nextUrl;
  if (isBypassedPath(pathname)) {
    return NextResponse.next();
  }

  if (pathname === '/playground') {
    const target = playgroundDestination(searchParams);
    if (target) {
      const destination = request.nextUrl.clone();
      destination.pathname = target;
      return NextResponse.rewrite(destination);
    }
  }

  const legacyRedirect = resolveLegacyRedirect(pathname);
  if (legacyRedirect) {
    const targetUrl = new URL(legacyRedirect, request.url);
    targetUrl.search = request.nextUrl.search;
    return NextResponse.redirect(targetUrl, 308);
  }

  const wantsMarkdown = prefersMarkdown(request.headers.get('accept'));

  if (pathname === '/') {
    const legacyHome = resolveLegacyHomeQuery(searchParams);
    if (legacyHome.type === 'redirect') {
      return NextResponse.redirect(new URL(legacyHome.destination, request.url), 308);
    }
    if (legacyHome.type === 'not-found') {
      return wantsMarkdown
        ? markdownResponse(renderNotFoundMarkdown(pathname), request.method, 404, 'no-store')
        : htmlNotFoundResponse(request.method);
    }
  }

  const isFilteredModelsQuery =
    (pathname === '/models' || pathname === '/models/') && searchParams.size > 0;

  const markdownMatch = resolveMarkdownRoute(pathname, searchParams);

  if (markdownMatch) {
    if (markdownMatch.explicitMd || wantsMarkdown) {
      if (markdownMatch.respond) {
        return respondFromMarkdownRoute(
          markdownMatch.respond(),
          request.method,
          markdownMatch.canonicalPath,
        );
      }
      return markdownResponse(markdownMatch.render(), request.method, 200, 'public, max-age=300', {
        canonicalPath: markdownMatch.canonicalPath,
        noindex: markdownMatch.explicitMd || isFilteredModelsQuery,
      });
    }
    const seriesQuery = resolveSeriesVariantQuery(pathname, searchParams);
    if (seriesQuery.type === 'redirect') {
      return NextResponse.redirect(new URL(seriesQuery.destination, request.url), 308);
    }
    if (seriesQuery.type === 'not-found') {
      return htmlNotFoundResponse(request.method);
    }
    const response = NextResponse.next();
    appendVaryToken(response.headers, 'Accept');
    if (pathname === '/') {
      response.headers.set('Link', `<${canonicalUrl('/')}>; rel="canonical"`);
    }
    if (isFilteredModelsQuery) {
      response.headers.set('X-Robots-Tag', 'noindex, follow');
    }
    return response;
  }

  const seriesQuery = resolveSeriesVariantQuery(pathname, searchParams);
  if (seriesQuery.type === 'redirect') {
    return NextResponse.redirect(new URL(seriesQuery.destination, request.url), 308);
  }
  if (seriesQuery.type === 'not-found') {
    return wantsMarkdown
      ? markdownResponse(renderNotFoundMarkdown(pathname), request.method, 404, 'no-store')
      : htmlNotFoundResponse(request.method);
  }

  if (isKnownWebRoute(pathname, searchParams)) {
    return NextResponse.next();
  }

  if (wantsMarkdown) {
    return markdownResponse(renderNotFoundMarkdown(pathname), request.method, 404, 'no-store');
  }

  const response = NextResponse.next();
  appendVaryToken(response.headers, 'Accept');
  return response;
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
