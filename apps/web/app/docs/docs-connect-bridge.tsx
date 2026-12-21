'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { trackClientEvent } from '../edition-analytics';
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
  copyLabel: (signInEnabled: boolean) => string;
  code: (origin: string, signInEnabled: boolean) => string;
  hint: (signInEnabled: boolean) => string;
}

export function buildCliLoginCommand(origin: string, signInEnabled = true): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const exportUrlLine = `export OPENGEN_API_URL='${cleanOrigin.replace(/'/g, "'\\''")}'\n`;
  if (!signInEnabled) {
    return `${exportUrlLine}export OPENGEN_API_KEY='og_sk_...'\nopengen doctor`;
  }
  return `${exportUrlLine}opengen login && opengen doctor`;
}

function clientSnippetCode(slug: string, origin: string, fallback: string): string {
  return findAgentClient(slug)?.snippet?.(origin)?.code ?? fallback;
}

const QUICK_CLIENTS: readonly QuickClientOption[] = [
  {
    slug: 'claude',
    label: 'Claude',
    copyLabel: () => 'Copy URL',
    code: (origin) => `${origin}/mcp`,
    hint: (signInEnabled) =>
      signInEnabled
        ? 'Customize → Connectors → Add custom connector with OAuth (DCR). Creates your workspace in one browser step.'
        : 'Browser sign-in is disabled on this gateway — add this /mcp URL and authorize consent with a scoped workspace API key (mint one via /app/keys or POST /v1/keys; bootstrap tokens cannot authorize consent).',
  },
  {
    slug: 'claude-code',
    label: 'Claude Code',
    copyLabel: () => 'Copy command',
    code: (origin) =>
      clientSnippetCode(
        'claude-code',
        origin,
        `claude mcp add --transport http opengen ${origin}/mcp`,
      ),
    hint: (signInEnabled) =>
      signInEnabled
        ? 'Then run claude mcp login opengen to complete browser OAuth sign-in and workspace consent.'
        : 'Browser sign-in is disabled on this gateway — register the server, then authorize consent with a scoped workspace API key (mint one via /app/keys or POST /v1/keys; bootstrap tokens cannot authorize consent).',
  },
  {
    slug: 'chatgpt',
    label: 'ChatGPT',
    copyLabel: () => 'Copy URL',
    code: (origin) => `${origin}/mcp`,
    hint: (signInEnabled) =>
      signInEnabled
        ? 'Plugins → Add custom MCP server → select OAuth (DCR) and approve workspace consent.'
        : 'Browser sign-in is disabled on this gateway — add this /mcp URL and authorize consent with a scoped workspace API key (mint one via /app/keys or POST /v1/keys; bootstrap tokens cannot authorize consent).',
  },
  {
    slug: 'codex',
    label: 'Codex',
    copyLabel: () => 'Copy commands',
    code: (origin) =>
      clientSnippetCode(
        'codex',
        origin,
        `codex mcp add opengen --url ${origin}/mcp\ncodex mcp login opengen --scopes read,generate --oauth-client-registration dcr`,
      ),
    hint: (signInEnabled) =>
      signInEnabled
        ? 'Registers the Streamable HTTP server and opens browser OAuth with read and generate scopes.'
        : 'Browser sign-in is disabled on this gateway — approve consent using a scoped workspace API key (mint one via /app/keys or POST /v1/keys; bootstrap tokens cannot authorize consent).',
  },
  {
    slug: 'cursor',
    label: 'Cursor',
    copyLabel: () => 'Copy JSON',
    code: (origin) =>
      clientSnippetCode(
        'cursor',
        origin,
        JSON.stringify({ mcpServers: { opengen: { url: `${origin}/mcp` } } }, null, 2),
      ),
    hint: (signInEnabled) =>
      signInEnabled
        ? 'Merge into your MCP config (URL-only) and let Cursor trigger OAuth in your browser.'
        : 'Browser sign-in is disabled on this gateway — merge into your MCP config and authorize consent with a scoped workspace API key (mint one via /app/keys or POST /v1/keys; bootstrap tokens cannot authorize consent).',
  },
  {
    slug: 'cli',
    label: 'CLI',
    copyLabel: () => 'Copy commands',
    code: (origin, signInEnabled) => buildCliLoginCommand(origin, signInEnabled),
    hint: (signInEnabled) =>
      signInEnabled
        ? 'Install @opengen-dev/cli on Node 22.12+, then sign in with browser PKCE OAuth.'
        : 'Browser sign-in is disabled on this gateway — mint a scoped og_sk_ workspace key via /app/keys or POST /v1/keys, export OPENGEN_API_KEY, and run opengen doctor.',
  },
];

