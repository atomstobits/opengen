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
            '/cdn-cgi/',
            '/dashboard/',
            '/operator/',
            '/settings/',
            '/app$',
            '/app/',
            '/billing',
            '/feedback',
            '/auth/',
            '/oauth/',
            '/media/',
            '/playground?',
            '/playground/selection',
            '/v1/generations',
            '/v1/world-sessions',
            '/v1/keys',
            '/v1/assets',
            '/v1/balance',
            '/v1/analytics',
            '/v1/doctor',
            '/v1/quotes',
            '/v1/images/',
            '/v1/videos/',
            '/v1/models/schema',
            '/v1/catalog/',
            '/v1/operations',
            '/v1/billing/',
            '/v1/webhooks',
            '/*?returnTo=',
          ],
        }
      : { userAgent: '*', disallow: '/' },
    sitemap: sitemaps.length === 1 ? sitemaps[0] : sitemaps,
    host: origin,
  };
}
