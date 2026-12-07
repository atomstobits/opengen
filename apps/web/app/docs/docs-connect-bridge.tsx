'use client';

import { useId, useState } from 'react';
import { AgentIcon } from '../brand-icons';
import { buildLoginHref, useHeaderSession } from '../header-session';
import { usePublicOrigin } from '../public-origin';
import { CopyButton, Icon } from '../ui';
import {
  CopyRemoteMarkdownButton,
  resolveOriginPlaceholders,
  type AgentPromptBoxProps,
} from './agent-prompt-box';
import { agentClients, agentSetupPrompt, findAgentClient } from './clients/clients';
import styles from './docs-connect-bridge.module.css';

export type DocsConnectBridgeVariant = 'mcp' | 'quickstart' | 'authentication';

interface QuickClientOption {
  slug: string;
  label: string;
  copyLabel: string;
  code: (origin: string) => string;
  hint: string;
}

export function buildCliLoginCommand(origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  return cleanOrigin === 'https://opengen.dev'
    ? 'opengen login && opengen doctor'
    : `export OPENGEN_API_URL='${cleanOrigin.replace(/'/g, "'\\''")}'\nopengen login && opengen doctor`;
}

function clientSnippetCode(slug: string, origin: string, fallback: string): string {
  return findAgentClient(slug)?.snippet?.(origin)?.code ?? fallback;
}

const QUICK_CLIENTS: readonly QuickClientOption[] = [
  {
    slug: 'claude',
    label: 'Claude',
    copyLabel: 'Copy URL',
    code: (origin) => `${origin}/mcp`,
    hint: 'Customize → Connectors → Add custom connector with OAuth (DCR). Creates your workspace in one browser step.',
  },
  {
    slug: 'claude-code',
    label: 'Claude Code',
    copyLabel: 'Copy command',
    code: (origin) =>
      clientSnippetCode(
        'claude-code',
        origin,
        `claude mcp add --transport http opengen ${origin}/mcp`,
      ),
    hint: 'Then run claude mcp login opengen to complete browser OAuth sign-in and workspace consent.',
  },
  {
    slug: 'chatgpt',
    label: 'ChatGPT',
    copyLabel: 'Copy URL',
    code: (origin) => `${origin}/mcp`,
    hint: 'Plugins → Add custom MCP server → select OAuth (DCR) and approve workspace consent.',
  },
  {
    slug: 'codex',
    label: 'Codex',
    copyLabel: 'Copy commands',
    code: (origin) =>
      clientSnippetCode(
        'codex',
        origin,
        `codex mcp add opengen --url ${origin}/mcp\ncodex mcp login opengen --scopes read,generate --oauth-client-registration dcr`,
      ),
    hint: 'Registers the Streamable HTTP server and opens browser OAuth with read and generate scopes.',
  },
  {
    slug: 'cursor',
    label: 'Cursor',
    copyLabel: 'Copy JSON',
    code: (origin) =>
      clientSnippetCode(
        'cursor',
        origin,
        JSON.stringify({ mcpServers: { opengen: { url: `${origin}/mcp` } } }, null, 2),
      ),
    hint: 'Merge into your MCP config (URL-only) and let Cursor trigger OAuth in your browser.',
  },
  {
    slug: 'cli',
    label: 'CLI',
    copyLabel: 'Copy command',
    code: (origin) => buildCliLoginCommand(origin),
    hint: 'Install @opengen-dev/cli on Node 22.12+, then sign in with browser PKCE OAuth.',
  },
];

const AGENT_PROMPT_SLUG = 'agent-prompt';

export function composeClientAgentPrompt(
  clientSlug: string,
  origin: string,
  pageAgentPrompt: string,
): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const resolvedPagePrompt = resolveOriginPlaceholders(pageAgentPrompt, cleanOrigin).trim();
  const client = findAgentClient(clientSlug);
  if (!client) return resolvedPagePrompt;
  const setupLine = agentSetupPrompt(client, cleanOrigin).trim();
  return `${setupLine}\n\nPage instructions:\n${resolvedPagePrompt}`;
}

