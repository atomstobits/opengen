import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import {
  catalog,
  listedModels,
  listedSeries,
  modelProviders,
  modelSeries,
  previewModelSeries,
} from '@media-router/catalog';
import { webEdition } from '@opengen/web-edition';
import nextConfig from '../apps/web/next.config';
import {
  config as proxyConfig,
  isCanonicalRequestHost,
  isNonCanonicalVercelProductionHost,
  proxy,
  resolveEditionRedirect,
} from '../apps/web/proxy';
import {
  DOC_PAGES,
  buildPreviewModelAgentPrompt,
  renderDocPageMarkdown,
  renderWhenToUseOpenGenMarkdown,
  searchDocPages,
} from '@media-router/docs';
import {
  CLI_NPM_PACKAGE_URL,
  isBypassedPath,
  isKnownWebRoute,
  prefersMarkdown,
  resolveMarkdownRoute,
  sanitizeNotFoundPath,
} from '../apps/web/app/agentic-markdown';
import { agentClients } from '../apps/web/app/docs/clients/clients';
import { renderClientsHubMarkdown } from '../apps/web/app/docs/clients/client-markdown';
import { GET as docsLlmsGet } from '../apps/web/app/docs/llms.txt/route';
import { GET as llmsFullGet } from '../apps/web/app/llms-full.txt/route';
import { GET as llmsGet } from '../apps/web/app/llms.txt/route';
import { GET as privacyMdGet } from '../apps/web/app/privacy.md/route';
import { GET as skillMdGet } from '../apps/web/app/skill.md/route';
import { GET as termsMdGet } from '../apps/web/app/terms.md/route';
import { homeStructuredData, sitemapEntries, siteStructuredData } from '../apps/web/app/seo';

const WEB_APP_DIR = resolve(process.cwd(), 'apps/web/app');

function collectStaticAppRouterPaths(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith('[')) continue;
      collectStaticAppRouterPaths(join(dir, entry.name), out);
      continue;
    }
    if (entry.name === 'page.tsx' || entry.name === 'route.ts') {
      const rel = relative(WEB_APP_DIR, dir).replaceAll('\\', '/');
      out.push(rel ? `/${rel}` : '/');
    } else if (entry.name === 'robots.ts') {
      out.push('/robots.txt');
    } else if (entry.name === 'sitemap.ts') {
      out.push('/sitemap.xml');
    }
  }
  return out.sort();
}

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

