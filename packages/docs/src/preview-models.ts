import type { PreviewModelSeries } from '@media-router/contracts';
import { stripTrailingSlashes } from './parser';

/**
 * Single-source agent prompt for non-executable preview model pages.
 * Shared verbatim between the on-page `<AgentPromptBox>` and `/[provider]/[series].md`.
 */
export function buildPreviewModelAgentPrompt(
  preview: Pick<
    PreviewModelSeries,
    'id' | 'name' | 'modality' | 'availabilityNote' | 'relatedSeriesIds'
  >,
  origin = 'https://opengen.dev',
): string {
  const cleanOrigin = stripTrailingSlashes(origin);
  const relatedList = preview.relatedSeriesIds.length
    ? preview.relatedSeriesIds.map((id) => `\`${id}\` (${cleanOrigin}/${id}.md)`).join(', ')
    : `${cleanOrigin}/models.md`;

  return [
    `Inspect ${preview.name} (\`${preview.id}\`) on OpenGen: ${cleanOrigin}/${preview.id}.md`,
    '',
    'Status: PREVIEW ONLY — NOT EXECUTABLE YET.',
    `${preview.availabilityNote}`,
    '',
    'Do not call `POST /v1/generations`, `POST /v1/pricing/estimate`, or MCP `generate` with `' +
      preview.id +
      '` yet; it has no live API routes, endpoint schemas, or published pricing in the executable catalog.',
    '',
    preview.relatedSeriesIds.length
      ? `If you need to generate live ${preview.modality} outputs right now via OpenGen REST API, CLI, or MCP, use one of these live alternatives instead: ${relatedList}.`
      : `Browse live executable models at ${cleanOrigin}/models.md or via GET ${cleanOrigin}/v1/models (zero auth).`,
  ].join('\n');
}
