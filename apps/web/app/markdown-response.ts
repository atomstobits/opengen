import { NextResponse } from 'next/server';
import { canonicalUrl } from './origin';
export function markdownResponse(
  body: string,
  method: string,
  status: number,
  cacheControl: string,
  options?: { canonicalPath?: string; noindex?: boolean; cdnCacheControl?: string },
): NextResponse {
  const headers = new Headers({
    'Content-Type': 'text/markdown; charset=utf-8',
    Vary: 'Accept',
    'Cache-Control': cacheControl,
  });
  if (options?.cdnCacheControl) {
    headers.set('CDN-Cache-Control', options.cdnCacheControl);
    headers.set('Vercel-CDN-Cache-Control', options.cdnCacheControl);
  }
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
