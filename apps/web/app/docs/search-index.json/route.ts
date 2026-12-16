import { buildDocsSearchIndex } from '../docs-search-index';

export const dynamic = 'force-static';

export function GET() {
  return Response.json(buildDocsSearchIndex(), { headers: { 'X-Robots-Tag': 'noindex' } });
}
