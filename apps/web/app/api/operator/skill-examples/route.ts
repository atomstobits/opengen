import { revalidatePath, revalidateTag } from 'next/cache';
import { webEdition } from '@opengen/web-edition';
import { forward } from '../../../proxy';
import { SKILL_GALLERY_TAG } from '../../../skills/publication';

async function handle(request: Request) {
  if (!webEdition.loadSkillExamples) return new Response(null, { status: 404 });
  const response = await forward(request, '/internal/operator/skill-examples');
  response.headers.set('Cache-Control', 'private, no-store');
  if (response.ok && request.method === 'POST') {
    const { data, action } = await response.clone().json();
    if (
      (action === 'publish' || action === 'unpublish') &&
      typeof data?.id === 'string' &&
      /^[a-z0-9-]+$/.test(data.id)
    ) {
      revalidateTag(SKILL_GALLERY_TAG, { expire: 0 });
      revalidatePath('/skills', 'layout');
      for (const path of [
        '/skills',
        '/skills/reverse-video',
        '/skills/reverse-video/examples',
        '/skills/reverse-video/examples/' + data.id,
        '/llms-full.txt',
        '/sitemap.xml',
      ])
        revalidatePath(path);
    }
  }
  return response;
}
export const GET = handle;
export const POST = handle;
