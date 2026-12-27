import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { catalog } from '@media-router/catalog';
import { generationOperations } from '@media-router/contracts/generation';
import { getDocBySlug, listDocsBySection, renderDocPageMarkdown } from '@media-router/docs';
import { buildApp } from '../apps/server/src/app';

const origin = 'https://opengen.dev';
const ossRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.docs-bridge-ui-'));
const entry = join(temporary, 'docs-bridge.cjs');

await build({
  stdin: {
    contents: [
      `export { default as DocsHubPage } from './apps/web/app/docs/page';`,
      `export { default as DocDetailPage } from './apps/web/app/docs/[slug]/page';`,
      `export { default as GuideDetailPage } from './apps/web/app/docs/guides/[slug]/page';`,
      `export { default as OpenApiDocsPage } from './apps/web/app/docs/api/page';`,
      `export { renderInlineMarkdown } from './apps/web/app/docs/markdown-article';`,
      `export { buildCliLoginCommand, buildDocsBridgePresentation, composeClientAgentPrompt, getQuickClientOption, resolveBridgeAgentPrompt } from './apps/web/app/docs/docs-connect-bridge';`,
      `export { buildDocsConversionLinks, buildDocsPlaygroundHref, isDocsNoFollowHref } from './apps/web/app/docs/docs-conversion-bridge';`,
    ].join(' '),
    resolveDir: ossRoot,
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/link', 'next/navigation'],
  loader: { '.css': 'empty' },
});

vi.stubEnv('OPENGEN_PUBLIC_URL', origin);
const {
  DocsHubPage,
  DocDetailPage,
  GuideDetailPage,
  OpenApiDocsPage,
  renderInlineMarkdown,
  buildCliLoginCommand,
  buildDocsBridgePresentation,
  composeClientAgentPrompt,
  getQuickClientOption,
  resolveBridgeAgentPrompt,
  buildDocsConversionLinks,
  buildDocsPlaygroundHref,
  isDocsNoFollowHref,
} = createRequire(import.meta.url)(entry) as {
  DocsHubPage: typeof import('../apps/web/app/docs/page').default;
  DocDetailPage: typeof import('../apps/web/app/docs/[slug]/page').default;
  GuideDetailPage: typeof import('../apps/web/app/docs/guides/[slug]/page').default;
  OpenApiDocsPage: typeof import('../apps/web/app/docs/api/page').default;
  renderInlineMarkdown: typeof import('../apps/web/app/docs/markdown-article').renderInlineMarkdown;
  buildCliLoginCommand: typeof import('../apps/web/app/docs/docs-connect-bridge').buildCliLoginCommand;
  buildDocsBridgePresentation: typeof import('../apps/web/app/docs/docs-connect-bridge').buildDocsBridgePresentation;
  composeClientAgentPrompt: typeof import('../apps/web/app/docs/docs-connect-bridge').composeClientAgentPrompt;
  getQuickClientOption: typeof import('../apps/web/app/docs/docs-connect-bridge').getQuickClientOption;
  resolveBridgeAgentPrompt: typeof import('../apps/web/app/docs/docs-connect-bridge').resolveBridgeAgentPrompt;
  buildDocsConversionLinks: typeof import('../apps/web/app/docs/docs-conversion-bridge').buildDocsConversionLinks;
  buildDocsPlaygroundHref: typeof import('../apps/web/app/docs/docs-conversion-bridge').buildDocsPlaygroundHref;
  isDocsNoFollowHref: typeof import('../apps/web/app/docs/docs-conversion-bridge').isDocsNoFollowHref;
};
vi.unstubAllEnvs();

afterAll(() => rm(temporary, { recursive: true, force: true }));
beforeEach(() => vi.stubEnv('OPENGEN_PUBLIC_URL', origin));
afterEach(() => vi.unstubAllEnvs());

describe('zero-auth MCP & docs -> account bridge', () => {
  it('merges AgentPromptBox and MCP client tabs into one unified ingress on /docs/mcp, /docs/quickstart, and /docs/authentication', async () => {
    for (const slug of ['mcp', 'quickstart', 'authentication'] as const) {
      const rendered = await DocDetailPage({ params: Promise.resolve({ slug }) });
      const html = renderToStaticMarkup(rendered);

      const bridgeIdx = html.indexOf('data-testid="docs-connect-bridge"');
      const promptIdx = html.indexOf('data-testid="agent-prompt-box"');
      const readonlyIdx = html.indexOf('data-testid="docs-bridge-readonly-strip"');
      expect(bridgeIdx, `/docs/${slug} must render DocsConnectBridge`).toBeGreaterThan(-1);
      expect(promptIdx, `/docs/${slug} must render unified agent-prompt-box`).toBeGreaterThan(
        bridgeIdx,
      );
      expect(
        readonlyIdx,
        `/docs/${slug} readonly strip should follow unified switcher inside bridge`,
      ).toBeGreaterThan(promptIdx);
      expect(
        html.match(/data-testid="agent-prompt-box"/g)?.length,
        `/docs/${slug} must not render a duplicate second AgentPromptBox`,
      ).toBe(1);

      expect(html).toContain('Connect Full MCP or get an API key');
      expect(html).toContain(`${origin}/mcp`);
      expect(html).toContain(`${origin}/mcp/readonly`);
      expect(html).toContain('href="/auth/login?returnTo=%2Fapp%2Fkeys"');
      expect(html).toContain('href="/app/keys"');
      expect(html).toContain('rel="nofollow"');
      expect(html).toContain(`href="/docs/${slug}.md"`);
      expect(html).toContain('Copy prompt');
      expect(html).toContain('Copy page as Markdown');
      expect(html).toContain('href="/docs/clients"');
      expect(html).toContain('href="/playground"');
      for (const tab of [
        'Prompt any agent',
        'Claude',
        'Claude Code',
        'ChatGPT',
        'Codex',
        'Cursor',
        'CLI',
      ]) {
        expect(html).toContain(`>${tab}<`);
      }
    }
  });

  it('composes client-specific setup guidance on top of the page agentPrompt for hybrid client tabs', () => {
    const mcpDoc = getDocBySlug('mcp')!;
    const composed = composeClientAgentPrompt(
      'claude-code',
      origin,
      mcpDoc.frontmatter.agentPrompt,
    );
    expect(composed).toContain(`${origin}/docs/clients/claude-code`);
    expect(composed).toContain(`${origin}/mcp`);
    expect(composed).toContain('Page instructions:');
    expect(composed).toContain(`${origin}/docs/mcp`);
    expect(composed).toContain('idempotencyKey');
  });

  it('always exports OPENGEN_API_URL for both hosted and custom origins in CLI login commands', () => {
    expect(buildCliLoginCommand('https://opengen.dev')).toBe(
      "export OPENGEN_API_URL='https://opengen.dev'\nopengen login && opengen doctor",
    );
    expect(buildCliLoginCommand('https://media.example.com/')).toBe(
      "export OPENGEN_API_URL='https://media.example.com'\nopengen login && opengen doctor",
    );
    expect(buildCliLoginCommand('https://media.example.com/', false)).toBe(
      "export OPENGEN_API_URL='https://media.example.com'\nexport OPENGEN_API_KEY='og_sk_...'\nopengen doctor",
    );
  });

  it('switches lead copy, client hints, and composed prompts to scoped API-key guidance when sign-in is disabled', () => {
    const customOrigin = 'https://media.example.com';
    const mcpDoc = getDocBySlug('mcp')!;

    for (const variant of ['mcp', 'quickstart', 'authentication'] as const) {
      const presentation = buildDocsBridgePresentation({
        variant,
        origin: customOrigin,
        signedIn: false,
        signInEnabled: false,
      });
      expect(presentation.eyebrow).not.toContain('OAUTH 2.1');
      expect(presentation.leadCopy).toContain('/app/keys');
      expect(presentation.leadCopy).toContain('Self-Hosting');
      expect(presentation.leadCopy).not.toContain('creates a free workspace');
      expect(presentation.leadCopy).not.toContain('create your free workspace');
      expect(presentation.promptTabHint).toContain('disabled');
      expect(presentation.promptTabHint).not.toContain('1-click OAuth');
    }

    const basePrompt = resolveBridgeAgentPrompt(
      customOrigin,
      mcpDoc.frontmatter.agentPrompt,
      false,
    );
    expect(basePrompt).toContain(`Browser sign-in is disabled on ${customOrigin}`);
    expect(basePrompt).toContain(`POST ${customOrigin}/v1/keys`);
    expect(basePrompt).toContain('cannot authorize MCP OAuth consent');
    expect(basePrompt).toContain(`${customOrigin}/docs/guides/self-hosting`);

    // Codex opens sign-in by itself, but not always. Say what to do when it doesn't.
    expect(getQuickClientOption('codex', customOrigin, true)!.hint).toContain(
      'run codex mcp login opengen',
    );
    for (const slug of ['claude', 'claude-code', 'chatgpt', 'codex', 'cursor', 'cli'] as const) {
      const option = getQuickClientOption(slug, customOrigin, false)!;
      expect(option.hint).toContain('disabled');
      expect(option.hint).toContain('/app/keys');
      expect(option.hint).toContain('POST /v1/keys');
      expect(option.hint).not.toContain('Creates your workspace');
      expect(option.hint).not.toContain('complete browser OAuth sign-in');
      expect(option.hint).not.toContain('(or operator bootstrap)');

      const composed = composeClientAgentPrompt(
        slug,
        customOrigin,
        mcpDoc.frontmatter.agentPrompt,
        false,
      );
      expect(composed).toContain(`browser sign-in is disabled on ${customOrigin}`);
      expect(composed).toContain(`${customOrigin}/app/keys`);
      expect(composed).toContain(`POST ${customOrigin}/v1/keys`);
      expect(composed).toContain(`${customOrigin}/docs/guides/self-hosting`);
      expect(composed).toContain('Page instructions:');
    }
  });

  it('omits DocsConnectBridge on non-onboarding concept/reference doc pages', async () => {
    const rendered = await DocDetailPage({ params: Promise.resolve({ slug: 'webhooks' }) });
    const html = renderToStaticMarkup(rendered);
    expect(html).not.toContain('data-testid="docs-connect-bridge"');
    expect(html).toContain('data-testid="agent-prompt-box"');
    expect(html).toContain('data-testid="docs-conversion-strip"');
  });

  it('renders above-the-fold DocsConversionStrip on /docs, detail docs, guides, and /docs/api with nofollow crawl-budget guards', async () => {
    const hubHtml = renderToStaticMarkup(createElement(DocsHubPage));
    expect(hubHtml).toContain('data-testid="docs-conversion-strip"');
    expect(hubHtml).toContain('data-testid="docs-strip-connect-agent"');
    expect(hubHtml).toMatch(/<button[^>]*disabled=""[^>]*data-testid="docs-strip-connect-agent"/);
    expect(hubHtml).toContain('data-testid="docs-strip-primary-cta"');
    expect(hubHtml).toContain('href="/auth/login?returnTo=%2Fapp%2Fkeys" rel="nofollow"');
    expect(hubHtml).toContain('Try free in Playground');
    expect(hubHtml).toContain('Compare live prices');
    expect(hubHtml.indexOf('data-testid="docs-conversion-strip"')).toBeLessThan(
      hubHtml.indexOf('id="workflows"'),
    );

    const mcpHtml = renderToStaticMarkup(
      await DocDetailPage({ params: Promise.resolve({ slug: 'mcp' }) }),
    );
    expect(mcpHtml.indexOf('data-testid="docs-conversion-strip"')).toBeGreaterThan(-1);
    expect(mcpHtml.indexOf('data-testid="docs-conversion-strip"')).toBeLessThan(
      mcpHtml.indexOf('id="tools"'),
    );
    expect(mcpHtml).toContain('href="#connect-mcp"');
    expect(mcpHtml).toContain('id="connect-mcp"');

    const guideHtml = renderToStaticMarkup(
      await GuideDetailPage({ params: Promise.resolve({ slug: 'text-to-image' }) }),
    );
    expect(guideHtml.indexOf('data-testid="docs-conversion-strip"')).toBeGreaterThan(-1);
    expect(guideHtml.indexOf('data-testid="docs-conversion-strip"')).toBeLessThan(
      guideHtml.indexOf('id="guide-example"'),
    );
    expect(guideHtml).toContain(
      'href="/playground?model=openai%2Fgpt-image-2.5-flare&amp;operation=text-to-image" rel="nofollow"',
    );

    const apiHtml = renderToStaticMarkup(createElement(OpenApiDocsPage));
    expect(apiHtml).toContain('data-testid="docs-conversion-strip"');
    expect(apiHtml).toContain('href="/auth/login?returnTo=%2Fapp%2Fkeys" rel="nofollow"');
  });

  it('pairs every operation guide Playground CTA with a compatible active catalog model so Playground never 404s', async () => {
    const guides = listDocsBySection('guides').filter(
      (page) => page.frontmatter.supportedOperation,
    );
    const coveredOps = new Set<string>();

    for (const guide of guides) {
      const op = guide.frontmatter.supportedOperation!;
      coveredOps.add(op);
      const html = renderToStaticMarkup(
        await GuideDetailPage({ params: Promise.resolve({ slug: guide.frontmatter.slug }) }),
      );
      const stripStart = html.indexOf('data-testid="docs-conversion-strip"');
      const stripEnd = html.indexOf('</section>', stripStart);
      expect(stripStart, `guide ${guide.frontmatter.slug} strip start`).toBeGreaterThan(-1);
      const stripHtml = html.slice(stripStart, stripEnd);
      const match = stripHtml.match(/href="(\/playground\?[^"]+)"[^>]*rel="nofollow"/);
      expect(
        match,
        `guide ${guide.frontmatter.slug} (${op}) must emit nofollow /playground?model=...&operation=... link`,
      ).not.toBeNull();
      const rawHref = match![1]!.replaceAll('&amp;', '&');
      const parsed = new URL(rawHref, origin);
      const modelId = parsed.searchParams.get('model');
      const queryOp = parsed.searchParams.get('operation');
      expect(queryOp, guide.frontmatter.slug).toBe(op);
      expect(modelId, guide.frontmatter.slug).toBeTruthy();
      expect(
        catalog.models.some((m) => m.id === modelId),
        `${modelId} must exist in catalog.models`,
      ).toBe(true);
      expect(
        catalog.routes.some(
          (r) => r.modelId === modelId && r.status !== 'retired' && r.operations.includes(op),
        ),
        `${modelId} must have an active non-retired route supporting ${op}`,
      ).toBe(true);
    }

    for (const op of generationOperations) {
      expect(coveredOps.has(op), `expected operation guide for ${op}`).toBe(true);
    }
  });

  it('resolves DocsConversionStrip CTAs across EE offers, OSS, OIDC-disabled, and signed-in sessions while enforcing nofollow rules', () => {
    expect(isDocsNoFollowHref('/auth/login')).toBe(true);
    expect(isDocsNoFollowHref('/auth/login?returnTo=%2Fplayground')).toBe(true);
    expect(
      isDocsNoFollowHref('/playground?model=openai%2Fgpt-image-2&operation=text-to-image'),
    ).toBe(true);
    expect(isDocsNoFollowHref('/playground')).toBe(false);
    expect(isDocsNoFollowHref('/docs/clients')).toBe(false);
    expect(isDocsNoFollowHref('/app/keys')).toBe(false);
    expect(buildDocsPlaygroundHref()).toBe('/playground');
    // Operation without a compatible modelId fails closed to /playground instead of 404ing on default image model.
    expect(buildDocsPlaygroundHref('text-to-video')).toBe('/playground');
    expect(buildDocsPlaygroundHref('text-to-image', 'openai/gpt-image-2')).toBe(
      '/playground?model=openai%2Fgpt-image-2&operation=text-to-image',
    );

    const eeDefault = buildDocsConversionLinks({
      signedIn: false,
      oidcDisabled: false,
      edition: 'ee',
      hasInlineCompare: true,
      hasConnectBridge: false,
    });
    expect(eeDefault.primary.label).toBe('Sign up free');
    expect(eeDefault.primary.sublabel).toBe('No card needed');
    expect(eeDefault.primary.href).toBe('/auth/login?returnTo=%2Fplayground');
    expect(eeDefault.primary.ctaKey).toBe('sign_up');
    expect(eeDefault.secondary.map((item) => item.href)).toEqual([
      '/playground',
      '#compare',
      '/docs/clients',
      '/auth/login?returnTo=%2Fapp%2Fkeys',
    ]);

    const eePromo = buildDocsConversionLinks({
      signedIn: false,
      oidcDisabled: false,
      edition: 'ee',
      operation: 'text-to-image',
      playgroundModelId: 'openai/gpt-image-2',
      promotionOffer: {
        eyebrow: 'NEW USER OFFER',
        headline: '2 free generations',
        detail: 'Sign up with Google or GitHub.',
        ctaLabel: 'Sign up free',
        ctaHref: '/auth/login?returnTo=%2Fplayground',
        requiresSignUp: true,
        freeQuotaLimit: 2,
      },
    });
    expect(eePromo.primary.label).toBe('Sign up for free generations');
    expect(eePromo.primary.offer?.freeQuotaLimit).toBe(2);
    expect(eePromo.secondary[0]?.href).toBe(
      '/playground?model=openai%2Fgpt-image-2&operation=text-to-image',
    );

    const ossDefault = buildDocsConversionLinks({
      signedIn: false,
      oidcDisabled: false,
      edition: 'oss',
      hasConnectBridge: true,
    });
    expect(ossDefault.primary.label).toBe('Get free API key');
    expect(ossDefault.primary.href).toBe('/auth/login?returnTo=%2Fapp%2Fkeys');
    expect(ossDefault.secondary.some((item) => item.href === '#connect-mcp')).toBe(true);

    const noOidc = buildDocsConversionLinks({
      signedIn: false,
      oidcDisabled: true,
      edition: 'ee',
    });
    expect(noOidc.primary.label).toBe('Open workspace keys');
    expect(noOidc.primary.href).toBe('/app/keys');

    const signedInGuide = buildDocsConversionLinks({
      signedIn: true,
      oidcDisabled: false,
      edition: 'ee',
      operation: 'text-to-video',
      playgroundModelId: 'bytedance/seedance-2.5',
    });
    expect(signedInGuide.primary.label).toBe('Try in Playground');
    expect(signedInGuide.primary.href).toBe(
      '/playground?model=bytedance%2Fseedance-2.5&operation=text-to-video',
    );
    expect(signedInGuide.secondary[0]?.href).toBe('/app/keys');
  });

  it('adds rel="nofollow" to /auth/ links in rendered doc markdown without marking non-auth internal links', () => {
    const authHtml = renderToStaticMarkup(
      createElement(
        'p',
        null,
        renderInlineMarkdown(
          'Sign in at [OpenGen](/auth/login?returnTo=%2Fapp%2Fkeys) or browse [Models](/models).',
          origin,
        ),
      ),
    );
    expect(authHtml).toContain('href="/auth/login?returnTo=%2Fapp%2Fkeys" rel="nofollow"');
    expect(authHtml).toContain('<a href="/models">Models</a>');
  });

  it('keeps /docs/mcp and /docs/quickstart single-source markdown aligned with full MCP OAuth, API key, and /mcp/readonly', () => {
    const mcpDoc = getDocBySlug('mcp');
    const quickstartDoc = getDocBySlug('quickstart');
    expect(mcpDoc).toBeDefined();
    expect(quickstartDoc).toBeDefined();

    const mcpMd = renderDocPageMarkdown(mcpDoc!, origin);
    expect(mcpMd).toContain('## Connect full MCP (OAuth) or get an API key');
    expect(mcpMd).toContain(`${origin}/mcp`);
    expect(mcpMd).toContain(`${origin}/mcp/readonly`);
    expect(mcpMd).toContain('/auth/login?returnTo=%2Fapp%2Fkeys');
    expect(mcpMd).toContain('/app/keys');
    expect(mcpMd).toContain(`export OPENGEN_API_URL="${origin}"`);
    expect(mcpMd).toContain('/docs/guides/self-hosting');
    expect(mcpMd).toContain(`POST ${origin}/v1/keys`);

    const quickstartMd = renderDocPageMarkdown(quickstartDoc!, origin);
    expect(quickstartMd).toContain(`${origin}/mcp`);
    expect(quickstartMd).toContain(`${origin}/mcp/readonly`);
    expect(quickstartMd).toContain('/auth/login?returnTo=%2Fapp%2Fkeys');
    expect(quickstartMd).toContain('/app/keys');
    expect(quickstartMd).toContain('required for the raw HTTP');
  });

  it('advertises OAuth 2.1 browser sign-in in /mcp/readonly initialize instructions only when both sign-in and MCP OAuth store are enabled', async () => {
    const initPayload = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'bridge-test', version: '1.0.0' },
      },
    };

    const readInstructions = async (app: Awaited<ReturnType<typeof buildApp>>) => {
      try {
        const initRes = await app.inject({
          method: 'POST',
          url: '/mcp/readonly',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          payload: initPayload,
        });
        expect(initRes.statusCode).toBe(200);
        return (
          (initRes.json() as { result?: { instructions?: string } }).result?.instructions ?? ''
        );
      } finally {
        await app.close();
      }
    };

    const noSignIn = await readInstructions(
      await buildApp({
        publicUrl: origin,
        env: { NODE_ENV: 'test' },
      }),
    );
    expect(noSignIn).toContain(`${origin}/mcp`);
    expect(noSignIn).toContain(`${origin}/docs/clients`);
    expect(noSignIn).toContain(`${origin}/app/keys`);
    // A $0 request runs without credit, so neither version may demand credit first.
    expect(noSignIn).toMatch(/prices at \$0 needs no credit/);
    expect(noSignIn).not.toContain('browser sign-in');
    expect(noSignIn).not.toContain('creates a free workspace');

    const signInWithoutOAuthStore = await readInstructions(
      await buildApp({
        publicUrl: origin,
        env: { NODE_ENV: 'test' },
        extensions: [
          {
            id: 'test-sign-in-no-store',
            authExtension: {
              getProviders: () => ({ github: true }),
            },
          },
        ],
      }),
    );
    expect(signInWithoutOAuthStore).toContain(`${origin}/mcp`);
    expect(signInWithoutOAuthStore).toContain(`${origin}/app/keys`);
    expect(signInWithoutOAuthStore).not.toContain('browser sign-in');
    expect(signInWithoutOAuthStore).not.toContain('creates a free workspace');

    const signInWithOAuthStore = await readInstructions(
      await buildApp({
        publicUrl: origin,
        env: { NODE_ENV: 'test' },
        engine: { mcpOAuth: { issuer: origin } as never } as never,
        extensions: [
          {
            id: 'test-sign-in',
            authExtension: {
              getProviders: () => ({ github: true }),
            },
          },
        ],
      }),
    );
    expect(signInWithOAuthStore).toMatch(/prices at \$0 needs no credit/);
    expect(signInWithOAuthStore).toContain(`${origin}/mcp`);
    expect(signInWithOAuthStore).toContain('OAuth 2.1');
    expect(signInWithOAuthStore).toContain('browser sign-in');
    expect(signInWithOAuthStore).toContain('BYOK');
    expect(signInWithOAuthStore).toContain(`${origin}/docs/clients`);
    expect(signInWithOAuthStore).toContain(`${origin}/app/keys`);
  });
});
