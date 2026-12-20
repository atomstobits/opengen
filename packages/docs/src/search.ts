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

const DEFAULT_COMPACT_DOC_MAX_CHARS = 2_200;
const SUPPORTED_MODELS_QUERY_RE = /\b(models?|supported|pricing|cheapest|providers?|routes?)\b/i;

function buildDocContentForSearch(
  page: DocPage,
  origin: string,
  includeSupportedModels = true,
): string {
  const body = page.bodyMarkdown.replaceAll('{{ORIGIN}}', origin).trim();
  if (!page.frontmatter.supportedOperation || !includeSupportedModels) return body;
  const modelsTable = renderSupportedModelsMarkdown(page.frontmatter.supportedOperation, origin);
  return body ? `${body}\n\n${modelsTable}` : modelsTable;
}

function truncateAtBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const doubleNewline = slice.lastIndexOf('\n\n');
  if (doubleNewline >= Math.floor(maxChars * 0.5)) {
    return slice.slice(0, doubleNewline).trimEnd();
  }
  const singleNewline = slice.lastIndexOf('\n');
  if (singleNewline >= Math.floor(maxChars * 0.5)) {
    return slice.slice(0, singleNewline).trimEnd();
  }
  return slice.trimEnd();
}

function extractRelevantDocExcerpt(
  body: string,
  tokens: readonly string[],
  queryLower: string,
  maxChars: number,
): { content: string; truncated: boolean } {
  if (body.length <= maxChars) return { content: body, truncated: false };
  const rawSections = body
    .split(/\n(?=## )/)
    .map((section) => section.trim())
    .filter(Boolean);
  if (rawSections.length <= 1) {
    return {
      content: `${truncateAtBoundary(body, maxChars)}\n\n… (truncated; pass fullContent: true or open markdownUrl for the full page)`,
      truncated: true,
    };
  }
  const scoredSections = rawSections.map((section, index) => {
    const firstLineEnd = section.indexOf('\n');
    const headingLower = (
      firstLineEnd >= 0 ? section.slice(0, firstLineEnd) : section
    ).toLowerCase();
    const bodyLower = section.toLowerCase();
    let score = index === 0 && section.length <= 600 ? 1 : 0;
    if (queryLower.length >= 2) {
      if (headingLower.includes(queryLower)) score += 10;
      if (bodyLower.includes(queryLower)) score += 6;
    }
    for (const token of tokens) {
      if (headingLower.includes(token)) score += 4;
      if (bodyLower.includes(token)) score += 1;
    }
    return { section, index, score };
  });
  const ordered = [...scoredSections].sort((a, b) => b.score - a.score || a.index - b.index);
  const picked: typeof scoredSections = [];
  let usedChars = 0;
  for (const entry of ordered) {
    if (picked.length > 0 && entry.score === 0 && usedChars > Math.floor(maxChars * 0.5)) continue;
    const sep = picked.length > 0 ? 2 : 0;
    if (usedChars + sep + entry.section.length <= maxChars) {
      picked.push(entry);
      usedChars += sep + entry.section.length;
    } else if (picked.length === 0) {
      picked.push({
        ...entry,
        section: truncateAtBoundary(entry.section, maxChars),
      });
      usedChars = picked[0]!.section.length;
      break;
    }
  }
  picked.sort((a, b) => a.index - b.index);
  const joined = picked.map((entry) => entry.section).join('\n\n');
  const truncated = picked.length < rawSections.length || joined.length < body.length;
  return {
    content: truncated
      ? `${joined}\n\n… (truncated; pass fullContent: true or open markdownUrl for the full page)`
      : joined,
    truncated,
  };
}

export function searchDocPagesFromList(
  pages: readonly DocPage[],
  options: {
    query: string;
    topic?: McpDocTopic;
    limit?: number;
    publicOrigin: string;
    fullContent?: boolean;
    maxContentChars?: number;
  },
): DocSearchResponse {
  const origin = stripTrailingSlashes(options.publicOrigin);
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 10);
  const fullContent = options.fullContent ?? true;
  const maxContentChars = Math.min(
    Math.max(options.maxContentChars ?? DEFAULT_COMPACT_DOC_MAX_CHARS, 400),
    20_000,
  );
  const queryLower = options.query.trim().toLowerCase();
  const tokens = tokenize(options.query);
  const pool = options.topic
    ? pages.filter(
        (page) =>
          page.frontmatter.mcpTopic === options.topic ||
          Boolean(page.frontmatter.mcpTopics?.includes(options.topic!)),
      )
    : pages;

  const rawScored = pool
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

  // When strong title/keyword/slug matches exist, drop incidental body-only noise hits.
  const topScore = rawScored[0]?.score ?? 0;
  const scored =
    tokens.length > 0 && topScore >= 12 ? rawScored.filter((entry) => entry.score >= 3) : rawScored;

  const includeSupportedModels = fullContent || SUPPORTED_MODELS_QUERY_RE.test(options.query);
  const docs: DocSearchHit[] = scored.slice(0, limit).map(({ page }) => {
    const rawContent = buildDocContentForSearch(page, origin, includeSupportedModels);
    const rendered = fullContent
      ? { content: rawContent, truncated: false }
      : extractRelevantDocExcerpt(rawContent, tokens, queryLower, maxContentChars);
    const url = `${origin}${page.frontmatter.path}`;
    return {
      id: page.frontmatter.slug,
      topic: page.frontmatter.mcpTopic,
      title: page.frontmatter.h1,
      url,
      markdownUrl: `${url}.md`,
      summary: page.frontmatter.summary.replaceAll('{{ORIGIN}}', origin),
      agentPrompt: page.frontmatter.agentPrompt.replaceAll('{{ORIGIN}}', origin),
      content: rendered.content,
      ...(fullContent ? {} : { truncated: rendered.truncated }),
    };
  });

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
        'Explore all 31 public OpenAPI endpoints across models, pricing, generations, assets, media processing, webhooks, and account.',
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
