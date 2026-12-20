import { getCuratedExamples } from '../example-library';
import { buildExampleFeedEntries, buildFeedEntries, renderAtomFeedXml } from '../feed';

export const dynamic = 'force-dynamic';

export async function GET() {
  const curatedExamples = await getCuratedExamples();
  const xml = renderAtomFeedXml(buildFeedEntries(buildExampleFeedEntries(curatedExamples)));
  return new Response(xml, {
    headers: {
      'Content-Type': 'application/atom+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
