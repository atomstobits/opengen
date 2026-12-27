import { catalog, getModel, seriesHref } from '@media-router/catalog';
import { parseMarkdownBlocks, type DocPage } from '@media-router/docs';

const HEADING = '## Models that are shutting down\n';
const DAY_MS = 86_400_000;

const link = (id: string) =>
  `[${getModel(id)?.name ?? id}]({{ORIGIN}}${seriesHref(id) ?? '/models'})`;

/** Every model with a shutdown date, the next one first. It stays here after the date, as a record. */
function shutdownTable(): string {
  const rows = catalog.models
    .flatMap(({ id, lifecycle }) =>
      lifecycle?.shutdownOn && lifecycle.closesAt
        ? [{ id, ...lifecycle, shutdownOn: lifecycle.shutdownOn, closesAt: lifecycle.closesAt }]
        : [],
    )
    .sort((a, b) => a.shutdownOn.localeCompare(b.shutdownOn));
  return [
    '| Model | Shutdown date | Last day for new jobs | Use instead |',
    '| --- | --- | --- | --- |',
    ...rows.map(({ id, shutdownOn, closesAt, replacements = [] }) => {
      const lastDay = new Date(Date.parse(closesAt) - DAY_MS).toISOString().slice(0, 10);
      return `| ${link(id)} \`${id}\` | ${shutdownOn} | ${lastDay} | ${replacements.map(link).join(', ') || '—'} |`;
    }),
  ].join('\n');
}

/** Adds the live table to its section of a docs page, for the page and its Markdown copy alike. */
export function withModelShutdowns(page: DocPage): DocPage {
  const start = page.bodyMarkdown.indexOf(HEADING);
  if (start < 0) return page;
  const next = page.bodyMarkdown.indexOf('\n## ', start);
  const end = next < 0 ? page.bodyMarkdown.length : next;
  const bodyMarkdown = `${page.bodyMarkdown.slice(0, end).trimEnd()}\n\n${shutdownTable()}\n${page.bodyMarkdown.slice(end)}`;
  return { ...page, bodyMarkdown, ...parseMarkdownBlocks(bodyMarkdown) };
}
