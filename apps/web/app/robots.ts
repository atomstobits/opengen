import type { MetadataRoute } from 'next';
import { webEdition } from '@opengen/web-edition';
import { canonicalUrl, publicIndexingEnabled, siteOrigin } from './seo';

export default function robots(): MetadataRoute.Robots {
  const indexable = publicIndexingEnabled();
  const origin = siteOrigin();
  const sitemaps = [...new Set(['/sitemap.xml', ...(webEdition.extraSitemapPaths ?? [])])].map(
    (path) => canonicalUrl(path),
  );

  return {
    rules: indexable
      ? {
          userAgent: '*',
          allow: '/',
          disallow: [
            '/api/',
            '/dashboard/',
            '/operator/',
            '/settings/',
            '/auth/',
            '/oauth/',
            '/media/',
            '/*?returnTo=',
          ],
        }
      : { userAgent: '*', disallow: '/' },
    sitemap: sitemaps.length === 1 ? sitemaps[0] : sitemaps,
    host: origin,
  };
}
