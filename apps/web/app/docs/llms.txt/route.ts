import { skillCatalog } from '@media-router/contracts';
import { renderDocsLlmsIndex } from '@media-router/docs';
import { agentClients } from '../clients/clients';
import { discoveryCacheHeaders } from '../../discovery-cache';
import { siteOrigin } from '../../origin';

export function GET() {
  const origin = siteOrigin();
  const baseIndex = renderDocsLlmsIndex(origin).trimEnd();
  const text = `${baseIndex}

## Interactive API Reference

- [Public Developer API Reference (Markdown)](${origin}/docs/api.md): All 39 OpenAPI 3.1 endpoints across 8 tags with auth, idempotency, caching, and rate-limit rules.
- [Interactive API Explorer (HTML)](${origin}/docs/api)
- [OpenAPI 3.1 JSON Specification](${origin}/openapi.json)
- [API Versioning & Deprecation Policy (Markdown)](${origin}/docs/versioning.md): /v1 stability, RFC 8594 Sunset and RFC 9745 Deprecation headers (minimum 30 days advance notice for non-security breaking removals), caching, CORS, and RateLimit headers.

## Agent Clients & Setup Evidence

- [All Agent Clients & Verification Matrix](${origin}/docs/clients.md): Setup steps, OAuth/CLI commands, and dated live verification evidence across ${agentClients.length} clients.
${agentClients
  .map(
    (client) => `- [${client.name}](${origin}/docs/clients/${client.slug}.md): ${client.summary}`,
  )
  .join('\n')}

## Full Corpus & Discovery

- [Documentation Hub (Markdown)](${origin}/docs.md)
- [Full Documentation Corpus (llms-full.txt)](${origin}/llms-full.txt)
- [Site AI Index (llms.txt)](${origin}/llms.txt)
- [Agent setup and verification](${origin}/setup.md)
- [Installable Agent Skill (skill.md)](${origin}/skill.md)
- [MCP Skills Playground (Markdown)](${origin}/skills.md): MCP-only workbench for zero-local-install multi-step agent skills.
${skillCatalog
  .filter((item) => item.slug !== 'opengen')
  .map(
    (item) =>
      `- [Workflow Skill: ${item.name}](${origin}/skills/${item.slug}/SKILL.md) ([Playground Markdown](${origin}/skills/${item.slug}.md)): ${item.description}`,
  )
  .join('\n')}
- [About OpenGen](${origin}/about.md)
- [Contact OpenGen](${origin}/contact.md)
`;

  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...discoveryCacheHeaders('static'),
    },
  });
}
