import type { MetadataRoute } from 'next';
import { canonicalUrl, sitemapEntries } from './seo';

export const dynamic = 'force-dynamic';

import { skillSnapshot } from './skills/published-examples';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return sitemapEntries(await skillSnapshot()).map(({ path, lastModified }) => ({
    url: canonicalUrl(path),
    ...(lastModified ? { lastModified } : {}),
  }));
}
