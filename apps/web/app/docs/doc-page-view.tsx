import { catalog, generationProfiles, listedModels, seriesHref } from '@media-router/catalog';
import { lifecycleLabel } from '@media-router/contracts/route-helpers';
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
import { DocsConversionStrip } from './docs-conversion-bridge';
import {
  buildDocPageJsonLd,
  extractHowToStepsFromBlocks,
  type BreadcrumbItem,
} from './docs-jsonld';
import { DocsShell } from './docs-shell';
import type { SectionLink } from './page-outline';
import { MarkdownArticle } from './markdown-article';
import { withModelShutdowns } from './model-shutdowns';
import { withRelatedArticles } from './related-articles';
import styles from './markdown-article.module.css';

export function DocPageView({
  page: source,
  breadcrumbs,
}: {
  page: DocPage;
  breadcrumbs: readonly BreadcrumbItem[];
}) {
  const page = withRelatedArticles(withModelShutdowns(source));
  const origin = siteOrigin();
  const { slug, supportedOperation } = page.frontmatter;
  const prices = slug === 'quickstart' || slug === 'pricing-and-analytics';
  const models = supportedOperation ? getSupportedModelsForOperation(supportedOperation) : [];
  const recommended: Record<string, string> = {
    'image-to-video': 'bytedance/seedance-2.5',
    'text-to-video': 'bytedance/seedance-2.5',
    'image-edit': 'google/nano-banana-3',
    'text-to-image': 'openai/gpt-image-2.5-flare',
    'text-to-speech': 'elevenlabs/eleven-v4',
    'text-to-3d': 'tencent/hunyuan-3d-3.1-pro',
    'image-to-3d': 'tripo/tripo-h3.5',
    '3d-retexture': 'meshy/meshy-7-retexture',
    '3d-rig': 'meshy/meshy-rigging',
    'world-session': 'google/genie-4',
  };
  const leading = supportedOperation ? recommended[supportedOperation] : undefined;
  const playgroundModelId = supportedOperation
    ? ([...(leading ? [leading] : []), ...models.map((m) => m.modelId)].find((id) =>
        catalog.routes.some(
          (route) =>
            route.modelId === id &&
            route.status !== 'retired' &&
            route.operations.includes(supportedOperation),
        ),
      ) ??
      catalog.routes.find(
        (route) => route.status !== 'retired' && route.operations.includes(supportedOperation),
      )?.modelId)
    : undefined;
  const textSamples =
    supportedOperation?.startsWith('text-to-') || supportedOperation === 'world-session'
      ? docsPriceModels(
          models.map((m) => m.modelId),
          supportedOperation,
        )
      : [];

  const cleanOrigin = origin.replace(/\/$/, '');

  const markdownUrl = `${page.frontmatter.path}.md`;
  const pageMarkdown = renderDocPageMarkdown(page, origin);

  // The quickstart opens with its first section, the shortest way to an image. The price table
  // comes after it, because the sample there costs money.
  const nextSection = page.blocks.findIndex(
    (block, index) => index > 0 && block.type === 'heading' && block.level === 2,
  );
  const opening = slug === 'quickstart' ? page.blocks.slice(0, nextSection) : [];
  const article = { ...page, blocks: page.blocks.slice(opening.length) };

  const tocEntries: SectionLink[] = [];
  for (const block of opening)
    if (block.type === 'heading') tocEntries.push([block.id, block.text, block.level]);
  if (prices) tocEntries.push(['compare', 'Compare prices']);
  if (supportedOperation) {
    tocEntries.push(
      ['guide-example', textSamples.length ? 'Try this example' : 'Use your own media'],
      ['walkthrough', 'Step-by-step guide'],
    );
  }
  if (slug === 'mcp') tocEntries.push(['tools', 'MCP tool directory']);
  if (slug === 'errors') tocEntries.push(['429', '429 · Rate limited']);
  for (const heading of page.headings) {
    if (tocEntries.some(([id]) => id === heading.id)) continue;
    tocEntries.push([heading.id, heading.text, heading.level]);
  }
  if (supportedOperation) tocEntries.push(['supported-models', 'Supported Models']);

  const howToSteps =
    page.frontmatter.schemaType === 'HowTo'
      ? extractHowToStepsFromBlocks(page.blocks, page.frontmatter.path, origin)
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
            {slug === 'mcp'
              ? 'Find a tool by task or name. Public tools work without a key. Connect your workspace to use private files and start generations.'
              : slug === 'quickstart'
                ? 'Make your first image with one key and one command. Then compare prices, and send the same kind of request from your agent or your code.'
                : slug === 'pricing-and-analytics'
                  ? 'Compare the same model and settings across providers. An estimate is free. Generation uses your workspace or provider balance.'
                  : page.frontmatter.description.replaceAll('{{ORIGIN}}', cleanOrigin)}
          </p>
          <DocsConversionStrip
            variant={supportedOperation ? 'guide' : slug}
            operation={supportedOperation}
            playgroundModelId={playgroundModelId}
            hasInlineCompare={prices}
            hasConnectBridge={slug === 'mcp' || slug === 'quickstart' || slug === 'authentication'}
          />
          {opening.length > 0 && (
            <MarkdownArticle page={{ ...page, blocks: opening }} origin={origin} />
          )}
          {prices && <PriceLab models={docsPriceModels()} quickstart={slug === 'quickstart'} />}
          {slug === 'models-and-catalog' && (
            <ModelDirectory
              options={listedModels().map((m) => ({
                id: m.id,
                name: m.lifecycle ? `${m.name} · ${lifecycleLabel(m.lifecycle)}` : m.name,
                href: seriesHref(m.id) ?? '/models',
              }))}
            />
          )}
          {supportedOperation && (
            <GuidePicker
              operation={supportedOperation}
              models={models
                .map((m) => {
                  const profile = generationProfiles(m.modelId).find(
                    (p) => p.operation === supportedOperation,
                  );
                  return {
                    id: m.modelId,
                    name: m.name,
                    href: m.seriesPath,
                    sample: textSamples.find(
                      (s) => s.id === m.modelId && s.operation === supportedOperation,
                    ),
                    template: profile?.examples.placeholders.length
                      ? profile.examples.request
                      : undefined,
                    routes: m.routeCount,
                  };
                })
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
          {supportedOperation && (
            <h2 id="walkthrough" className={resources.walkthrough}>
              Step-by-step guide
            </h2>
          )}
          <div className={styles.metaBar}>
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

          <MarkdownArticle page={article} origin={origin} />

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
