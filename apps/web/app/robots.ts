import type { MetadataRoute } from 'next';
import { canonicalUrl, publicIndexingEnabled, siteOrigin } from './seo';

const HOSTED_OPENGEN_ORIGIN = 'https://opengen.dev';

export default function robots(): MetadataRoute.Robots {
  const indexable = publicIndexingEnabled();
  const origin = siteOrigin();
  const sitemaps = [canonicalUrl('/sitemap.xml')];
  if (indexable && origin === HOSTED_OPENGEN_ORIGIN) {
    sitemaps.push(canonicalUrl('/resources/sitemap.xml'));
  }

  return {
    rules: indexable
      ? {
          userAgent: '*',
          allow: '/',
          disallow: ['/api/', '/dashboard/', '/operator/', '/settings/', '/auth/', '/media/'],
        }
      : { userAgent: '*', disallow: '/' },
    sitemap: sitemaps.length === 1 ? sitemaps[0] : sitemaps,
    host: origin,
  };
}
