'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agentClients,
  agentSetupPrompt,
  universalAgentSetupPrompt,
  type AgentClient,
} from '../docs/clients/clients';
import { actionsForGuide } from '../docs/clients/connect-actions';
import { AgentIcon } from '../brand-icons';
import { usePublicOrigin } from '../public-origin';
import { AppLink, CopyButton, Icon } from '../ui';
import { notifyBrowserSessionChanged } from '../gateway-access';
import { hasWorkspaceAuthority, privateWorkspaceHeaders } from './activity-view';
import { readApiJson, requiresBrowserSessionRevalidation } from './api-response';
import { isTimestampExpired, useDialogFocus } from './dialog-focus';
import styles from './settings-console.module.css';

type OAuthGrant = {
  id: string;
  client_name: string;
  scopes: string[];
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
};

type ToolCategory = 'all' | AgentClient['kind'];

const CATEGORY_TABS: { id: ToolCategory; label: string }[] = [
  { id: 'all', label: 'All tools' },
  { id: 'Local agent', label: 'Coding agents' },
  { id: 'Hosted assistant', label: 'Chat assistants' },
  { id: 'CLI / API', label: 'CLI & API' },
];

function grantMatchesClient(grantName: string, client: AgentClient): boolean {
  const normalized = grantName.trim().toLowerCase();
  if (!normalized) return false;
  switch (client.slug) {
    case 'claude-code':
      return normalized.includes('claude code') || normalized.includes('claude-code');
    case 'claude':
      return (
        normalized.includes('claude') &&
        !normalized.includes('claude code') &&
        !normalized.includes('claude-code')
      );
    case 'chatgpt':
      return normalized.includes('chatgpt') || normalized.includes('openai');
    case 'codex':
      return normalized.includes('codex');
    case 'cursor':
      return normalized.includes('cursor');
    case 'muse':
      return normalized.includes('muse');
    case 'openclaw':
      return normalized.includes('openclaw');
    case 'hermes':
      return normalized.includes('hermes');
    case 'opencode':
      return normalized.includes('opencode');
    case 'grok-bot':
      return normalized.includes('grok');
    case 'cli':
      return normalized.includes('opengen cli') || normalized.includes('@opengen-dev/cli');
    case 'pi':
      return normalized === 'pi' || normalized.startsWith('pi ');
    default:
      return normalized.includes(client.name.toLowerCase());
  }
}

interface AiToolsConsoleProps {
  workspaceId?: string | null;
  recoveryScope?: string | null;
  permissions?: readonly string[];
}

export function AiToolsConsole({
  workspaceId,
  recoveryScope,
  permissions,
}: AiToolsConsoleProps = {}) {
  const authority = { workspaceId: workspaceId ?? null, recoveryScope };
  const canReadGrants = Boolean(hasWorkspaceAuthority(authority) && permissions?.includes('read'));
  return (
    <AiToolsContent
      key={JSON.stringify([authority.workspaceId, authority.recoveryScope, canReadGrants])}
      workspaceId={authority.workspaceId}
      recoveryScope={authority.recoveryScope ?? null}
      canReadGrants={canReadGrants}
    />
  );
}

