import type { MetadataRoute } from 'next';
import { canonicalUrl, sitemapEntries } from './seo';

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries().map(({ path, lastModified }) => ({
    url: canonicalUrl(path),
    ...(lastModified ? { lastModified } : {}),
  }));
}
