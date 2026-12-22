import { parseMarkdownBlocks, type DocBlock, type DocPage } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import type { WebEditionDocsLink } from '../edition-contract';

export const RELATED_ARTICLES_HEADING = 'Related articles';

export const relatedArticles = (path: string): readonly WebEditionDocsLink[] =>
  webEdition.getDocsEditorialGuides?.(path) ?? [];

const markdownLink = ({ label, href }: WebEditionDocsLink) => `[${label}]({{ORIGIN}}${href})`;

const markdownList = (articles: readonly WebEditionDocsLink[]) =>
  [
    `## ${RELATED_ARTICLES_HEADING}`,
    '',
    ...articles.map((article) => `- ${markdownLink(article)}`),
  ].join('\n');

type Heading = Extract<DocBlock, { type: 'heading' }>;
const headingLine = ({ level, text }: Heading) => `\n${'#'.repeat(level)} ${text}\n`;

/**
 * Adds the edition's articles to a docs page: under the heading an article names, or in a list at
 * the end. The page and its Markdown copy are both made from the result, so they always agree.
 */
export function withRelatedArticles(page: DocPage): DocPage {
  const articles = relatedArticles(page.frontmatter.path);
  if (articles.length === 0) return page;

  const headings = page.blocks.filter((block): block is Heading => block.type === 'heading');
  let body = `\n${page.bodyMarkdown}\n`;
  for (const [index, heading] of headings.entries()) {
    const links = articles.filter(({ section }) => section === heading.id);
    if (links.length === 0) continue;
    const next = headings.slice(index + 1).find(({ level }) => level <= heading.level);
    const end = next
      ? body.indexOf(headingLine(next), body.indexOf(headingLine(heading)) + 1)
      : body.length;
    body = `${body.slice(0, end).trimEnd()}\n\nRead more: ${links.map(markdownLink).join(', ')}\n${body.slice(end)}`;
  }

  const placed = new Set(headings.map(({ id }) => id));
  const rest = articles.filter(({ section }) => !section || !placed.has(section));
  if (rest.length > 0) body = `${body.trimEnd()}\n\n${markdownList(rest)}`;

  const bodyMarkdown = body.trim();
  return { ...page, bodyMarkdown, ...parseMarkdownBlocks(bodyMarkdown) };
}

/** The same list for a page that is not built from a Markdown file. Empty without articles. */
export function relatedArticlesMarkdown(path: string, origin: string): string {
  const articles = relatedArticles(path);
  if (articles.length === 0) return '';
  return markdownList(articles).replaceAll('{{ORIGIN}}', origin.replace(/\/$/, ''));
}
