import { docsPriceModels } from '../home-price-data';
import { PriceLab } from './price-lab';
import resources from './resources.module.css';
import { DOC_PAGES, listDocsBySection, type DocPage } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { Footer } from '../ui';
import { JsonLd, pageMetadata, siteOrigin } from '../seo';
import { AgentPromptBox, CopyRemoteMarkdownButton } from './agent-prompt-box';
import { renderDocsHubMarkdown } from '../agentic-markdown';
import { buildCollectionPageJsonLd } from './docs-jsonld';
import { DocsConversionStrip } from './docs-conversion-bridge';
import { DocsShell } from './docs-shell';
import styles from './page.module.css';

// The price tables follow scheduled supplier prices.
export const revalidate = 3600;

export const metadata = pageMetadata({
  title: 'OpenGen API, MCP & Self-Hosting Documentation',
  description:
    'Inspect exact image, video, audio, 3D, and world models, browse the REST API, connect MCP agents or CLI, and run durable generation jobs.',
  path: '/docs',
  markdownPath: '/docs.md',
});

const HUB_AGENT_PROMPT = `Read {{ORIGIN}}/docs/llms.txt and {{ORIGIN}}/openapi.json (or connect zero-auth MCP at {{ORIGIN}}/mcp/readonly).
1. Discover exact models with GET /v1/models (or MCP find_models) and inspect one variant's schema, regional routes, and published pricing with GET /v1/models/{provider}/{model} (or get_model).
2. Estimate cost with POST /v1/pricing/estimate (or estimate_cost) and confirm the route and maxCostMicros spend cap with the user before submitting any billable request.
3. Persist a unique Idempotency-Key before POST /v1/generations (or MCP generate) and resume on timeout using GET /v1/generations/lookup instead of blindly resubmitting.`;

const hubSections = [
  ['workflows', 'Start building'],
  ['getting-started', 'Getting started'],
  ['core-concepts', 'Core concepts'],
  ['guides', 'Guides & cookbooks'],
  ['reference', 'Reference & discovery'],
] as const;

function TopicCards({ pages, origin }: { pages: readonly DocPage[]; origin: string }) {
  const cleanOrigin = origin.replace(/\/$/, '');
  return (
    <div className={styles.topicGrid}>
      {pages.map((page) => (
        <a key={page.frontmatter.path} href={page.frontmatter.path} className={styles.topicCard}>
          <div className={styles.topicTop}>
            <h3>{page.frontmatter.h1.replace(/\.$/, '')}</h3>
            {page.frontmatter.supportedOperation && (
              <span className={styles.topicBadge}>{page.frontmatter.supportedOperation}</span>
            )}
          </div>
          <p>{page.frontmatter.description.replaceAll('{{ORIGIN}}', cleanOrigin)}</p>
          <span className={styles.topicPath}>{page.frontmatter.path}</span>
        </a>
      ))}
    </div>
  );
}

