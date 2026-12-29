import { resolveMarkdownRoute, renderNotFoundMarkdown } from '../../agentic-markdown';
import {
  DISCOVERY_DYNAMIC_CACHE_CONTROL,
  DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL,
} from '../../discovery-cache';
import { markdownResponse } from '../../markdown-response';
import { galleryPaths } from '../../skills/publication';
import { skillSnapshot } from '../../skills/published-examples';
import { webEdition } from '@opengen/web-edition';

export async function GET(request: Request) {
  const path = new URL(request.url).searchParams.get('path') ?? '';
  if (!webEdition.loadSkillExamples || !galleryPaths.test(path))
    return new Response(null, { status: 404 });
  const match = resolveMarkdownRoute(path, undefined, await skillSnapshot());
  if (!match?.render)
    return markdownResponse(renderNotFoundMarkdown(path), request.method, 404, 'no-store');
  return markdownResponse(match.render(), request.method, 200, DISCOVERY_DYNAMIC_CACHE_CONTROL, {
    canonicalPath: match.canonicalPath,
    noindex: match.explicitMd,
    cdnCacheControl: DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL,
  });
}
export const HEAD = GET;
