import { skillBySlug } from '@media-router/contracts';
import { siteOrigin } from '../../../seo';

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  const text = skillBySlug(slug, siteOrigin());
  if (text === null) {
    return Response.json(
      { error: { code: 'not_found', message: 'Skill not found.' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return new Response(text, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=60',
    },
  });
}
