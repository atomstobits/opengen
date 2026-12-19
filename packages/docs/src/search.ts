import { catalog, getSeriesForModel, seriesHref } from '@media-router/catalog';
import { renderSupportedModelsMarkdown } from './catalog-models';
import { stripTrailingSlashes } from './parser';
import type {
  DocPage,
  DocSearchHit,
  DocSearchResponse,
  DocSection,
  DocsSearchItem,
  McpDocTopic,
} from './schema';

const SECTION_LABELS: Record<DocSection, string> = {
  'getting-started': 'Getting Started',
  concepts: 'Core Concepts',
  guides: 'Guides',
  reference: 'Reference',
};

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[^a-z0-9/_-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

function buildDocContentForSearch(page: DocPage, origin: string): string {
  const body = page.bodyMarkdown.replaceAll('{{ORIGIN}}', origin).trim();
  if (!page.frontmatter.supportedOperation) return body;
  const modelsTable = renderSupportedModelsMarkdown(page.frontmatter.supportedOperation, origin);
  return body ? `${body}\n\n${modelsTable}` : modelsTable;
}

export function searchDocPagesFromList(
  pages: readonly DocPage[],
  options: {
    query: string;
    topic?: McpDocTopic;
    limit?: number;
    publicOrigin: string;
  },
): DocSearchResponse {
  const origin = stripTrailingSlashes(options.publicOrigin);
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
  const queryLower = options.query.trim().toLowerCase();
  const tokens = tokenize(options.query);
  const pool = options.topic
    ? pages.filter(
        (page) =>
          page.frontmatter.mcpTopic === options.topic ||
          Boolean(page.frontmatter.mcpTopics?.includes(options.topic!)),
      )
    : pages;

  const scored = pool
    .map((page) => {
      const fm = page.frontmatter;
      const titleLower = `${fm.h1} ${fm.title}`.toLowerCase();
      const summaryLower = fm.summary.toLowerCase();
      const headingsLower = page.headings.map((h) => h.text.toLowerCase()).join(' ');
      const contentLower = `${page.bodyMarkdown}\n${fm.agentPrompt}`.toLowerCase();
      const keywordsLower = fm.keywords.map((keyword) => keyword.toLowerCase());
      const slugLower = fm.slug.toLowerCase();
      const pathLower = fm.path.toLowerCase();
      const opLower = fm.supportedOperation?.toLowerCase() ?? '';

      let score = 0;
      if (queryLower.length >= 2) {
        if (slugLower === queryLower || pathLower === queryLower || opLower === queryLower) {
          score += 14;
        }
        if (titleLower.includes(queryLower)) score += 12;
        if (keywordsLower.some((keyword) => keyword === queryLower)) score += 10;
        if (summaryLower.includes(queryLower)) score += 6;
        if (headingsLower.includes(queryLower)) score += 5;
        if (contentLower.includes(queryLower)) score += 4;
      }

      for (const token of tokens) {
        if (slugLower === token || opLower === token) score += 8;
        if (keywordsLower.some((keyword) => keyword === token)) score += 6;
        else if (keywordsLower.some((keyword) => keyword.includes(token))) score += 3;
        if (titleLower.includes(token)) score += 4;
        if (headingsLower.includes(token)) score += 2;
        if (summaryLower.includes(token)) score += 2;
        if (contentLower.includes(token)) score += 1;
      }

      return { page, score };
    })
    .filter((entry) => entry.score > 0 || (options.topic !== undefined && tokens.length === 0))
    .sort(
      (a, b) => b.score - a.score || a.page.frontmatter.path.localeCompare(b.page.frontmatter.path),
    );

  const docs: DocSearchHit[] = scored.slice(0, limit).map(({ page }) => ({
    id: page.frontmatter.slug,
    topic: page.frontmatter.mcpTopic,
    title: page.frontmatter.h1,
    url: `${origin}${page.frontmatter.path}`,
    summary: page.frontmatter.summary.replaceAll('{{ORIGIN}}', origin),
    agentPrompt: page.frontmatter.agentPrompt.replaceAll('{{ORIGIN}}', origin),
    content: buildDocContentForSearch(page, origin),
  }));

  return {
    query: options.query,
    ...(options.topic ? { topic: options.topic } : {}),
    totalMatches: scored.length,
    docs,
  };
}

export function buildStaticSearchEntriesFromPages(
  pages: readonly DocPage[],
  origin = 'https://opengen.dev',
): DocsSearchItem[] {
  const cleanOrigin = stripTrailingSlashes(origin);
  const items: DocsSearchItem[] = [];
  const seenPaths = new Set<string>();

  for (const page of pages) {
    const fm = page.frontmatter;
    seenPaths.add(fm.path);
    items.push({
      id: fm.path,
      kind: fm.section === 'guides' ? 'guide' : 'doc',
      title: fm.h1,
      path: fm.path,
      section: SECTION_LABELS[fm.section],
      summary: fm.summary.replaceAll('{{ORIGIN}}', cleanOrigin),
      keywords: [
        ...fm.keywords,
        fm.slug,
        fm.mcpTopic,
        ...(fm.mcpTopics ?? []),
        ...(fm.supportedOperation ? [fm.supportedOperation] : []),
      ],
    });
  }

  const staticExtras: DocsSearchItem[] = [
    {
      id: '/docs/api',
      kind: 'api',
      title: 'Interactive API Reference',
      path: '/docs/api',
      section: 'Reference',
      summary:
        'Explore all 30 public OpenAPI endpoints across models, pricing, generations, assets, media processing, webhooks, and account.',
      keywords: ['api', 'openapi', 'rest', 'endpoints', 'reference', 'curl'],
    },
    {
      id: '/docs/clients',
      kind: 'client',
      title: 'Agent & MCP Client Setup',
      path: '/docs/clients',
      section: 'Agent Clients',
      summary:
        'Connect ChatGPT, Claude, Claude Code, Codex, Cursor, Grok Bot, Hermes, Muse, and OpenGen CLI via MCP or OAuth.',
      keywords: ['clients', 'mcp', 'oauth', 'chatgpt', 'claude', 'codex', 'cursor', 'cli'],
    },
  ];

  for (const extra of staticExtras) {
    if (!seenPaths.has(extra.path)) {
      seenPaths.add(extra.path);
      items.push(extra);
    }
  }

  for (const model of catalog.models) {
    const series = getSeriesForModel(model.id);
    const modelPath = series
      ? `/${series.id}#variant-${model.id.replaceAll('/', '-')}`
      : (seriesHref(model.id) ?? '/models');
    items.push({
      id: `model:${model.id}`,
      kind: 'model',
      title: model.name,
      path: modelPath,
      section: 'Models',
      summary: model.description,
      keywords: [model.id, model.creator, model.modality, model.familyId, ...model.aliases],
    });
  }

  return items;
}
