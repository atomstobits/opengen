import { skillBySlug } from '@media-router/contracts';
import { canonicalUrl, siteOrigin } from '../../../seo';

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await context.params;
  const origin = siteOrigin();
  const text = skillBySlug(slug, origin);
  if (text === null) {
    return Response.json(
      { error: { code: 'not_found', message: 'Skill not found.' } },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const canonicalTarget = slug === 'opengen' ? canonicalUrl('/') : canonicalUrl(`/skills/${slug}`);
  return new Response(text, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=60',
      Link: `<${canonicalTarget}>; rel="canonical"`,
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
