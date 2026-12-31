'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Job } from '@media-router/contracts';
import { webEditionClient } from '@opengen/web-edition/client';
import { CopyForAgentButton } from '../agent-copy-button';
import {
  GatewayAccess,
  notifyBrowserSessionChanged,
  readCachedBrowserSession,
  type BrowserSession,
} from '../gateway-access';
import { PrivateActivity } from './activity';
import { ApiResponseError, readApiJson, requiresBrowserSessionRevalidation } from './api-response';
import { hasWorkspaceAuthority, privateWorkspaceHeaders, type ActivityItem } from './activity-view';
import { ApiKeysConsole } from './api-keys-panel';
import { loadFreeImage, type FreeImage } from './first-request';
import { ProviderKeysConsole } from './provider-keys-panel';
import { AiToolsConsole } from './ai-tools-panel';
import { JobDetailDrawer } from './job-detail-drawer';
import { WorkspaceOverview } from './overview';
import { WorkspaceSidebar, type SidebarSection } from './sidebar';
import onboarding from '../onboarding/onboarding.module.css';
import consoleStyles from './console.module.css';
import { AppLink, CopyButton, Footer, Icon, SiteHeader } from '../ui';

type Balance = { availableMicros: number; reservedMicros: number; freeImage: FreeImage | null };

export type WorkspaceView =
  'start' | 'generations' | 'ledger' | 'team' | 'members' | 'keys' | 'providers' | 'apps';

const appTitles: Record<WorkspaceView, string> = {
  start: 'Dashboard',
  generations: 'Activity',
  ledger: 'Activity',
  team: 'Workspaces',
  members: 'Team members',
  keys: 'API keys',
  providers: 'Provider keys (BYOK)',
  apps: 'Agents & AI Tools',
};

function sidebarSectionFor(tab: WorkspaceView): SidebarSection {
  if (tab === 'generations' || tab === 'ledger') return 'activity';
  if (tab === 'team') return 'workspaces';
  return tab;
}

