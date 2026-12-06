'use client';

import { useId, useState } from 'react';
import { AgentIcon } from '../brand-icons';
import { buildLoginHref, useHeaderSession } from '../header-session';
import { usePublicOrigin } from '../public-origin';
import { CopyButton, Icon } from '../ui';
import { AgentPromptBox, type AgentPromptBoxProps } from './agent-prompt-box';
import { agentClients, findAgentClient } from './clients/clients';
import styles from './docs-connect-bridge.module.css';

export type DocsConnectBridgeVariant = 'mcp' | 'quickstart' | 'authentication';

interface QuickClientOption {
  slug: string;
  label: string;
  copyLabel: string;
  code: (origin: string) => string;
  hint: string;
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
    code: (origin) =>
      origin === 'https://opengen.dev'
        ? 'opengen login && opengen doctor'
        : `OPENGEN_API_URL='${origin.replace(/'/g, "'\\''")}' opengen login && opengen doctor`,
    hint: 'Install @opengen-dev/cli on Node 22.12+, then sign in with browser PKCE OAuth.',
  },
];

export function DocsConnectBridge({
  variant,
  agentPrompt,
}: {
  variant: DocsConnectBridgeVariant;
  agentPrompt?: Omit<AgentPromptBoxProps, 'embedded' | 'stepNumber'>;
}) {
  const origin = usePublicOrigin();
  const cleanOrigin = origin.replace(/\/$/, '');
  const baseId = useId();
  const [selectedSlug, setSelectedSlug] = useState<string>('claude');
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

  const activeClient =
    QUICK_CLIENTS.find((item) => item.slug === selectedSlug) ?? QUICK_CLIENTS[0]!;
  const activeCode = activeClient.code(cleanOrigin);
  const readonlyUrl = `${cleanOrigin}/mcp/readonly`;

  const mcpLead =
    variant === 'mcp'
      ? 'Connect /mcp with OAuth to generate — no API key setup needed. Adding the server triggers browser sign-in and creates your free workspace automatically.'
      : 'Fastest path for Claude, ChatGPT, Claude Code, Codex, and Cursor: connect /mcp and let OAuth 2.1 create and authorize your workspace in one step.';

  const apiLead = signedIn
    ? 'Signed in. Create a scoped og_sk_ key for cURL, TypeScript, or Python, connect your own provider keys (BYOK at 0% markup), or test in Playground.'
    : oidcDisabled
      ? 'Using cURL, TypeScript, Python, or a non-OAuth agent? Open workspace keys to mint scoped og_sk_ keys — free BYOK (0% markup) or pay-as-you-go.'
      : 'Using cURL, TypeScript, Python, or a non-OAuth agent? Create a free workspace to mint scoped og_sk_ keys — free BYOK (0% markup) or pay-as-you-go.';

  return (
    <section
      className={styles.bridge}
      data-testid="docs-connect-bridge"
      aria-label="Connect full MCP or get an API key"
    >
      <div className={styles.columns}>
        <div className={styles.column}>
          <div className={styles.kickerRow}>
            <span className={styles.stepNum} aria-hidden="true">
              01
            </span>
            <span className={styles.kicker}>FULL MCP · 15 TOOLS · OAUTH 2.1</span>
          </div>
          <h2 className={styles.title}>Connect Full MCP (1-click OAuth)</h2>
          <p className={styles.copy}>{mcpLead}</p>

          <div
            className={styles.clientTabs}
            role="tablist"
            aria-label="Choose an MCP client or CLI"
          >
            {QUICK_CLIENTS.map((client, index) => {
              const selected = client.slug === activeClient.slug;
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
                  onKeyDown={(event) => {
                    let nextIndex: number | null = null;
                    if (event.key === 'ArrowRight') nextIndex = (index + 1) % QUICK_CLIENTS.length;
                    else if (event.key === 'ArrowLeft')
                      nextIndex = (index - 1 + QUICK_CLIENTS.length) % QUICK_CLIENTS.length;
                    else if (event.key === 'Home') nextIndex = 0;
                    else if (event.key === 'End') nextIndex = QUICK_CLIENTS.length - 1;
                    if (nextIndex === null) return;
                    event.preventDefault();
                    const next = QUICK_CLIENTS[nextIndex]!;
                    setSelectedSlug(next.slug);
                    document.getElementById(`${baseId}-tab-${next.slug}`)?.focus();
                  }}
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

          <div
            id={`${baseId}-panel`}
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${activeClient.slug}`}
            className={styles.snippetWell}
          >
            <pre className={styles.snippetPre}>
              <code>{activeCode}</code>
            </pre>
            <CopyButton
              text={activeCode}
              label={activeClient.copyLabel}
              className={styles.copyBtn}
            />
          </div>

          <p className={styles.clientHint}>{activeClient.hint}</p>

          <div className={styles.linkRow}>
            <a className={styles.inlineLink} href={`/docs/clients/${activeClient.slug}`}>
              Full {activeClient.label} guide <Icon name="arrow" size={13} />
            </a>
            <a className={styles.inlineLink} href="/docs/clients">
              All {agentClients.length} clients
            </a>
          </div>
        </div>

        <div className={styles.column}>
          <div className={styles.kickerRow}>
            <span className={styles.stepNum} aria-hidden="true">
              02
            </span>
            <span className={styles.kicker}>REST API · BYOK OR PAY-AS-YOU-GO</span>
          </div>
          <h2 className={styles.title}>
            {signedIn || oidcDisabled ? 'Get a workspace API key' : 'Create account & get API key'}
          </h2>
          <p className={styles.copy}>{apiLead}</p>

          <div className={styles.ctaStack}>
            <a
              className={styles.primaryCta}
              href={primaryHref}
              rel={primaryIsLogin ? 'nofollow' : undefined}
              data-testid="docs-bridge-api-key-cta"
            >
              <span>{primaryLabel}</span>
              <Icon name="arrow" size={14} />
            </a>
          </div>

          <div className={styles.linkRow}>
            <a className={styles.inlineLink} href="/playground">
              Try in Playground <Icon name="arrow" size={13} />
            </a>
            {signedIn ? (
              <a className={styles.inlineLink} href="/app/providers">
                Provider keys (BYOK)
              </a>
            ) : (
              <a className={styles.inlineLink} href="/docs/api">
                API Reference (24 endpoints)
              </a>
            )}
          </div>
        </div>
      </div>

      {agentPrompt && <AgentPromptBox {...agentPrompt} embedded stepNumber="03" />}

      <div className={styles.readonlyStrip} data-testid="docs-bridge-readonly-strip">
        <div className={styles.readonlyText}>
          <span className={styles.readonlyLabel}>JUST BROWSING?</span>
          <span>Zero-auth discovery (4 public tools, no login):</span>
          <code className={styles.readonlyCode}>{readonlyUrl}</code>
          <span>— switch to /mcp when ready to generate.</span>
        </div>
        <div className={styles.readonlyActions}>
          <CopyButton text={readonlyUrl} label="Copy readonly URL" className={styles.copyBtn} />
        </div>
      </div>
    </section>
  );
}
