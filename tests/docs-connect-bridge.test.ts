import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { getDocBySlug, renderDocPageMarkdown } from '@media-router/docs';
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
      `export { default as DocDetailPage } from './apps/web/app/docs/[slug]/page';`,
      `export { renderInlineMarkdown } from './apps/web/app/docs/markdown-article';`,
      `export { buildCliLoginCommand, buildDocsBridgePresentation, composeClientAgentPrompt, getQuickClientOption, resolveBridgeAgentPrompt } from './apps/web/app/docs/docs-connect-bridge';`,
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
  DocDetailPage,
  renderInlineMarkdown,
  buildCliLoginCommand,
  buildDocsBridgePresentation,
  composeClientAgentPrompt,
  getQuickClientOption,
  resolveBridgeAgentPrompt,
} = createRequire(import.meta.url)(entry) as {
  DocDetailPage: typeof import('../apps/web/app/docs/[slug]/page').default;
  renderInlineMarkdown: typeof import('../apps/web/app/docs/markdown-article').renderInlineMarkdown;
  buildCliLoginCommand: typeof import('../apps/web/app/docs/docs-connect-bridge').buildCliLoginCommand;
  buildDocsBridgePresentation: typeof import('../apps/web/app/docs/docs-connect-bridge').buildDocsBridgePresentation;
  composeClientAgentPrompt: typeof import('../apps/web/app/docs/docs-connect-bridge').composeClientAgentPrompt;
  getQuickClientOption: typeof import('../apps/web/app/docs/docs-connect-bridge').getQuickClientOption;
  resolveBridgeAgentPrompt: typeof import('../apps/web/app/docs/docs-connect-bridge').resolveBridgeAgentPrompt;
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
    expect(signInWithOAuthStore).toContain(`${origin}/mcp`);
    expect(signInWithOAuthStore).toContain('OAuth 2.1');
    expect(signInWithOAuthStore).toContain('browser sign-in');
    expect(signInWithOAuthStore).toContain('BYOK');
    expect(signInWithOAuthStore).toContain(`${origin}/docs/clients`);
    expect(signInWithOAuthStore).toContain(`${origin}/app/keys`);
  });
});
