import { EstimateCall } from '../reference';
import { Footer } from '../../ui';
import { JsonLd, pageMetadata, siteOrigin } from '../../seo';
import { AgentPromptBox } from '../agent-prompt-box';
import { DocsConversionStrip } from '../docs-conversion-bridge';
import { buildDocPageJsonLd } from '../docs-jsonld';
import { DocsShell } from '../docs-shell';
import { API_TAG_LABELS, API_TAG_ORDER, buildBaselineEndpoints } from './baseline';
import { OpenApiExplorer } from './openapi-explorer';
import styles from './explorer.module.css';

export const metadata = pageMetadata({
  title: 'Interactive OpenAPI Reference | OpenGen',
  description:
    'Browse OpenGen’s 38 public REST API endpoints directly from the gateway’s OpenAPI 3.1 specification with cURL, TypeScript, and Python examples.',
  path: '/docs/api',
  markdownPath: '/docs/api.md',
});

const API_AGENT_PROMPT = `Fetch the live OpenGen OpenAPI 3.1 specification at {{ORIGIN}}/openapi.json.
1. Use public GET /v1/models, GET /v1/models/{provider}/{model}, GET /v1/routes, and GET /v1/pricing without authentication (cached with Cache-Control and CORS).
2. Before any billable POST /v1/generations call, run POST /v1/pricing/estimate, confirm the route and maxCostMicros spend cap with the user, and persist a unique Idempotency-Key header.
3. Poll compact status via GET /v1/generations/{id}/status or stream GET /v1/generations/{id}/events, and recover lost responses via GET /v1/generations/lookup.`;

function buildApiReferenceMarkdown(
  origin: string,
  endpoints: ReturnType<typeof buildBaselineEndpoints>,
): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const lines = [
    '# Interactive OpenAPI 3.1 Reference',
    '',
    `> Browse OpenGen’s ${endpoints.length} public REST API endpoints across ${API_TAG_ORDER.length} groups directly from ${cleanOrigin}/openapi.json.`,
    '',
    '## Agent Prompt',
    '',
    '```text',
    API_AGENT_PROMPT.replaceAll('{{ORIGIN}}', cleanOrigin),
    '```',
    '',
    `Raw OpenAPI 3.1 JSON: ${cleanOrigin}/openapi.json`,
    '',
  ];

  for (const tag of API_TAG_ORDER) {
    const groupEndpoints = endpoints.filter((ep) => ep.tags.includes(tag));
    if (groupEndpoints.length === 0) continue;
    lines.push(`## ${API_TAG_LABELS[tag] ?? tag}`, '');
    for (const ep of groupEndpoints) {
      const authLabel = ep.publicAccess ? 'Public' : 'Bearer / Session';
      lines.push(
        `- \`${ep.method} ${ep.path}\` (\`${ep.operationId ?? ep.id}\`, ${authLabel}): ${ep.summary}`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}

export default function OpenApiDocsPage() {
  const origin = siteOrigin();
  const initialEndpoints = buildBaselineEndpoints();
  const onThisPage = API_TAG_ORDER.map(
    (tag) => [`group-${tag}`, API_TAG_LABELS[tag] ?? tag] as const,
  );

  return (
    <>
      <JsonLd
        data={buildDocPageJsonLd({
          schemaType: 'TechArticle',
          title: 'Interactive OpenAPI Reference | OpenGen',
          h1: 'Interactive API reference',
          description:
            'Explore OpenGen’s 38 public REST API endpoints across models, pricing, generations, world sessions, assets, media processing, webhooks, and account status directly from OpenAPI 3.1.',
          path: '/docs/api',
          reviewedAt: '2026-12-02',
          keywords: [
            'OpenAPI 3.1',
            'REST API',
            'image generation API',
            'video generation API',
            'OpenGen',
          ],
          breadcrumbs: [
            { name: 'OpenGen', path: '/' },
            { name: 'Documentation', path: '/docs' },
            { name: 'Interactive API Reference', path: '/docs/api' },
          ],
        })}
      />
      <DocsShell activePath="/docs/api" onThisPage={onThisPage}>
        <main className={styles.page}>
          <nav className={styles.breadcrumb} aria-label="Breadcrumb">
            <a href="/">OpenGen</a>
            <span aria-hidden="true">/</span>
            <a href="/docs">Docs</a>
            <span aria-hidden="true">/</span>
            <span>Interactive API reference</span>
          </nav>
          <header className={styles.hero}>
            <span className="eyebrow">OPENAPI 3.1 · PUBLIC DEVELOPER API</span>
            <h1>Interactive API reference.</h1>
            <p>
              Explore all {initialEndpoints.length} public endpoints for model discovery, pricing
              estimates, private asset uploads, generations, Ed25519 webhooks, and workspace
              analytics. Zero external CDN dependencies or SDK required.
            </p>
          </header>
          <DocsConversionStrip variant="api" />
          <EstimateCall origin={origin} />
          <OpenApiExplorer initialEndpoints={initialEndpoints} />{' '}
          <AgentPromptBox
            prompt={API_AGENT_PROMPT}
            markdownUrl="/docs/api.md"
            pageMarkdown={buildApiReferenceMarkdown(origin, initialEndpoints)}
            label="OpenAPI reference agent prompt"
          />
          <div className={styles.heroActions}>
            <a className="button button-outline" href="/docs/quickstart">
              ← Quickstart guide
            </a>
            <a className="button button-outline" href="/openapi.json">
              Raw /openapi.json ↗
            </a>
            <a className="button button-outline" href="/docs/versioning">
              Versioning &amp; deprecation policy →
            </a>
            <a className="button button-outline" href="/docs/llms.txt">
              Docs index (/docs/llms.txt) ↗
            </a>
          </div>
        </main>
      </DocsShell>
      <Footer />
    </>
  );
}