describe('Accept header negotiation for Markdown', () => {
  it('returns true only when text/markdown is explicitly requested and preferred over text/html', () => {
    expect(prefersMarkdown('text/markdown')).toBe(true);
    expect(prefersMarkdown('text/markdown; charset=utf-8')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html;q=0.8')).toBe(true);
    expect(prefersMarkdown('text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html')).toBe(true);
    expect(prefersMarkdown('TEXT/MARKDOWN; Q=0.8, TEXT/HTML; Q=0.5')).toBe(true);
    expect(prefersMarkdown('text/markdown; charset=utf-8; q=0.9, text/html;q=0.8')).toBe(true);
    expect(prefersMarkdown('text/markdown, application/json;q=0.9')).toBe(true);
    expect(prefersMarkdown('text/markdown;q=0.9, text/html;q=0')).toBe(true);
  });

  it('returns false for browser defaults, wildcards, missing header, q=0, or higher text/html priority', () => {
    expect(prefersMarkdown(undefined)).toBe(false);
    expect(prefersMarkdown(null)).toBe(false);
    expect(prefersMarkdown('')).toBe(false);
    expect(prefersMarkdown('*/*')).toBe(false);
    expect(prefersMarkdown('text/*')).toBe(false);
    expect(
      prefersMarkdown(
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      ),
    ).toBe(false);
    expect(prefersMarkdown('text/html')).toBe(false);
    expect(prefersMarkdown('application/json')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=0, text/html')).toBe(false);
    expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=0.5, */*;q=0.9')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=invalid')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=1.5')).toBe(false);
  });
});

describe('Next.js 16 root proxy: homepage Markdown negotiation', () => {
  it('returns 200 text/markdown with Vary: Accept and accurate OpenGen overview on GET /', async () => {
    const response = proxy(makeRequest('/', 'text/markdown'));
    expect(response.status).toBe(200);
    expect(isPassThrough(response)).toBe(false);
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');

    const body = await response.text();
    expect(body.length).toBeGreaterThan(200);
    expect(body).toContain('# OpenGen');
    expect(body).toContain('## When to use OpenGen');
    expect(body).toContain('39 endpoints across 8 tags');
    expect(body).toContain('https://opengen.dev/mcp/readonly');
    expect(body).toContain('https://opengen.dev/mcp');
    expect(body).toContain('https://opengen.dev/llms.txt');
    expect(body).toContain('https://opengen.dev/skill.md');
    expect(body).toContain('https://opengen.dev/openapi.json');
    expect(body).toContain('https://opengen.dev/docs');
    expect(body).toContain('https://opengen.dev/docs/llms.txt');
    expect(body).toContain('https://opengen.dev/llms-full.txt');
    expect(body).toContain('https://opengen.dev/feed.xml');
    expect(body).toContain('https://opengen.dev/models');
    expect(body).toContain('https://opengen.dev/models.md');
    if (webEdition.features.pricingPage) {
      expect(body).toContain('https://opengen.dev/pricing');
    } else {
      expect(body).not.toContain('https://opengen.dev/pricing');
    }
    expect(body).toContain('https://opengen.dev/docs/guides/image-to-video');
    expect(body).toContain('https://opengen.dev/docs/clients');
    expect(body).toContain(CLI_NPM_PACKAGE_URL);
    expect(body).toContain('GET /v1/analytics');
    expect(body).toContain('?expand=schemas');
    expect(body).toContain('DELETE /v1/assets?key=');
  });

  it('supports Accept: text/markdown, text/html;q=0.8 and HEAD / without body', async () => {
    const getRes = proxy(makeRequest('/', 'text/markdown, text/html;q=0.8'));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');

    const headRes = proxy(makeRequest('/', 'text/markdown', 'HEAD'));
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(headRes.headers.get('vary')).toBe('Accept');
    expect(headRes.headers.get('cache-control')).toBe('public, max-age=300');
    expect(Number(headRes.headers.get('content-length'))).toBeGreaterThan(200);
    expect(await headRes.text()).toBe('');
  });

  it('passes through normal HTML requests on / with Vary including Accept', async () => {
    for (const accept of [
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'text/html',
      '*/*',
      undefined,
      'text/markdown;q=0',
      'text/html, text/markdown;q=0.5',
    ]) {
      const response = proxy(makeRequest('/', accept));
      expect(isPassThrough(response)).toBe(true);
      expect(response.headers.get('vary')).toContain('Accept');
      expect(response.headers.get('link')).toBe(
        '<https://opengen.dev/>; rel="canonical", <https://opengen.dev/index.md>; rel="alternate"; type="text/markdown"',
      );
    }

    const indexMd = proxy(makeRequest('/index.md', 'text/html'));
    expect(indexMd.status).toBe(200);
    expect(isPassThrough(indexMd)).toBe(false);
    expect(indexMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(indexMd.headers.get('vary')).toBe('Accept');
    expect(indexMd.headers.get('link')).toBe('<https://opengen.dev/>; rel="canonical"');
    expect(indexMd.headers.get('x-robots-tag')).toBe('noindex, follow');
    const homeMd = proxy(makeRequest('/', 'text/markdown'));
    expect(await indexMd.text()).toBe(await homeMd.text());

    const seriesHtml = proxy(makeRequest('/bytedance/seedance-2.5', 'text/html'));
    expect(isPassThrough(seriesHtml)).toBe(true);
    expect(seriesHtml.headers.get('link')).toBe(
      '<https://opengen.dev/bytedance/seedance-2.5.md>; rel="alternate"; type="text/markdown"',
    );

    const configuredHeaders = (await nextConfig.headers?.()) ?? [];
    const rootRule = configuredHeaders.find((rule) => rule.source === '/');
    expect(rootRule).toBeDefined();
    const varyHeader = rootRule?.headers.find((h) => h.key.toLowerCase() === 'vary');
    expect(varyHeader?.value).toContain('Accept');
    expect(varyHeader?.value).toContain('rsc');
    expect(varyHeader?.value).toContain('next-router-state-tree');

    expect(configuredHeaders.some((rule) => rule.source === '/models')).toBe(true);
    expect(configuredHeaders.some((rule) => rule.source === '/providers')).toBe(true);
    expect(configuredHeaders.some((rule) => rule.source === '/pricing')).toBe(true);
    expect(configuredHeaders.some((rule) => rule.source === '/terms')).toBe(true);
    expect(configuredHeaders.some((rule) => rule.source === '/privacy')).toBe(true);

    const securityRule = configuredHeaders.find((rule) =>
      rule.headers.some((h) => h.key === 'Content-Security-Policy'),
    );
    expect(securityRule).toBeDefined();
    const headerMap = new Map(securityRule!.headers.map((h) => [h.key, h.value]));
    expect(headerMap.get('Content-Security-Policy')).toContain("default-src 'self'");
    expect(headerMap.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(headerMap.get('Content-Security-Policy')).toContain("connect-src 'self' blob: https:");
    if (process.env.OPENGEN_EDITION === 'ee' && webEdition.features.billing) {
      expect(headerMap.get('Content-Security-Policy')).toContain('https://js.stripe.com');
      expect(headerMap.get('Content-Security-Policy')).toContain(
        'https://static.cloudflareinsights.com',
      );
    } else {
      expect(headerMap.get('Content-Security-Policy')).not.toContain('https://js.stripe.com');
    }
    if (webEdition.features.billing) {
      vi.stubEnv('OPENGEN_EDITION', 'ee');
      const eeHeaders = (await nextConfig.headers?.()) ?? [];
      const eeSecurity = eeHeaders.find((rule) =>
        rule.headers.some((h) => h.key === 'Content-Security-Policy'),
      );
      const eeCsp = eeSecurity?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
      expect(eeCsp).toContain('https://js.stripe.com');
      expect(eeCsp).toContain('https://static.cloudflareinsights.com');
      vi.stubEnv('OPENGEN_EDITION', '');
    }
    expect(headerMap.get('Content-Security-Policy')).not.toContain("'unsafe-eval'");
    expect(headerMap.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headerMap.get('X-Frame-Options')).toBe('DENY');
    expect(headerMap.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headerMap.get('Permissions-Policy')).toContain('camera=()');

    const uploadRule = configuredHeaders.find((rule) => rule.source === '/app/upload');
    expect(uploadRule).toBeDefined();
    const uploadHeaderMap = new Map(uploadRule!.headers.map((h) => [h.key, h.value]));
    expect(uploadHeaderMap.get('Cache-Control')).toBe('no-store');
    expect(uploadHeaderMap.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(uploadHeaderMap.get('Referrer-Policy')).toBe('no-referrer');

    // Development builds require 'unsafe-eval' for Next.js webpack dev bundles, while production omits it.
    const previousNodeEnv = process.env.NODE_ENV;
    try {
      vi.stubEnv('NODE_ENV', 'development');
      const devHeaders = (await nextConfig.headers?.()) ?? [];
      const devSecurity = devHeaders.find((rule) =>
        rule.headers.some((h) => h.key === 'Content-Security-Policy'),
      );
      const devCsp = devSecurity?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
      expect(devCsp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");

      vi.stubEnv('NODE_ENV', 'production');
      const prodHeaders = (await nextConfig.headers?.()) ?? [];
      const prodSecurity = prodHeaders.find((rule) =>
        rule.headers.some((h) => h.key === 'Content-Security-Policy'),
      );
      const prodCsp = prodSecurity?.headers.find((h) => h.key === 'Content-Security-Policy')?.value;
      expect(prodCsp).not.toContain("'unsafe-eval'");
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        vi.stubEnv('NODE_ENV', previousNodeEnv);
      }
    }

    // Verify public HTML security header rule excludes routes with stricter route-owned policies.
    expect(
      unstable_doesMiddlewareMatch({
        config: { matcher: [securityRule!.source] },
        nextConfig,
        url: '/',
      }),
    ).toBe(true);
    expect(
      unstable_doesMiddlewareMatch({
        config: { matcher: [securityRule!.source] },
        nextConfig,
        url: '/bytedance/seedance-2.5',
      }),
    ).toBe(true);
    for (const excluded of [
      '/auth/login',
      '/auth/callback',
      '/media/v1.tok.png',
      '/v1/models',
      '/api/session',
      '/mcp',
      '/mcp/readonly',
      '/openapi.json',
      '/health',
    ]) {
      expect(
        unstable_doesMiddlewareMatch({
          config: { matcher: [securityRule!.source] },
          nextConfig,
          url: excluded,
        }),
        `public HTML security header rule must exclude ${excluded}`,
      ).toBe(false);
    }
  });

  it('handles legacy query redirect routes on / at the edge, emits .md canonicals/noindex, and preserves non-GET/HEAD requests', () => {
    const playRes = proxy(makeRequest('/?view=playground', 'text/markdown'));
    expect(playRes.status).toBe(308);
    expect(new URL(playRes.headers.get('location')!).pathname).toBe('/playground');

    const modelRes = proxy(makeRequest('/?model=openai/gpt-image-2', 'text/markdown'));
    expect(modelRes.status).toBe(308);
    expect(new URL(modelRes.headers.get('location')!).pathname).toBe('/openai/gpt-image-2');

    const aliasVariantHtml = proxy(makeRequest('/minimax/h3?variant=fal%2Fh3-max', 'text/html'));
    expect(aliasVariantHtml.status).toBe(308);
    expect(aliasVariantHtml.headers.get('location')).toBe(
      'https://opengen.dev/minimax/h3?variant=minimax%2Fh3-max',
    );

    const aliasVariantUtmHtml = proxy(
      makeRequest('/minimax/h3?variant=fal%2Fh3-max&utm_source=x', 'text/html'),
    );
    expect(aliasVariantUtmHtml.status).toBe(308);
    expect(aliasVariantUtmHtml.headers.get('location')).toBe(
      'https://opengen.dev/minimax/h3?variant=minimax%2Fh3-max&utm_source=x',
    );

    const multiVariantHtml = proxy(
      makeRequest('/minimax/h3?variant=minimax%2Fh3-max', 'text/html'),
    );
    expect(isPassThrough(multiVariantHtml)).toBe(true);

    const singleVariantHtml = proxy(
      makeRequest('/tripo/tripo-h3.5?variant=tripo%2Ftripo-h3.5', 'text/html'),
    );
    expect(singleVariantHtml.status).toBe(308);
    expect(singleVariantHtml.headers.get('location')).toBe('https://opengen.dev/tripo/tripo-h3.5');

    const singleVariantParamsHtml = proxy(
      makeRequest(
        '/tripo/tripo-h3.5?variant=tripo%2Ftripo-h3.5&operation=text-to-3d&utm_source=x',
        'text/html',
      ),
    );
    expect(singleVariantParamsHtml.status).toBe(308);
    expect(singleVariantParamsHtml.headers.get('location')).toBe(
      'https://opengen.dev/tripo/tripo-h3.5?operation=text-to-3d&utm_source=x',
    );

    const badSingleVariantHtml = proxy(
      makeRequest('/tripo/tripo-h3.5?variant=meshy%2Fmeshy-7.5', 'text/html'),
    );
    expect(badSingleVariantHtml.status).toBe(404);

    const badVariantHtml = proxy(
      makeRequest('/minimax/h3?variant=openai%2Fgpt-image-2', 'text/html'),
    );
    expect(badVariantHtml.status).toBe(404);

    const filteredModels = proxy(makeRequest('/models?modality=video', 'text/html'));
    expect(isPassThrough(filteredModels)).toBe(true);
    expect(filteredModels.headers.get('vary')).toContain('Accept');
    expect(filteredModels.headers.get('x-robots-tag')).toBe('noindex, follow');

    const filteredModelsMd = proxy(makeRequest('/models?modality=video', 'text/markdown'));
    expect(filteredModelsMd.status).toBe(200);
    expect(filteredModelsMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(filteredModelsMd.headers.get('vary')).toBe('Accept');
    expect(filteredModelsMd.headers.get('link')).toBe(
      '<https://opengen.dev/models>; rel="canonical"',
    );
    expect(filteredModelsMd.headers.get('x-robots-tag')).toBe('noindex, follow');

    const modelsHtml = proxy(makeRequest('/models', 'text/html'));
    expect(isPassThrough(modelsHtml)).toBe(true);
    expect(modelsHtml.headers.get('vary')).toContain('Accept');
    expect(modelsHtml.headers.get('x-robots-tag')).toBeNull();

    const explicitMdRes = proxy(makeRequest('/bytedance/seedance-2.5.md', 'text/html'));
    expect(explicitMdRes.status).toBe(200);
    expect(explicitMdRes.headers.get('link')).toBe(
      '<https://opengen.dev/bytedance/seedance-2.5>; rel="canonical"',
    );
    expect(explicitMdRes.headers.get('x-robots-tag')).toBe('noindex, follow');

    const negotiatedMdRes = proxy(makeRequest('/bytedance/seedance-2.5', 'text/markdown'));
    expect(negotiatedMdRes.status).toBe(200);
    expect(negotiatedMdRes.headers.get('link')).toBe(
      '<https://opengen.dev/bytedance/seedance-2.5>; rel="canonical"',
    );
    expect(negotiatedMdRes.headers.get('x-robots-tag')).toBeNull();

    expect(isPassThrough(proxy(makeRequest('/', 'text/markdown', 'POST')))).toBe(true);
  });

  it('serves /models.md and negotiates Accept: text/markdown on /models with HTML fallback', async () => {
    const mdTwin = proxy(makeRequest('/models.md', 'text/html'));
    expect(mdTwin.status).toBe(200);
    expect(isPassThrough(mdTwin)).toBe(false);
    expect(mdTwin.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(mdTwin.headers.get('vary')).toBe('Accept');
    expect(mdTwin.headers.get('cache-control')).toBe('public, max-age=300');
    expect(mdTwin.headers.get('link')).toBe('<https://opengen.dev/models>; rel="canonical"');
    expect(mdTwin.headers.get('x-robots-tag')).toBe('noindex, follow');

    const twinBody = await mdTwin.text();
    expect(twinBody).toContain('# OpenGen AI Model Catalog');
    expect(twinBody).toContain('## Agent Prompt');
    expect(twinBody).toContain(`## Model Series (${listedSeries().length})`);
    expect(twinBody).toContain(`## Exact Model Variants (${listedModels().length})`);
    for (const series of listedSeries()) {
      expect(twinBody, `missing series link ${series.id}`).toContain(
        `https://opengen.dev/${series.id}.md`,
      );
      expect(twinBody, `missing series HTML link ${series.id}`).toContain(
        `https://opengen.dev/${series.id})`,
      );
    }
    for (const model of listedModels()) {
      expect(twinBody, `missing exact variant ${model.id}`).toContain(`\`${model.id}\``);
    }
    expect(twinBody).not.toMatch(/\$0(?:\.0+)?\s*\//);
    expect(twinBody).not.toMatch(/\?[^\s)]+\.md/);

    const negotiated = proxy(makeRequest('/models', 'text/markdown'));
    expect(negotiated.status).toBe(200);
    expect(isPassThrough(negotiated)).toBe(false);
    expect(negotiated.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(negotiated.headers.get('vary')).toBe('Accept');
    expect(negotiated.headers.get('cache-control')).toBe('public, max-age=300');
    expect(negotiated.headers.get('link')).toBe('<https://opengen.dev/models>; rel="canonical"');
    expect(negotiated.headers.get('x-robots-tag')).toBeNull();
    expect(await negotiated.text()).toBe(twinBody);

    const headRes = proxy(makeRequest('/models', 'text/markdown', 'HEAD'));
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(headRes.headers.get('vary')).toBe('Accept');
    expect(Number(headRes.headers.get('content-length'))).toBe(
      new TextEncoder().encode(twinBody).byteLength,
    );
    expect(await headRes.text()).toBe('');

    const htmlRes = proxy(makeRequest('/models', 'text/html'));
    expect(isPassThrough(htmlRes)).toBe(true);
    expect(htmlRes.headers.get('vary')).toContain('Accept');
  });

  it('negotiates Accept: text/markdown on extensionless /terms and /privacy when hosted legal is enabled, preserving HTML fallback', async () => {
    for (const [slug, twinHandler] of [
      ['terms', termsMdGet],
      ['privacy', privacyMdGet],
    ] as const) {
      const htmlRes = proxy(makeRequest(`/${slug}`, 'text/html'));
      expect(isPassThrough(htmlRes), `HTML /${slug}`).toBe(true);
      expect(htmlRes.headers.get('vary')).toContain('Accept');

      const mdRes = proxy(makeRequest(`/${slug}`, 'text/markdown'));
      if (webEdition.features.hostedLegal) {
        expect(mdRes.status, `Markdown /${slug}`).toBe(200);
        expect(isPassThrough(mdRes)).toBe(false);
        expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
        expect(mdRes.headers.get('vary')).toContain('Accept');
        expect(mdRes.headers.get('cache-control')).toBe('no-store');
        expect(mdRes.headers.get('link')).toBe(`<https://opengen.dev/${slug}>; rel="canonical"`);
        expect(await mdRes.text()).toBe(await twinHandler().text());

        const headRes = proxy(makeRequest(`/${slug}`, 'text/markdown', 'HEAD'));
        expect(headRes.status, `HEAD /${slug}`).toBe(200);
        expect(headRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
        expect(headRes.headers.get('vary')).toContain('Accept');
        expect(await headRes.text()).toBe('');
      } else {
        expect(mdRes.status, `OSS 404 Markdown /${slug}`).toBe(404);
        expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
        expect(mdRes.headers.get('vary')).toBe('Accept');
      }
    }

    // Exercise the hostedLegal=true negotiation path even when tests run under standalone OSS.
    vi.resetModules();
    try {
      vi.doMock('@opengen/web-edition', () => ({
        webEdition: {
          ...webEdition,
          edition: 'ee',
          features: { ...webEdition.features, hostedLegal: true },
          renderLegalMarkdown: (
            slug: 'terms' | 'privacy' | 'data-processing' | 'subprocessors',
          ) => {
            const titles: Record<typeof slug, string> = {
              terms: 'Terms of Service',
              privacy: 'Privacy Notice',
              'data-processing': 'Business Data Processing Addendum',
              subprocessors: 'Business Subprocessor Schedule',
            };
            return new Response(`# OpenGen ${titles[slug]}\n`, {
              status: 200,
              headers: {
                'Content-Type': 'text/markdown; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                Link: `<https://opengen.dev/${slug}>; rel="canonical"`,
                'X-Robots-Tag': 'noindex, follow',
              },
            });
          },
        },
      }));
      const { proxy: hostedProxy } = await import('../apps/web/proxy');

      for (const [slug, heading] of [
        ['terms', '# OpenGen Terms of Service'],
        ['privacy', '# OpenGen Privacy Notice'],
        ['data-processing', '# OpenGen Business Data Processing Addendum'],
        ['subprocessors', '# OpenGen Business Subprocessor Schedule'],
      ] as const) {
        const mdRes = hostedProxy(makeRequest(`/${slug}`, 'text/markdown'));
        expect(mdRes.status).toBe(200);
        expect(isPassThrough(mdRes)).toBe(false);
        expect(mdRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
        expect(mdRes.headers.get('vary')).toBe('Accept');
        expect(mdRes.headers.get('cache-control')).toBe('no-store');
        expect(mdRes.headers.get('link')).toBe(`<https://opengen.dev/${slug}>; rel="canonical"`);
        expect(await mdRes.text()).toBe(`${heading}\n`);

        const headRes = hostedProxy(makeRequest(`/${slug}`, 'text/markdown', 'HEAD'));
        expect(headRes.status).toBe(200);
        expect(headRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
        expect(headRes.headers.get('vary')).toBe('Accept');
        expect(await headRes.text()).toBe('');

        const htmlRes = hostedProxy(makeRequest(`/${slug}`, 'text/html'));
        expect(isPassThrough(htmlRes)).toBe(true);
        expect(htmlRes.headers.get('vary')).toContain('Accept');
        expect(htmlRes.headers.get('link')).toBe(
          `<https://opengen.dev/${slug}.md>; rel="alternate"; type="text/markdown"`,
        );

        // Explicit .md twin routes remain native App Router pass-through.
        const nativeMd = hostedProxy(makeRequest(`/${slug}.md`, 'text/markdown'));
        expect(isPassThrough(nativeMd)).toBe(true);
      }
    } finally {
      vi.doUnmock('@opengen/web-edition');
      vi.resetModules();
    }
  });

  it('blocks indexing and serves Disallow / robots.txt on non-canonical *.vercel.app production mirror hosts', async () => {
    const makeHostRequest = (path: string, host: string, method = 'GET') =>
      new NextRequest(new URL(path, `https://${host}`), {
        method,
        headers: { host, 'x-forwarded-host': host, accept: 'text/html' },
      });

    vi.stubEnv('VERCEL_ENV', 'production');
    const mirrorHomeReq = makeHostRequest('/', 'opengen-navy.vercel.app');
    expect(isNonCanonicalVercelProductionHost(mirrorHomeReq)).toBe(true);
    const mirrorHomeRes = proxy(mirrorHomeReq);
    expect(isPassThrough(mirrorHomeRes)).toBe(true);
    expect(mirrorHomeRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const mirrorRobotsRes = proxy(makeHostRequest('/robots.txt', 'opengen-navy.vercel.app'));
    expect(mirrorRobotsRes.status).toBe(200);
    expect(isPassThrough(mirrorRobotsRes)).toBe(false);
    expect(mirrorRobotsRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await mirrorRobotsRes.text()).toBe('User-Agent: *\nDisallow: /\n');

    const mirrorRobotsHead = proxy(
      makeHostRequest('/robots.txt', 'opengen-navy.vercel.app', 'HEAD'),
    );
    expect(mirrorRobotsHead.status).toBe(200);
    expect(mirrorRobotsHead.headers.get('content-length')).toBe(
      String(new TextEncoder().encode('User-Agent: *\nDisallow: /\n').byteLength),
    );
    expect(await mirrorRobotsHead.text()).toBe('');

    const mirrorSitemapRes = proxy(makeHostRequest('/sitemap.xml', 'opengen-navy.vercel.app'));
    expect(isPassThrough(mirrorSitemapRes)).toBe(true);
    expect(mirrorSitemapRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const mirrorFeedRes = proxy(makeHostRequest('/feed.xml', 'opengen-navy.vercel.app'));
    expect(isPassThrough(mirrorFeedRes)).toBe(true);
    expect(mirrorFeedRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const canonicalReq = makeHostRequest('/', 'opengen.dev');
    expect(isNonCanonicalVercelProductionHost(canonicalReq)).toBe(false);
    const canonicalRes = proxy(canonicalReq);
    expect(canonicalRes.headers.get('x-robots-tag')).toBeNull();
    expect(isPassThrough(proxy(makeHostRequest('/robots.txt', 'opengen.dev')))).toBe(true);

    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(isNonCanonicalVercelProductionHost(mirrorHomeReq)).toBe(false);
  });

  it('serves /<key>.txt IndexNow verification strictly on the canonical host and enforces X-Robots-Tag on /playground*', async () => {
    const makeHostRequest = (
      path: string,
      host: string,
      options?: { method?: string; accept?: string },
    ) =>
      new NextRequest(new URL(path, `https://${host}`), {
        method: options?.method ?? 'GET',
        headers: {
          host,
          'x-forwarded-host': host,
          accept: options?.accept ?? 'text/html',
        },
      });

    const testKey = 'test-indexnow-key-fixture-0000';
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('OPENGEN_INDEXNOW_KEY', testKey);

    expect(
      unstable_doesMiddlewareMatch({
        config: proxyConfig,
        nextConfig,
        url: `/${testKey}.txt`,
      }),
    ).toBe(true);

    const canonicalKeyReq = makeHostRequest(`/${testKey}.txt`, 'opengen.dev');
    expect(isCanonicalRequestHost(canonicalKeyReq)).toBe(true);
    const canonicalKeyRes = proxy(canonicalKeyReq);
    expect(canonicalKeyRes.status).toBe(200);
    expect(isPassThrough(canonicalKeyRes)).toBe(false);
    expect(canonicalKeyRes.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(canonicalKeyRes.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(canonicalKeyRes.headers.get('x-robots-tag')).toBeNull();
    expect(await canonicalKeyRes.text()).toBe(`${testKey}\n`);

    const canonicalKeyHead = proxy(
      makeHostRequest(`/${testKey}.txt`, 'opengen.dev', { method: 'HEAD' }),
    );
    expect(canonicalKeyHead.status).toBe(200);
    expect(canonicalKeyHead.headers.get('content-length')).toBe(String(testKey.length + 1));
    expect(await canonicalKeyHead.text()).toBe('');

    const canonicalKeyMdAccept = proxy(
      makeHostRequest(`/${testKey}.txt`, 'opengen.dev', { accept: 'text/markdown' }),
    );
    expect(canonicalKeyMdAccept.status).toBe(200);
    expect(canonicalKeyMdAccept.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await canonicalKeyMdAccept.text()).toBe(`${testKey}\n`);

    // Wrong key falls through normally (404 from Next.js).
    const wrongKeyRes = proxy(makeHostRequest('/not-the-right-key-12345.txt', 'opengen.dev'));
    expect(isPassThrough(wrongKeyRes)).toBe(true);

    // Non-canonical *.vercel.app mirror MUST NEVER serve /<key>.txt and stays noindex, nofollow.
    const mirrorKeyReq = makeHostRequest(`/${testKey}.txt`, 'opengen-navy.vercel.app');
    expect(isCanonicalRequestHost(mirrorKeyReq)).toBe(false);
    const mirrorKeyRes = proxy(mirrorKeyReq);
    expect(isPassThrough(mirrorKeyRes)).toBe(true);
    expect(mirrorKeyRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    // Preview deployments never serve IndexNow verification even on matching hostnames.
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect(isCanonicalRequestHost(canonicalKeyReq)).toBe(false);
    expect(isPassThrough(proxy(canonicalKeyReq))).toBe(true);

    // Unset or malformed keys fall through normally.
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('OPENGEN_INDEXNOW_KEY', '');
    expect(isPassThrough(proxy(canonicalKeyReq))).toBe(true);

    vi.stubEnv('OPENGEN_INDEXNOW_KEY', 'short');
    expect(isPassThrough(proxy(makeHostRequest('/short.txt', 'opengen.dev')))).toBe(true);

    vi.stubEnv('OPENGEN_INDEXNOW_KEY', 'invalid/key-with-slash');
    expect(
      isPassThrough(proxy(makeHostRequest('/invalid/key-with-slash.txt', 'opengen.dev'))),
    ).toBe(true);

    // Strict X-Robots-Tag: noindex, follow on /playground and /playground/* on canonical host.
    for (const pgPath of [
      '/playground',
      '/playground/',
      '/playground?model=bytedance%2Fseedance-2.5&operation=text-to-video',
      '/playground?model=minimax%2Fh3',
      '/playground/selection',
      '/playground/selection/bytedance/seedance-2.5/text-to-video',
      '/playground/compare',
    ]) {
      const res = proxy(makeHostRequest(pgPath, 'opengen.dev'));
      expect(res.headers.get('x-robots-tag'), `canonical ${pgPath}`).toBe('noindex, follow');

      const mirrorRes = proxy(makeHostRequest(pgPath, 'opengen-navy.vercel.app'));
      expect(mirrorRes.headers.get('x-robots-tag'), `mirror ${pgPath}`).toBe('noindex, nofollow');
    }

    const pgHead = proxy(makeHostRequest('/playground', 'opengen.dev', { method: 'HEAD' }));
    expect(pgHead.headers.get('x-robots-tag')).toBe('noindex, follow');

    // Static /playground-examples/* assets are NOT playground pages.
    const exampleAsset = proxy(makeHostRequest('/playground-examples/sample.mp4', 'opengen.dev'));
    expect(exampleAsset.headers.get('x-robots-tag')).toBeNull();
  });

  it('never triggers markdown negotiation on /feed.xml or other .xml paths', () => {
    expect(isKnownWebRoute('/feed.xml')).toBe(true);
    expect(resolveMarkdownRoute('/feed.xml')).toBeNull();
    expect(resolveMarkdownRoute('/sitemap.xml')).toBeNull();
    expect(resolveMarkdownRoute('/bytedance/seedance-2.5.xml')).toBeNull();

    for (const xmlPath of ['/feed.xml', '/sitemap.xml', '/unknown-feed.xml']) {
      const res = proxy(makeRequest(xmlPath, 'text/markdown'));
      expect(isPassThrough(res), `expected pass-through for ${xmlPath}`).toBe(true);
      expect(res.headers.get('content-type')).not.toBe('text/markdown; charset=utf-8');
    }
  });
});

describe('Next.js 16 root proxy: agent-friendly Markdown 404s and zero false positives', () => {
  it('returns 404 text/markdown with discovery links for nonexistent web routes', async () => {
    const response = proxy(makeRequest('/__probe-nonexistent-path', 'text/markdown'));
    expect(response.status).toBe(404);
    expect(isPassThrough(response)).toBe(false);
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('vary')).toBe('Accept');

    const body = await response.text();
    expect(body.length).toBeGreaterThan(20);
    expect(body).toContain('/__probe-nonexistent-path');
    expect(body).toContain('https://opengen.dev/docs');
    expect(body).toContain('https://opengen.dev/llms.txt');
    expect(body).toContain('https://opengen.dev/openapi.json');
    expect(body).toContain('https://opengen.dev/sitemap.xml');
    expect(body).toContain('https://opengen.dev/models');

    const headRes = proxy(makeRequest('/__probe-nonexistent-path', 'text/markdown', 'HEAD'));
    expect(headRes.status).toBe(404);
    expect(headRes.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(headRes.headers.get('vary')).toBe('Accept');
    expect(await headRes.text()).toBe('');
  });

  it('recovers exact share links in one hop without losing attribution or guessing routes', async () => {
    const aliases = [
      ['/skills/reverse', '/skills/reverse-video'],
      ['/reverse', '/skills/reverse-video'],
      ['/play', '/playground'],
      ['/seedance', '/bytedance/seedance-2.6'],
      ['/reverse.md', '/skills/reverse-video.md'],
      ['/skills/reverse.md', '/skills/reverse-video.md'],
      ['/seedance.md', '/bytedance/seedance-2.6.md'],
    ] as const;
    const query = '?utm_source=x&utm_content=post%2F1&tag=a&tag=b&next=https%3A%2F%2Fexample.org';
    for (const [alias, target] of aliases) {
      for (const method of ['GET', 'HEAD']) {
        for (const accept of ['text/html', 'text/markdown']) {
          const res = proxy(makeRequest(alias + query, accept, method));
          expect(res.status, alias).toBe(308);
          expect(res.headers.get('location')).toBe('https://opengen.dev' + target + query);
          expect(await res.text()).toBe('');
          const landing = proxy(makeRequest(target + query, accept, method));
          expect(landing.status, target).toBe(200);
          expect(landing.headers.has('location')).toBe(false);
        }
      }
      expect(isPassThrough(proxy(makeRequest(alias, 'text/html', 'POST')))).toBe(true);
    }
    for (const missing of [
      '/skills/revers',
      '/skills/reverse-other',
      '/reverse/extra',
      '/skills/reverse/unknown',
      '/play.md',
      '/skills/reverse-video-old',
    ]) {
      const response = proxy(makeRequest(missing, 'text/markdown'));
      expect(response.status, missing).toBe(404);
      expect(response.headers.get('location')).toBeNull();
      expect(await response.text()).toContain('https://opengen.dev/skills/reverse-video');
    }
  });

  it('sends guessed sign-up and sign-in addresses to /start for now, with their tags and out of search', async () => {
    const query = '?utm_source=chatgpt.com&ref=docs&gclid=x';
    for (const alias of ['/signup', '/sign-up', '/register', '/login', '/signin', '/sign-in']) {
      for (const path of [alias, alias + '/']) {
        for (const method of ['GET', 'HEAD']) {
          for (const accept of ['text/html', 'text/markdown']) {
            const res = proxy(makeRequest(path + query, accept, method));
            expect(res.status, path).toBe(307);
            expect(res.headers.get('location')).toBe('https://opengen.dev/start' + query);
            expect(res.headers.get('x-robots-tag')).toBe('noindex');
          }
        }
      }
      expect(isPassThrough(proxy(makeRequest(alias, 'text/html', 'POST')))).toBe(true);
    }
    expect(isPassThrough(proxy(makeRequest('/start' + query, 'text/html')))).toBe(true);
    expect(proxy(makeRequest('/signups', 'text/markdown')).status).toBe(404);
    expect(sitemapEntries().map((entry) => entry.path)).not.toContain('/signup');
  });

  it('resolves edition-owned legacy redirects as 308 while preserving query parameters', async () => {
    const sampleRedirects = new Map([['/blog', '/resources/blog/']]);
    const samplePrefixes = [{ from: '/blog', to: '/resources/blog', trailingSlash: true }];
    expect(resolveEditionRedirect('/blog', sampleRedirects)).toBe('/resources/blog/');
    expect(resolveEditionRedirect('/blog/', sampleRedirects)).toBe('/resources/blog/');
    expect(resolveEditionRedirect('//blog', sampleRedirects)).toBeNull();
    expect(resolveEditionRedirect('/blog.md/', sampleRedirects)).toBeNull();
    expect(resolveEditionRedirect('/blog/post', sampleRedirects)).toBeNull();
    expect(resolveEditionRedirect('/blog', undefined)).toBeNull();

    // Prefix redirects map child paths while rejecting traversal, double slashes, and .md/ paths.
    expect(resolveEditionRedirect('/blog', sampleRedirects, samplePrefixes)).toBe(
      '/resources/blog/',
    );
    expect(
      resolveEditionRedirect('/blog/ai-video-api-pricing', sampleRedirects, samplePrefixes),
    ).toBe('/resources/blog/ai-video-api-pricing/');
    expect(
      resolveEditionRedirect('/blog/ai-video-api-pricing/', sampleRedirects, samplePrefixes),
    ).toBe('/resources/blog/ai-video-api-pricing/');
    expect(resolveEditionRedirect('/blog/category/post', sampleRedirects, samplePrefixes)).toBe(
      '/resources/blog/category/post/',
    );
    expect(resolveEditionRedirect('/blog/../app', sampleRedirects, samplePrefixes)).toBeNull();
    expect(resolveEditionRedirect('/blog/%2e%2e/app', sampleRedirects, samplePrefixes)).toBeNull();
    expect(resolveEditionRedirect('/blog/foo//bar', sampleRedirects, samplePrefixes)).toBeNull();
    expect(resolveEditionRedirect('/blog/post.md/', sampleRedirects, samplePrefixes)).toBeNull();
    expect(resolveEditionRedirect('/blog-other/post', sampleRedirects, samplePrefixes)).toBeNull();

    const query = '?utm_source=chatgpt.com&ref=home';
    for (const [alias, destination] of webEdition.extraLegacyRedirects ?? []) {
      for (const path of [alias, alias + '/']) {
        for (const method of ['GET', 'HEAD']) {
          for (const accept of ['text/html', 'text/markdown']) {
            const res = proxy(makeRequest(path + query, accept, method));
            expect(res.status, `${method} ${path}`).toBe(308);
            expect(res.headers.get('location')).toBe('https://opengen.dev' + destination + query);
            expect(await res.text()).toBe('');
          }
        }
      }
      expect(isPassThrough(proxy(makeRequest(alias, 'text/html', 'POST')))).toBe(true);
    }

    const configuredPrefixRules = webEdition.extraLegacyPrefixRedirects ?? [];
    for (const rule of configuredPrefixRules) {
      const from = rule.from.replace(/\/+$/, '');
      const to = rule.to.replace(/\/+$/, '');
      const suffix = rule.trailingSlash ? '/' : '';
      for (const slugPath of [`${from}/sample-post`, `${from}/sample-post/`]) {
        for (const method of ['GET', 'HEAD']) {
          for (const accept of ['text/html', 'text/markdown']) {
            const res = proxy(makeRequest(slugPath + query, accept, method));
            expect(res.status, `${method} ${slugPath}`).toBe(308);
            expect(res.headers.get('location')).toBe(
              `https://opengen.dev${to}/sample-post${suffix}${query}`,
            );
            expect(await res.text()).toBe('');
          }
        }
      }
      expect(isPassThrough(proxy(makeRequest(`${from}/sample-post`, 'text/html', 'POST')))).toBe(
        true,
      );
    }

    // Exercise proxy() HTTP handling with an explicit prefix-redirect fixture even in OSS builds
    // where webEdition.extraLegacyPrefixRedirects is unset.
    const previousRedirects = webEdition.extraLegacyRedirects;
    const previousPrefixRedirects = webEdition.extraLegacyPrefixRedirects;
    Object.assign(webEdition, {
      extraLegacyRedirects: sampleRedirects,
      extraLegacyPrefixRedirects: samplePrefixes,
    });
    try {
      for (const [slugPath, expectedDest] of [
        ['/blog', '/resources/blog/'],
        ['/blog/', '/resources/blog/'],
        ['/blog/sample-post', '/resources/blog/sample-post/'],
        ['/blog/sample-post/', '/resources/blog/sample-post/'],
      ] as const) {
        for (const method of ['GET', 'HEAD']) {
          for (const accept of ['text/html', 'text/markdown']) {
            const res = proxy(makeRequest(slugPath + query, accept, method));
            expect(res.status, `${method} ${slugPath}`).toBe(308);
            expect(res.headers.get('location')).toBe(`https://opengen.dev${expectedDest}${query}`);
            expect(await res.text()).toBe('');
          }
        }
      }
      expect(isPassThrough(proxy(makeRequest('/blog/sample-post', 'text/html', 'POST')))).toBe(
        true,
      );
    } finally {
      Object.assign(webEdition, {
        extraLegacyRedirects: previousRedirects,
        extraLegacyPrefixRedirects: previousPrefixRedirects,
      });
    }
  });

  it('permanently redirects duplicate /index homepage path to / without affecting /, /index.md, or /index.rsc', async () => {
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url: '/index' })).toBe(
      true,
    );
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url: '/index/' })).toBe(
      true,
    );

    const query = '?utm_source=chatgpt.com&ref=home';
    for (const duplicatePath of ['/index', '/index/']) {
      for (const method of ['GET', 'HEAD']) {
        for (const accept of ['text/html', 'text/markdown']) {
          const res = proxy(makeRequest(duplicatePath, accept, method));
          expect(res.status, `${method} ${duplicatePath} (${accept})`).toBe(308);
          expect(res.headers.get('location')).toBe('https://opengen.dev/');
          expect(await res.text()).toBe('');

          const withQuery = proxy(makeRequest(`${duplicatePath}${query}`, accept, method));
          expect(withQuery.status, `${method} ${duplicatePath}${query} (${accept})`).toBe(308);
          expect(withQuery.headers.get('location')).toBe(`https://opengen.dev/${query}`);
          expect(await withQuery.text()).toBe('');
        }
      }
      expect(isPassThrough(proxy(makeRequest(duplicatePath, 'text/html', 'POST')))).toBe(true);
    }

    // Canonical / and explicit /index.md twin must never redirect; unknown subpaths stay 404 for Markdown.
    const rootHtml = proxy(makeRequest('/', 'text/html'));
    expect(isPassThrough(rootHtml)).toBe(true);
    expect(rootHtml.headers.has('location')).toBe(false);

    const rootMd = proxy(makeRequest('/', 'text/markdown'));
    expect(rootMd.status).toBe(200);
    expect(rootMd.headers.has('location')).toBe(false);

    const indexMd = proxy(makeRequest('/index.md', 'text/html'));
    expect(indexMd.status).toBe(200);
    expect(indexMd.headers.has('location')).toBe(false);
    expect(indexMd.headers.get('content-type')).toBe('text/markdown; charset=utf-8');

    const indexRsc = proxy(makeRequest('/index.rsc', 'text/html'));
    expect(isPassThrough(indexRsc)).toBe(true);
    expect(indexRsc.headers.has('location')).toBe(false);

    const nestedIndex = proxy(makeRequest('/index/extra', 'text/markdown'));
    expect(nestedIndex.status).toBe(404);
    expect(nestedIndex.headers.has('location')).toBe(false);
  });

  it('permanently redirects legacy /agents* and /guides/image-to-video* paths to /docs/** and preserves ?variant= on series Markdown', async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: '/agents',
          destination: '/docs/clients',
          permanent: true,
        }),
        expect.objectContaining({
          source: '/agents.md',
          destination: '/docs/clients.md',
          permanent: true,
        }),
        expect.objectContaining({
          source: '/agents/:client',
          destination: '/docs/clients/:client',
          permanent: true,
        }),
        expect.objectContaining({
          source: '/guides/image-to-video',
          destination: '/docs/guides/image-to-video',
          permanent: true,
        }),
        expect.objectContaining({
          source: '/guides/image-to-video.md',
          destination: '/docs/guides/image-to-video.md',
          permanent: true,
        }),
      ]),
    );

    const legacyPairs: Array<[string, string]> = [
      ['/agents', '/docs/clients'],
      ['/agents.md', '/docs/clients.md'],
      ['/agents/claude-code', '/docs/clients/claude-code'],
      ['/agents/claude-code.md', '/docs/clients/claude-code.md'],
      ['/guides/image-to-video', '/docs/guides/image-to-video'],
      ['/guides/image-to-video.md', '/docs/guides/image-to-video.md'],
    ];
    for (const [legacyPath, canonicalPath] of legacyPairs) {
      const res = proxy(makeRequest(legacyPath, 'text/markdown'));
      expect(res.status, `expected 308 for ${legacyPath}`).toBe(308);
      expect(new URL(res.headers.get('location')!).pathname).toBe(canonicalPath);
    }

    // Series Markdown negotiation preserves exact ?variant= selection and rejects out-of-series variants.
    const flareRes = proxy(
      makeRequest('/openai/gpt-image-2.6?variant=openai%2Fgpt-image-2.6-flare', 'text/markdown'),
    );
    expect(flareRes.status).toBe(200);
    const flareMd = await flareRes.text();
    expect(flareMd).toContain('Selected exact variant: `openai/gpt-image-2.6-flare`');
    expect(flareMd).toContain('inspect exact variant "openai/gpt-image-2.6-flare"');
    expect(flareMd).toContain('"modelId": "openai/gpt-image-2.6-flare"');
    expect(flareMd).toContain('"id": "openai/gpt-image-2.6-flare"');

    const sunburstRes = proxy(
      makeRequest('/openai/gpt-image-2.6?variant=openai%2Fgpt-image-2.6-sunburst', 'text/markdown'),
    );
    expect(sunburstRes.status).toBe(200);
    const sunburstMd = await sunburstRes.text();
    expect(sunburstMd).toContain('Selected exact variant: `openai/gpt-image-2.6-sunburst`');
    expect(sunburstMd).toContain('inspect exact variant "openai/gpt-image-2.6-sunburst"');
    expect(sunburstMd).toContain('"modelId": "openai/gpt-image-2.6-sunburst"');
    expect(sunburstMd).toContain('"id": "openai/gpt-image-2.6-sunburst"');

    const invalidVariantRes = proxy(
      makeRequest('/openai/gpt-image-2.6?variant=openai%2Fgpt-image-2', 'text/markdown'),
    );
    expect(invalidVariantRes.status).toBe(404);

    // Series Markdown also supports optional ?operation= selection matching HTML connect docs.
    const editRes = proxy(makeRequest('/openai/gpt-image-2.6.md?operation=image-edit'));
    expect(editRes.status).toBe(200);
    const editMd = await editRes.text();
    expect(editMd).toContain('## Connect & Call `openai/gpt-image-2.6-sunburst` (`image-edit`)');
    expect(editMd).toContain('/v1/assets');
    expect(editMd).toContain('### CLI (`@opengen-dev/cli`)');

    // Never wrap live https:// URLs in trailing backticks that crawlers/agents can capture as %60.
    for (const mdPath of [
      '/models.md',
      '/providers.md',
      '/google.md',
      '/google/nano-banana-3.md',
      '/minimax/h3.md',
      '/docs/api.md',
    ]) {
      const res = proxy(makeRequest(mdPath, 'text/markdown'));
      expect(res.status, `expected 200 for ${mdPath}`).toBe(200);
      const body = await res.text();
      expect(body, `${mdPath} should not emit backtick-terminated URLs`).not.toMatch(
        /https?:\/\/[^\s`)]+`/,
      );
    }
  });

  it('returns 404 text/markdown for nonexistent dynamic segments and malformed encodings', async () => {
    for (const badPath of [
      '/agents/nonexistent-client',
      '/guides/nonexistent-guide',
      '/docs/clients/nonexistent-client',
      '/docs/nonexistent-doc',
      '/docs/guides/nonexistent-guide',
      '/app/__missing__',
      '/app/future-panel',
      '/openai/nonexistent-model',
      '/nonexistent-provider',
      '/nonexistent-provider/nonexistent-series',
      '/does-not-exist.md',
      '/foo/bar/baz',
      '/%E0%A4%A',
    ]) {
      const response = proxy(makeRequest(badPath, 'text/markdown'));
      expect(response.status, `expected 404 for ${badPath}`).toBe(404);
      expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
      expect(response.headers.get('vary')).toBe('Accept');
    }

    expect(sanitizeNotFoundPath('/bad`injected\r\npath')).toBe('/badinjectedpath');
    const sanitized = await proxy(makeRequest('/bad`injected\r\npath', 'text/markdown')).text();
    expect(sanitized).not.toContain('`injected');
    expect(sanitized).toContain('/bad%60injectedpath');
  });

  it('does not intercept nonexistent routes for HTML browsers', () => {
    const response = proxy(makeRequest('/__probe-nonexistent-path', 'text/html'));
    expect(isPassThrough(response)).toBe(true);
    expect(response.headers.get('vary')).toContain('Accept');
  });

  it('never falsely 404s any real static App Router page/route, provider, series, model, alias, or agent client', () => {
    const disabledEditionRoutes = new Set<string>([
      ...(!webEdition.features.billing ? ['/billing', '/app/billing'] : []),
      ...(!webEdition.features.teams ? ['/app/members'] : []),
      ...(!(webEdition.features.uploadHandoff || webEdition.features.billing)
        ? ['/app/upload']
        : []),
      ...(!webEdition.features.pricingPage ? ['/pricing'] : []),
      ...(!webEdition.features.feedback ? ['/feedback'] : []),
      ...(!webEdition.features.hostedLegal
        ? [
            '/terms',
            '/terms.md',
            '/privacy',
            '/privacy.md',
            '/data-processing',
            '/data-processing.md',
            '/subprocessors',
            '/subprocessors.md',
            '/refunds',
            '/refunds.md',
            '/legal-publication.json',
          ]
        : []),
    ]);
    const staticRoutes = collectStaticAppRouterPaths(WEB_APP_DIR).filter(
      (route) => route !== '/' && !isBypassedPath(route) && !disabledEditionRoutes.has(route),
    );
    expect(staticRoutes.length).toBeGreaterThan(15);

    const validWebRoutes = new Set<string>([
      ...staticRoutes,
      '/app',
      '/app/activity',
      '/app/apps',
      ...(webEdition.features.billing ? ['/app/billing'] : []),
      '/app/keys',
      ...(webEdition.features.teams ? ['/app/members'] : []),
      '/app/providers',
      ...(webEdition.features.uploadHandoff || webEdition.features.billing ? ['/app/upload'] : []),
      '/app/workspaces',
      '/openai',
      '/openai/gpt-image-2',
      '/bytedance/seedance-2.5',
      '/docs/clients/claude-code',
      '/docs',
      '/docs/',
      '/docs/api',
      '/docs/clients',
      '/about',
      '/contact',
      '/openai/',
      ...DOC_PAGES.map((page) => page.frontmatter.path),
      ...modelProviders.map((provider) => `/${provider.id}`),
      ...modelSeries.map((series) => `/${series.id}`),
      ...catalog.models.map((model) => `/${model.id}`),
      ...catalog.models.flatMap((model) =>
        model.aliases.filter((alias) => alias.includes('/')).map((alias) => `/${alias}`),
      ),
      ...agentClients.map((client) => `/docs/clients/${client.slug}`),
    ]);

    for (const route of validWebRoutes) {
      expect(isKnownWebRoute(route), `expected known web route: ${route}`).toBe(true);
      const response = proxy(makeRequest(route, 'text/markdown'));
      if (resolveMarkdownRoute(route)) {
        expect(response.status, `expected 200 markdown for ${route}`).toBe(200);
        expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
        expect(response.headers.get('vary')).toBe('Accept');
      } else {
        expect(isPassThrough(response), `expected pass-through (not 404) for ${route}`).toBe(true);
      }
    }
  });

  it('never intercepts API, MCP, OAuth, Auth, Media, Well-Known, Webhooks, _next, or static asset paths', () => {
    const bypassed = [
      '/v1',
      '/v1/models',
      '/v1/nonexistent',
      '/api',
      '/api/session',
      '/mcp',
      '/mcp/readonly',
      '/oauth/authorize',
      '/oauth/consent',
      '/auth/login',
      '/media/v1.abc.def.png',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource/mcp/readonly',
      '/webhooks/stripe',
      '/_next/static/chunks/main.js',
      '/_next/image',
      '/favicon.ico',
      '/icon.svg',
      '/apple-icon.png',
      '/opengraph-image.png',
      '/bytedance/seedance-2.5/opengraph-image',
      '/hero-poster.png',
      '/brand/opengen-mark-on-light.png',
      '/agent-icons/codex.svg',
    ];

    for (const path of bypassed) {
      expect(isBypassedPath(path), `expected bypassed path: ${path}`).toBe(true);
      const response = proxy(makeRequest(path, 'text/markdown'));
      expect(isPassThrough(response), `expected pass-through for bypassed path ${path}`).toBe(true);
    }
  });

  it('matches homepage and unknown paths in Next.js proxy matcher while skipping API/internal prefixes', () => {
    expect(unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url: '/' })).toBe(true);
    expect(
      unstable_doesMiddlewareMatch({
        config: proxyConfig,
        nextConfig,
        url: '/__probe-nonexistent-path',
      }),
    ).toBe(true);
    for (const skipped of [
      '/v1/models',
      '/api/session',
      '/oauth/token',
      '/auth/login',
      '/media/v1.token.png',
      '/.well-known/oauth-authorization-server',
      '/webhooks/stripe',
      '/_next/static/chunks/app.js',
      '/_next/image?url=%2Fhero-poster.png',
    ]) {
      expect(
        unstable_doesMiddlewareMatch({ config: proxyConfig, nextConfig, url: skipped }),
        `expected proxy matcher to skip ${skipped}`,
      ).toBe(false);
    }
  });
});

describe('/llms.txt and homepage JSON-LD enhancements', () => {
  it('documents when to use OpenGen, analytics, slim models, asset deletion, and npm CLI URL in /llms.txt', async () => {
    const response = llmsGet();
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('## When to use OpenGen');
    expect(text).toContain('https://opengen.dev/mcp/readonly');
    expect(text).toContain('https://opengen.dev/mcp');
    expect(text).toContain('POST https://opengen.dev/v1/pricing/estimate');
    expect(text).toContain('POST https://opengen.dev/v1/generations');
    expect(text).toContain('GET /v1/analytics');
    expect(text).toContain('?expand=schemas');
    expect(text).toContain('https://opengen.dev/v1/models?expand=schemas');
    expect(text).toContain('DELETE /v1/assets?key=');
    expect(text).toContain('estimate_cost');
    expect(text).toContain('https://opengen.dev/models.md');
    expect(text).toContain('https://opengen.dev/providers.md');
    if (webEdition.features.pricingPage) {
      expect(text).toContain('https://opengen.dev/pricing.md');
    } else {
      expect(text).not.toContain('https://opengen.dev/pricing.md');
    }
    expect(text).toContain(CLI_NPM_PACKAGE_URL);

    // /llms.txt, /docs/clients.md (/agents.md), and /docs/clients Copy page as Markdown all consume the
    // single-source canonical section compiled from packages/docs/content/docs/quickstart.md, and MCP search_docs retrieves it.
    const canonicalWhenToUse = renderWhenToUseOpenGenMarkdown('https://opengen.dev');
    expect(text).toContain(canonicalWhenToUse);

    const clientsMdRes = proxy(makeRequest('/docs/clients.md', 'text/markdown'));
    expect(clientsMdRes.status).toBe(200);
    const clientsMd = await clientsMdRes.text();
    const clientsHubCopyMd = renderClientsHubMarkdown('https://opengen.dev');
    for (const rendered of [clientsMd, clientsHubCopyMd]) {
      expect(rendered).toContain(canonicalWhenToUse);
      expect(rendered).toContain('## When to use OpenGen');
      expect(rendered).toContain('https://opengen.dev/mcp/readonly');
      expect(rendered).toContain('POST https://opengen.dev/v1/pricing/estimate');
      expect(rendered).toContain('POST https://opengen.dev/v1/generations');
      expect(rendered).toContain('@opengen-dev/cli');
    }

    const searchResult = searchDocPages({
      query: 'when to use OpenGen',
      publicOrigin: 'https://opengen.dev',
    });
    expect(searchResult.docs.some((hit) => hit.content.includes('## When to use OpenGen'))).toBe(
      true,
    );
  });

  it('includes product keywords, knowsAbout, sameAs, alternateName, Delaware PostalAddress, and official contactPoint in JSON-LD without fake addresses or phones', () => {
    const site = siteStructuredData();
    const graph = site['@graph'] as Record<string, unknown>[];
    expect(graph.some((node) => node['@type'] === 'SoftwareApplication')).toBe(false);
    const org = graph.find((node) => node['@type'] === 'Organization')!;
    const website = graph.find((node) => node['@type'] === 'WebSite')!;
    const webApi = graph.find((node) => node['@type'] === 'WebAPI')!;
    const home = homeStructuredData();

    expect(org.legalName).toBe('ATOMSTOBITS LABS INC.');
    expect(org.alternateName).toBe('opengen.dev');
    expect(org.sameAs).toEqual(
      expect.arrayContaining(['https://github.com/atomstobits/opengen', CLI_NPM_PACKAGE_URL]),
    );
    expect(org.address).toEqual({
      '@type': 'PostalAddress',
      addressRegion: 'DE',
      addressCountry: 'US',
    });
    expect(org.knowsAbout).toEqual(
      expect.arrayContaining([
        'AI media generation API',
        'image and video generation API',
        'audio generation API',
        'MCP server',
      ]),
    );
    expect(org.contactPoint).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          '@type': 'ContactPoint',
          email: 'support@opengen.dev',
        }),
        ...(webEdition.features.hostedLegal
          ? [
              expect.objectContaining({
                '@type': 'ContactPoint',
                email: 'legal@opengen.dev',
              }),
            ]
          : []),
      ]),
    );
    expect(String(website.keywords)).toContain('AI media generation API');
    expect(String(website.keywords)).toContain('MCP server');
    expect(String(webApi.category)).toContain('AI media generation API');
    expect(String(webApi.category)).toContain('MCP server');
    expect(webApi.documentation).toBe('https://opengen.dev/docs');
    expect(webApi.provider).toEqual({ '@id': 'https://opengen.dev/#organization' });
    if (webEdition.features.hostedLegal) {
      expect(webApi.termsOfService).toBe('https://opengen.dev/terms');
    } else {
      expect(webApi.termsOfService).toBeUndefined();
    }
    expect(webApi.offers).toMatchObject({
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
    });
    expect(String(home.keywords)).toContain('image and video generation API');

    const serialized = JSON.stringify({ site, home });
    expect(serialized).not.toMatch(
      /streetAddress|postalCode|telephone|aggregateRating|ratingValue/i,
    );
  });

  it('appends Vary: Accept on negotiated HTML routes via apps/web/vercel.json without overwriting Next.js RSC Vary headers', () => {
    const vercelConfig = JSON.parse(
      readFileSync(resolve(process.cwd(), 'apps/web/vercel.json'), 'utf8'),
    ) as {
      routes: Array<{
        src: string;
        continue?: boolean;
        missing?: Array<{ type: string; key: string; value?: string }>;
        transforms?: Array<{
          type: string;
          op: string;
          target: { key: string };
          args?: string;
        }>;
      }>;
    };

    expect(Array.isArray(vercelConfig.routes)).toBe(true);
    expect(vercelConfig.routes.length).toBeGreaterThan(0);

    const matchers = vercelConfig.routes.map((route) => {
      expect(route.continue).toBe(true);
      expect(route.missing).toBeUndefined();
      expect(route.transforms).toEqual([
        {
          type: 'response.headers',
          op: 'append',
          target: { key: 'Vary' },
          args: 'Accept',
        },
      ]);
      return new RegExp(route.src);
    });

    const matchesHtmlVaryTransform = (pathname: string): boolean =>
      matchers.some((pathRe) => pathRe.test(pathname));

    const negotiatedHtmlPaths = [
      '/',
      '/models',
      '/examples',
      '/examples/seedance-2-6-sample-slug',
      '/providers',
      '/pricing',
      '/terms',
      '/privacy',
      '/refunds',
      '/data-processing',
      '/subprocessors',
      '/docs',
      '/docs/api',
      '/docs/clients',
      '/docs/mcp',
      '/skills',
      '/skills/reverse-video',
      '/about',
      '/contact',
      ...DOC_PAGES.map((page) => page.frontmatter.path),
      ...agentClients.map((client) => `/docs/clients/${client.slug}`),
      ...modelProviders.map((provider) => `/${provider.id}`),
      ...modelSeries.map((series) => `/${series.id}`),
      ...previewModelSeries.map((series) => `/${series.id}`),
    ];

    for (const pathname of negotiatedHtmlPaths) {
      expect(
        matchesHtmlVaryTransform(pathname),
        `expected unconditional Vary: Accept transform on ${pathname}`,
      ).toBe(true);
    }

    // Confirm Markdown-first headers that still negotiate HTML via q-values are never skipped.
    for (const accept of [
      'text/html,application/xhtml+xml,*/*;q=0.8',
      'text/markdown;q=0, text/html',
      'text/markdown;q=0.5, text/html',
      'text/html, text/markdown;q=0.5',
    ]) {
      expect(prefersMarkdown(accept), accept).toBe(false);
      expect(matchesHtmlVaryTransform('/'), `Vary transform must apply for Accept: ${accept}`).toBe(
        true,
      );
    }

    const nonNegotiatedOrExcludedPaths = [
      '/v1/models',
      '/api/session',
      '/mcp',
      '/mcp/readonly',
      '/oauth/authorize',
      '/auth/login',
      '/media/v1.abc.png',
      '/_next/static/chunks/main.js',
      '/_next/image',
      '/webhooks/stripe',
      '/.well-known/oauth-authorization-server',
      '/playground',
      '/app',
      '/billing',
      '/companies',
      '/governance',
      '/legal',
      '/onboarding',
      '/operator',
      '/settings',
      '/curated-examples/case-26-happy-wan.mp4',
      '/resources',
      '/resources/cheapest-seedance-2-5-api',
      '/index',
      '/index.md',
      '/models.md',
      '/examples.md',
      '/examples/sample-slug.md',
      '/docs/mcp.md',
      '/docs/llms.txt',
      '/skills/reverse-video.md',
      '/bytedance/seedance-2.5.md',
      '/bytedance/seedance-2.5/opengraph-image',
      '/robots.txt',
      '/sitemap.xml',
      '/llms.txt',
      '/openapi.json',
      '/favicon.ico',
    ];

    for (const pathname of nonNegotiatedOrExcludedPaths) {
      expect(
        matchesHtmlVaryTransform(pathname),
        `expected Vary: Accept transform to skip ${pathname}`,
      ).toBe(false);
    }
  });
});