function AiToolsContent({
  workspaceId,
  recoveryScope,
  canReadGrants,
}: {
  workspaceId: string | null;
  recoveryScope: string | null;
  canReadGrants: boolean;
}) {
  const origin = usePublicOrigin();
  const mcpUrl = `${origin}/mcp`;
  const cliCommand =
    origin === 'https://opengen.dev'
      ? 'npx @opengen-dev/cli login'
      : `OPENGEN_API_URL='${origin.replace(/'/g, "'\\''")}' npx @opengen-dev/cli login`;

  const [grants, setGrants] = useState<OAuthGrant[]>([]);
  const [grantsState, setGrantsState] = useState<'idle' | 'loading' | 'loaded' | 'error'>(
    canReadGrants && workspaceId && recoveryScope ? 'loading' : 'idle',
  );
  const [category, setCategory] = useState<ToolCategory>('all');
  const [query, setQuery] = useState('');
  const [activeClient, setActiveClient] = useState<AgentClient | null>(null);
  const setupDialogRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!canReadGrants || !workspaceId || !recoveryScope) {
      setGrants([]);
      setGrantsState('idle');
      return;
    }
    const controller = new AbortController();
    setGrantsState('loading');
    fetch('/api/oauth/grants', {
      cache: 'no-store',
      signal: controller.signal,
      headers: privateWorkspaceHeaders({ workspaceId, recoveryScope }),
    })
      .then((response) =>
        readApiJson<OAuthGrant[]>(response, 'Authorized apps could not be loaded.', {
          signal: controller.signal,
          onError: ({ status, code }) => {
            if (requiresBrowserSessionRevalidation({ status, code })) {
              notifyBrowserSessionChanged();
            }
          },
        }),
      )
      .then((next) => {
        if (!controller.signal.aborted) {
          if (Array.isArray(next)) {
            setGrants(next);
            setGrantsState('loaded');
          } else {
            setGrants([]);
            setGrantsState('error');
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setGrants([]);
          setGrantsState('error');
        }
      });
    return () => controller.abort();
  }, [canReadGrants, workspaceId, recoveryScope]);

  const closeModal = useCallback(() => {
    setActiveClient(null);
  }, []);

  useDialogFocus({
    open: Boolean(activeClient),
    dialogRef: setupDialogRef,
    onClose: closeModal,
  });

  const activeGrants = useMemo(() => {
    const nowMs = Date.now();
    return grants.filter(
      (item) => !item.revoked_at && !isTimestampExpired(item.expires_at, nowMs, true),
    );
  }, [grants]);

  const categoryCounts = useMemo(() => {
    const counts: Record<ToolCategory, number> = {
      all: agentClients.length,
      'Local agent': 0,
      'Hosted assistant': 0,
      'CLI / API': 0,
    };
    for (const client of agentClients) {
      counts[client.kind] += 1;
    }
    return counts;
  }, []);

  const visibleClients = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return agentClients.filter((client) => {
      if (category !== 'all' && client.kind !== category) return false;
      if (!trimmed) return true;
      return `${client.name} ${client.slug} ${client.kind} ${client.summary} ${client.approach}`
        .toLowerCase()
        .includes(trimmed);
    });
  }, [category, query]);

  const universalPrompt = universalAgentSetupPrompt(origin);
  const activePrompt = activeClient ? agentSetupPrompt(activeClient, origin) : null;
  const activeSnippet = activeClient?.snippet ? activeClient.snippet(origin) : null;
  const activeSecondarySnippet = activeClient?.secondarySnippet
    ? activeClient.secondarySnippet(origin)
    : null;

  return (
    <section className={styles.stack} aria-label="Agents and AI Tools setup">
      <div className={styles.promptHeroCard} data-testid="agents-quickstart-prompt">
        <div className={styles.promptHeroHead}>
          <div>
            <span className={styles.endpointLabel}>Quick start · Paste into your agent</span>
            <p className={styles.promptHeroSub}>
              Copy this prompt into Claude Code, Codex, Cursor, ChatGPT, or any coding agent to set
              up OpenGen automatically.
            </p>
          </div>
          <CopyButton text={universalPrompt} label="Copy prompt" />
        </div>
        <pre className={styles.snippetPre}>
          <code>{universalPrompt}</code>
        </pre>
      </div>

      <div className={styles.quickConnectGrid}>
        <div className={styles.endpointCard}>
          <span className={styles.endpointLabel}>Hosted MCP server · OAuth 2.1</span>
          <div className={styles.endpointBox}>
            <code>{mcpUrl}</code>
            <CopyButton text={mcpUrl} label="Copy MCP URL" />
          </div>
          <p>
            Supports OAuth dynamic client registration (DCR) and PKCE. Connect directly from
            ChatGPT, Claude, Grok Bot, Claude Code, Codex, Cursor, Hermes, or Muse.
          </p>
        </div>

        <div className={styles.endpointCard}>
          <span className={styles.endpointLabel}>Portable CLI · Browser login</span>
          <div className={styles.endpointBox}>
            <code>{cliCommand}</code>
            <CopyButton text={cliCommand} label="Copy CLI command" />
          </div>
          <p>
            Sign in from any terminal with workspace consent — or create a scoped API key for
            headless scripts and CI workflows.
          </p>
        </div>
      </div>

      <div className={styles.filterBar}>
        <div className={styles.segmented} role="group" aria-label="Filter agents and AI tools">
          {CATEGORY_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={category === item.id}
              className={`${styles.segBtn} ${category === item.id ? styles.segBtnActive : ''}`}
              onClick={() => setCategory(item.id)}
            >
              {item.label} <span className={styles.segCount}>{categoryCounts[item.id]}</span>
            </button>
          ))}
        </div>

        <label className={styles.searchBox}>
          <Icon name="search" size={15} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search agents & tools (Claude Code, Codex, ChatGPT…)"
            aria-label="Search agents and AI tools"
          />
        </label>
      </div>

      {visibleClients.length > 0 ? (
        <div className={styles.toolGrid}>
          {visibleClients.map((client) => {
            const isConnected = activeGrants.some((grant) =>
              grantMatchesClient(grant.client_name, client),
            );
            return (
              <article key={client.slug} className={styles.toolCard}>
                <div className={styles.toolCardTop}>
                  <div className={styles.toolHeader}>
                    <div className={styles.toolBrand}>
                      <span className={styles.toolIconTile} aria-hidden="true">
                        <AgentIcon slug={client.slug} fallback={client.monogram} size={20} />
                      </span>
                      <div>
                        <h3>{client.name}</h3>
                        <small>{client.approach}</small>
                      </div>
                    </div>
                    {isConnected && (
                      <span className={`${styles.statusBadge} ${styles.statusActive}`}>
                        <span className={styles.statusDot} aria-hidden="true" />
                        Connected
                      </span>
                    )}
                  </div>
                  <p className={styles.toolSummary}>{client.summary}</p>
                </div>

                <div className={styles.toolFooter}>
                  {client.verification ? (
                    <span className={styles.verifiedTag} title={client.verification.cardLabel}>
                      <Icon name="check" size={13} />
                      Live verified
                    </span>
                  ) : (
                    <span className={styles.cellSub}>Docs-based</span>
                  )}
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    onClick={() => setActiveClient(client)}
                  >
                    Setup
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className={styles.card}>
          <div className={styles.emptyState}>
            <h3>No matching agents or tools.</h3>
            <p>Try another name or clear your filter to browse all supported MCP and CLI tools.</p>
            <button
              type="button"
              className="button button-outline button-sm"
              onClick={() => {
                setCategory('all');
                setQuery('');
              }}
            >
              Show all tools
            </button>
          </div>
        </div>
      )}

      <div className={styles.footerLinkBar}>
        <span>
          {canReadGrants
            ? grantsState === 'error'
              ? 'Active OAuth status is temporarily unavailable. Review or revoke connected clients anytime from API keys.'
              : grantsState === 'loading'
                ? 'Checking active OAuth authorizations for this workspace…'
                : grantsState === 'loaded'
                  ? activeGrants.length > 0
                    ? `${activeGrants.length} active OAuth ${activeGrants.length === 1 ? 'authorization' : 'authorizations'} on this workspace. Revoke tokens anytime from API keys.`
                    : 'No active OAuth authorizations yet. Review or revoke connected clients anytime from API keys.'
                  : 'Review or revoke authorized OAuth apps anytime from API keys.'
            : 'Review or revoke authorized OAuth apps anytime from API keys.'}
        </span>
        <AppLink className="text-link" href="/app/keys#authorized-apps">
          Manage authorized apps <Icon name="arrow" size={13} />
        </AppLink>
      </div>

      {activeClient && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <section
            ref={setupDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tool-setup-modal-title"
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleWithIcon}>
                <span className={styles.toolIconTile} aria-hidden="true">
                  <AgentIcon slug={activeClient.slug} fallback={activeClient.monogram} size={20} />
                </span>
                <div>
                  <h2 id="tool-setup-modal-title">Connect {activeClient.name}</h2>
                  <p>
                    {activeClient.approach}
                    {activeClient.verification
                      ? ` · ${activeClient.verification.cardLabel}`
                      : ' · Documentation-based setup'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                aria-label="Close modal"
                onClick={closeModal}
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className={styles.modalBody}>
              {actionsForGuide(activeClient.slug, origin).map(
                ({ name, link }) =>
                  link && (
                    <a
                      key={name}
                      className={`button button-sm ${link.adds ? 'button-dark' : 'button-outline'}`}
                      href={link.href}
                    >
                      {link.label} ↗
                    </a>
                  ),
              )}
              {activePrompt && (
                <div className={styles.promptModalCard} data-testid="agent-modal-prompt">
                  <div className={styles.snippetHead}>
                    <strong>Quick prompt · Paste into {activeClient.name}</strong>
                    <CopyButton text={activePrompt} label="Copy prompt" />
                  </div>
                  <pre className={styles.snippetPre}>
                    <code>{activePrompt}</code>
                  </pre>
                </div>
              )}

              {activeSnippet ? (
                <div className={styles.snippetCard}>
                  <div className={styles.snippetHead}>
                    <strong>{activeSnippet.label}</strong>
                    <CopyButton text={activeSnippet.code} label="Copy" />
                  </div>
                  <pre className={styles.snippetPre}>
                    <code>{activeSnippet.code}</code>
                  </pre>
                </div>
              ) : (
                <div className={styles.snippetCard}>
                  <div className={styles.snippetHead}>
                    <strong>Hosted MCP URL</strong>
                    <CopyButton text={mcpUrl} label="Copy URL" />
                  </div>
                  <pre className={styles.snippetPre}>
                    <code>{mcpUrl}</code>
                  </pre>
                </div>
              )}

              {activeSecondarySnippet && (
                <div className={styles.snippetCard}>
                  <div className={styles.snippetHead}>
                    <strong>{activeSecondarySnippet.label}</strong>
                    <CopyButton text={activeSecondarySnippet.code} label="Copy" />
                  </div>
                  <pre className={styles.snippetPre}>
                    <code>{activeSecondarySnippet.code}</code>
                  </pre>
                </div>
              )}

              <ol className={styles.stepList}>
                {activeClient.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>

              <p className="detail-note">{activeClient.caution}</p>

              <div className={styles.modalFooter}>
                <AppLink
                  className="button button-outline button-sm"
                  href={`/docs/clients/${activeClient.slug}`}
                >
                  Full guide <Icon name="arrow" size={13} />
                </AppLink>
                <button type="button" className="button button-dark button-sm" onClick={closeModal}>
                  Done
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
