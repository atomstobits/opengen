import { buildFeedEntries, renderAtomFeedXml } from '../feed';

export const dynamic = 'force-dynamic';

export function GET() {
  const xml = renderAtomFeedXml(buildFeedEntries());
  return new Response(xml, {
    headers: {
      'Content-Type': 'application/atom+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
