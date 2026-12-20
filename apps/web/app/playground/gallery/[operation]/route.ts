import { generationOperations } from '@media-router/contracts/generation';
import { getEditionGalleryExamples } from '../../../example-library';

export const dynamic = 'force-static';
export const dynamicParams = false;
export function generateStaticParams() {
  return generationOperations.map((operation) => ({ operation }));
}

// Only the edition's curated public entries. Never inspect a session or job.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ operation: string }> },
) {
  const { operation } = await params;
  const examples = await getEditionGalleryExamples();
  return Response.json(
    examples.filter((entry) => entry.operation === operation),
    {
      headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300', 'X-Robots-Tag': 'noindex' },
    },
  );
}
