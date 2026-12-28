import { buildDocsSearchIndex } from '../docs-search-index';

export const dynamic = 'force-static';
/** A model leaves the search within an hour of its closing. */
export const revalidate = 3600;

export function GET() {
  return Response.json(buildDocsSearchIndex(), { headers: { 'X-Robots-Tag': 'noindex' } });
}