export default function DocsPage() {
  const origin = siteOrigin();
  const legal = webEdition.readLegalPresentation();
  const gettingStarted = listDocsBySection('getting-started');
  const concepts = listDocsBySection('concepts');
  const guides = listDocsBySection('guides');
  const reference = listDocsBySection('reference');

  const collectionItems = [
    ...DOC_PAGES.map((page) => ({
      name: page.frontmatter.h1,
      path: page.frontmatter.path,
    })),
    { name: 'Interactive OpenAPI Reference', path: '/docs/api' },
    { name: 'Connect an Agent & CLI Clients', path: '/docs/clients' },
  ];

  return (
    <>
      <JsonLd
        data={buildCollectionPageJsonLd({
          name: 'OpenGen API, MCP and self-hosting documentation',
          description:
            'Single-source documentation for the OpenGen image, video, and audio model catalog, REST API, MCP server, CLI, and self-hosting runtime.',
          path: '/docs',
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'Documentation', path: '/docs' },
          ],
          items: collectionItems,
        })}
      />
      <DocsShell activePath="/docs" onThisPage={hubSections}>
        <main className="docs-page">
          <div className={resources.bar}>
            <a href="/docs/quickstart">Quickstart →</a>
            <CopyRemoteMarkdownButton markdownUrl="/docs.md" />
          </div>
          <h1>Start with OpenGen</h1>
          <p className="docs-intro">
            Compare image, video and speech prices across providers. Try a free estimate with MCP or
            the API. No key or subscription required.
          </p>
          <DocsConversionStrip variant="hub" hasInlineCompare />
          <section id="workflows" aria-label="Choose your workflow">
            <PriceLab models={docsPriceModels()} />
          </section>
          <AgentPromptBox
            prompt={HUB_AGENT_PROMPT}
            markdownUrl="/docs.md"
            pageMarkdown={renderDocsHubMarkdown(origin)}
            label="OpenGen documentation hub agent prompt"
          />

          <div className={styles.directory}>
            <section id="getting-started" className={styles.dirSection}>
              <div className={styles.dirHeader}>
                <h2>Getting started</h2>
                <span className={styles.dirCount}>{gettingStarted.length} pages</span>
              </div>
              <TopicCards pages={gettingStarted} origin={origin} />
            </section>

            <section id="core-concepts" className={styles.dirSection}>
              <div className={styles.dirHeader}>
                <h2>Core concepts</h2>
                <span className={styles.dirCount}>{concepts.length} pages</span>
              </div>
              <TopicCards pages={concepts} origin={origin} />
            </section>

            <section id="guides" className={styles.dirSection}>
              <div className={styles.dirHeader}>
                <h2>Guides &amp; cookbooks</h2>
                <span className={styles.dirCount}>{guides.length} guides</span>
              </div>
              <TopicCards pages={guides} origin={origin} />
            </section>

            <section id="reference" className={styles.dirSection}>
              <div className={styles.dirHeader}>
                <h2>Reference &amp; machine-readable discovery</h2>
                <span className={styles.dirCount}>{reference.length + 2} resources</span>
              </div>
              <div className={styles.topicGrid}>
                <a href="/docs/api" className={styles.topicCard}>
                  <div className={styles.topicTop}>
                    <h3>Interactive OpenAPI 3.1 Reference</h3>
                    <span className={styles.topicBadge}>38 endpoints</span>
                  </div>
                  <p>
                    Search, filter by HTTP method or tag group, inspect schemas, and copy cURL,
                    TypeScript, or Python calls directly from the OpenAPI spec.
                  </p>
                  <span className={styles.topicPath}>/docs/api</span>
                </a>
                <a href="/docs/clients" className={styles.topicCard}>
                  <div className={styles.topicTop}>
                    <h3>Agent &amp; CLI Client Setup</h3>
                    <span className={styles.topicBadge}>12 clients</span>
                  </div>
                  <p>
                    Remote OAuth MCP setup, portable CLI commands, and dated interoperability
                    evidence across hosted assistants and coding agents.
                  </p>
                  <span className={styles.topicPath}>/docs/clients</span>
                </a>
                {reference.map((page) => (
                  <a
                    key={page.frontmatter.path}
                    href={page.frontmatter.path}
                    className={styles.topicCard}
                  >
                    <div className={styles.topicTop}>
                      <h3>{page.frontmatter.h1.replace(/\.$/, '')}</h3>
                    </div>
                    <p>
                      {page.frontmatter.summary.replaceAll('{{ORIGIN}}', origin.replace(/\/$/, ''))}
                    </p>
                    <span className={styles.topicPath}>{page.frontmatter.path}</span>
                  </a>
                ))}
              </div>
              <div className={styles.discoveryStrip} aria-label="Machine-readable endpoints">
                <a href="/openapi.json">/openapi.json ↗</a>
                <a href="/docs/llms.txt">/docs/llms.txt ↗</a>
                <a href="/llms-full.txt">/llms-full.txt ↗</a>
                <a href="/llms.txt">/llms.txt ↗</a>
                <a href="/skill.md">/skill.md ↗</a>
                <a href="/.well-known/webhook-jwks.json">/.well-known/webhook-jwks.json ↗</a>
              </div>
            </section>
          </div>

          {webEdition.features.hostedLegal && (
            <p className={styles.legalNote}>
              {legal.mode === 'published' ? (
                <>
                  Hosted legal policies: <a href="/terms">Terms of Service</a> (including{' '}
                  <a href="/terms#credits-and-refunds">credit and refund terms</a>) and{' '}
                  <a href="/privacy">Privacy Notice</a>. Business templates:{' '}
                  <a href="/data-processing">Business Data Processing Addendum</a> and{' '}
                  <a href="/subprocessors">Subprocessor Schedule</a> (available templates only — not
                  executed by publication).
                </>
              ) : legal.mode === 'staged' ? (
                <>
                  Hosted legal documents: <a href="/terms">Terms of Service</a> (including{' '}
                  <a href="/terms#credits-and-refunds">credit and refund terms</a>) and{' '}
                  <a href="/privacy">Privacy Notice</a> (scheduled effective {legal.effectiveAt} —
                  not yet effective), plus business templates{' '}
                  <a href="/data-processing">Business Data Processing Addendum</a> and{' '}
                  <a href="/subprocessors">Subprocessor Schedule</a>.
                </>
              ) : (
                <>
                  Legal review drafts: <a href="/terms">Terms of Service</a>,{' '}
                  <a href="/privacy">Privacy Notice</a>,{' '}
                  <a href="/data-processing">Business Data Processing Addendum</a>, and{' '}
                  <a href="/subprocessors">Subprocessor Schedule</a>. These proposals are not
                  effective or adopted.
                </>
              )}
            </p>
          )}
        </main>
      </DocsShell>
      <Footer />
    </>
  );
}
