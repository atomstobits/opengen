import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { skillBySlug } from '@media-router/contracts';
import { DOC_PAGES, renderDocPageMarkdown } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import {
  MCP_TOOLS,
  buildMcpServerCard,
  type McpToolSummary,
} from '../apps/web/app/.well-known/discovery';
import { resolveMarkdownRoute } from '../apps/web/app/agentic-markdown';
import { renderClientsHubMarkdown } from '../apps/web/app/docs/clients/client-markdown';
import { MCP_TOOLS as searchTools } from '../apps/web/app/docs/docs-search-index';
import { GET as llms } from '../apps/web/app/llms.txt/route';

const ORIGIN = 'https://opengen.dev';
const PUBLIC = MCP_TOOLS.filter((tool) => tool.access === 'public').length;
const READ_ONLY = MCP_TOOLS.filter((tool) => tool.endpoints.includes('/mcp/readonly')).length;
const extraTool: McpToolSummary = {
  name: 'edition_tool',
  title: 'Edition Tool',
  description: 'A tool that only one edition has.',
  access: 'generate',
  endpoints: ['/mcp'],
};

const edition = webEdition as { extraMcpTools?: readonly McpToolSummary[] };
const { extraMcpTools } = edition;
afterEach(() => {
  edition.extraMcpTools = extraMcpTools;
});

/** Every "21 tools", "**4 public zero-auth tools**" or "all 11 read-only tools", but no "6/6 tools". */
const counts = (text: string) =>
  [...text.matchAll(/(?<![\d/])(\d+)((?: [\w-]+){0,3}?) tools\b/g)].map(([, count, kind]) => ({
    count: Number(count),
    kind: kind!.trim(),
  }));

// `/mcp` has more tools on a gateway whose edition adds some, so one number cannot be right for
// both. A text that every gateway shares counts the core tools and says so.
describe('how many MCP tools OpenGen says it has', () => {
  it('counts only the core tools in texts that every gateway shares', async () => {
    const page = (path: string) => readFile(resolve(import.meta.dirname, '..', path), 'utf8');
    const shared: Record<string, string> = {
      'the skill': skillBySlug('opengen', ORIGIN)!,
      'docs/AUTH.md': await page('docs/AUTH.md'),
      'docs/AGENT-DISCOVERY.md': await page('docs/AGENT-DISCOVERY.md'),
    };
    for (const doc of DOC_PAGES)
      shared[doc.frontmatter.path] =
        `${doc.frontmatter.description}\n${renderDocPageMarkdown(doc, ORIGIN)}`;
    const wrong = Object.entries(shared).flatMap(([name, text]) =>
      counts(text)
        .filter(({ count, kind }) =>
          kind.includes('core')
            ? count !== MCP_TOOLS.length
            : ![PUBLIC, READ_ONLY, READ_ONLY - PUBLIC].includes(count),
        )
        .map(({ count, kind }) => `${name}: ${count} ${kind} tools`),
    );
    expect(wrong).toEqual([]);
    for (const name of ['the skill', 'docs/AUTH.md', '/docs/mcp']) {
      expect(shared[name], name).toContain(`${MCP_TOOLS.length} core tools`);
      expect(shared[name], name).toMatch(/can add (?:its own|more) tools/);
    }
  });

  it.each([
    ['this edition', []],
    ['an edition with one more', [extraTool]],
  ])('counts every tool of %s where the site writes the text', async (_, extra) => {
    edition.extraMcpTools = extra;
    const total = MCP_TOOLS.length + extra.length;
    const card = buildMcpServerCard(ORIGIN);
    expect(card.remotes[0]!.toolCount).toBe(total);
    expect(card.tools.map((tool) => tool.name)).toEqual(
      [...MCP_TOOLS, ...extra].map((tool) => tool.name),
    );
    expect(card.remotes[1]!.toolCount).toBe(READ_ONLY);
    for (const [name, text] of [
      ['llms.txt', await llms().text()],
      ['home page', resolveMarkdownRoute('/')!.render()],
      ['client directory', renderClientsHubMarkdown(ORIGIN)],
    ] as const) {
      const all = counts(text).filter(({ kind }) => !kind.includes('core'));
      expect(new Set(all.map(({ count }) => count)), name).toEqual(
        new Set([PUBLIC, READ_ONLY, total]),
      );
    }
  });

  it('searches the same tools as the server card lists', () => {
    expect(searchTools.map((tool) => tool.name).sort()).toEqual(
      MCP_TOOLS.map((tool) => tool.name).sort(),
    );
  });
});
