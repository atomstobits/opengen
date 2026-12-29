/**
 * Shared edge caching headers for public crawler and AI discovery endpoints.
 *
 * - Browser `Cache-Control` stays modest (`max-age=60..300`) so clients refresh promptly.
 * - `CDN-Cache-Control` (Cloudflare / RFC 9213) and `Vercel-CDN-Cache-Control` (Vercel Edge)
 *   explicitly set both `max-age` and `s-maxage` plus `stale-while-revalidate=86400` so edge
 *   caches shield origin functions and eliminate cold 2-4s foreground stalls even on dynamic
 *   routes that read runtime origin configuration (`OPENGEN_PUBLIC_URL`) or skill snapshots.
 */
export const DISCOVERY_STATIC_CACHE_CONTROL =
  'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

export const DISCOVERY_STATIC_CDN_CACHE_CONTROL =
  'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400';

export const DISCOVERY_DYNAMIC_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=86400';

export const DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL =
  'public, max-age=300, s-maxage=300, stale-while-revalidate=86400';

export function discoveryCacheHeaders(kind: 'static' | 'dynamic'): Record<string, string> {
  if (kind === 'dynamic') {
    return {
      'Cache-Control': DISCOVERY_DYNAMIC_CACHE_CONTROL,
      'CDN-Cache-Control': DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL,
      'Vercel-CDN-Cache-Control': DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL,
    };
  }
  return {
    'Cache-Control': DISCOVERY_STATIC_CACHE_CONTROL,
    'CDN-Cache-Control': DISCOVERY_STATIC_CDN_CACHE_CONTROL,
    'Vercel-CDN-Cache-Control': DISCOVERY_STATIC_CDN_CACHE_CONTROL,
  };
}