const AGENT_PROMPT_SLUG = 'agent-prompt';

export function buildDocsBridgePresentation({
  variant,
  origin,
  signedIn,
  signInEnabled,
}: {
  variant: DocsConnectBridgeVariant;
  origin: string;
  signedIn: boolean;
  signInEnabled: boolean;
}): {
  eyebrow: string;
  title: string;
  leadCopy: string;
  promptTabHint: string;
} {
  const cleanOrigin = origin.replace(/\/$/, '');
  const mcpUrl = `${cleanOrigin}/mcp`;
  if (!signInEnabled) {
    return {
      eyebrow: 'CONNECT OPENGEN · FULL MCP (API KEY) · AGENT PROMPT',
      title: 'Connect Full MCP or open API keys',
      leadCopy:
        variant === 'mcp'
          ? `Connect ${mcpUrl} with a scoped workspace API key from /app/keys (21 tools; browser sign-in is disabled on this gateway — see Self-Hosting for OIDC or operator bootstrap).`
          : `Connect ${mcpUrl} with a scoped workspace API key from /app/keys (free BYOK at 0% markup or funded workspace credit), paste the prompt into your agent, or see Self-Hosting for OIDC and operator bootstrap.`,
      promptTabHint:
        'Paste into your AI agent to follow this page, or pick a client tab above to connect with an existing scoped workspace API key (browser sign-in is disabled on this gateway).',
    };
  }
  return {
    eyebrow: 'CONNECT OPENGEN · FULL MCP (OAUTH 2.1) · API KEY · AGENT PROMPT',
    title: signedIn ? 'Connect Full MCP or open API keys' : 'Connect Full MCP or get an API key',
    leadCopy:
      variant === 'mcp'
        ? `Add ${mcpUrl} with OAuth 2.1 to create your free workspace automatically (21 tools), or create a scoped og_sk_ API key for REST and BYOK (0% markup).`
        : signedIn
          ? `Connect ${mcpUrl} with OAuth 2.1, paste the prompt into your agent, or mint a scoped og_sk_ key in /app/keys (0% BYOK or pay-as-you-go).`
          : `Connect ${mcpUrl} with OAuth 2.1 (creates a free workspace automatically), paste the prompt into your agent, or create a scoped og_sk_ API key — free BYOK (0% markup) or pay-as-you-go.`,
    promptTabHint:
      'Paste into your AI agent to follow this page, or pick a client tab above for 1-click OAuth setup.',
  };
}

export function getQuickClientOption(
  clientSlug: string,
  origin: string,
  signInEnabled = true,
): { code: string; hint: string; copyLabel: string } | null {
  const cleanOrigin = origin.replace(/\/$/, '');
  const client = QUICK_CLIENTS.find((item) => item.slug === clientSlug);
  if (!client) return null;
  return {
    code: client.code(cleanOrigin, signInEnabled),
    hint: client.hint(signInEnabled),
    copyLabel: client.copyLabel(signInEnabled),
  };
}

export function resolveBridgeAgentPrompt(
  origin: string,
  pageAgentPrompt: string,
  signInEnabled = true,
): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const resolvedPagePrompt = resolveOriginPlaceholders(pageAgentPrompt, cleanOrigin).trim();
  if (signInEnabled) return resolvedPagePrompt;
  return `Note: Browser sign-in is disabled on ${cleanOrigin}. First mint a scoped workspace API key (read, generate) via ${cleanOrigin}/app/keys or POST ${cleanOrigin}/v1/keys (using the operator MR_API_TOKEN — the bootstrap token itself cannot authorize MCP OAuth consent; see ${cleanOrigin}/docs/guides/self-hosting), then connect with that scoped key.\n\n${resolvedPagePrompt}`;
}

