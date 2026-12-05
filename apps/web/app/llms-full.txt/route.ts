import { renderLlmsFull } from '@media-router/docs';
import { renderApiReferenceMarkdown, renderClientsIndexMarkdown } from '../agentic-markdown';
import { siteOrigin } from '../origin';

export function GET() {
  const origin = siteOrigin();
  const docsCorpus = renderLlmsFull(origin).trimEnd();
  const apiSummary = renderApiReferenceMarkdown(origin).trim();
  const clientsSummary = renderClientsIndexMarkdown(origin).trim();

  const text = `${docsCorpus}

---

${apiSummary}

---

${clientsSummary}
`;

  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
