import type { MetadataRoute } from 'next';
import { canonicalUrl, publicIndexingEnabled, siteOrigin } from './seo';

export default function robots(): MetadataRoute.Robots {
  const indexable = publicIndexingEnabled();
  const origin = siteOrigin();

  return {
    rules: indexable
      ? {
          userAgent: '*',
          allow: '/',
          disallow: [
            '/api/',
            '/app/',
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
    sitemap: canonicalUrl('/sitemap.xml'),
    host: origin,
  };
}
