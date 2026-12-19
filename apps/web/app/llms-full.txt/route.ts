import { renderLlmsFull } from '@media-router/docs';
import {
  renderApiReferenceMarkdown,
  renderClientsIndexMarkdown,
  renderSkillDetailMarkdown,
  renderSkillsHubMarkdown,
} from '../agentic-markdown';
import { siteOrigin } from '../origin';
import { listPublishedMcpSkills } from '../skills/skill-catalog-ui';

export function GET() {
  const origin = siteOrigin();
  const docsCorpus = renderLlmsFull(origin).trimEnd();
  const apiSummary = renderApiReferenceMarkdown(origin).trim();
  const clientsSummary = renderClientsIndexMarkdown(origin).trim();
  const skillsSummary = [
    renderSkillsHubMarkdown(origin).trim(),
    ...listPublishedMcpSkills().map((skill) => renderSkillDetailMarkdown(skill, origin).trim()),
  ].join('\n\n---\n\n');

  const text = `${docsCorpus}

---

${apiSummary}

---

${clientsSummary}

---

${skillsSummary}
`;

  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