describe('Agentic Markdown URL hygiene (no backtick-terminated URLs)', () => {
  function findBacktickedOriginUrls(markdown: string, origin = 'https://opengen.dev'): string[] {
    const expectedOrigin = new URL(origin).origin;
    const violations: string[] = [];
    const lines = markdown.split('\n');
    let activeFence: { char: string; length: number } | null = null;

    const hasMatchingOrigin = (rawUrl: string): boolean => {
      const stripped = rawUrl.replace(/[`"',.;:]+$/g, '');
      try {
        return new URL(stripped).origin === expectedOrigin;
      } catch {
        return false;
      }
    };

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (activeFence) {
        const closeRe = new RegExp(`^ {0,3}${activeFence.char}{${activeFence.length},}\\s*$`);
        if (closeRe.test(line)) activeFence = null;
        continue;
      }
      const openMatch = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (openMatch && !(openMatch[1]![0] === '`' && openMatch[2]!.includes('`'))) {
        activeFence = { char: openMatch[1]![0]!, length: openMatch[1]!.length };
        continue;
      }

      // 1. No inline code span wrapping a gateway URL directly terminated by a closing backtick.
      for (const spanMatch of line.matchAll(/`([^`\n]+)`/g)) {
        const urlAtEnd = /https?:\/\/[^\s`]+$/.exec(spanMatch[1]!);
        if (urlAtEnd && hasMatchingOrigin(urlAtEnd[0])) {
          violations.push(`line ${i + 1}: ${spanMatch[0]}`);
        }
      }

      // 2. Naive agent regex extraction (https?://[^\s)\]]+) must never capture a backtick on origin URLs.
      for (const match of line.matchAll(/https?:\/\/[^\s)\]]+/g)) {
        if (match[0].includes('`') && hasMatchingOrigin(match[0])) {
          violations.push(`line ${i + 1} (naive extract): ${match[0]}`);
        }
      }
    }

    return violations;
  }

  it('renders clean Markdown links for single-call model inspection instead of backtick-wrapped URLs', async () => {
    for (const [mdPath, expectedApiPath] of [
      ['/google/nano-banana-3.md', '/v1/models/google/nano-banana-3?operation=text-to-image'],
      ['/kling/kling-4.5.md', '/v1/models/kling/kling-4.5-preview?operation=text-to-video'],
    ] as const) {
      const res = proxy(makeRequest(mdPath));
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain(
        `- **Single-call REST Inspection:** [\`GET ${expectedApiPath}\`](https://opengen.dev${expectedApiPath})`,
      );
      expect(body).not.toContain(`\`GET https://opengen.dev${expectedApiPath}\``);
      expect(findBacktickedOriginUrls(body)).toEqual([]);
    }
  });

  it('emits zero backtick-terminated opengen.dev URLs across llms indices, skill.md, docs, clients, providers, and model Markdown pages', async () => {
    const homeMdRes = proxy(makeRequest('/', 'text/markdown'));
    expect(homeMdRes.status).toBe(200);
    const notFoundMdRes = proxy(makeRequest('/nonexistent-url-check', 'text/markdown'));
    expect(notFoundMdRes.status).toBe(404);
    const notFoundDotMdRes = proxy(makeRequest('/nonexistent-url-check.md', 'text/markdown'));
    expect(notFoundDotMdRes.status).toBe(404);

    const surfaces: Array<[string, string]> = [
      ['/llms.txt', await llmsGet().text()],
      ['/docs/llms.txt', await docsLlmsGet().text()],
      ['/llms-full.txt', await (await llmsFullGet()).text()],
      ['/skill.md', await skillMdGet().text()],
      ['renderClientsHubMarkdown', renderClientsHubMarkdown('https://opengen.dev')],
      ['GET / (Accept: text/markdown)', await homeMdRes.text()],
      ['404 Markdown (Accept: text/markdown)', await notFoundMdRes.text()],
      ['404 Markdown (.md)', await notFoundDotMdRes.text()],
    ];

    const proxyPaths = [
      '/models.md',
      '/providers.md',
      '/docs.md',
      '/docs/api.md',
      '/docs/clients.md',
      '/about.md',
      '/contact.md',
      ...agentClients.map((client) => `/docs/clients/${client.slug}.md`),
      ...modelProviders.map((provider) => `/${provider.id}.md`),
      ...modelSeries.map((series) => `/${series.id}.md`),
      ...previewModelSeries.map((preview) => `/${preview.id}.md`),
    ];

    for (const path of proxyPaths) {
      const res = proxy(makeRequest(path));
      expect(res.status, `expected 200 for ${path}`).toBe(200);
      surfaces.push([path, await res.text()]);
    }

    for (const page of DOC_PAGES) {
      surfaces.push([
        `${page.frontmatter.path}.md`,
        renderDocPageMarkdown(page, 'https://opengen.dev'),
      ]);
    }

    for (const [name, content] of surfaces) {
      expect(findBacktickedOriginUrls(content), `backtick-terminated URL in ${name}`).toEqual([]);
    }

    // Also verify fallback preview model agent prompt emits no backtick-wrapped URLs.
    const fallbackPrompt = buildPreviewModelAgentPrompt(
      {
        id: 'example/preview',
        name: 'Example Preview',
        modality: 'video',
        availabilityNote: 'Preview only.',
        relatedSeriesIds: [],
      },
      'https://opengen.dev',
    );
    expect(findBacktickedOriginUrls(fallbackPrompt)).toEqual([]);
  });
});
