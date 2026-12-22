const MAX_RETURN_TO_LENGTH = 512;
const BLOCKED_RETURN_TO_PREFIX = /^\/(?:api|auth|oauth|webhooks|v1|mcp|\.well-known)(?:\/|$)/i;

/**
 * Validates a same-origin relative return path for sign-in links.
 * Strictly rejects external URLs, protocol-relative paths, traversal, and internal API/auth routes.
 */
export function safeReturnToPath(candidate: string | null | undefined): string | null {
  if (
    typeof candidate !== 'string' ||
    candidate.length === 0 ||
    candidate.length > MAX_RETURN_TO_LENGTH
  )
    return null;
  if (/[\u0000-\u001f\u007f\s\\]/.test(candidate)) return null;
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return null;
  const rawPathname = candidate.split(/[?#]/)[0]!;
  if (/%(?:2f|5c|00|2e)/i.test(rawPathname)) return null;
  let parsed: URL;
  try {
    parsed = new URL(candidate, 'https://opengen.invalid');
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
  return normalized.length <= MAX_RETURN_TO_LENGTH ? normalized : null;
}

/**
 * Builds a sign-in href preserving a safe same-origin `returnTo` query parameter when appropriate.
 * Leaves non-default login URLs (e.g. `/oauth/login?request=...`) untouched, and avoids echoing
 * `/` (also prerendered as `/index`), `/start`, `/app`, or `/app#start` when auto-deriving from the current browser URL so sign-in lands on `/app`.
 */
export function buildLoginHref(options?: {
  loginUrl?: string;
  returnTo?: string | null;
  currentLocation?: string | null;
}): string {
  const base = options?.loginUrl ?? '/auth/login';
  if (base !== '/auth/login') return base;
  let candidate: string | null = null;
  if (options?.returnTo !== undefined) {
    candidate = safeReturnToPath(options.returnTo);
  } else {
    const raw =
      options?.currentLocation !== undefined
        ? options.currentLocation
        : typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : null;
    const safe = safeReturnToPath(raw);
    if (safe) {
      const pathname = safe.split(/[?#]/)[0]!;
      if (!['/', '/index', '/start'].includes(pathname) && safe !== '/app' && safe !== '/app#start')
        candidate = safe;
    }
  }
  return candidate ? `/auth/login?returnTo=${encodeURIComponent(candidate)}` : '/auth/login';
}

/** Adds a page's campaign tags to a sign-in link, so the gateway can tell where the visit came from. */
export function withCampaignTags(href: '/auth/login', search: string): string {
  const from = new URLSearchParams(search);
  const tags = new URLSearchParams();
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'ref']) {
    const value = from.get(key);
    if (value) tags.set(key, value);
  }
  return tags.size ? `${href}?${tags}` : href;
}
