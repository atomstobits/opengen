import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  catalog,
  getSeries,
  getSeriesDetail,
  isListedSeries,
  listRoutePricing,
  modelProviders,
  modelSeries,
  searchCatalog,
} from '@media-router/catalog';
import { agentEntry, isRetired } from '@media-router/contracts';
import { DOC_PAGES } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import { buildApp } from '../apps/server/src/app.js';
import { openApiDocument } from '../apps/server/src/openapi.js';
import { PUBLIC_CORS_EXPOSE_HEADERS } from '../apps/server/src/public-http.js';
import {
  formatRateLimitHeader,
  formatRateLimitPolicyHeader,
  registerRateLimitHeaders,
} from '../apps/server/src/rate-limit-headers.js';
import {
  isKnownWebRoute,
  renderApiReferenceMarkdown,
  renderProviderMarkdown,
  renderProvidersDirectoryMarkdown,
  renderSeriesMarkdown,
} from '../apps/web/app/agentic-markdown';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import { GET as docsLlmsGet } from '../apps/web/app/docs/llms.txt/route';
import { GET as healthGet } from '../apps/web/app/health/route';
import { GET as llmsFullGet } from '../apps/web/app/llms-full.txt/route';
import { GET as llmsGet } from '../apps/web/app/llms.txt/route';
import { GET as openapiGet } from '../apps/web/app/openapi.json/route';
import { GET as v1RootGet } from '../apps/web/app/v1/route';
import { GET as v1CatchAllGet } from '../apps/web/app/v1/[...path]/route';
import { localCatalog } from '../apps/web/app/native-gateway';
import { applyPublicEdgeHeaders, createForwarder } from '../apps/web/app/proxy';
import {
  docsBreadcrumbJsonLd,
  faqJsonLd,
  seriesReviewDate,
  siteOrigin,
  siteStructuredData,
  sitemapPaths,
} from '../apps/web/app/seo';
import sitemap from '../apps/web/app/sitemap';
import { proxy } from '../apps/web/proxy';

const activeApps: Array<{
  close(): Promise<void>;
  server?: { closeAllConnections?: () => void };
}> = [];

function makeRequest(path: string, accept?: string, method = 'GET'): NextRequest {
  const headers = new Headers();
  if (accept !== undefined) headers.set('accept', accept);
  return new NextRequest(new URL(path, 'https://opengen.dev'), { method, headers });
}

function isPassThrough(response: Response): boolean {
  return response.headers.get('x-middleware-next') === '1';
}

beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', 'https://opengen.dev'));
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await Promise.all(
    activeApps.map((app) => {
      app.server?.closeAllConnections?.();
      return app.close();
    }),
  );
});

