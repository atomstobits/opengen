import { afterEach, describe, expect, it } from 'vitest';
import { DOC_PAGES, getDocBySlug, renderDocPageMarkdown } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import {
  renderClientDetailMarkdown,
  renderClientsIndexMarkdown,
} from '../apps/web/app/agentic-markdown';
import {
  renderClientPageMarkdown,
  renderClientsHubMarkdown,
} from '../apps/web/app/docs/clients/client-markdown';
import { findAgentClient } from '../apps/web/app/docs/clients/clients';
import { relatedArticles, withRelatedArticles } from '../apps/web/app/docs/related-articles';

const ORIGIN = 'https://opengen.dev';
const FAQ_SECTION = 'how-does-opengen-differ-from-fal-ai-and-replicate';
const edition = webEdition as { getDocsEditorialGuides?: unknown };
const original = edition.getDocsEditorialGuides;

function publish(pages: Record<string, { label: string; href: string; section?: string }[]>) {
  edition.getDocsEditorialGuides = (path: string) => pages[path] ?? [];
}

afterEach(() => {
  edition.getDocsEditorialGuides = original;
});

describe('articles an edition adds to docs pages', () => {
  it('leaves every page as written when the edition has none', () => {
    for (const page of DOC_PAGES) expect(withRelatedArticles(page)).toBe(page);
    expect(relatedArticles('/docs/clients')).toEqual([]);
    const claude = findAgentClient('claude')!;
    for (const markdown of [
      renderClientsIndexMarkdown(ORIGIN),
      renderClientsHubMarkdown(ORIGIN),
      renderClientDetailMarkdown(claude, ORIGIN),
      renderClientPageMarkdown(claude, ORIGIN),
    ]) {
      expect(markdown).not.toContain('Related articles');
    }
  });

  it('puts a link under the heading it belongs to, in the page and its Markdown copy', () => {
    publish({
      '/docs/faq': [{ label: 'Alternatives', href: '/resources/x/', section: FAQ_SECTION }],
    });
    const faq = getDocBySlug('faq')!;
    const page = withRelatedArticles(faq);
    const link = `Read more: [Alternatives]({{ORIGIN}}/resources/x/)`;

    const at = page.blocks.findIndex(
      (block) => block.type === 'heading' && block.id === FAQ_SECTION,
    );
    const answer = faq.blocks[at + 1]!;
    expect(page.blocks.slice(at + 1, at + 3)).toEqual([answer, { type: 'paragraph', text: link }]);
    expect(page.blocks[at + 3]).toEqual(faq.blocks[at + 2]);
    expect(page.headings).toEqual(faq.headings);
    // Structured data keeps the answer as written.
    expect(page.faqItems).toBe(faq.faqItems);

    const before = renderDocPageMarkdown(faq, ORIGIN);
    const after = renderDocPageMarkdown(page, ORIGIN);
    const resolved = link.replace('{{ORIGIN}}', ORIGIN);
    expect(after).toContain(`\n\n${resolved}\n\n## `);
    expect(after.replace(`${resolved}\n\n`, '')).toBe(before);
  });

  it('lists links without a heading, or with one that is gone, at the end of the page', () => {
    publish({
      '/docs/mcp': [
        { label: 'One', href: '/resources/one/' },
        { label: 'Two', href: '/resources/two/', section: 'no-such-heading' },
      ],
    });
    const mcp = getDocBySlug('mcp')!;
    const page = withRelatedArticles(mcp);
    expect(page.blocks.slice(mcp.blocks.length)).toEqual([
      { type: 'heading', id: 'related-articles', level: 2, text: 'Related articles' },
      {
        type: 'list',
        ordered: false,
        items: ['[One]({{ORIGIN}}/resources/one/)', '[Two]({{ORIGIN}}/resources/two/)'],
      },
    ]);
    expect(renderDocPageMarkdown(page, ORIGIN).trimEnd()).toMatch(
      /## Related articles\n\n- \[One\]\(https:\/\/opengen\.dev\/resources\/one\/\)\n- \[Two\]\(https:\/\/opengen\.dev\/resources\/two\/\)$/,
    );
  });

  it('lists links on the assistant pages and in both of their Markdown copies', () => {
    publish({
      '/docs/clients': [{ label: 'Hub article', href: '/resources/hub/' }],
      '/docs/clients/claude': [{ label: 'Claude article', href: '/resources/claude/' }],
    });
    const claude = findAgentClient('claude')!;
    const section = (label: string, path: string) =>
      `## Related articles\n\n- [${label}](${ORIGIN}${path})\n`;
    for (const markdown of [renderClientsIndexMarkdown(ORIGIN), renderClientsHubMarkdown(ORIGIN)]) {
      expect(`${markdown}\n`).toContain(section('Hub article', '/resources/hub/'));
    }
    for (const markdown of [
      renderClientDetailMarkdown(claude, ORIGIN),
      renderClientPageMarkdown(claude, ORIGIN),
    ]) {
      expect(`${markdown}\n`).toContain(section('Claude article', '/resources/claude/'));
    }
    expect(renderClientDetailMarkdown(findAgentClient('codex')!, ORIGIN)).not.toContain(
      'Related articles',
    );
  });
});
