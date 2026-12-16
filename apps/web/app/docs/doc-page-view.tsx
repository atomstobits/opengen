import { catalog, seriesHref } from '@media-router/catalog';
import { docsPriceModels } from '../home-price-data';
import { PriceLab } from './price-lab';
import { GuidePicker, ModelDirectory } from './guide-picker';
import { McpReference } from './reference';
import resources from './resources.module.css';
import {
  getSupportedModelsForOperation,
  renderDocPageMarkdown,
  type DocPage,
} from '@media-router/docs';
import { Footer } from '../ui';
import { JsonLd, siteOrigin } from '../seo';
import { AgentPromptBox } from './agent-prompt-box';
import { DocsConnectBridge, type DocsConnectBridgeVariant } from './docs-connect-bridge';
import { buildDocPageJsonLd, type BreadcrumbItem } from './docs-jsonld';
import { DocsShell } from './docs-shell';
import { MarkdownArticle } from './markdown-article';
import styles from './markdown-article.module.css';

export function DocPageView({
  page,
  breadcrumbs,
}: {
  page: DocPage;
  breadcrumbs: readonly BreadcrumbItem[];
}) {
  const origin = siteOrigin();
  const { slug, supportedOperation } = page.frontmatter;
  const prices = slug === 'quickstart' || slug === 'pricing-and-analytics';
  const models = supportedOperation ? getSupportedModelsForOperation(supportedOperation) : [];
  const recommended: Record<string, string> = {
    'image-to-video': 'bytedance/seedance-2.5',
    'text-to-video': 'bytedance/seedance-2.5',
    'image-edit': 'google/nano-banana-3',
    'text-to-image': 'openai/gpt-image-2',
    'text-to-speech': 'elevenlabs/eleven-v4',
  };
  const leading = supportedOperation ? recommended[supportedOperation] : undefined;

  const cleanOrigin = origin.replace(/\/$/, '');

  const markdownUrl = `${page.frontmatter.path}.md`;
  const pageMarkdown = renderDocPageMarkdown(page, origin);

  const tocEntries: (readonly [string, string])[] = [
    ...(prices ? ([['compare', 'Compare prices']] as const) : []),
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

          <h1>{page.frontmatter.h1}</h1>
          <p className="docs-intro">
            {slug === 'quickstart'
              ? 'Try a free price estimate, then use the same request with your agent or in your code. Sign in when you’re ready to generate.'
              : slug === 'pricing-and-analytics'
                ? 'Compare the same model and settings across providers. An estimate is free. Generation uses your workspace or provider balance.'
                : page.frontmatter.description.replaceAll('{{ORIGIN}}', cleanOrigin)}
          </p>
          {prices && <PriceLab models={docsPriceModels()} quickstart={slug === 'quickstart'} />}
          {slug === 'models-and-catalog' && (
            <ModelDirectory
              options={catalog.models.map((m) => ({
                id: m.id,
                name: m.name,
                href: seriesHref(m.id) ?? '/models',
              }))}
            />
          )}
          {supportedOperation && (
            <GuidePicker
              operation={supportedOperation}
              models={models
                .map((m) => ({ id: m.modelId, name: m.name, href: m.seriesPath }))
                .sort((a, b) => Number(b.id === leading) - Number(a.id === leading))}
            />
          )}
          {slug === 'mcp' && <McpReference origin={origin} />}

          {slug === 'errors' && (
            <section id="429" className={resources.resource}>
              <h2>429 · Rate limited</h2>
              <p>
                Wait at least the delay in <code>Retry-After</code> before retrying a read. If
                submission timed out, look up the job by its saved idempotency key before taking any
                further action.
              </p>
              <div className={resources.line}>
                <a href="/docs/mcp#job_get">MCP · job_get</a>
                <a href="/docs/api#jobs.lookup">API · jobs.lookup</a>
              </div>
            </section>
          )}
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