export function composeClientAgentPrompt(
  clientSlug: string,
  origin: string,
  pageAgentPrompt: string,
  signInEnabled = true,
): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const resolvedPagePrompt = resolveOriginPlaceholders(pageAgentPrompt, cleanOrigin).trim();
  const client = findAgentClient(clientSlug);
  if (!client) return resolveBridgeAgentPrompt(cleanOrigin, pageAgentPrompt, signInEnabled);
  if (client.publicDiscoveryOnly) return agentSetupPrompt(client, cleanOrigin);
  if (!signInEnabled) {
    const guideUrl = `${cleanOrigin}/docs/clients/${client.slug}`;
    const selfHostingUrl = `${cleanOrigin}/docs/guides/self-hosting`;
    const setupLine =
      client.slug === 'cli'
        ? `Set up the OpenGen CLI following ${guideUrl} and ${selfHostingUrl}: browser sign-in is disabled on ${cleanOrigin}, so first mint a scoped workspace API key (read, generate) via ${cleanOrigin}/app/keys or POST ${cleanOrigin}/v1/keys, export OPENGEN_API_URL=${cleanOrigin} and OPENGEN_API_KEY, then run opengen doctor.`
        : `Set up OpenGen in ${client.name} following ${guideUrl} and ${selfHostingUrl}: browser sign-in is disabled on ${cleanOrigin}, so first mint a scoped workspace API key (read, generate) via ${cleanOrigin}/app/keys or POST ${cleanOrigin}/v1/keys (bootstrap tokens cannot authorize MCP OAuth consent), connect to ${cleanOrigin}/mcp and authorize consent with that scoped key, then verify workspace access.`;
    return `${setupLine}\n\nPage instructions:\n${resolvedPagePrompt}`;
  }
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
  const signInEnabled = !oidcDisabled;
  const keysLoginHref = buildLoginHref({ returnTo: '/app/keys' });
  const primaryHref = signedIn || oidcDisabled ? '/app/keys' : keysLoginHref;
  const primaryIsLogin = !signedIn && !oidcDisabled;
  const primaryLabel = signedIn
    ? 'Open workspace API keys'
    : oidcDisabled
      ? 'Open workspace keys'
      : 'Create free account & get API key';

  const resolvedPrompt = resolveBridgeAgentPrompt(cleanOrigin, agentPrompt.prompt, signInEnabled);
  const resolvedMarkdown =
    agentPrompt.pageMarkdown !== undefined
      ? resolveOriginPlaceholders(agentPrompt.pageMarkdown, cleanOrigin)
      : undefined;

  const readonlyUrl = `${cleanOrigin}/mcp/readonly`;

  const allTabSlugs = [AGENT_PROMPT_SLUG, ...QUICK_CLIENTS.map((item) => item.slug)];
  const activeClient =
    selectedSlug === AGENT_PROMPT_SLUG
      ? null
      : (QUICK_CLIENTS.find((item) => item.slug === selectedSlug) ?? null);

  const presentation = buildDocsBridgePresentation({
    variant,
    origin: cleanOrigin,
    signedIn,
    signInEnabled,
  });

  const activeCode = activeClient ? activeClient.code(cleanOrigin, signInEnabled) : resolvedPrompt;
  const activeCopyLabel = activeClient ? activeClient.copyLabel(signInEnabled) : 'Copy prompt';
  const activeClientPrompt = activeClient
    ? composeClientAgentPrompt(activeClient.slug, cleanOrigin, agentPrompt.prompt, signInEnabled)
    : null;
  const activeHint = activeClient ? activeClient.hint(signInEnabled) : presentation.promptTabHint;
  const [codeCopied, setCodeCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const activeCopyKey = `${selectedSlug}\0${activeCode}`;
  const latestCopyKeyRef = useRef(activeCopyKey);

  useEffect(() => {
    latestCopyKeyRef.current = activeCopyKey;
    setCodeCopied(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [activeCopyKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCodeBoxClick = useCallback(async () => {
    const copiedCode = activeCode;
    const copiedKey = activeCopyKey;
    if (!copiedCode) return;
    if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
    try {
      await navigator.clipboard.writeText(copiedCode);
      trackClientEvent('docs_bridge_copy_clicked', {
        variant,
        tab: selectedSlug,
        copy_kind: activeClient ? 'snippet' : 'agent_prompt',
        signed_in: signedIn,
      });
      if (!mountedRef.current || latestCopyKeyRef.current !== copiedKey) return;
      setCodeCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCodeCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      /* Clipboard API unavailable; users can still select text manually. */
    }
  }, [activeClient, activeCode, activeCopyKey, selectedSlug, signedIn, variant]);

  function selectTab(nextSlug: string) {
    setSelectedSlug(nextSlug);
    trackClientEvent('docs_bridge_tab_selected', {
      variant,
      tab: nextSlug,
      signed_in: signedIn,
    });
  }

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
    selectTab(nextSlug);
    document.getElementById(`${baseId}-tab-${nextSlug}`)?.focus();
  }

  return (
    <section
      id="connect-mcp"
      className={styles.bridge}
      data-testid="docs-connect-bridge"
      aria-label="Connect full MCP, paste agent prompt, or get an API key"
    >
      <div className={styles.topBar}>
        <div className={styles.topIntro}>
          <span className={styles.eyebrowRow}>
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.eyebrow}>{presentation.eyebrow}</span>
          </span>
          <h2 className={styles.title}>{presentation.title}</h2>
          <p className={styles.copy}>{presentation.leadCopy}</p>
        </div>

        <div className={styles.topActions}>
          <a
            className={styles.primaryCta}
            href={primaryHref}
            rel={primaryIsLogin ? 'nofollow' : undefined}
            data-testid="docs-bridge-api-key-cta"
            onClick={() =>
              trackClientEvent('docs_bridge_cta_clicked', {
                variant,
                cta: primaryIsLogin ? 'sign_in' : 'manage_keys',
                signed_in: signedIn,
              })
            }
          >
            <span>{primaryLabel}</span>
            <Icon name="arrow" size={14} />
          </a>
          <div className={styles.secondaryLinks}>
            <a
              className={styles.inlineLink}
              href="/playground"
              onClick={() =>
                trackClientEvent('docs_bridge_cta_clicked', {
                  variant,
                  cta: 'open_playground',
                  signed_in: signedIn,
                })
              }
            >
              Try in Playground <Icon name="arrow" size={13} />
            </a>
            {signedIn ? (
              <a
                className={styles.inlineLink}
                href="/app/providers"
                onClick={() =>
                  trackClientEvent('docs_bridge_cta_clicked', {
                    variant,
                    cta: 'provider_keys',
                    signed_in: signedIn,
                  })
                }
              >
                Provider keys (BYOK)
              </a>
            ) : (
              <>
                {primaryIsLogin ? (
                  <a
                    className={styles.inlineLink}
                    href="/app/keys"
                    onClick={() =>
                      trackClientEvent('docs_bridge_cta_clicked', {
                        variant,
                        cta: 'workspace_keys',
                        signed_in: signedIn,
                      })
                    }
                  >
                    Workspace keys
                  </a>
                ) : (
                  <a className={styles.inlineLink} href="/docs/guides/self-hosting">
                    Self-Hosting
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
              onClick={() => selectTab(AGENT_PROMPT_SLUG)}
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
                  onClick={() => selectTab(client.slug)}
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
          <pre
            className={`${activeClient ? styles.snippetPre : styles.promptPre} ${styles.copyablePre}`}
            data-copied={codeCopied ? 'true' : 'false'}
            title={codeCopied ? 'Copied' : `Click to ${activeCopyLabel.toLowerCase()}`}
            onClick={() => void handleCodeBoxClick()}
          >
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
            {oidcDisabled && (
              <>
                <span aria-hidden="true"> · </span>
                <a className={styles.inlineLink} href="/docs/guides/self-hosting">
                  Self-Hosting
                </a>
              </>
            )}
          </p>

          <div className={styles.actionBar}>
            <div className={styles.primaryActions}>
              <CopyButton
                key={activeCode}
                text={activeCode}
                label={activeCopyLabel}
                copiedExternal={codeCopied}
                className={styles.primaryCopyBtn}
                onCopied={() =>
                  trackClientEvent('docs_bridge_copy_clicked', {
                    variant,
                    tab: selectedSlug,
                    copy_kind: activeClient ? 'snippet' : 'agent_prompt',
                    signed_in: signedIn,
                  })
                }
              />
              {activeClient && activeClientPrompt && (
                <CopyButton
                  key={activeClientPrompt}
                  text={activeClientPrompt}
                  label={`Copy ${activeClient.label} prompt`}
                  className={styles.secondaryPromptBtn}
                  onCopied={() =>
                    trackClientEvent('docs_bridge_copy_clicked', {
                      variant,
                      tab: activeClient.slug,
                      copy_kind: 'client_prompt',
                      signed_in: signedIn,
                    })
                  }
                />
              )}
            </div>
            <div className={styles.utilities}>
              {resolvedMarkdown !== undefined ? (
                <CopyButton
                  text={resolvedMarkdown}
                  label="Copy page as Markdown"
                  className={styles.utilityCopyBtn}
                  onCopied={() =>
                    trackClientEvent('docs_bridge_copy_clicked', {
                      variant,
                      tab: selectedSlug,
                      copy_kind: 'markdown',
                      signed_in: signedIn,
                    })
                  }
                />
              ) : (
                <CopyRemoteMarkdownButton
                  markdownUrl={agentPrompt.markdownUrl}
                  className={styles.utilityCopyBtn}
                  onCopied={() =>
                    trackClientEvent('docs_bridge_copy_clicked', {
                      variant,
                      tab: selectedSlug,
                      copy_kind: 'markdown',
                      signed_in: signedIn,
                    })
                  }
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
            onCopied={() =>
              trackClientEvent('docs_bridge_copy_clicked', {
                variant,
                tab: 'readonly',
                copy_kind: 'readonly_url',
                signed_in: signedIn,
              })
            }
          />
        </div>
      </div>
    </section>
  );
}
