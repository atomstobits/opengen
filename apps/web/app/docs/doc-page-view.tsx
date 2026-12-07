import { renderDocPageMarkdown, type DocPage } from '@media-router/docs';
import { Footer, SiteHeader } from '../ui';
import { JsonLd, siteOrigin } from '../seo';
import { AgentPromptBox } from './agent-prompt-box';
import { DocsConnectBridge, type DocsConnectBridgeVariant } from './docs-connect-bridge';
import { buildDocPageJsonLd, type BreadcrumbItem } from './docs-jsonld';
import { DocsShell } from './docs-shell';
import { MarkdownArticle } from './markdown-article';
import styles from './markdown-article.module.css';

const SECTION_EYEBROW: Record<DocPage['frontmatter']['section'], string> = {
  'getting-started': 'GETTING STARTED',
  concepts: 'CORE CONCEPTS',
  guides: 'OPERATION & PLATFORM GUIDE',
  reference: 'REFERENCE',
};

export function DocPageView({
  page,
  breadcrumbs,
}: {
  page: DocPage;
  breadcrumbs: readonly BreadcrumbItem[];
}) {
  const origin = siteOrigin();
  const cleanOrigin = origin.replace(/\/$/, '');
  const resolvedSummary = page.frontmatter.summary.replaceAll('{{ORIGIN}}', cleanOrigin);
  const markdownUrl = `${page.frontmatter.path}.md`;
  const pageMarkdown = renderDocPageMarkdown(page, origin);

  const tocEntries: (readonly [string, string])[] = [
    ...page.headings
      .filter((heading) => heading.level === 2)
      .map((heading) => [heading.id, heading.text] as const),
    ...(page.frontmatter.supportedOperation
      ? ([['supported-models', 'Supported Models']] as const)
      : []),
  ];

  const howToSteps =
    page.frontmatter.schemaType === 'HowTo'
      ? page.headings
          .filter((heading) => heading.level === 2)
          .map((heading) => ({
            name: heading.text,
            url: `${origin.replace(/\/$/, '')}${page.frontmatter.path}#${heading.id}`,
          }))
      : [];

  return (
    <>
      <JsonLd
        data={buildDocPageJsonLd({
          schemaType: page.frontmatter.schemaType,
          title: page.frontmatter.title,
          h1: page.frontmatter.h1,
          description: page.frontmatter.description,
          path: page.frontmatter.path,
          reviewedAt: page.frontmatter.reviewedAt,
          keywords: page.frontmatter.keywords,
          breadcrumbs,
          steps: howToSteps,
          faqItems: page.faqItems,
        })}
      />
      <SiteHeader active="docs" />
      <DocsShell activePath={page.frontmatter.path} onThisPage={tocEntries}>
        <main className="docs-page">
          <nav className="page-breadcrumb" aria-label="Breadcrumb">
            {breadcrumbs.map((crumb, index) => {
              const isLast = index === breadcrumbs.length - 1;
              return (
                <span key={crumb.path} style={{ display: 'inline-flex', gap: '8px' }}>
                  {index > 0 && <span aria-hidden="true">/</span>}
                  {isLast ? <span>{crumb.name}</span> : <a href={crumb.path}>{crumb.name}</a>}
                </span>
              );
            })}
          </nav>

          <span className="eyebrow">{SECTION_EYEBROW[page.frontmatter.section]}</span>
          <h1>{page.frontmatter.h1}</h1>
          <p className="docs-intro">{resolvedSummary}</p>

          <div className={styles.metaBar}>
            {page.frontmatter.supportedOperation && (
              <span className={styles.opPill}>
                operation: {page.frontmatter.supportedOperation}
              </span>
            )}
            <span>Reviewed {page.frontmatter.reviewedAt}</span>
          </div>

          {page.frontmatter.slug === 'mcp' ||
          page.frontmatter.slug === 'quickstart' ||
          page.frontmatter.slug === 'authentication' ? (
            <DocsConnectBridge
              variant={page.frontmatter.slug as DocsConnectBridgeVariant}
              agentPrompt={{
                prompt: page.frontmatter.agentPrompt,
                markdownUrl,
                pageMarkdown,
                label: `${page.frontmatter.h1} agent prompt`,
              }}
            />
          ) : (
            <AgentPromptBox
              prompt={page.frontmatter.agentPrompt}
              markdownUrl={markdownUrl}
              pageMarkdown={pageMarkdown}
              label={`${page.frontmatter.h1} agent prompt`}
            />
          )}

          <MarkdownArticle page={page} origin={origin} />

          {(page.prev || page.next) && (
            <nav className={styles.pager} aria-label="Pagination">
              {page.prev ? (
                <a href={page.prev.path} className={styles.pagerCard}>
                  <span className={styles.pagerDir}>← Previous</span>
                  <span className={styles.pagerTitle}>{page.prev.h1.replace(/\.$/, '')}</span>
                </a>
              ) : (
                <span />
              )}
              {page.next && (
                <a href={page.next.path} className={`${styles.pagerCard} ${styles.pagerNext}`}>
                  <span className={styles.pagerDir}>Next →</span>
                  <span className={styles.pagerTitle}>{page.next.h1.replace(/\.$/, '')}</span>
                </a>
              )}
            </nav>
          )}
        </main>
      </DocsShell>
      <Footer />
    </>
  );
}
