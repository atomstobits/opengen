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

/** Words that carry no subject. "How do I get an API key?" is about "api" and "key". */
const FILLER_WORDS = new Set(
  (
    'a about all also an and any are as at be been but by can could did do does doing example ' +
    'examples for from get gets getting give go got had has have here how if in into is it its just ' +
    'know let like make many me mean means much my need no not of on one or our out please see ' +
    'should show so some tell than that the their them then there these they this those to too up ' +
    'us use using want was we were what when where which who whose why will with would yes you ' +
    'your opengen'
  ).split(' '),
);

/** Lowercase words, keeping names such as `seedance-2.5`, `upload_asset` and `v1/assets` whole. */
function words(input: string): string[] {
  return input.toLowerCase().match(/[a-z0-9_]+(?:[./-][a-z0-9_]+)*/g) ?? [];
}

function tokenize(input: string): string[] {
  const all = [...new Set(words(input))].filter((word) => word.length >= 2);
  const subject = all.filter((word) => !FILLER_WORDS.has(word));
  return subject.length > 0 ? subject : all;
}

/**
 * A plain word as it may be written: itself, its singular and their plurals. English endings are
 * ambiguous ("statuses", "movies"), so every reading counts, and each gets only its own regular
 * plural: "status" is not in "statues". Names with digits or symbols stay as they are.
 */
function wordForms(word: string): string[] {
  if (!/^[a-z]{3,}$/.test(word)) return [word];
  const readings = [
    word,
    word.replace(/([^s])s$/, '$1'),
    word.replace(/^(.+(?:ch|sh|.[sxz]))es$/, '$1'),
    word.replace(/ies$/, 'y'),
  ];
  const forms = readings.flatMap((reading) => [
    reading,
    /[^aeiou]y$/.test(reading)
      ? reading.replace(/y$/, 'ies')
      : `${reading}${/(?:ch|sh|[sxz])$/.test(reading) ? 'es' : 's'}`,
  ]);
  return [...new Set(forms)];
}

/**
 * Matches terms next to each other, never inside a longer word: "art" is not in "start", and
 * "rate limit" is in "rate-limit". Plain words match their plural.
 */
function termPattern(terms: readonly string[]): RegExp {
  const sources = terms.map(
    (term) =>
      `(?:${wordForms(term)
        .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|')})`,
  );
  return new RegExp(`(?:^|[^a-z0-9])${sources.join('[^a-z0-9]+')}(?![a-z0-9])`);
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
  tokens: readonly RegExp[],
  phrase: RegExp | null,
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
    if (phrase?.test(headingLower)) score += 10;
    if (phrase?.test(bodyLower)) score += 6;
    for (const token of tokens) {
      if (token.test(headingLower)) score += 4;
      if (token.test(bodyLower)) score += 1;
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
  const queryWords = new Set(words(options.query).flatMap(wordForms));
  const subject = tokenize(options.query);
  const tokens = subject.map((token) => termPattern([token]));
  const phrase = subject.length > 0 ? termPattern(subject) : null;
  const pool = options.topic
    ? pages.filter(
        (page) =>
          page.frontmatter.mcpTopic === options.topic ||
          Boolean(page.frontmatter.mcpTopics?.includes(options.topic!)),
      )
    : pages;

  const matches = pool.map((page) => {
    const fm = page.frontmatter;
    const title = `${fm.h1} ${fm.title}`.toLowerCase();
    const summary = fm.summary.toLowerCase();
    const headings = page.headings.map((heading) => heading.text.toLowerCase());
    const content = `${page.bodyMarkdown}\n${fm.agentPrompt}`.toLowerCase();
    const keywords = fm.keywords.map((keyword) => keyword.toLowerCase());
    const names = [fm.slug, fm.path, fm.supportedOperation ?? fm.slug].map((name) =>
      name.toLowerCase(),
    );

    let score = 0;
    if (names.includes(queryLower)) score += 14;
    if (phrase) {
      if (phrase.test(title)) score += 12;
      if (phrase.test(summary)) score += 6;
      if (headings.some((heading) => phrase.test(heading))) score += 5;
      if (phrase.test(content)) score += 4;
    }
    // A keyword such as "add credit" counts when the question has all its words, and more when
    // the question is about nothing else.
    score += Math.max(
      0,
      ...keywords.map((keyword) => {
        const parts = words(keyword);
        if (parts.length === 0 || !parts.every((part) => queryWords.has(part))) return 0;
        const wholeQuestion = tokens.every((token) => token.test(keyword));
        return (parts.length >= 2 ? 12 : 0) + (wholeQuestion ? 10 : 0);
      }),
    );

    const tokenScores = tokens.map((token) => {
      let tokenScore = 0;
      if (names.some((name) => token.test(name))) tokenScore += 4;
      if (keywords.some((keyword) => token.test(keyword))) tokenScore += 4;
      if (token.test(title)) tokenScore += 4;
      if (headings.some((heading) => token.test(heading))) tokenScore += 3;
      if (token.test(summary)) tokenScore += 2;
      if (token.test(content)) tokenScore += 1;
      return tokenScore;
    });
    return { page, score, tokenScores };
  });

  // A word that few pages use says more about the question than one that every page uses.
  const tokenWeights = tokens.map((_, index) =>
    Math.log(1 + pool.length / Math.max(1, matches.filter((m) => m.tokenScores[index]).length)),
  );
  const rawScored = matches
    .map(({ page, score, tokenScores }) => ({
      page,
      score:
        score + tokenScores.reduce((sum, value, index) => sum + value * tokenWeights[index]!, 0),
    }))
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
      : extractRelevantDocExcerpt(rawContent, tokens, phrase, maxContentChars);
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
        'Explore all 38 public OpenAPI endpoints across models, pricing, generations, world-sessions, assets, media processing, webhooks, and account.',
      keywords: [
        'api',
        'openapi',
        'rest',
        'endpoints',
        'world-sessions',
        'media',
        'reference',
        'curl',
      ],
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