describe('Sitewide .md twins and Accept: text/markdown negotiation', () => {
  it('serves updated Markdown on / with unified /docs/* links and zero legacy links', async () => {
    const mdRes = proxy(makeRequest('/', 'text/markdown'));
    expect(mdRes.status).toBe(200);
    expect(isPassThrough(mdRes)).toBe(false);
    expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(mdRes.headers.get('vary')).toBe('Accept');
    expect(mdRes.headers.get('cache-control')).toBe('public, max-age=300');

    const body = await mdRes.text();
    expect(body).toContain('# OpenGen');
    expect(body).toContain('## Agent Prompt');
    expect(body).toContain('https://opengen.dev/docs/clients');
    expect(body).toContain('https://opengen.dev/docs/guides/image-to-video');
    expect(body).toContain('https://opengen.dev/docs/llms.txt');
    expect(body).toContain('https://opengen.dev/llms-full.txt');
    expect(body).not.toContain('https://opengen.dev/agents');
    expect(body).not.toContain('https://opengen.dev/guides/image-to-video');

    const htmlRes = proxy(makeRequest('/', 'text/html'));
    expect(isPassThrough(htmlRes)).toBe(true);
    expect(htmlRes.headers.get('vary')).toContain('Accept');
  });

  it('serves .md twins and Accept: text/markdown across /docs, /docs/api, /docs/clients, /about, /contact, and /docs/**', async () => {
    const staticTwins: Array<{ html: string; md: string; expectSnippets: string[] }> = [
      {
        html: '/docs',
        md: '/docs.md',
        expectSnippets: [
          '# OpenGen Documentation',
          '## Agent Prompt',
          'https://opengen.dev/docs/llms.txt',
          'https://opengen.dev/docs/api.md',
          'https://opengen.dev/docs/clients.md',
        ],
      },
      {
        html: '/docs/api',
        md: '/docs/api.md',
        expectSnippets: [
          '# OpenGen Public Developer API Reference',
          '## Agent Prompt',
          'https://opengen.dev/openapi.json',
          'GET',
          '/v1/models',
          '/v1/generations',
          '/.well-known/webhook-jwks.json',
        ],
      },
      {
        html: '/docs/clients',
        md: '/docs/clients.md',
        expectSnippets: [
          '# Agent Clients & Setup Evidence',
          '## Agent Prompt',
          'https://opengen.dev/docs/clients/claude-code.md',
          'https://opengen.dev/docs/clients/cli.md',
        ],
      },
      {
        html: '/docs/clients/claude-code',
        md: '/docs/clients/claude-code.md',
        expectSnippets: [
          '# Claude Code — OpenGen Setup',
          '## Agent Prompt',
          'claude mcp add --transport http --scope user opengen https://opengen.dev/mcp',
        ],
      },
      {
        html: '/models',
        md: '/models.md',
        expectSnippets: [
          '# OpenGen AI Model Catalog',
          '## Agent Prompt',
          'https://opengen.dev/bytedance/seedance-2.5.md',
          'https://opengen.dev/openai/gpt-image-2.6.md',
        ],
      },
      {
        html: '/providers',
        md: '/providers.md',
        expectSnippets: [
          '# AI Model Providers on OpenGen',
          '## Agent Prompt',
          'https://opengen.dev/bytedance.md',
          'https://opengen.dev/openai.md',
        ],
      },
      ...(webEdition.features.pricingPage
        ? [
            {
              html: '/pricing',
              md: '/pricing.md',
              expectSnippets: [
                '# OpenGen Pricing',
                '## Agent Prompt',
                'POST /v1/pricing/estimate',
                '0% OpenGen platform markup',
                'BYOK',
              ],
            },
          ]
        : []),
      {
        html: '/about',
        md: '/about.md',
        expectSnippets: ['# About OpenGen', '## Agent Prompt', 'Apache-2.0'],
      },
      {
        html: '/contact',
        md: '/contact.md',
        expectSnippets: webEdition.features.hostedLegal
          ? ['# Contact OpenGen', '## Agent Prompt', 'support@opengen.dev', 'legal@opengen.dev']
          : ['# Contact OpenGen', '## Agent Prompt', 'github.com/atomstobits/opengen'],
      },
    ];

    for (const item of staticTwins) {
      expect(isKnownWebRoute(item.html), item.html).toBe(true);
      expect(isKnownWebRoute(item.md), item.md).toBe(true);

      // Explicit .md works even when a browser sends Accept: text/html.
      const explicitMd = proxy(makeRequest(item.md, 'text/html'));
      expect(explicitMd.status, item.md).toBe(200);
      expect(explicitMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(explicitMd.headers.get('vary')).toBe('Accept');
      expect(explicitMd.headers.get('cache-control')).toBe('public, max-age=300');
      expect(explicitMd.headers.get('link')).toBe(
        `<https://opengen.dev${item.html}>; rel="canonical"`,
      );
      expect(explicitMd.headers.get('x-robots-tag')).toBe('noindex, follow');
      const mdBody = await explicitMd.text();
      expect(mdBody, `${item.md} must never show $0/ pricing`).not.toMatch(/\$0(?:\.0+)?\s*\//);
      expect(mdBody, `${item.md} must not append .md after query string`).not.toMatch(
        /\?[^\s)]+\.md/,
      );
      for (const snippet of item.expectSnippets) {
        expect(mdBody, `${item.md} missing ${snippet}`).toContain(snippet);
      }

      // Accept: text/markdown on the HTML path returns identical Markdown.
      const negotiated = proxy(makeRequest(item.html, 'text/markdown'));
      expect(negotiated.status, item.html).toBe(200);
      expect(negotiated.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(negotiated.headers.get('vary')).toBe('Accept');
      expect(negotiated.headers.get('cache-control')).toBe('public, max-age=300');
      expect(await negotiated.text()).toBe(mdBody);

      // HEAD returns empty body with exact UTF-8 byte length.
      const headRes = proxy(makeRequest(item.md, 'text/markdown', 'HEAD'));
      expect(headRes.status, `HEAD ${item.md}`).toBe(200);
      expect(Number(headRes.headers.get('content-length'))).toBe(
        new TextEncoder().encode(mdBody).byteLength,
      );
      expect(await headRes.text()).toBe('');

      // HTML browsers pass through with Vary: Accept.
      const htmlRes = proxy(makeRequest(item.html, 'text/html'));
      expect(isPassThrough(htmlRes), `HTML ${item.html}`).toBe(true);
      expect(htmlRes.headers.get('vary')).toContain('Accept');
    }

    // Compiled @media-router/docs pages (concepts, reference, and operation guides).
    for (const page of DOC_PAGES) {
      const htmlPath = page.frontmatter.path;
      const mdPath = `${htmlPath}.md`;
      expect(isKnownWebRoute(htmlPath), htmlPath).toBe(true);
      expect(isKnownWebRoute(mdPath), mdPath).toBe(true);

      const mdRes = proxy(makeRequest(mdPath, 'text/html'));
      expect(mdRes.status, mdPath).toBe(200);
      expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(mdRes.headers.get('vary')).toBe('Accept');
      const body = await mdRes.text();
      expect(body).toContain(`# ${page.frontmatter.h1}`);
      expect(body).toContain('## Agent Prompt');
      if (page.frontmatter.supportedOperation) {
        expect(body).toContain('## Supported Models');
      }

      const negotiated = proxy(makeRequest(htmlPath, 'text/markdown'));
      expect(negotiated.status, htmlPath).toBe(200);
      expect(await negotiated.text()).toBe(body);

      const htmlRes = proxy(makeRequest(htmlPath, 'text/html'));
      expect(isPassThrough(htmlRes), htmlPath).toBe(true);
      expect(htmlRes.headers.get('vary')).toContain('Accept');
    }

    // All 39 OpenAPI endpoints appear in /docs/api.md.
    const apiMd = renderApiReferenceMarkdown('https://opengen.dev');
    expect(apiMd).toContain('39 Public Developer REST API endpoints across 8 tags');
  });

  it('serves provider and series .md twins, passes native .md routes through, and 404s retired/unknown paths', async () => {
    for (const sample of [
      { html: '/openai', md: '/openai.md', marker: '# OpenAI AI Models on OpenGen' },
      { html: '/openai/gpt-image-2', md: '/openai/gpt-image-2.md', marker: '# GPT Image 2' },
      { html: '/alibaba/wan-3.0', md: '/alibaba/wan-3.0.md', marker: '# Wan 3.0' },
      { html: '/fal/h3-max', md: '/fal/h3-max.md', marker: 'minimax/h3-max' },
    ]) {
      const mdRes = proxy(makeRequest(sample.md, 'text/html'));
      expect(mdRes.status, sample.md).toBe(200);
      expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(mdRes.headers.get('vary')).toBe('Accept');
      const text = await mdRes.text();
      expect(text).toContain(sample.marker);
      expect(text).toContain('## Agent Prompt');

      const negotiated = proxy(makeRequest(sample.html, 'text/markdown'));
      expect(negotiated.status, sample.html).toBe(200);
      expect(await negotiated.text()).toBe(text);

      const htmlRes = proxy(makeRequest(sample.html, 'text/html'));
      expect(isPassThrough(htmlRes), sample.html).toBe(true);
      expect(htmlRes.headers.get('vary')).toContain('Accept');
    }

    // Creator directory and per-creator Markdown twins distinguish creator slugs from serving-provider filters.
    const providersDirMd = renderProvidersDirectoryMarkdown('https://opengen.dev');
    expect(providersDirMd).not.toContain('/v1/models?providerId=<provider>');
    expect(providersDirMd).toContain('/v1/models?q=<query>');
    expect(providersDirMd).toContain('?providerId=<servingProviderId>');
    for (const creator of modelProviders) {
      const creatorMd = renderProviderMarkdown(creator, 'https://opengen.dev');
      expect(creatorMd, creator.id).not.toContain(`/v1/models?providerId=${creator.id}`);
      expect(creatorMd, creator.id).not.toContain(`providerId: "${creator.id}"`);
      expect(creatorMd, creator.id).toContain(
        `GET https://opengen.dev/v1/models?q=${encodeURIComponent(creator.id)}`,
      );
      expect(creatorMd, creator.id).toContain(`find_models({ query: "${creator.id}" })`);
      expect(
        searchCatalog(creator.id).length,
        `recommended ?q=${creator.id} search must return models`,
      ).toBeGreaterThan(0);
    }
    const byteDanceMd = renderProviderMarkdown(
      modelProviders.find((p) => p.id === 'bytedance')!,
      'https://opengen.dev',
    );
    expect(byteDanceMd).toContain('byteplus');

    // Native App Router .md handlers remain pass-through when enabled for the current edition.
    const nativeMdRoutes = [
      '/skill.md',
      ...(webEdition.features.hostedLegal
        ? ['/privacy.md', '/terms.md', '/refunds.md', '/data-processing.md', '/subprocessors.md']
        : []),
    ];
    for (const nativeMd of nativeMdRoutes) {
      expect(isKnownWebRoute(nativeMd), nativeMd).toBe(true);
      expect(isPassThrough(proxy(makeRequest(nativeMd, 'text/markdown'))), nativeMd).toBe(true);
    }

    // Legacy /agents* and /guides/image-to-video* paths permanently redirect (308) to canonical /docs/** routes.
    for (const [legacyPath, expectedTarget] of [
      ['/agents', '/docs/clients'],
      ['/agents.md', '/docs/clients.md'],
      ['/agents/claude', '/docs/clients/claude'],
      ['/agents/claude.md', '/docs/clients/claude.md'],
      ['/guides/image-to-video', '/docs/guides/image-to-video'],
      ['/guides/image-to-video.md', '/docs/guides/image-to-video.md'],
    ] as const) {
      const res = proxy(makeRequest(legacyPath, 'text/markdown'));
      expect(res.status, legacyPath).toBe(308);
      expect(new URL(res.headers.get('location')!).pathname, legacyPath).toBe(expectedTarget);
    }

    // Nonexistent paths cleanly return 404 Markdown.
    for (const retiredOrUnknown of [
      '/agents/nonexistent',
      '/guides/nonexistent',
      '/docs/nonexistent',
      '/docs/nonexistent.md',
      '/docs/guides/nonexistent',
      '/docs/clients/nonexistent',
      '/docs.md/',
      '/openai.md/gpt-image-2',
    ]) {
      expect(isKnownWebRoute(retiredOrUnknown), retiredOrUnknown).toBe(false);
      const res = proxy(makeRequest(retiredOrUnknown, 'text/markdown'));
      expect(res.status, retiredOrUnknown).toBe(404);
      expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(res.headers.get('vary')).toBe('Accept');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = await res.text();
      expect(body).toContain('https://opengen.dev/docs/llms.txt');
      expect(body).toContain('https://opengen.dev/llms-full.txt');
    }
  });
});

describe('Programmatic per-model renderSeriesMarkdown & renderProviderMarkdown accuracy', () => {
  it('renders live catalog facts, guide links, snippets, and Unknown (never $0) across every series', () => {
    for (const series of modelSeries) {
      const detail = getSeriesDetail(series.id)!;
      const md = renderSeriesMarkdown(series, 'https://opengen.dev');

      expect(md, series.id).toContain(`# ${series.name}`);
      expect(md, series.id).toContain('## Agent Prompt');
      for (const heading of ['### cURL', '### TypeScript', '### Python', '### MCP'])
        expect(md.includes(heading), `${series.id} ${heading}`).toBe(isListedSeries(series));

      // Every variant ID, route ID, and supported operation guide link must appear live.
      for (const model of detail.models) {
        expect(md, `${series.id} missing variant ${model.id}`).toContain(`\`${model.id}\``);
        const pricingEntries = listRoutePricing({ modelId: model.id }, catalog).filter(
          ({ status }) => status !== 'retired',
        );
        for (const entry of pricingEntries) {
          expect(md, `${series.id} missing route ${entry.routeId}`).toContain(
            `\`${entry.routeId}\``,
          );
          expect(md, `${series.id} missing source for ${entry.routeId}`).toContain(
            entry.pricingSource.url,
          );
          const hasPositiveOutputRate =
            entry.rates.some((r) => r.usdMicros > 0) ||
            (entry.publishedPricing?.outputRates?.some((r) => r.usdMicros > 0) ?? false);
          if (!hasPositiveOutputRate) {
            expect(
              md,
              `${series.id} unpriced route ${entry.routeId} must render Unknown`,
            ).toContain('Unknown');
          }
        }
      }

      for (const route of detail.routes) {
        for (const op of route.operations) {
          expect(md, `${series.id} missing guide link for ${op}`).toContain(
            `https://opengen.dev/docs/guides/${op}`,
          );
        }
        if (route.status === 'live-verified' && route.liveVerification) {
          const verifiedOps = route.liveVerification.operations ?? [
            route.liveVerification.operation,
          ];
          expect(md, `${series.id} missing scoped live-verified ops for ${route.id}`).toContain(
            `live-verified (${verifiedOps.join(', ')}, ${route.liveVerification.checkedAt})`,
          );
        }
      }

      // Never represent unknown/zero pricing as $0 or Free.
      expect(md, `${series.id} must never show $0`).not.toMatch(/\$0(?:\.0+)?\s*\//);

      // Verify MCP get_model snippet uses "id" (matching apps/server/src/mcp.ts), never "modelId".
      const firstListed = detail.models.find((model) => !isRetired(model));
      if (!firstListed) continue;
      const mcpMatch = /### MCP \([^\n]+\)\n\n```json\n([\s\S]*?)\n```/.exec(md);
      expect(mcpMatch, `${series.id} missing MCP JSON block`).not.toBeNull();
      const mcpSnippet = JSON.parse(mcpMatch![1]!) as {
        discover: { tool: string; arguments: Record<string, unknown> };
      };
      expect(mcpSnippet.discover.tool).toBe('get_model');
      expect(mcpSnippet.discover.arguments.id).toBe(firstListed.id);
      expect(mcpSnippet.discover.arguments).not.toHaveProperty('modelId');
    }

    // Verify provider Markdown renders live series/models cleanly.
    const openaiMd = renderProviderMarkdown(
      modelProviders.find((p) => p.id === 'openai')!,
      'https://opengen.dev',
    );
    expect(openaiMd).toContain('# OpenAI AI Models on OpenGen');
    expect(openaiMd).toContain('## Agent Prompt');
    expect(openaiMd).toContain('openai/gpt-image-2');
    expect(openaiMd).not.toMatch(/\$0(?:\.0+)?\s*\//);

    // Verify Python snippet uses valid Python booleans/None rather than raw JSON true/false/null.
    const wanMd = renderSeriesMarkdown(getSeries('alibaba/wan-3.0')!, 'https://opengen.dev');
    const pythonMatch = /### Python \(`httpx`\)\n\n```python\n([\s\S]*?)\n```/.exec(wanMd);
    expect(pythonMatch).not.toBeNull();
    expect(pythonMatch![1]).not.toMatch(/:\s*(?:true|false|null)\b/);
  });
});

describe('/docs/llms.txt, /llms-full.txt, /llms.txt, and unified sitemap & SEO', () => {
  it('serves /docs/llms.txt, /llms-full.txt, and updated /llms.txt with unified /docs/* URLs', async () => {
    const docsLlms = docsLlmsGet();
    expect(docsLlms.status).toBe(200);
    expect(docsLlms.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(docsLlms.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(docsLlms.headers.get('cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(docsLlms.headers.get('vercel-cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    const docsLlmsText = await docsLlms.text();
    expect(docsLlmsText).toContain('https://opengen.dev/docs/api.md');
    expect(docsLlmsText).toContain('https://opengen.dev/docs/clients.md');
    expect(docsLlmsText).toContain('https://opengen.dev/llms-full.txt');
    for (const client of agentClients) {
      expect(docsLlmsText).toContain(`https://opengen.dev/docs/clients/${client.slug}.md`);
    }
    expect(docsLlmsText).not.toContain('/agents');

    const fullLlms = await llmsFullGet();
    expect(fullLlms.status).toBe(200);
    expect(fullLlms.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(fullLlms.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(fullLlms.headers.get('cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(fullLlms.headers.get('vercel-cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    const fullText = await fullLlms.text();
    expect(fullText).toContain('# OpenGen Public Developer API Reference');
    expect(fullText).toContain('# Agent Clients & Setup Evidence');

    const rootLlms = llmsGet();
    expect(rootLlms.status).toBe(200);
    expect(rootLlms.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(rootLlms.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(rootLlms.headers.get('cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    expect(rootLlms.headers.get('vercel-cdn-cache-control')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    );
    const rootText = await rootLlms.text();
    expect(rootText).toContain('https://opengen.dev/docs/llms.txt');
    expect(rootText).toContain('https://opengen.dev/llms-full.txt');
    expect(rootText).toContain('https://opengen.dev/docs/clients');
    expect(rootText).toContain('https://opengen.dev/docs/guides/image-to-video');
    expect(rootText).toContain('https://opengen.dev/docs/api.md');
    expect(rootText).toContain('https://opengen.dev/about');
    expect(rootText).toContain('https://opengen.dev/contact');
    // Check links authored in llms.txt route itself have zero legacy /agents or /guides/* links.
    const withoutSharedAgentEntry = rootText.replace(agentEntry(siteOrigin()), '');
    expect(withoutSharedAgentEntry).not.toContain('https://opengen.dev/agents');
    expect(withoutSharedAgentEntry).not.toContain('https://opengen.dev/guides/image-to-video');
  });

  it('builds a deduplicated unified sitemap with truthful lastModified dates and updated SEO JSON-LD', async () => {
    const paths = sitemapPaths();
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/',
        '/models',
        '/providers',
        ...(webEdition.features.pricingPage ? ['/pricing'] : []),
        '/about',
        '/contact',
        '/docs',
        '/docs/api',
        '/docs/clients',
        ...agentClients.map((c) => `/docs/clients/${c.slug}`),
        ...DOC_PAGES.map((p) => p.frontmatter.path),
        ...modelProviders.map((p) => `/${p.id}`),
        ...modelSeries.map((s) => `/${s.id}`),
      ]),
    );
    expect(paths).not.toContain('/agents');
    expect(paths).not.toContain('/agents/claude');
    expect(paths).not.toContain('/guides/image-to-video');
    expect(paths).not.toContain('/playground');
    expect(paths).not.toContain('/refunds');

    const entries = await sitemap();
    expect(entries).toHaveLength(paths.length);
    const gptImage2Entry = entries.find((e) => e.url === 'https://opengen.dev/openai/gpt-image-2');
    expect(gptImage2Entry?.lastModified).toBe(seriesReviewDate(getSeries('openai/gpt-image-2')!));
    for (const page of DOC_PAGES) {
      const docEntry = entries.find((e) => e.url === `https://opengen.dev${page.frontmatter.path}`);
      expect(docEntry?.lastModified).toBe(page.frontmatter.reviewedAt);
    }

    const site = siteStructuredData();
    const graph = site['@graph'] as Record<string, unknown>[];
    const org = graph.find((node) => node['@type'] === 'Organization')!;
    expect(org.contactPoint).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contactType: 'customer support',
          email: 'support@opengen.dev',
          url: 'https://opengen.dev/contact',
        }),
        ...(webEdition.features.hostedLegal
          ? [
              expect.objectContaining({
                contactType: 'legal and privacy',
                email: 'legal@opengen.dev',
                url: 'https://opengen.dev/privacy',
              }),
            ]
          : []),
      ]),
    );

    const crumbs = docsBreadcrumbJsonLd([
      { name: 'OpenGen', path: '/' },
      { name: 'Docs', path: '/docs' },
      { name: 'Quickstart', path: '/docs/quickstart' },
    ]);
    expect(crumbs).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { position: 1, name: 'OpenGen', item: 'https://opengen.dev/' },
        { position: 2, name: 'Docs', item: 'https://opengen.dev/docs' },
        { position: 3, name: 'Quickstart', item: 'https://opengen.dev/docs/quickstart' },
      ],
    });

    const faq = faqJsonLd([
      { question: 'Is OpenGen private?', answer: 'Yes, all outputs stay private.' },
    ]);
    expect(faq).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Is OpenGen private?',
          acceptedAnswer: { '@type': 'Answer', text: 'Yes, all outputs stay private.' },
        },
      ],
    });
  });
});

describe('RFC RateLimit & RateLimit-Policy headers on REST API and web proxy', () => {
  it('formats structured-field headers cleanly and emits stateless headers on public CDN-cacheable /v1/* routes', async () => {
    expect(
      formatRateLimitPolicyHeader({ name: 'public-read', quota: 300, windowSeconds: 60 }),
    ).toBe('"public-read";q=300;w=60');
    expect(formatRateLimitHeader('public-read', 299, 45)).toBe('"public-read";r=299;t=45');

    const app = await buildApp({
      publicUrl: 'https://opengen.dev',
      apiToken: 'test-token-0001',
      workspaceId: 'ws_rate_test',
    });
    activeApps.push(app);

    // Public unauthenticated CDN-cacheable GET stays stateless (no caller count leaked in CDN cache).
    const pub1 = await app.inject({ method: 'GET', url: '/v1/models' });
    const pub2 = await app.inject({ method: 'GET', url: '/v1/models' });
    expect(pub1.statusCode).toBe(200);
    expect(pub1.headers['cache-control']).toBe('public, max-age=60, s-maxage=300');
    expect(pub1.headers['ratelimit-policy']).toBe('"public-read";q=300;w=60');
    expect(pub1.headers['ratelimit']).toBe('"public-read";r=300;t=60');
    expect(pub2.headers['ratelimit']).toBe('"public-read";r=300;t=60');
    expect(pub1.headers['access-control-expose-headers']).toBe(PUBLIC_CORS_EXPOSE_HEADERS);
    expect(PUBLIC_CORS_EXPOSE_HEADERS).toContain('RateLimit');
    expect(PUBLIC_CORS_EXPOSE_HEADERS).toContain('RateLimit-Policy');
    expect(PUBLIC_CORS_EXPOSE_HEADERS).toContain('Deprecation');
    expect(PUBLIC_CORS_EXPOSE_HEADERS).toContain('Sunset');
    expect(PUBLIC_CORS_EXPOSE_HEADERS).toContain('Link');

    const pricingRes = await app.inject({ method: 'GET', url: '/v1/pricing' });
    expect(pricingRes.statusCode).toBe(200);
    expect(pricingRes.headers['ratelimit-policy']).toBe('"public-read";q=300;w=60');
    expect(pricingRes.headers['ratelimit']).toBe('"public-read";r=300;t=60');

    // Authenticated /v1/* GET stays no-store and tracks advisory remaining quota per window.
    const authHeaders = { authorization: 'Bearer test-token-0001' };
    const auth1 = await app.inject({ method: 'GET', url: '/v1/models', headers: authHeaders });
    const auth2 = await app.inject({ method: 'GET', url: '/v1/models', headers: authHeaders });
    expect(auth1.statusCode).toBe(200);
    expect(auth1.headers['cache-control']).toBe('no-store');
    expect(auth1.headers['ratelimit-policy']).toBe('"v1-read";q=120;w=60');
    expect(auth1.headers['ratelimit']).toMatch(/^"v1-read";r=119;t=\d+$/);
    expect(auth2.headers['ratelimit']).toMatch(/^"v1-read";r=118;t=\d+$/);

    // Mutating /v1/* route stays no-store and emits v1-write policy.
    const writeRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { ...authHeaders, 'content-type': 'application/json' },
      payload: {},
    });
    expect(writeRes.headers['cache-control']).toBe('no-store');
    expect(writeRes.headers['ratelimit-policy']).toBe('"v1-write";q=60;w=60');
    expect(writeRes.headers['ratelimit']).toMatch(/^"v1-write";r=59;t=\d+$/);

    // Server /llms.txt includes unified /docs/* discovery URLs.
    const serverLlms = await app.inject({ method: 'GET', url: '/llms.txt' });
    expect(serverLlms.statusCode).toBe(200);
    expect(serverLlms.body).toContain('https://opengen.dev/docs/llms.txt');
    expect(serverLlms.body).toContain('https://opengen.dev/llms-full.txt');
    expect(serverLlms.body).toContain('https://opengen.dev/docs/clients');
    expect(serverLlms.body).toContain('https://opengen.dev/docs/guides/image-to-video');
  });

  it('maps real enforced @fastify/rate-limit headers and preserves Retry-After on 429', async () => {
    const app = Fastify({ logger: false });
    activeApps.push(app);
    registerRateLimitHeaders(app);
    await app.register(async (scope) => {
      await scope.register(rateLimit, {
        global: true,
        max: 30,
        timeWindow: '1 minute',
        errorResponseBuilder: (_request, context) => {
          const retryAfter = Math.max(1, Math.ceil(context.ttl / 1000));
          return Object.assign(new Error('Too many requests.'), {
            statusCode: 429,
            retryAfter,
          });
        },
      });
      scope.setErrorHandler(
        (err: Error & { statusCode?: number; retryAfter?: number }, _req, reply) => {
          if (err.statusCode === 429) {
            reply
              .code(429)
              .header('Cache-Control', 'no-store')
              .header('Retry-After', String(err.retryAfter ?? 60))
              .send({ error: { code: 'rate_limited', message: err.message } });
            return;
          }
          reply.send(err);
        },
      );
      scope.post('/v1/billing/trial-credit', async (_req, reply) =>
        reply
          .code(401)
          .header('Cache-Control', 'private, no-store')
          .send({ error: { code: 'unauthorized' } }),
      );
    });

    // POST /v1/billing/trial-credit enforces 30 requests / 1 minute via @fastify/rate-limit.
    let lastRes = await app.inject({ method: 'POST', url: '/v1/billing/trial-credit' });
    expect(lastRes.statusCode).toBe(401);
    expect(lastRes.headers['cache-control']).toBe('private, no-store');
    expect(lastRes.headers['ratelimit-policy']).toBe('"trial-credit";q=30;w=60');
    expect(lastRes.headers['ratelimit']).toMatch(/^"trial-credit";r=29;t=\d+$/);

    for (let i = 1; i < 31; i += 1) {
      lastRes = await app.inject({ method: 'POST', url: '/v1/billing/trial-credit' });
    }
    expect(lastRes.statusCode).toBe(429);
    expect(lastRes.headers['cache-control']).toBe('no-store');
    expect(Number(lastRes.headers['retry-after'])).toBeGreaterThan(0);
    expect(lastRes.headers['ratelimit-policy']).toBe('"trial-credit";q=30;w=60');
    expect(lastRes.headers['ratelimit']).toBe(
      `"trial-credit";r=0;t=${String(lastRes.headers['retry-after'])}`,
    );
  });

  it('forwards RateLimit and RateLimit-Policy through apps/web/app/proxy.ts without weakening caching or Retry-After', async () => {
    const app = await buildApp({ publicUrl: 'https://opengen.dev' });
    activeApps.push(app);

    const forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: 'https://backend.internal' },
      transport: async () => undefined,
      request: async (input, init) => {
        const target = new URL(String(input));
        const res = await app.inject({
          method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'HEAD' | 'DELETE' | 'PUT' | 'PATCH',
          url: `${target.pathname}${target.search}`,
          headers: Object.fromEntries(new Headers(init?.headers).entries()),
          ...(init?.body !== undefined ? { payload: init.body as string } : {}),
        });
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) headers.append(k, item);
          } else if (v !== undefined) {
            headers.set(k, String(v));
          }
        }
        return new Response(new Uint8Array(res.rawPayload), { status: res.statusCode, headers });
      },
    });

    // Public GET /v1/models forwarded through Next proxy preserves public cache + RFC RateLimit headers.
    const pubReq = new Request('https://opengen.dev/v1/models', { method: 'GET' });
    const pubRes = applyPublicEdgeHeaders(pubReq, await forward(pubReq, '/v1/models'));
    expect(pubRes.status).toBe(200);
    expect(pubRes.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
    expect(pubRes.headers.get('ratelimit-policy')).toBe('"public-read";q=300;w=60');
    expect(pubRes.headers.get('ratelimit')).toBe('"public-read";r=300;t=60');

    // Synthetic 429 backend response forwarded through Next proxy preserves Retry-After, RateLimit*, and no-store.
    const mock429Forward = createForwarder({
      env: { NODE_ENV: 'test', MEDIA_ROUTER_API_URL: 'https://backend.internal' },
      transport: async () => undefined,
      request: async () =>
        new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Slow down.' } }), {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'retry-after': '17',
            'ratelimit-policy': '"v1-write";q=60;w=60',
            ratelimit: '"v1-write";r=0;t=17',
            deprecation: '@1798761600',
            sunset: 'Thu, 31 Dec 2026 23:59:59 GMT',
            link: '<https://opengen.dev/v2/generations>; rel="successor-version"',
          },
        }),
    });
    const writeReq = new Request('https://opengen.dev/v1/generations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: '{}',
    });
    const write429 = applyPublicEdgeHeaders(
      writeReq,
      await mock429Forward(writeReq, '/v1/generations'),
    );
    expect(write429.status).toBe(429);
    expect(write429.headers.get('cache-control')).toBe('no-store');
    expect(write429.headers.get('retry-after')).toBe('17');
    expect(write429.headers.get('ratelimit-policy')).toBe('"v1-write";q=60;w=60');
    expect(write429.headers.get('ratelimit')).toBe('"v1-write";r=0;t=17');
    expect(write429.headers.get('deprecation')).toBe('@1798761600');
    expect(write429.headers.get('sunset')).toBe('Thu, 31 Dec 2026 23:59:59 GMT');
    expect(write429.headers.get('link')).toBe(
      '<https://opengen.dev/v2/generations>; rel="successor-version"',
    );

    // Local catalog fallback also attaches RFC RateLimit headers cleanly.
    const localReq = new Request('https://opengen.dev/v1/pricing', { method: 'GET' });
    const localRes = applyPublicEdgeHeaders(localReq, localCatalog(localReq)!);
    expect(localRes.status).toBe(200);
    expect(localRes.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
    expect(localRes.headers.get('ratelimit-policy')).toBe('"public-read";q=300;w=60');
    expect(localRes.headers.get('ratelimit')).toBe('"public-read";r=300;t=60');

    // Advisory clock rollover test using standalone Fastify instance.
    let clockMs = 1_000_000;
    const standalone = Fastify();
    standalone.get('/v1/private-check', async (_req, reply) => {
      reply.header('Cache-Control', 'no-store');
      return { ok: true };
    });
    registerRateLimitHeaders(standalone, { now: () => clockMs });
    activeApps.push(standalone);

    const first = await standalone.inject({
      method: 'GET',
      url: '/v1/private-check',
      headers: { authorization: 'Bearer test-token-0002' },
    });
    expect(first.headers['ratelimit']).toBe('"v1-read";r=119;t=60');
    clockMs += 30_000;
    const second = await standalone.inject({
      method: 'GET',
      url: '/v1/private-check',
      headers: { authorization: 'Bearer test-token-0002' },
    });
    expect(second.headers['ratelimit']).toBe('"v1-read";r=118;t=30');
    clockMs += 35_000;
    const afterRollover = await standalone.inject({
      method: 'GET',
      url: '/v1/private-check',
      headers: { authorization: 'Bearer test-token-0002' },
    });
    expect(afterRollover.headers['ratelimit']).toBe('"v1-read";r=119;t=60');
  });

  it('publishes OpenAPI servers, tags, and header references and emits RateLimit headers on /openapi.json, /health, /v1, and /v1 404s', async () => {
    const spec = openApiDocument({ publicUrl: 'https://opengen.dev' });
    expect(spec.servers).toEqual([
      { url: 'https://opengen.dev', description: 'OpenGen Production API' },
    ]);
    expect(spec.tags.map((tag) => tag.name)).toEqual([
      'models',
      'pricing',
      'generations',
      'world-sessions',
      'assets',
      'media',
      'webhooks',
      'account',
    ]);
    expect(spec.externalDocs).toEqual({
      description: 'API versioning, deprecation, and RFC 8594 Sunset policy',
      url: 'https://opengen.dev/docs/versioning',
    });

    const modelsGetResponses = (
      spec.paths['/v1/models'] as Record<
        string,
        { responses: Record<string, { headers?: Record<string, unknown> }> }
      >
    ).get!.responses;
    expect(modelsGetResponses['200']?.headers).toMatchObject({
      RateLimit: { $ref: '#/components/headers/RateLimit' },
      'RateLimit-Policy': { $ref: '#/components/headers/RateLimit-Policy' },
      Deprecation: { $ref: '#/components/headers/Deprecation' },
      Sunset: { $ref: '#/components/headers/Sunset' },
    });
    expect(modelsGetResponses['429']?.headers).toMatchObject({
      'Retry-After': { $ref: '#/components/headers/Retry-After' },
      RateLimit: { $ref: '#/components/headers/RateLimit' },
      'RateLimit-Policy': { $ref: '#/components/headers/RateLimit-Policy' },
    });

    const app = await buildApp({ publicUrl: 'https://opengen.dev' });
    activeApps.push(app);
    await app.listen({ host: '127.0.0.1', port: 0 });
    vi.stubEnv('MEDIA_ROUTER_API_URL', app.listeningOrigin);

    // Direct Fastify /openapi.json keeps stateless RateLimit headers & public CDN caching.
    const directSpec1 = await app.inject({ method: 'GET', url: '/openapi.json' });
    const directSpec2 = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(directSpec1.statusCode).toBe(200);
    expect(directSpec1.headers['cache-control']).toBe('public, max-age=60, s-maxage=300');
    expect(directSpec1.headers['ratelimit-policy']).toBe('"public-read";q=300;w=60');
    expect(directSpec1.headers['ratelimit']).toBe('"public-read";r=300;t=60');
    expect(directSpec2.headers['ratelimit']).toBe('"public-read";r=300;t=60');
    expect(directSpec1.json().servers).toEqual([
      { url: 'https://opengen.dev', description: 'OpenGen Production API' },
    ]);

    // Edge /openapi.json preserves CDN cache + stateless RateLimit headers.
    const edgeSpec = await openapiGet(new Request('https://opengen.dev/openapi.json'));
    expect(edgeSpec.status).toBe(200);
    expect(edgeSpec.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
    expect(edgeSpec.headers.get('ratelimit-policy')).toBe('"public-read";q=300;w=60');
    expect(edgeSpec.headers.get('ratelimit')).toBe('"public-read";r=300;t=60');
    await edgeSpec.body?.cancel();

    // Direct & edge /health stay strictly no-store and emit RateLimit headers.
    const directHealth = await app.inject({ method: 'GET', url: '/health' });
    expect(directHealth.statusCode).toBe(200);
    expect(directHealth.headers['cache-control']).toBe('no-store');
    expect(directHealth.headers['ratelimit-policy']).toBe('"public-read";q=300;w=60');
    expect(directHealth.headers['ratelimit']).toMatch(/^"public-read";r=\d+;t=\d+$/);

    const edgeHealth = await healthGet(new Request('https://opengen.dev/health'));
    expect(edgeHealth.status).toBe(200);
    expect(edgeHealth.headers.get('cache-control')).toBe('no-store');
    expect(edgeHealth.headers.get('ratelimit-policy')).toBe('"public-read";q=300;w=60');
    expect(edgeHealth.headers.get('ratelimit')).toMatch(/^"public-read";r=\d+;t=\d+$/);
    await edgeHealth.body?.cancel();

    // Edge /v1 and /v1/nonexistent return JSON 404 with no-store and RFC RateLimit headers (no wildcard CORS).
    const v1Root = await v1RootGet(new Request('https://opengen.dev/v1'));
    expect(v1Root.status).toBe(404);
    expect(v1Root.headers.get('content-type')).toContain('application/json');
    expect(v1Root.headers.get('cache-control')).toBe('no-store');
    expect(v1Root.headers.get('access-control-allow-origin')).toBeNull();
    expect(v1Root.headers.get('ratelimit-policy')).toBe('"public-read";q=300;w=60');
    expect(v1Root.headers.get('ratelimit')).toBe('"public-read";r=300;t=60');
    await v1Root.body?.cancel();

    const v1Missing = await v1CatchAllGet(
      new Request('https://opengen.dev/v1/nonexistent-endpoint-check'),
    );
    expect(v1Missing.status).toBe(404);
    expect(v1Missing.headers.get('content-type')).toContain('application/json');
    expect(v1Missing.headers.get('cache-control')).toBe('no-store');
    expect(v1Missing.headers.get('access-control-allow-origin')).toBeNull();
    expect(v1Missing.headers.get('ratelimit-policy')).toBe('"public-read";q=300;w=60');
    expect(v1Missing.headers.get('ratelimit')).toBe('"public-read";r=300;t=60');
    await v1Missing.body?.cancel();

    // Discovery surfaces link /docs/versioning and /app/keys honestly without false sandbox claims.
    const rootLlmsText = await llmsGet().text();
    expect(rootLlmsText).toContain('https://opengen.dev/docs/versioning');
    expect(rootLlmsText).toContain('https://opengen.dev/app/keys');
    expect(rootLlmsText.toLowerCase()).not.toContain('sandbox');

    const docsLlmsText = await docsLlmsGet().text();
    expect(docsLlmsText).toContain('https://opengen.dev/docs/versioning.md');

    const homeMd = await proxy(makeRequest('/', 'text/markdown')).text();
    expect(homeMd).toContain('https://opengen.dev/docs/versioning');
    expect(homeMd).toContain('https://opengen.dev/app/keys');
    expect(homeMd).toContain('https://opengen.dev/playground');
  });
});