export function DocsConnectBridge({
  variant,
  agentPrompt,
}: {
  variant: DocsConnectBridgeVariant;
  agentPrompt: AgentPromptBoxProps;
}) {
  const origin = usePublicOrigin();
  const cleanOrigin = origin.replace(/\/$/, '');
  const baseId = useId();
  const [selectedSlug, setSelectedSlug] = useState<string>(AGENT_PROMPT_SLUG);
  const { session, checkingAuthority } = useHeaderSession();

  const signedIn = Boolean(session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(session && !session.oidcEnabled);
  const keysLoginHref = buildLoginHref({ returnTo: '/app/keys' });
  const primaryHref = signedIn || oidcDisabled ? '/app/keys' : keysLoginHref;
  const primaryIsLogin = !signedIn && !oidcDisabled;
  const primaryLabel = signedIn
    ? 'Open workspace API keys'
    : oidcDisabled
      ? 'Open workspace keys'
      : 'Create free account & get API key';

  const resolvedPrompt = resolveOriginPlaceholders(agentPrompt.prompt, cleanOrigin).trim();
  const resolvedMarkdown =
    agentPrompt.pageMarkdown !== undefined
      ? resolveOriginPlaceholders(agentPrompt.pageMarkdown, cleanOrigin)
      : undefined;

  const mcpUrl = `${cleanOrigin}/mcp`;
  const readonlyUrl = `${cleanOrigin}/mcp/readonly`;

  const allTabSlugs = [AGENT_PROMPT_SLUG, ...QUICK_CLIENTS.map((item) => item.slug)];
  const activeClient =
    selectedSlug === AGENT_PROMPT_SLUG
      ? null
      : (QUICK_CLIENTS.find((item) => item.slug === selectedSlug) ?? null);

  const activeCode = activeClient ? activeClient.code(cleanOrigin) : resolvedPrompt;
  const activeCopyLabel = activeClient ? activeClient.copyLabel : 'Copy prompt';
  const activeClientPrompt = activeClient
    ? composeClientAgentPrompt(activeClient.slug, cleanOrigin, agentPrompt.prompt)
    : null;
  const activeHint = activeClient
    ? activeClient.hint
    : 'Paste into your AI agent to follow this page, or pick a client tab above for 1-click OAuth setup.';

  const leadCopy =
    variant === 'mcp'
      ? `Add ${mcpUrl} with OAuth 2.1 to create your free workspace automatically (15 tools), or create a scoped og_sk_ API key for REST and BYOK (0% markup).`
      : signedIn
        ? `Connect ${mcpUrl} with OAuth 2.1, paste the prompt into your agent, or mint a scoped og_sk_ key in /app/keys (0% BYOK or pay-as-you-go).`
        : `Connect ${mcpUrl} with OAuth 2.1 (creates a free workspace automatically), paste the prompt into your agent, or create a scoped og_sk_ API key — free BYOK (0% markup) or pay-as-you-go.`;

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % allTabSlugs.length;
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + allTabSlugs.length) % allTabSlugs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = allTabSlugs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextSlug = allTabSlugs[nextIndex]!;
    setSelectedSlug(nextSlug);
    document.getElementById(`${baseId}-tab-${nextSlug}`)?.focus();
  }

  return (
    <section
      className={styles.bridge}
      data-testid="docs-connect-bridge"
      aria-label="Connect full MCP, paste agent prompt, or get an API key"
    >
      <div className={styles.topBar}>
        <div className={styles.topIntro}>
          <span className={styles.eyebrowRow}>
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.eyebrow}>
              CONNECT OPENGEN · FULL MCP (OAUTH 2.1) · API KEY · AGENT PROMPT
            </span>
          </span>
          <h2 className={styles.title}>
            {signedIn || oidcDisabled
              ? 'Connect Full MCP or open API keys'
              : 'Connect Full MCP or get an API key'}
          </h2>
          <p className={styles.copy}>{leadCopy}</p>
        </div>

        <div className={styles.topActions}>
          <a
            className={styles.primaryCta}
            href={primaryHref}
            rel={primaryIsLogin ? 'nofollow' : undefined}
            data-testid="docs-bridge-api-key-cta"
          >
            <span>{primaryLabel}</span>
            <Icon name="arrow" size={14} />
          </a>
          <div className={styles.secondaryLinks}>
            <a className={styles.inlineLink} href="/playground">
              Try in Playground <Icon name="arrow" size={13} />
            </a>
            {signedIn ? (
              <a className={styles.inlineLink} href="/app/providers">
                Provider keys (BYOK)
              </a>
            ) : (
              <>
                {primaryIsLogin && (
                  <a className={styles.inlineLink} href="/app/keys">
                    Workspace keys
                  </a>
                )}
                <a className={styles.inlineLink} href="/docs/api">
                  API Reference
                </a>
              </>
            )}
          </div>
        </div>
      </div>

      <div
        className={styles.switcherBand}
        data-testid="agent-prompt-box"
        aria-label={agentPrompt.label ?? 'Agent prompt'}
      >
        <div className={styles.tabRow}>
          <div
            className={styles.clientTabs}
            role="tablist"
            aria-label="Choose agent prompt or MCP client"
          >
            <button
              id={`${baseId}-tab-${AGENT_PROMPT_SLUG}`}
              type="button"
              role="tab"
              aria-selected={selectedSlug === AGENT_PROMPT_SLUG}
              aria-controls={`${baseId}-panel`}
              tabIndex={selectedSlug === AGENT_PROMPT_SLUG ? 0 : -1}
              className={styles.clientTab}
              onClick={() => setSelectedSlug(AGENT_PROMPT_SLUG)}
              onKeyDown={(event) => handleTabKeyDown(event, 0)}
            >
              <span className={styles.promptTabDot} aria-hidden="true" />
              <span>Prompt any agent</span>
            </button>

            {QUICK_CLIENTS.map((client, idx) => {
              const selected = client.slug === selectedSlug;
              return (
                <button
                  key={client.slug}
                  id={`${baseId}-tab-${client.slug}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`${baseId}-panel`}
                  tabIndex={selected ? 0 : -1}
                  className={styles.clientTab}
                  onClick={() => setSelectedSlug(client.slug)}
                  onKeyDown={(event) => handleTabKeyDown(event, idx + 1)}
                >
                  <AgentIcon
                    slug={client.slug}
                    fallback={findAgentClient(client.slug)?.monogram}
                    size={14}
                  />
                  <span>{client.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div
          id={`${baseId}-panel`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${selectedSlug}`}
          className={styles.panelBody}
        >
          <pre className={activeClient ? styles.snippetPre : styles.promptPre}>
            <code>{activeCode}</code>
          </pre>

          <p className={styles.clientHint}>
            <span>{activeHint}</span>
            {activeClient ? (
              <>
                {' '}
                <a className={styles.inlineLink} href={`/docs/clients/${activeClient.slug}`}>
                  Full {activeClient.label} guide <Icon name="arrow" size={12} />
                </a>
                <span aria-hidden="true"> · </span>
                <a className={styles.inlineLink} href="/docs/clients">
                  All {agentClients.length} clients
                </a>
              </>
            ) : (
              <>
                {' '}
                <a className={styles.inlineLink} href="/docs/clients">
                  All {agentClients.length} client guides <Icon name="arrow" size={12} />
                </a>
              </>
            )}
          </p>

          <div className={styles.actionBar}>
            <div className={styles.primaryActions}>
              <CopyButton
                text={activeCode}
                label={activeCopyLabel}
                className={styles.primaryCopyBtn}
              />
              {activeClient && activeClientPrompt && (
                <CopyButton
                  text={activeClientPrompt}
                  label={`Copy ${activeClient.label} prompt`}
                  className={styles.secondaryPromptBtn}
                />
              )}
            </div>
            <div className={styles.utilities}>
              {resolvedMarkdown !== undefined ? (
                <CopyButton
                  text={resolvedMarkdown}
                  label="Copy page as Markdown"
                  className={styles.utilityCopyBtn}
                />
              ) : (
                <CopyRemoteMarkdownButton
                  markdownUrl={agentPrompt.markdownUrl}
                  className={styles.utilityCopyBtn}
                />
              )}
              <a href={agentPrompt.markdownUrl} className={styles.rawLink}>
                View raw .md ↗
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.readonlyStrip} data-testid="docs-bridge-readonly-strip">
        <div className={styles.readonlyText}>
          <span className={styles.readonlyLabel}>JUST BROWSING?</span>
          <span>Zero-auth discovery (4 public tools, no login):</span>
          <code className={styles.readonlyCode}>{readonlyUrl}</code>
          <span>— switch to /mcp when ready to generate.</span>
        </div>
        <div className={styles.readonlyActions}>
          <CopyButton
            text={readonlyUrl}
            label="Copy readonly URL"
            className={styles.readonlyCopyBtn}
          />
        </div>
      </div>
    </section>
  );
}
