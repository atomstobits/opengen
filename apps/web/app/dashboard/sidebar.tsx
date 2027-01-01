'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { resolveAccountDisplay, UserAvatar } from '../account-identity';
import { notifyBrowserSessionChanged, type BrowserSession } from '../gateway-access';
import { AppLink, CopyButton, Icon } from '../ui';
import { hasWorkspaceAuthority, privateWorkspaceHeaders } from './activity-view';
import { readApiJson, requiresBrowserSessionRevalidation } from './api-response';

export type SidebarSection =
  | 'start'
  | 'activity'
  | 'workspaces'
  | 'members'
  | 'billing'
  | 'keys'
  | 'providers'
  | 'apps'
  | 'operator';

type NavGroup = {
  label: string;
  badge?: string;
  links: {
    label: string;
    path: string;
    icon: ComponentProps<typeof Icon>['name'];
    section: SidebarSection;
  }[];
};

type SwitcherWorkspace = {
  id: string;
  name: string;
  role?: string;
  accepted_at?: string | null;
};

export function workspaceDescriptor(workspaceId?: string) {
  if (!workspaceId)
    return { label: 'Workspace', badge: 'O', kind: 'default' as const, shortId: '' };
  if (workspaceId.startsWith('user-')) {
    const shortId =
      workspaceId.length > 18
        ? `${workspaceId.slice(0, 10)}…${workspaceId.slice(-4)}`
        : workspaceId;
    return { label: 'Personal workspace', badge: 'P', kind: 'personal' as const, shortId };
  }
  if (workspaceId.startsWith('team-')) {
    const shortId =
      workspaceId.length > 18
        ? `${workspaceId.slice(0, 10)}…${workspaceId.slice(-4)}`
        : workspaceId;
    return { label: 'Team workspace', badge: 'T', kind: 'team' as const, shortId };
  }
  const shortId =
    workspaceId.length > 20 ? `${workspaceId.slice(0, 12)}…${workspaceId.slice(-4)}` : workspaceId;
  return {
    label: workspaceId,
    badge: workspaceId.slice(0, 1).toUpperCase() || 'W',
    kind: 'default' as const,
    shortId,
  };
}

function buildSidebarGroups(
  isTeamWorkspace: boolean,
  isOperator: boolean,
  activeTeamLabel?: string,
): NavGroup[] {
  const showBilling = webEditionClient.features.billing;
  const showTeams = webEditionClient.features.teams;
  return [
    {
      label: 'Workspace',
      links: [
        { label: 'Dashboard', path: '/app', icon: 'grid', section: 'start' },
        { label: 'Activity', path: '/app/activity', icon: 'activity', section: 'activity' },
        {
          label: showTeams ? 'Workspaces' : 'Workspace',
          path: '/app/workspaces',
          icon: 'layers',
          section: 'workspaces',
        },
      ],
    },
    ...(showTeams && isTeamWorkspace
      ? [
          {
            label: 'Team',
            badge: activeTeamLabel || 'Team',
            links: [
              {
                label: 'Members',
                path: '/app/members',
                icon: 'users' as const,
                section: 'members' as const,
              },
            ],
          },
        ]
      : []),
    {
      label: showBilling ? 'Access & billing' : 'Access',
      links: [
        ...(showBilling
          ? [
              {
                label: 'Credit & billing',
                path: '/billing',
                icon: 'wallet' as const,
                section: 'billing' as const,
              },
            ]
          : []),
        { label: 'API keys', path: '/app/keys', icon: 'key', section: 'keys' },
        { label: 'Provider keys', path: '/app/providers', icon: 'plug', section: 'providers' },
        { label: 'Agents & AI Tools', path: '/app/apps', icon: 'link', section: 'apps' },
      ],
    },
    ...(isOperator
      ? [
          {
            label: 'Operator',
            links: [
              {
                label: 'Reconciliation',
                path: '/operator',
                icon: 'shield' as const,
                section: 'operator' as const,
              },
            ],
          },
        ]
      : []),
  ];
}