function resolveHashTab(rawHash: string, fallback: WorkspaceView): WorkspaceView {
  const value = rawHash.replace(/^#/, '');
  if (!value) return fallback;
  if (value === 'start') return 'start';
  if (value === 'activity' || value === 'generations' || value === 'ledger') return 'generations';
  if (value === 'workspaces' || value === 'team') return 'team';
  if (value === 'members') return webEditionClient.features.teams ? 'members' : 'team';
  if (value === 'keys' || value === 'policies' || value === 'authorized-apps') return 'keys';
  if (value === 'providers' || value === 'connections' || value === 'settings') return 'providers';
  if (value === 'apps' || value === 'ai-tools') return 'apps';
  return fallback;
}

type CachedWorkspaceSnapshot = {
  authority: string;
  balance: Balance | null;
  recentActivity: ActivityItem[];
  hasMoreActivity: boolean;
};

let cachedWorkspaceSnapshot: CachedWorkspaceSnapshot | null = null;
let cachedWorkspaceName: { workspaceId: string; name: string } | null = null;

function authorityKeyFor(session: BrowserSession | null): string {
  if (!session?.authenticated || !session.workspaceId) return '';
  return (
    session.recoveryScope ??
    JSON.stringify([session.workspaceId, session.membershipId, session.scopes])
  );
}

type WorkspaceSkeletonVariant =
  'start' | 'activity' | 'team' | 'members' | 'keys' | 'providers' | 'apps';

function skeletonVariantFor(tab: WorkspaceView): WorkspaceSkeletonVariant {
  if (tab === 'generations' || tab === 'ledger') return 'activity';
  return tab;
}

const skeletonMeta: Record<WorkspaceSkeletonVariant, { testId: string; status: string }> = {
  start: { testId: 'dashboard-loading-skeleton', status: 'Loading dashboard…' },
  activity: { testId: 'activity-loading-skeleton', status: 'Loading activity…' },
  team: { testId: 'workspace-loading-skeleton', status: 'Loading workspace…' },
  members: { testId: 'members-loading-skeleton', status: 'Loading team members…' },
  keys: { testId: 'keys-loading-skeleton', status: 'Loading API keys…' },
  providers: { testId: 'providers-loading-skeleton', status: 'Loading provider keys…' },
  apps: { testId: 'apps-loading-skeleton', status: 'Loading agents and tools…' },
};

function WorkspaceLoadingSkeleton({ variant }: { variant: WorkspaceSkeletonVariant }) {
  const { testId, status } = skeletonMeta[variant];
  const isMembers = variant === 'members';
  return (
    <div
      className={consoleStyles.workspaceSkeletonStack}
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid={testId}
    >
      <span className="sr-only">{status}</span>
      {variant === 'activity' ? (
        <>
          <div className={consoleStyles.workspaceSkeletonToolbar} aria-hidden="true">
            <span className={consoleStyles.workspaceSkeletonToolbarNote} />
            <div className={consoleStyles.workspaceSkeletonToolbarActions}>
              <span className={consoleStyles.workspaceSkeletonButton} />
              <span className={consoleStyles.workspaceSkeletonButton} />
            </div>
          </div>
          <div className={consoleStyles.workspaceSkeletonBar} aria-hidden="true" />
          <div className={consoleStyles.workspaceSkeletonCompactBar} aria-hidden="true" />
          <section className={consoleStyles.workspaceSkeletonTable} aria-hidden="true">
            <span className={consoleStyles.workspaceSkeletonTableHead} />
            <span className={consoleStyles.workspaceSkeletonTableRow} />
            <span className={consoleStyles.workspaceSkeletonTableRow} />
            <span className={consoleStyles.workspaceSkeletonTableRow} />
          </section>
        </>
      ) : variant === 'start' ? (
        <>
          <div className={consoleStyles.workspaceSkeletonBar} aria-hidden="true" />
          <div className={consoleStyles.workspaceSkeletonBento} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonBentoCard} />
            <div className={consoleStyles.workspaceSkeletonBentoCard} />
          </div>
          <section className={consoleStyles.workspaceSkeletonCard} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonTitleRow}>
              <span className={consoleStyles.workspaceSkeletonHeading} />
              <span className={consoleStyles.workspaceSkeletonPill} />
            </div>
            <div className={consoleStyles.workspaceSkeletonRows}>
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
            </div>
          </section>
        </>
      ) : variant === 'keys' ? (
        <>
          <div className={consoleStyles.workspaceSkeletonToolbar} aria-hidden="true">
            <span className={consoleStyles.workspaceSkeletonToolbarNote} />
            <div className={consoleStyles.workspaceSkeletonToolbarActions}>
              <span className={consoleStyles.workspaceSkeletonButton} />
              <span className={consoleStyles.workspaceSkeletonButton} />
            </div>
          </div>
          <section className={consoleStyles.workspaceSkeletonCard} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonTitleRow}>
              <span className={consoleStyles.workspaceSkeletonHeading} />
              <span className={consoleStyles.workspaceSkeletonPill} />
            </div>
            <div className={consoleStyles.workspaceSkeletonRows}>
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
            </div>
          </section>
        </>
      ) : variant === 'providers' ? (
        <>
          <div className={consoleStyles.workspaceSkeletonBanner} aria-hidden="true" />
          <div className={consoleStyles.workspaceSkeletonToolbar} aria-hidden="true">
            <span className={consoleStyles.workspaceSkeletonToolbarNote} />
            <span className={consoleStyles.workspaceSkeletonButton} />
          </div>
          <section className={consoleStyles.workspaceSkeletonCard} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonTitleRow}>
              <span className={consoleStyles.workspaceSkeletonHeading} />
              <span className={consoleStyles.workspaceSkeletonPill} />
            </div>
            <div className={consoleStyles.workspaceSkeletonRows}>
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
            </div>
          </section>
        </>
      ) : variant === 'apps' ? (
        <>
          <div className={consoleStyles.workspaceSkeletonBanner} aria-hidden="true" />
          <div className={consoleStyles.workspaceSkeletonBento} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonBentoCard} />
            <div className={consoleStyles.workspaceSkeletonBentoCard} />
          </div>
          <div className={consoleStyles.workspaceSkeletonToolGrid} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonToolCard} />
            <div className={consoleStyles.workspaceSkeletonToolCard} />
            <div className={consoleStyles.workspaceSkeletonToolCard} />
          </div>
        </>
      ) : (
        <>
          {isMembers && (
            <section className={consoleStyles.workspaceSkeletonContext} aria-hidden="true">
              <div className={consoleStyles.workspaceSkeletonContextLead}>
                <span className={consoleStyles.workspaceSkeletonContextAvatar} />
                <div className={consoleStyles.workspaceSkeletonLines}>
                  <span className={consoleStyles.workspaceSkeletonLineLg} />
                  <span className={consoleStyles.workspaceSkeletonLineSm} />
                </div>
              </div>
              <span className={consoleStyles.workspaceSkeletonAction} />
            </section>
          )}
          {!isMembers && (
            <section className={consoleStyles.workspaceSkeletonCard} aria-hidden="true">
              <div className={consoleStyles.workspaceSkeletonTitleRow}>
                <span className={consoleStyles.workspaceSkeletonHeading} />
                <span className={consoleStyles.workspaceSkeletonPill} />
              </div>
              <div className={consoleStyles.workspaceSkeletonHero}>
                <span className={consoleStyles.workspaceSkeletonAvatar} />
                <div className={consoleStyles.workspaceSkeletonLines}>
                  <span className={consoleStyles.workspaceSkeletonLineLg} />
                  <span className={consoleStyles.workspaceSkeletonLineSm} />
                </div>
              </div>
              <div className={consoleStyles.workspaceSkeletonFields}>
                <span className={consoleStyles.workspaceSkeletonField} />
                <span className={consoleStyles.workspaceSkeletonField} />
                <span className={consoleStyles.workspaceSkeletonField} />
              </div>
            </section>
          )}
          <section className={consoleStyles.workspaceSkeletonCard} aria-hidden="true">
            <div className={consoleStyles.workspaceSkeletonTitleRow}>
              <span className={consoleStyles.workspaceSkeletonHeading} />
              <span className={consoleStyles.workspaceSkeletonPill} />
            </div>
            <div className={consoleStyles.workspaceSkeletonRows}>
              <span className={consoleStyles.workspaceSkeletonRow} />
              <span className={consoleStyles.workspaceSkeletonRow} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export function Dashboard({
  appMode = true,
  initialView,
}: {
  appMode?: boolean;
  initialView?: WorkspaceView;
} = {}) {
  const defaultView: WorkspaceView = initialView ?? (appMode ? 'start' : 'generations');
  const initialSession = readCachedBrowserSession();
  const initialAuthority = authorityKeyFor(initialSession);
  const initialSnapshot =
    initialAuthority && cachedWorkspaceSnapshot?.authority === initialAuthority
      ? cachedWorkspaceSnapshot
      : null;
  const [session, setSession] = useState<BrowserSession | null>(() => initialSession);
  const [authenticated, setAuthenticated] = useState(() => Boolean(initialSession?.authenticated));
  const [recentActivity, setRecentActivity] = useState<ActivityItem[]>(
    () => initialSnapshot?.recentActivity ?? [],
  );
  const [hasMoreActivity, setHasMoreActivity] = useState(
    () => initialSnapshot?.hasMoreActivity ?? false,
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [selectedError, setSelectedError] = useState('');
  const [balance, setBalance] = useState<Balance | null>(() => initialSnapshot?.balance ?? null);
  const [tab, setTab] = useState<WorkspaceView>(() =>
    initialSession && typeof window !== 'undefined'
      ? resolveHashTab(window.location.hash, defaultView)
      : defaultView,
  );
  const [resolvedWorkspaceName, setResolvedWorkspaceName] = useState<string | null>(() =>
    initialSession?.authenticated &&
    initialSession.workspaceId &&
    cachedWorkspaceName?.workspaceId === initialSession.workspaceId
      ? cachedWorkspaceName.name
      : null,
  );
  const [hashReady, setHashReady] = useState(() => Boolean(initialView || initialSession));
  const [selected, setSelected] = useState<{ authority: string; job: Job } | null>(null);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(() =>
    initialSnapshot ? initialAuthority : null,
  );
  const loadedAuthorityRef = useRef<string | null>(initialSnapshot ? initialAuthority : null);
  const authRevalidatedRef = useRef<string | null>(null);
  const exportControllerRef = useRef<AbortController | null>(null);
  const [error, setError] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const workspaceId = session?.workspaceId;
  const authority = authenticated
    ? (session?.recoveryScope ??
      JSON.stringify([workspaceId, session?.membershipId, session?.scopes]))
    : '';
  const privateIdentity = {
    recoveryScope: session?.recoveryScope ?? null,
    workspaceId: authenticated ? (workspaceId ?? null) : null,
    membershipId: session?.membershipId ?? null,
    permissions: session?.scopes ?? [],
  };
  const isActivityTab = tab === 'generations' || tab === 'ledger';
  const hasReadPermission = Boolean(session?.scopes?.includes('read'));
  const hasPrivateDataAuthority =
    authenticated &&
    Boolean(workspaceId) &&
    hasReadPermission &&
    hasWorkspaceAuthority(privateIdentity);
  const canLoadSummary = hasPrivateDataAuthority && (!appMode || (hashReady && tab === 'start'));
  const canLoadSelectedJob = hasPrivateDataAuthority && (!appMode || (hashReady && isActivityTab));
  const currentData = hasPrivateDataAuthority && loadedWorkspaceId === authority;
  const summaryLoading = loading || (canLoadSummary && !currentData && !error);
  const currentBalance = currentData ? balance : null;
  const currentRecent = currentData ? recentActivity : [];
  const selectedJob =
    hasPrivateDataAuthority && isActivityTab && selected && selected.authority === authority
      ? selected.job
      : null;

  useEffect(() => {
    if (!authenticated || !workspaceId) {
      cachedWorkspaceName = null;
      setResolvedWorkspaceName(null);
      return;
    }
    setResolvedWorkspaceName(
      cachedWorkspaceName?.workspaceId === workspaceId ? cachedWorkspaceName.name : null,
    );
  }, [authenticated, workspaceId]);

  const handleResolvedWorkspaceName = (name: string | null) => {
    if (workspaceId && name) cachedWorkspaceName = { workspaceId, name };
    setResolvedWorkspaceName(name);
  };

  const showBilling = webEditionClient.features.billing;
  const showTeams = webEditionClient.features.teams;
  const showPricing = webEditionClient.features.pricingPage;
  const TeamAdministration = webEditionClient.WorkspaceAdministration;

  useEffect(() => {
    const update = () => {
      const value = window.location.hash.slice(1);
      if (value === 'billing' && showBilling) {
        window.location.replace('/billing');
        return;
      }
      setTab(resolveHashTab(value, defaultView));
      setHashReady(true);
    };
    update();
    window.addEventListener('hashchange', update);
    window.addEventListener('popstate', update);
    return () => {
      window.removeEventListener('hashchange', update);
      window.removeEventListener('popstate', update);
    };
  }, [defaultView, showBilling]);

  useEffect(() => {
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    setExportingCsv(false);
    setExportNotice('');
    setSelected(null);
    setSelectedId(null);
    setSelectedError('');
    setSelectedLoading(false);
    return () => {
      exportControllerRef.current?.abort();
      exportControllerRef.current = null;
    };
  }, [authenticated, authority, tab, hasReadPermission]);

  useEffect(() => {
    setError('');
    if (!hasPrivateDataAuthority || !workspaceId) {
      cachedWorkspaceSnapshot = null;
      loadedAuthorityRef.current = null;
      setLoadedWorkspaceId(null);
      setRecentActivity([]);
      setHasMoreActivity(false);
      setBalance(null);
      setLoading(false);
      return;
    }
    if (loadedAuthorityRef.current !== authority) {
      if (cachedWorkspaceSnapshot?.authority !== authority) cachedWorkspaceSnapshot = null;
      loadedAuthorityRef.current = null;
      setLoadedWorkspaceId(null);
      setRecentActivity([]);
      setHasMoreActivity(false);
      setBalance(null);
    }
    if (!canLoadSummary) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    async function load<T>(path: string): Promise<T> {
      const response = await fetch(path, {
        signal: controller.signal,
        cache: 'no-store',
        headers: privateWorkspaceHeaders(privateIdentity),
      });
      return readApiJson<T>(response, 'Workspace could not be loaded.', {
        signal: controller.signal,
      });
    }
    Promise.all([
      load<{ items: ActivityItem[]; nextCursor?: string | null }>('/api/activity?limit=5'),
      load<Omit<Balance, 'freeImage'>>('/api/balance'),
      showBilling ? loadFreeImage(privateIdentity, controller.signal) : null,
    ])
      .then(([nextJobs, loadedBalance, freeImage]) => {
        if (controller.signal.aborted) return;
        const nextBalance = { ...loadedBalance, freeImage };
        const nextRecent = Array.isArray(nextJobs.items) ? nextJobs.items : [];
        const nextHasMore = Boolean(nextJobs.nextCursor);
        cachedWorkspaceSnapshot = {
          authority,
          balance: nextBalance,
          recentActivity: nextRecent,
          hasMoreActivity: nextHasMore,
        };
        setRecentActivity(nextRecent);
        setHasMoreActivity(nextHasMore);
        setBalance(nextBalance);
        loadedAuthorityRef.current = authority;
        authRevalidatedRef.current = null;
        setLoadedWorkspaceId(authority);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (
          cause instanceof ApiResponseError &&
          (cause.status === 401 || cause.status === 403 || cause.status === 409)
        ) {
          cachedWorkspaceSnapshot = null;
          loadedAuthorityRef.current = null;
          setLoadedWorkspaceId(null);
          setRecentActivity([]);
          setHasMoreActivity(false);
          setBalance(null);
          setSelected(null);
          setSelectedId(null);
          if (authRevalidatedRef.current !== authority) {
            authRevalidatedRef.current = authority;
            notifyBrowserSessionChanged();
          }
        }
        setError(cause instanceof Error ? cause.message : 'Workspace could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hasPrivateDataAuthority, canLoadSummary, workspaceId, authority, refresh]);

  useEffect(() => {
    if (!selectedId || !canLoadSelectedJob || !workspaceId) {
      setSelectedLoading(false);
      setSelectedError('');
      return;
    }
    const controller = new AbortController();
    setSelected(null);
    setSelectedError('');
    setSelectedLoading(true);
    fetch(`/api/generations/${encodeURIComponent(selectedId)}`, {
      headers: privateWorkspaceHeaders(privateIdentity),
      signal: controller.signal,
      cache: 'no-store',
    })
      .then((response) =>
        readApiJson<Job>(response, 'Generation could not be loaded.', {
          signal: controller.signal,
        }),
      )
      .then((job) => {
        if (!controller.signal.aborted) setSelected({ authority, job });
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (
          cause instanceof ApiResponseError &&
          (cause.status === 401 || cause.status === 403 || cause.status === 409)
        ) {
          cachedWorkspaceSnapshot = null;
          loadedAuthorityRef.current = null;
          setLoadedWorkspaceId(null);
          setRecentActivity([]);
          setHasMoreActivity(false);
          setBalance(null);
          setSelected(null);
          setSelectedId(null);
          if (authRevalidatedRef.current !== authority) {
            authRevalidatedRef.current = authority;
            notifyBrowserSessionChanged();
          }
        }
        setSelectedError(
          cause instanceof Error ? cause.message : 'Generation could not be loaded.',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setSelectedLoading(false);
      });
    return () => controller.abort();
  }, [selectedId, canLoadSelectedJob, workspaceId, authority]);

  const handleCloseJobDetail = useCallback(() => {
    setSelected(null);
    setSelectedId(null);
    setSelectedError('');
    setSelectedLoading(false);
  }, []);

  async function handleExportLedgerCsv() {
    if (!hasPrivateDataAuthority || !workspaceId || exportingCsv) return;
    const MAX_EXPORT_PAGES = 100;
    const PAGE_LIMIT = 1000;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    setExportingCsv(true);
    setError('');
    setExportNotice('');
    try {
      const seenCursors = new Set<string>();
      const pages: string[] = [];
      let after: string | null = null;
      let truncated = false;

      for (let pageIndex = 0; pageIndex < MAX_EXPORT_PAGES; pageIndex++) {
        const params = new URLSearchParams({ format: 'csv', limit: String(PAGE_LIMIT) });
        if (after) params.set('after', after);
        const response = await fetch(`/api/ledger/export?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
          headers: privateWorkspaceHeaders(privateIdentity),
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as {
            error?: string | { code?: string; message?: string };
            code?: string;
          } | null;
          const code =
            typeof body?.code === 'string'
              ? body.code
              : typeof body?.error === 'object' && body.error
                ? body.error.code
                : undefined;
          const message =
            typeof body?.error === 'string'
              ? body.error
              : typeof body?.error === 'object' &&
                  body.error &&
                  typeof body.error.message === 'string'
                ? body.error.message
                : 'Ledger CSV could not be exported.';
          if (requiresBrowserSessionRevalidation({ status: response.status, code })) {
            notifyBrowserSessionChanged();
          }
          throw new Error(message);
        }
        const pageCsv = await response.text();
        if (controller.signal.aborted) return;
        const normalized = pageCsv.replace(/\r\n/g, '\n').replace(/\n+$/, '');
        if (pageIndex === 0) {
          pages.push(normalized);
        } else {
          const firstBreak = normalized.indexOf('\n');
          if (firstBreak !== -1) {
            const bodyRows = normalized.slice(firstBreak + 1);
            if (bodyRows) pages.push(bodyRows);
          }
        }
        const nextCursor = response.headers.get('x-next-cursor')?.trim() || null;
        if (!nextCursor || seenCursors.has(nextCursor)) {
          after = null;
          break;
        }
        seenCursors.add(nextCursor);
        after = nextCursor;
        if (pageIndex === MAX_EXPORT_PAGES - 1) {
          truncated = true;
        }
      }

      if (controller.signal.aborted) return;
      const combinedCsv = pages.join('\n').replace(/\n/g, '\r\n');
      const blob = new Blob([combinedCsv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'opengen-ledger.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      if (truncated && after) {
        setExportNotice(
          `Downloaded the first ${MAX_EXPORT_PAGES * PAGE_LIMIT} ledger rows. Use /v1/ledger/export?after=${after} to fetch older entries.`,
        );
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'Ledger CSV could not be exported.');
      }
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        setExportingCsv(false);
      }
    }
  }

  const activityPermission = (
    <p className="detail-note">
      Your workspace permissions do not include activity access. Ask a workspace administrator for
      read permission.
    </p>
  );

  // During a cross-tab authority check, suspend the old account's content
  // without removing the sidebar column or collapsing the whole workspace.
  const checkingAppSession = appMode && (session === null || session.checkingAuthority === true);

  return (
    <>
      <SiteHeader active="dashboard" />
      <main
        className={`workspace-page page-width ${onboarding.workspace}${appMode ? ' account-page' : ''}`}
      >
        <div className={appMode ? 'account-layout' : undefined}>
          {appMode && authenticated && session ? (
            <WorkspaceSidebar
              activeSection={sidebarSectionFor(tab)}
              session={session}
              resolvedWorkspaceName={resolvedWorkspaceName}
            />
          ) : checkingAppSession ? (
            <aside
              className={`account-sidebar ${consoleStyles.workspaceSkeletonSidebar}`}
              aria-hidden="true"
            />
          ) : appMode ? (
            <div className={consoleStyles.signedOutExploreBar} data-testid="app-signedout-explore">
              <AppLink href="/playground">Playground</AppLink>
              <AppLink href="/skills/reverse-video">MCP Skills</AppLink>
              {showPricing && <AppLink href="/pricing">Pricing</AppLink>}
              <AppLink href="/models">Models</AppLink>
            </div>
          ) : null}
          <div className={appMode ? 'account-content' : undefined}>
            <header className={appMode ? 'account-view-header' : 'workspace-heading'}>
              <div>
                <span className="eyebrow">
                  {appMode
                    ? (tab === 'team' ? 'ACCOUNT / ' : 'WORKSPACE / ') +
                      (tab === 'team' && !showTeams ? 'WORKSPACE' : appTitles[tab].toUpperCase())
                    : 'YOUR WORKSPACE'}
                </span>
                <h1>
                  {appMode
                    ? tab === 'team' && !showTeams
                      ? 'Workspace'
                      : appTitles[tab]
                    : 'From idea to output.'}
                </h1>
                <p>
                  {appMode && tab === 'start'
                    ? 'Search models, check balance, and jump into Playground, Agents & AI Tools, or API.'
                    : appMode && tab === 'team'
                      ? showTeams
                        ? 'Manage your personal profile, switch between personal and team workspaces, or create a team.'
                        : 'Inspect your active workspace identity, permissions, and self-hosted configuration.'
                      : appMode && tab === 'members'
                        ? 'Manage roles and permissions for this workspace.'
                        : appMode && tab === 'keys'
                          ? 'Create scoped API keys, set monthly spend caps and routing profiles, and manage authorized OAuth apps.'
                          : appMode && tab === 'providers'
                            ? 'Connect encrypted regional provider API keys (BYOK) to bill your own provider accounts at $0 OpenGen platform fee.'
                            : appMode && tab === 'apps'
                              ? 'Connect OpenGen to Claude Code, Codex, ChatGPT, Cursor, and CLI workflows over hosted MCP.'
                              : 'Your private generation history, outputs, and actual settled costs.'}
                </p>
              </div>
              <div className="account-header-actions">
                {appMode && (tab === 'start' || tab === 'team') ? null : appMode &&
                  tab === 'members' ? (
                  <AppLink className="button button-outline button-sm" href="/app/workspaces">
                    Workspaces
                  </AppLink>
                ) : appMode && tab === 'keys' ? (
                  <AppLink className="button button-outline button-sm" href="/docs/api">
                    API docs
                  </AppLink>
                ) : appMode && tab === 'providers' ? (
                  showPricing ? (
                    <AppLink className="button button-outline button-sm" href="/pricing">
                      Pricing &amp; BYOK
                    </AppLink>
                  ) : (
                    <AppLink
                      className="button button-outline button-sm"
                      href="/docs/guides/self-hosting"
                    >
                      Self-hosting docs
                    </AppLink>
                  )
                ) : appMode && tab === 'apps' ? (
                  <AppLink className="button button-outline button-sm" href="/docs/clients">
                    All agent guides <Icon name="arrow" size={14} />
                  </AppLink>
                ) : (
                  <>
                    <AppLink className="button button-dark button-sm" href="/playground">
                      Create in Playground <Icon name="arrow" size={15} />
                    </AppLink>
                    <CopyForAgentButton variant="inline" className={consoleStyles.inlineMatchSm} />
                  </>
                )}
              </div>
            </header>
            <GatewayAccess
              onChange={setAuthenticated}
              onSession={setSession}
              hideConnectedBar={appMode}
              hideWhileChecking={checkingAppSession}
            />
            {checkingAppSession && <WorkspaceLoadingSkeleton variant={skeletonVariantFor(tab)} />}
            {authenticated && (canLoadSummary || isActivityTab) && error && (
              <p className="error-notice" role="alert">
                {error}
              </p>
            )}
            {authenticated && isActivityTab && exportNotice && (
              <p className="recovery-notice" role="status">
                {exportNotice}
              </p>
            )}
            {authenticated &&
              (tab === 'start' ? (
                <WorkspaceOverview
                  availableMicros={currentBalance ? currentBalance.availableMicros : null}
                  reservedMicros={currentBalance ? currentBalance.reservedMicros : null}
                  hasReadPermission={hasReadPermission}
                  recentActivity={currentRecent}
                  hasMoreActivity={hasMoreActivity}
                  loading={summaryLoading}
                  freeImage={currentBalance ? currentBalance.freeImage : null}
                />
              ) : tab === 'team' ? (
                TeamAdministration ? (
                  <Suspense fallback={<WorkspaceLoadingSkeleton variant="team" />}>
                    <TeamAdministration
                      section="account"
                      includeSettings={false}
                      expectedAuthority={privateIdentity}
                      onActiveWorkspaceName={handleResolvedWorkspaceName}
                    />
                  </Suspense>
                ) : (
                  <section className={consoleStyles.panel} aria-label="Workspace details">
                    <div className={consoleStyles.panelHeader}>
                      <div className={consoleStyles.panelHeadingGroup}>
                        <h2>Active workspace</h2>
                      </div>
                    </div>
                    <dl className="workspace-summary-list">
                      <div>
                        <dt>Workspace ID</dt>
                        <dd>
                          <code>{workspaceId ?? '—'}</code>{' '}
                          {workspaceId && <CopyButton text={workspaceId} label="Copy ID" />}
                        </dd>
                      </div>
                      {session?.role && (
                        <div>
                          <dt>Role</dt>
                          <dd>{session.role}</dd>
                        </div>
                      )}
                      <div>
                        <dt>Permissions</dt>
                        <dd>{session?.scopes?.length ? session.scopes.join(', ') : 'None'}</dd>
                      </div>
                    </dl>
                    <p className="detail-note">
                      Single-workspace mode is active in the Apache-2.0 self-hosted edition. Manage
                      your <AppLink href="/app/keys">API keys</AppLink> and{' '}
                      <AppLink href="/app/providers">provider keys (BYOK)</AppLink> directly from
                      the sidebar.
                    </p>
                  </section>
                )
              ) : tab === 'members' && TeamAdministration ? (
                <Suspense fallback={<WorkspaceLoadingSkeleton variant="members" />}>
                  <TeamAdministration
                    section="members"
                    includeSettings={false}
                    expectedAuthority={privateIdentity}
                    onActiveWorkspaceName={handleResolvedWorkspaceName}
                  />
                </Suspense>
              ) : tab === 'keys' ? (
                <ApiKeysConsole
                  workspaceId={session?.workspaceId}
                  recoveryScope={session?.recoveryScope}
                  permissions={session?.scopes}
                />
              ) : tab === 'providers' ? (
                <ProviderKeysConsole
                  workspaceId={session?.workspaceId}
                  recoveryScope={session?.recoveryScope}
                  permissions={session?.scopes}
                />
              ) : tab === 'apps' ? (
                <AiToolsConsole
                  workspaceId={session?.workspaceId}
                  recoveryScope={session?.recoveryScope}
                  permissions={session?.scopes}
                />
              ) : (
                <>
                  <div className={`workspace-controls ${onboarding.toolbar}`}>
                    <span className="detail-note">
                      Click <strong>View ↗</strong> on any generation to inspect prompt, route, and
                      outputs.
                    </span>
                    <div className="account-header-actions">
                      <button
                        type="button"
                        className="button button-outline button-sm"
                        onClick={() => void handleExportLedgerCsv()}
                        disabled={exportingCsv || !hasReadPermission}
                      >
                        {exportingCsv ? 'Exporting…' : 'Export ledger CSV'}
                      </button>
                      <button
                        type="button"
                        className="button button-outline button-sm"
                        onClick={() => setRefresh((value) => value + 1)}
                        disabled={!hasReadPermission}
                      >
                        Refresh
                      </button>
                    </div>
                  </div>
                  {!hasReadPermission ? (
                    activityPermission
                  ) : (
                    <PrivateActivity
                      key={`${authority}:${refresh}`}
                      {...privateIdentity}
                      onSelectJob={setSelectedId}
                      embedded={appMode}
                    />
                  )}
                </>
              ))}
            <JobDetailDrawer
              jobId={isActivityTab && hasPrivateDataAuthority ? selectedId : null}
              job={selectedJob}
              loading={selectedLoading}
              error={selectedError}
              onClose={handleCloseJobDetail}
            />
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
