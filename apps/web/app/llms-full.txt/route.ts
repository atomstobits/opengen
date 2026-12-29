import { DOC_PAGES, renderLlmsFull } from '@media-router/docs';
import {
  renderApiReferenceMarkdown,
  renderClientsIndexMarkdown,
  renderSkillDetailMarkdown,
  renderSkillsHubMarkdown,
} from '../agentic-markdown';
import { withModelShutdowns } from '../docs/model-shutdowns';
import { discoveryCacheHeaders } from '../discovery-cache';
import { siteOrigin } from '../origin';
import { listPublishedMcpSkills } from '../skills/skill-catalog-ui';

import { skillSnapshot } from '../skills/published-examples';
export async function GET() {
  const snapshot = await skillSnapshot();
  const origin = siteOrigin();
  const docsCorpus = renderLlmsFull(origin, DOC_PAGES.map(withModelShutdowns)).trimEnd();
  const apiSummary = renderApiReferenceMarkdown(origin).trim();
  const clientsSummary = renderClientsIndexMarkdown(origin).trim();
  const skillsSummary = [
    renderSkillsHubMarkdown(origin, snapshot).trim(),
    ...listPublishedMcpSkills().map((skill) =>
      renderSkillDetailMarkdown(skill, origin, snapshot).trim(),
    ),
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
      ...discoveryCacheHeaders(snapshot ? 'dynamic' : 'static'),
    },
  });
}
