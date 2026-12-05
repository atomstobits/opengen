/** This is public deployment configuration. Never derive public URLs from request headers or secrets. */
export function siteOrigin(): string {
  const configured =
    process.env.OPENGEN_PUBLIC_URL ?? process.env.MEDIA_ROUTER_PUBLIC_URL ?? 'https://opengen.dev';
  const url = new URL(configured);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('The public site URL must be an HTTP(S) origin without credentials.');
  return url.origin;
}

export function canonicalUrl(path = '/'): string {
  if (!path.startsWith('/') || path.startsWith('//'))
    throw new Error('Canonical paths must be internal absolute paths.');
  const url = new URL(path, siteOrigin());
  url.search = '';
  url.hash = '';
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}