export function WorkspaceSidebar({
  activeSection,
  session,
  resolvedWorkspaceName,
}: {
  activeSection: SidebarSection;
  session: BrowserSession;
  resolvedWorkspaceName?: string | null;
}) {
  const workspaceId = session.workspaceId;
  const wsInfo = workspaceDescriptor(workspaceId);
  const accountDisplay = resolveAccountDisplay(session, resolvedWorkspaceName);
  const displayName = accountDisplay.sidebarTitle;
  const isTeamWorkspace = Boolean(workspaceId && !workspaceId.startsWith('user-'));
  const groups = buildSidebarGroups(isTeamWorkspace, Boolean(session.isOperator), displayName);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<SwitcherWorkspace[] | null>(null);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [switchingTo, setSwitchingTo] = useState('');
  const [switchError, setSwitchError] = useState('');
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const switcherTriggerRef = useRef<HTMLButtonElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const [navScrollEdges, setNavScrollEdges] = useState<{ start: boolean; end: boolean }>({
    start: false,
    end: false,
  });
  const listControllerRef = useRef<AbortController | null>(null);
  const switchControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof window === 'undefined') return;
    const syncEdges = () => {
      const maxScroll = Math.max(0, nav.scrollWidth - nav.clientWidth);
      const start = maxScroll > 4 && nav.scrollLeft > 4;
      const end = maxScroll > 4 && nav.scrollLeft < maxScroll - 4;
      setNavScrollEdges((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    };
    const centerActiveTab = () => {
      if (nav.scrollWidth <= nav.clientWidth) return;
      const activeEl = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!activeEl) return;
      const navRect = nav.getBoundingClientRect();
      const activeRect = activeEl.getBoundingClientRect();
      const maxScroll = Math.max(0, nav.scrollWidth - nav.clientWidth);
      const targetLeft =
        nav.scrollLeft +
        (activeRect.left - navRect.left) -
        (nav.clientWidth - activeRect.width) / 2;
      nav.scrollLeft = Math.min(maxScroll, Math.max(0, targetLeft));
    };
    const mediaQuery = window.matchMedia?.('(max-width: 900px)');
    let wasMobileStrip = Boolean(mediaQuery?.matches);
    if (wasMobileStrip) {
      centerActiveTab();
    }
    syncEdges();
    const handleViewportResize = () => {
      const isMobileStrip = Boolean(mediaQuery?.matches);
      if (isMobileStrip && !wasMobileStrip) {
        centerActiveTab();
      }
      wasMobileStrip = isMobileStrip;
      syncEdges();
    };
    nav.addEventListener('scroll', syncEdges, { passive: true });
    window.addEventListener('resize', handleViewportResize, { passive: true });
    return () => {
      nav.removeEventListener('scroll', syncEdges);
      window.removeEventListener('resize', handleViewportResize);
    };
  }, [activeSection, isTeamWorkspace, session.isOperator]);

  const authorityKey = `${workspaceId ?? ''}:${session.recoveryScope ?? ''}`;
  const authorityKeyRef = useRef(authorityKey);
  authorityKeyRef.current = authorityKey;

  const authority = {
    workspaceId: workspaceId ?? null,
    recoveryScope: session.recoveryScope ?? null,
  };
  const canSwitch = Boolean(
    webEditionClient.features.teams &&
    session.canSwitchWorkspace &&
    hasWorkspaceAuthority(authority),
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listControllerRef.current?.abort();
      listControllerRef.current = null;
      switchControllerRef.current?.abort();
      switchControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    authorityKeyRef.current = authorityKey;
    listControllerRef.current?.abort();
    listControllerRef.current = null;
    switchControllerRef.current?.abort();
    switchControllerRef.current = null;
    setSwitcherOpen(false);
    setWorkspaces(null);
    setLoadingWorkspaces(false);
    setSwitchError('');
    setSwitchingTo('');
    return () => {
      listControllerRef.current?.abort();
      listControllerRef.current = null;
      switchControllerRef.current?.abort();
      switchControllerRef.current = null;
    };
  }, [authorityKey]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSwitcherOpen(false);
        switcherTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [switcherOpen]);

  async function toggleSwitcher() {
    const next = !switcherOpen;
    setSwitcherOpen(next);
    setSwitchError('');
    if (!next) {
      if (listControllerRef.current) {
        listControllerRef.current.abort();
        listControllerRef.current = null;
        setLoadingWorkspaces(false);
      }
      return;
    }
    if (workspaces !== null || !canSwitch) return;
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    const requestAuthority = authorityKey;
    setLoadingWorkspaces(true);
    try {
      const response = await fetch('/api/workspaces', {
        cache: 'no-store',
        signal: controller.signal,
        headers: privateWorkspaceHeaders(authority),
      });
      const list = await readApiJson<SwitcherWorkspace[]>(
        response,
        'Workspaces could not be loaded.',
        {
          signal: controller.signal,
          onError: ({ status, code }) => {
            if (
              mountedRef.current &&
              !controller.signal.aborted &&
              authorityKeyRef.current === requestAuthority &&
              requiresBrowserSessionRevalidation({ status, code })
            ) {
              notifyBrowserSessionChanged();
            }
          },
        },
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        authorityKeyRef.current !== requestAuthority ||
        listControllerRef.current !== controller
      ) {
        return;
      }
      setWorkspaces(Array.isArray(list) ? list.filter((item) => item.accepted_at !== null) : []);
    } catch (cause) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        authorityKeyRef.current !== requestAuthority ||
        listControllerRef.current !== controller
      ) {
        return;
      }
      setSwitchError(cause instanceof Error ? cause.message : 'Workspaces could not be loaded.');
    } finally {
      if (listControllerRef.current === controller) {
        listControllerRef.current = null;
        if (mountedRef.current && authorityKeyRef.current === requestAuthority) {
          setLoadingWorkspaces(false);
        }
      }
    }
  }

  async function selectWorkspace(targetId: string) {
    if (targetId === workspaceId) {
      setSwitcherOpen(false);
      return;
    }
    if (!canSwitch || switchingTo || switchControllerRef.current) return;
    const controller = new AbortController();
    switchControllerRef.current = controller;
    const requestAuthority = authorityKey;
    setSwitchingTo(targetId);
    setSwitchError('');
    try {
      const response = await fetch('/api/session/workspace', {
        method: 'POST',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          ...privateWorkspaceHeaders(authority),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ workspaceId: targetId }),
      });
      await readApiJson<unknown>(response, 'Workspace could not be switched.', {
        signal: controller.signal,
        onError: ({ status, code }) => {
          if (
            mountedRef.current &&
            !controller.signal.aborted &&
            authorityKeyRef.current === requestAuthority &&
            requiresBrowserSessionRevalidation({ status, code })
          ) {
            notifyBrowserSessionChanged();
          }
        },
      });
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        authorityKeyRef.current !== requestAuthority ||
        switchControllerRef.current !== controller
      ) {
        return;
      }
      notifyBrowserSessionChanged();
      if (activeSection === 'members' && targetId.startsWith('user-')) {
        window.location.assign('/app/workspaces');
      } else {
        window.location.reload();
      }
    } catch (cause) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        authorityKeyRef.current !== requestAuthority ||
        switchControllerRef.current !== controller
      ) {
        return;
      }
      setSwitchError(cause instanceof Error ? cause.message : 'Workspace could not be switched.');
      setSwitchingTo('');
    } finally {
      if (switchControllerRef.current === controller) {
        switchControllerRef.current = null;
      }
    }
  }

  return (
    <aside className="account-sidebar">
      <div className="account-context-wrap og-private-content ph-no-capture" ref={switcherRef}>
        <div className="account-context">
          {canSwitch ? (
            <button
              ref={switcherTriggerRef}
              type="button"
              className="account-switcher-trigger"
              aria-expanded={switcherOpen}
              aria-haspopup="listbox"
              aria-label="Switch workspace"
              title="Switch workspace"
              onClick={() => void toggleSwitcher()}
            >
              <UserAvatar
                avatarUrl={accountDisplay.isPersonal ? accountDisplay.avatarUrl : null}
                monogram={accountDisplay.monogram}
                size={36}
                className={`account-context-mark account-context-mark-${wsInfo.kind}`}
              />
              <span className="account-context-meta">
                <span className="account-context-title">
                  <strong>{displayName}</strong>
                  {session.role && (
                    <span className="account-role-tag">{session.role.toUpperCase()}</span>
                  )}
                </span>
                {accountDisplay.sidebarSecondary && (
                  <span className="account-context-email">{accountDisplay.sidebarSecondary}</span>
                )}
              </span>
              <span className="account-switcher-chevron" aria-hidden="true">
                <Icon name="chevron" size={14} />
              </span>
            </button>
          ) : (
            <div className="account-context-identity">
              <UserAvatar
                avatarUrl={accountDisplay.isPersonal ? accountDisplay.avatarUrl : null}
                monogram={accountDisplay.monogram}
                size={36}
                className={`account-context-mark account-context-mark-${wsInfo.kind}`}
              />
              <div className="account-context-meta">
                <div className="account-context-title">
                  <strong>{displayName}</strong>
                  {session.role && (
                    <span className="account-role-tag">{session.role.toUpperCase()}</span>
                  )}
                </div>
                {accountDisplay.sidebarSecondary && (
                  <span className="account-context-email">{accountDisplay.sidebarSecondary}</span>
                )}
              </div>
            </div>
          )}
          {workspaceId && (
            <div className="account-context-id-row">
              {accountDisplay.showWorkspaceCode && wsInfo.shortId !== displayName && (
                <code title={workspaceId}>{wsInfo.shortId}</code>
              )}
              <CopyButton text={workspaceId} label="Copy ID" />
            </div>
          )}
        </div>
        {switcherOpen && (
          <div className="account-switcher-menu" role="listbox" aria-label="Switch workspace">
            <div className="account-switcher-kicker">Switch workspace</div>
            {loadingWorkspaces && <p className="account-switcher-note">Loading workspaces…</p>}
            {switchError && (
              <p className="account-switcher-error" role="alert">
                {switchError}
              </p>
            )}
            {workspaces && workspaces.length > 0 && (
              <div className="account-switcher-list">
                {workspaces.map((item) => {
                  const isCurrent = item.id === workspaceId;
                  const isPersonal = item.id.startsWith('user-');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isCurrent}
                      className={
                        isCurrent ? 'account-switcher-option is-current' : 'account-switcher-option'
                      }
                      disabled={Boolean(switchingTo)}
                      onClick={() => void selectWorkspace(item.id)}
                    >
                      <span className="account-switcher-name">
                        <strong>{item.name}</strong>
                        <small>{isPersonal ? 'Personal' : 'Team'}</small>
                      </span>
                      {isCurrent ? (
                        <Icon name="check" size={14} />
                      ) : switchingTo === item.id ? (
                        <span className="account-switcher-busy">…</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            {!loadingWorkspaces && !switchError && workspaces && workspaces.length <= 1 && (
              <p className="account-switcher-note">
                Only your active workspace is available here. Create a team below to switch.
              </p>
            )}
            <AppLink
              href="/app/workspaces"
              className="account-switcher-manage"
              onClick={() => setSwitcherOpen(false)}
            >
              Manage or create team →
            </AppLink>
          </div>
        )}
      </div>
      <nav
        ref={navRef}
        className="account-nav-groups"
        aria-label="Account navigation"
        data-scroll-start={navScrollEdges.start ? 'true' : undefined}
        data-scroll-end={navScrollEdges.end ? 'true' : undefined}
      >
        {groups.map((group) => (
          <div className="account-nav-group" key={group.label}>
            <span className="account-nav-group-header">
              {group.label}
              {group.badge && (
                <span className="account-nav-team-badge" title={group.badge}>
                  {group.badge}
                </span>
              )}
            </span>
            {group.links.map((link) => (
              <AppLink
                key={link.path}
                href={link.path}
                aria-current={activeSection === link.section ? 'page' : undefined}
              >
                <Icon name={link.icon} size={16} />
                {link.label}
              </AppLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="account-sidebar-footer">
        <AppLink href="/playground">
          <Icon name="spark" size={14} /> Playground
        </AppLink>
        <AppLink href="/models">
          <Icon name="globe" size={14} /> Models
        </AppLink>
        <AppLink href="/docs/api">
          <Icon name="code" size={14} /> API docs
        </AppLink>
      </div>
    </aside>
  );
}
