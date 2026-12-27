import type { Catalog, Operation } from '@media-router/contracts';
import {
  PRICE_NOTE,
  getSupportedModelsForOperation,
  renderDocPageMarkdown,
  renderSupportedModelsMarkdown,
} from './catalog-models';
import { RAW_DOC_SOURCES, type RawDocSource } from './generated';
import {
  PUBLIC_REST_ENDPOINT_COUNT,
  buildModelConnectGuideFromPages,
  buildOperationGuideLinksFromPages,
  renderModelConnectMarkdown,
} from './model-connect';
import {
  parseFrontmatter,
  parseMarkdownBlocks,
  parseMarkdownDocument,
  slugifyHeading,
  stripTrailingSlashes,
} from './parser';
import {
  DOC_SCHEMA_TYPES,
  DOC_SECTIONS,
  DOC_TOPICS,
  type CodeTabItem,
  type DocBlock,
  type DocCalloutKind,
  type DocFrontmatter,
  type DocHeading,
  type DocPage,
  type DocPageNavLink,
  type DocSchemaType,
  type DocSearchHit,
  type DocSearchResponse,
  type DocSection,
  type DocsSearchItem,
  type DocTopic,
  type FaqItem,
  type McpDocTopic,
  type ModelConnectDocLink,
  type ModelConnectGuide,
  type ModelConnectStep,
  type SupportedOperationModel,
} from './schema';
import { buildStaticSearchEntriesFromPages, searchDocPagesFromList } from './search';
import { buildPreviewModelAgentPrompt } from './preview-models';

const SECTION_ORDER: Record<DocSection, number> = {
  'getting-started': 0,
  concepts: 1,
  guides: 2,
  reference: 3,
};

const SECTION_HEADINGS: Record<DocSection, string> = {
  'getting-started': 'Getting Started',
  concepts: 'Core Concepts',
  guides: 'Guides',
  reference: 'Reference',
};

function buildDocPages(sources: readonly RawDocSource[]): readonly DocPage[] {
  const parsed = sources.map((source) => parseMarkdownDocument(source.raw));
  parsed.sort(
    (a, b) =>
      SECTION_ORDER[a.frontmatter.section] - SECTION_ORDER[b.frontmatter.section] ||
      a.frontmatter.order - b.frontmatter.order ||
      a.frontmatter.slug.localeCompare(b.frontmatter.slug),
  );

  return parsed.map((page, index): DocPage => {
    const prevPage = index > 0 ? parsed[index - 1] : undefined;
    const nextPage = index + 1 < parsed.length ? parsed[index + 1] : undefined;
    return {
      ...page,
      ...(prevPage
        ? {
            prev: {
              path: prevPage.frontmatter.path,
              title: prevPage.frontmatter.title,
              h1: prevPage.frontmatter.h1,
            },
          }
        : {}),
      ...(nextPage
        ? {
            next: {
              path: nextPage.frontmatter.path,
              title: nextPage.frontmatter.title,
              h1: nextPage.frontmatter.h1,
            },
          }
        : {}),
    };
  });
}

export const DOC_PAGES: readonly DocPage[] = buildDocPages(RAW_DOC_SOURCES);

function normalizeDocPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed.length > 1) return stripTrailingSlashes(trimmed) || '/';
  return trimmed;
}

export function getDocByPath(path: string): DocPage | undefined {
  const normalized = normalizeDocPath(path);
  return DOC_PAGES.find((page) => page.frontmatter.path === normalized);
}

export function getDocBySlug(slug: string): DocPage | undefined {
  return DOC_PAGES.find(
    (page) => page.frontmatter.section !== 'guides' && page.frontmatter.slug === slug,
  );
}

export function getGuideBySlug(slug: string): DocPage | undefined {
  return DOC_PAGES.find(
    (page) => page.frontmatter.section === 'guides' && page.frontmatter.slug === slug,
  );
}

export function listDocsBySection(section: DocSection): readonly DocPage[] {
  return DOC_PAGES.filter((page) => page.frontmatter.section === section);
}

export function listOperationGuides(): readonly DocPage[] {
  return DOC_PAGES.filter(
    (page) =>
      page.frontmatter.section === 'guides' && page.frontmatter.supportedOperation !== undefined,
  );
}

export function getGuideForOperation(operation: Operation): DocPage | undefined {
  return DOC_PAGES.find((page) => page.frontmatter.supportedOperation === operation);
}

export function buildModelConnectGuide(options: {
  modelId: string;
  operation?: Operation;
  origin?: string;
  catalog?: Catalog;
  pages?: readonly DocPage[];
}): ModelConnectGuide {
  return buildModelConnectGuideFromPages(options.pages ?? DOC_PAGES, options);
}

export function buildOperationGuideLinks(
  operations: readonly Operation[],
  pages: readonly DocPage[] = DOC_PAGES,
): ModelConnectDocLink[] {
  return buildOperationGuideLinksFromPages(pages, operations);
}

export function searchDocPages(options: {
  query: string;
  topic?: McpDocTopic;
  limit?: number;
  publicOrigin: string;
  fullContent?: boolean;
  maxContentChars?: number;
  pages?: readonly DocPage[];
}): DocSearchResponse {
  return searchDocPagesFromList(options.pages ?? DOC_PAGES, options);
}

export function buildStaticSearchEntries(origin = 'https://opengen.dev'): DocsSearchItem[] {
  return buildStaticSearchEntriesFromPages(DOC_PAGES, origin);
}

export function renderWhenToUseOpenGenMarkdown(
  origin = 'https://opengen.dev',
  pages: readonly DocPage[] = DOC_PAGES,
): string {
  const cleanOrigin = stripTrailingSlashes(origin);
  const quickstart = pages.find(
    (page) => page.frontmatter.section !== 'guides' && page.frontmatter.slug === 'quickstart',
  );
  if (!quickstart) {
    throw new Error('Canonical quickstart doc page is missing from @media-router/docs.');
  }
  const lines = quickstart.bodyMarkdown.split(/\r?\n/);
  const startIndex = lines.findIndex((line) => line.trimEnd() === '## When to use OpenGen');
  if (startIndex === -1) {
    throw new Error('Canonical "## When to use OpenGen" section is missing from quickstart.md.');
  }
  let endIndex = lines.length;
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    if (lines[i]!.startsWith('## ')) {
      endIndex = i;
      break;
    }
  }
  return lines.slice(startIndex, endIndex).join('\n').replaceAll('{{ORIGIN}}', cleanOrigin).trim();
}

export function renderDocsLlmsIndex(origin: string, pages: readonly DocPage[] = DOC_PAGES): string {
  const cleanOrigin = stripTrailingSlashes(origin);
  const lines: string[] = [
    '# OpenGen Documentation',
    '',
    '> Single-source developer and AI-agent documentation for OpenGen. Every page below is available in raw Markdown (`.md`) and via `Accept: text/markdown` content negotiation with an actionable `## Agent Prompt`.',
    '',
    `- [Docs Hub](${cleanOrigin}/docs.md): Entry point for quickstart, core concepts, operation guides, and API reference.`,
    `- [Full Documentation Bundle](${cleanOrigin}/llms-full.txt): Concatenated Markdown corpus of all documentation and operation guides.`,
    `- [Interactive API Reference](${cleanOrigin}/docs/api.md): ${PUBLIC_REST_ENDPOINT_COUNT} public REST endpoints across 8 tags, backed by [\`/openapi.json\`](${cleanOrigin}/openapi.json).`,
    `- [Agent & MCP Client Setup](${cleanOrigin}/docs/clients.md): Setup guides and live verification boundaries for hosted and local MCP/CLI clients.`,
  ];

  for (const section of DOC_SECTIONS) {
    const sectionPages = pages.filter((page) => page.frontmatter.section === section);
    if (sectionPages.length === 0) continue;
    lines.push('', `## ${SECTION_HEADINGS[section]}`, '');
    for (const page of sectionPages) {
      const summary = page.frontmatter.summary.replaceAll('{{ORIGIN}}', cleanOrigin).trim();
      lines.push(
        `- [${page.frontmatter.h1}](${cleanOrigin}${page.frontmatter.path}.md): ${summary}`,
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

export function renderLlmsFull(origin: string, pages: readonly DocPage[] = DOC_PAGES): string {
  const cleanOrigin = stripTrailingSlashes(origin);
  const header = [
    '# OpenGen Full Documentation',
    '',
    `> Complete single-source Markdown documentation corpus for OpenGen (${cleanOrigin}). Includes every page's \`## Agent Prompt\` and live \`@media-router/catalog\` \`## Supported Models\` tables.`,
  ].join('\n');

  if (pages.length === 0) {
    return `${header}\n`;
  }

  const renderedPages = pages.map((page) => {
    const sourceLine = `Source: ${cleanOrigin}${page.frontmatter.path}.md (Reviewed ${page.frontmatter.reviewedAt})`;
    return `${sourceLine}\n\n${renderDocPageMarkdown(page, cleanOrigin).trimEnd()}`;
  });

  return `${header}\n\n---\n\n${renderedPages.join('\n\n---\n\n')}\n`;
}

export {
  DOC_SCHEMA_TYPES,
  DOC_SECTIONS,
  DOC_TOPICS,
  PRICE_NOTE,
  RAW_DOC_SOURCES,
  buildPreviewModelAgentPrompt,
  getSupportedModelsForOperation,
  parseFrontmatter,
  parseMarkdownBlocks,
  parseMarkdownDocument,
  renderDocPageMarkdown,
  renderModelConnectMarkdown,
  renderSupportedModelsMarkdown,
  slugifyHeading,
};

export type {
  CodeTabItem,
  DocBlock,
  DocCalloutKind,
  DocFrontmatter,
  DocHeading,
  DocPage,
  DocPageNavLink,
  DocSchemaType,
  DocSearchHit,
  DocSearchResponse,
  DocSection,
  DocsSearchItem,
  DocTopic,
  FaqItem,
  McpDocTopic,
  ModelConnectDocLink,
  ModelConnectGuide,
  ModelConnectStep,
  RawDocSource,
  SupportedOperationModel,
};
