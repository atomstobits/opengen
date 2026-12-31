'use client';

import { useEffect, useState } from 'react';
import {
  buildLoginHref,
  notifyBrowserSessionChanged,
  safeReturnToPath,
  writeCachedBrowserSession,
  type BrowserSession,
} from './gateway-access';
import { hasWorkspaceAuthority, privateWorkspaceHeaders } from './dashboard/activity-view';
import { clearPlaygroundPrefill } from './playground-prefill';
import { subscribeBroadcastChannel } from './session-broadcast';
import { billingFocusTopUpEvent, notifyBillingFocusTopUp } from './billing-events';

export { billingFocusTopUpEvent, buildLoginHref, notifyBillingFocusTopUp, safeReturnToPath };

export type WorkspaceBalance = {
  availableMicros: number;
  reservedMicros: number;
};

export type HeaderBalanceStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

export interface HeaderSessionSnapshot {
  session: BrowserSession | null;
  checked: boolean;
  checkingAuthority: boolean;
  sessionError: string;
  balance: WorkspaceBalance | null;
  balanceStatus: HeaderBalanceStatus;
  signingOut: boolean;
  signOutError: string;
}

export interface HeaderSessionState extends HeaderSessionSnapshot {
  signOut: () => Promise<boolean>;
  refreshBalance: () => void;
}

const sessionEvent = 'opengen:session-changed';
const balanceEvent = 'opengen:balance-changed';
export const playgroundLocationEvent = 'opengen:playground-location-changed';
const sessionSignal = 'opengen:session-signal';
const sessionChannel = 'opengen-session';

const BALANCE_POLL_INTERVAL_MS = 15_000;
const MAX_IDLE_BALANCE_POLLS = 20;

export function notifyHeaderBalanceChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(balanceEvent));
}

export function notifyPlaygroundLocationChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(playgroundLocationEvent));
}

export { formatUsdCents as formatRemainingUsd } from './format-usd';

const sessionIdentity = (session: BrowserSession | null) =>
  session &&
  JSON.stringify([
    session.authenticated,
    session.workspaceId,
    session.recoveryScope,
    [...(session.scopes ?? [])].sort(),
    session.role,
    session.isOperator,
    session.canSwitchWorkspace,
    session.oidcEnabled,
    session.authProviders?.oidc ?? null,
    session.authProviders?.oidcLabel ?? null,
    session.authProviders?.github ?? null,
    session.authProviders?.emailOtp ?? null,
    session.identity?.issuer ?? null,
    session.identity?.subject ?? null,
    session.profile?.email ?? null,
    session.profile?.handle ?? null,
    session.profile?.avatarUrl ?? null,
  ]);

function parseBalance(body: unknown): WorkspaceBalance | null {
  if (!body || typeof body !== 'object') return null;
  const candidate =
    'data' in body && body.data && typeof body.data === 'object'
      ? (body.data as Record<string, unknown>)
      : (body as Record<string, unknown>);
  if (
    typeof candidate.availableMicros !== 'number' ||
    !Number.isSafeInteger(candidate.availableMicros)
  )
    return null;
  const reservedMicros =
    typeof candidate.reservedMicros === 'number' && Number.isSafeInteger(candidate.reservedMicros)
      ? candidate.reservedMicros
      : 0;
  return { availableMicros: candidate.availableMicros, reservedMicros };
}

function canReadBalance(session: BrowserSession | null): session is BrowserSession & {
  authenticated: true;
  workspaceId: string;
} {
  return Boolean(session?.authenticated && session.workspaceId && session.scopes?.includes('read'));
}

const initialSnapshot: HeaderSessionSnapshot = {
  session: null,
  checked: false,
  checkingAuthority: false,
  sessionError: '',
  balance: null,
  balanceStatus: 'idle',
  signingOut: false,
  signOutError: '',
};

let state: HeaderSessionSnapshot = { ...initialSnapshot };
let verifiedSession: BrowserSession | null = null;
const listeners = new Set<() => void>();
let activeConsumers = 0;
let teardownListeners: (() => void) | null = null;
let teardownTimer: number | null = null;
let sessionVersion = 0;
let balanceVersion = 0;
let sessionController: AbortController | null = null;
let sessionInFlight = false;
let pendingPassiveSession = false;
let lastVerifiedAt = 0;
let balanceController: AbortController | null = null;
let balanceInFlight = false;
let balancePollTimer: number | null = null;
let idleBalancePolls = 0;
let mutationActive = false;
let queuedRefresh = false;
let signalSource = '';

function update(patch: Partial<HeaderSessionSnapshot>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function stopBalancePolling() {
  if (balancePollTimer !== null) {
    window.clearInterval(balancePollTimer);
    balancePollTimer = null;
  }
}

function startBalancePolling() {
  if (
    typeof window === 'undefined' ||
    activeConsumers === 0 ||
    balancePollTimer !== null ||
    !canReadBalance(verifiedSession)
  ) {
    return;
  }
  balancePollTimer = window.setInterval(() => {
    if (
      activeConsumers === 0 ||
      typeof document === 'undefined' ||
      document.hidden ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    if (mutationActive || state.checkingAuthority || balanceInFlight) return;
    if (!canReadBalance(verifiedSession)) {
      stopBalancePolling();
      return;
    }
    if (idleBalancePolls >= MAX_IDLE_BALANCE_POLLS) {
      stopBalancePolling();
      return;
    }
    idleBalancePolls++;
    fetchBalanceFor(verifiedSession, sessionVersion);
  }, BALANCE_POLL_INTERVAL_MS);
}

function suspendPrivateHeader() {
  lastVerifiedAt = 0;
  writeCachedBrowserSession(null);
  balanceVersion++;
  balanceInFlight = false;
  balanceController?.abort();
  stopBalancePolling();
  if (state.session?.authenticated || verifiedSession?.authenticated) {
    update({
      session: null,
      sessionError: '',
      balance: null,
      balanceStatus: 'idle',
      checkingAuthority: true,
    });
  } else if (state.sessionError) {
    update({ sessionError: '' });
  }
}

function fetchBalanceFor(current: BrowserSession, expectedSessionVersion: number) {
  balanceController?.abort();
  if (!canReadBalance(current)) {
    balanceInFlight = false;
    stopBalancePolling();
    update({ balance: null, balanceStatus: current.authenticated ? 'unavailable' : 'idle' });
    return;
  }
  const controller = new AbortController();
  balanceController = controller;
  const version = ++balanceVersion;
  balanceInFlight = true;
  if (state.balanceStatus !== 'ready') update({ balanceStatus: 'loading' });

  const authority = {
    workspaceId: current.workspaceId,
    recoveryScope: current.recoveryScope ?? null,
  };
  const headers = hasWorkspaceAuthority(authority) ? privateWorkspaceHeaders(authority) : undefined;
  void fetch('/api/balance', {
    signal: controller.signal,
    cache: 'no-store',
    ...(headers ? { headers } : {}),
  })
    .then(async (response) => {
      if (
        controller.signal.aborted ||
        version !== balanceVersion ||
        expectedSessionVersion !== sessionVersion
      )
        return;
      if (response.status === 401 || response.status === 409) {
        balanceInFlight = false;
        update({ balance: null, balanceStatus: 'unavailable' });
        refreshSession({ suspend: true });
        return;
      }
      if (!response.ok) {
        balanceInFlight = false;
        update({ balance: null, balanceStatus: 'unavailable' });
        return;
      }
      const body = await response.json();
      if (
        controller.signal.aborted ||
        version !== balanceVersion ||
        expectedSessionVersion !== sessionVersion
      )
        return;
      balanceInFlight = false;
      const parsed = parseBalance(body);
      if (!parsed) {
        update({ balance: null, balanceStatus: 'unavailable' });
        return;
      }
      if (
        !state.balance ||
        state.balance.availableMicros !== parsed.availableMicros ||
        state.balance.reservedMicros !== parsed.reservedMicros
      ) {
        idleBalancePolls = 0;
      }
      update({ balance: parsed, balanceStatus: 'ready' });
    })
    .catch(() => {
      if (
        controller.signal.aborted ||
        version !== balanceVersion ||
        expectedSessionVersion !== sessionVersion
      )
        return;
      balanceInFlight = false;
      update({ balance: null, balanceStatus: 'unavailable' });
    });
}

function refreshBalance() {
  if (
    typeof window === 'undefined' ||
    activeConsumers === 0 ||
    mutationActive ||
    state.checkingAuthority ||
    balanceInFlight
  ) {
    return;
  }
  if (!canReadBalance(verifiedSession)) return;
  idleBalancePolls = 0;
  startBalancePolling();
  fetchBalanceFor(verifiedSession, sessionVersion);
}

function refreshSession(options: { suspend?: boolean } = {}) {
  const { suspend = true } = options;
  if (typeof window === 'undefined' || activeConsumers === 0) return;
  if (mutationActive) {
    queuedRefresh = true;
    return;
  }
  // Coalesce back-to-back visibilitychange + focus events or secondary mounts.
  if (!suspend && (pendingPassiveSession || sessionInFlight)) return;
  sessionController?.abort();
  const controller = new AbortController();
  sessionController = controller;
  sessionInFlight = true;
  pendingPassiveSession = !suspend;
  const version = ++sessionVersion;
  if (suspend) suspendPrivateHeader();
  else if (state.sessionError) update({ sessionError: '' });

  void fetch('/api/session', { signal: controller.signal, cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) throw new Error('Your session could not be checked.');
      const body = await response.json();
      if (controller.signal.aborted || version !== sessionVersion) return;
      const current = (body.data ?? body) as BrowserSession;
      if (typeof current?.authenticated !== 'boolean')
        throw new Error('Your session could not be checked.');

      const previous = verifiedSession;
      const identityChanged = sessionIdentity(previous) !== sessionIdentity(current);
      const verified = identityChanged ? current : previous!;
      verifiedSession = verified;
      lastVerifiedAt = Date.now();
      writeCachedBrowserSession(verified);

      if (!verified.authenticated) {
        balanceVersion++;
        balanceInFlight = false;
        balanceController?.abort();
        stopBalancePolling();
        update({
          session: verified,
          checked: true,
          checkingAuthority: false,
          sessionError: '',
          balance: null,
          balanceStatus: 'idle',
          signOutError: '',
        });
        return;
      }

      idleBalancePolls = 0;
      const keepCurrentBalance = !identityChanged && state.balance !== null;
      update({
        session: verified,
        checked: true,
        checkingAuthority: false,
        sessionError: '',
        ...(keepCurrentBalance
          ? {}
          : {
              balance: null,
              balanceStatus: canReadBalance(verified) ? 'loading' : 'unavailable',
            }),
        // Preserve any prior sign-out failure message if the unchanged session is still active.
        ...(identityChanged ? { signOutError: '' } : {}),
      });

      fetchBalanceFor(verified, version);
      if (canReadBalance(verified)) startBalancePolling();
      else stopBalancePolling();
    })
    .catch((cause) => {
      if (controller.signal.aborted || version !== sessionVersion) return;
      verifiedSession = null;
      lastVerifiedAt = 0;
      writeCachedBrowserSession(null);
      balanceVersion++;
      balanceInFlight = false;
      balanceController?.abort();
      stopBalancePolling();
      update({
        session: null,
        checked: true,
        checkingAuthority: false,
        sessionError: cause instanceof Error ? cause.message : 'Your session could not be checked.',
        balance: null,
        balanceStatus: 'idle',
        signOutError: '',
      });
    })
    .finally(() => {
      if (sessionController === controller) {
        sessionInFlight = false;
        pendingPassiveSession = false;
      }
    });
}

async function signOut(): Promise<boolean> {
  const version = ++sessionVersion;
  balanceVersion++;
  balanceInFlight = false;
  mutationActive = true;
  stopBalancePolling();
  sessionController?.abort();
  sessionInFlight = false;
  pendingPassiveSession = false;
  balanceController?.abort();
  update({ signingOut: true, signOutError: '' });
  let succeeded = false;
  try {
    const response = await fetch('/api/session', { method: 'DELETE' });
    if (!response.ok) throw new Error('Sign-out could not be completed. Please try again.');
    const body =
      response.status === 204
        ? {
            authenticated: false,
            oidcEnabled: verifiedSession?.oidcEnabled,
            ...(verifiedSession?.authProviders
              ? { authProviders: verifiedSession.authProviders }
              : {}),
          }
        : await response.json();
    if (version !== sessionVersion) return false;
    const current = (body.data ?? body) as BrowserSession;
    verifiedSession = current;
    lastVerifiedAt = Date.now();
    writeCachedBrowserSession(current);
    clearPlaygroundPrefill();
    update({
      session: current,
      checked: true,
      checkingAuthority: false,
      sessionError: '',
      balance: null,
      balanceStatus: 'idle',
      signOutError: '',
    });
    succeeded = true;
    notifyBrowserSessionChanged(signalSource);
    return true;
  } catch (cause) {
    if (version !== sessionVersion) return false;
    update({
      signOutError: cause instanceof Error ? cause.message : 'Sign-out could not be completed.',
    });
    return false;
  } finally {
    mutationActive = false;
    update({ signingOut: false });
    if (!succeeded || queuedRefresh) {
      queuedRefresh = false;
      refreshSession({ suspend: true });
    }
  }
}

function attachListeners() {
  if (typeof window === 'undefined' || teardownListeners) return;
  signalSource ||= crypto.randomUUID();

  const onFocus = () => {
    if (!document.hidden) refreshSession({ suspend: false });
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') refreshSession({ suspend: false });
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === sessionSignal) refreshSession({ suspend: true });
  };
  const onSessionSignal = (event: Event) => {
    if ((event as CustomEvent<{ source?: string }>).detail?.source !== signalSource)
      refreshSession({ suspend: true });
  };
  const onBalanceSignal = () => {
    refreshBalance();
  };
  const onUserActivity = () => {
    if (idleBalancePolls > 0 || (balancePollTimer === null && canReadBalance(verifiedSession))) {
      idleBalancePolls = 0;
      if (!mutationActive && !state.checkingAuthority) startBalancePolling();
    }
  };

  const unsubscribeBroadcast = subscribeBroadcastChannel(
    sessionChannel,
    (event: MessageEvent) => {
      if (event.data?.type === 'changed' && event.data?.source !== signalSource)
        refreshSession({ suspend: true });
    },
    {
      onHide: (event) => {
        if (!event.persisted || !sessionInFlight) return;
        sessionController?.abort();
        sessionController = null;
        sessionInFlight = false;
        pendingPassiveSession = false;
      },
      onRestore: () => refreshSession({ suspend: false }),
    },
  );

  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('storage', onStorage);
  window.addEventListener(sessionEvent, onSessionSignal);
  window.addEventListener(balanceEvent, onBalanceSignal);
  window.addEventListener('pointerdown', onUserActivity, { passive: true });
  window.addEventListener('keydown', onUserActivity, { passive: true });

  teardownListeners = () => {
    sessionVersion++;
    balanceVersion++;
    sessionInFlight = false;
    pendingPassiveSession = false;
    balanceInFlight = false;
    idleBalancePolls = 0;
    verifiedSession = null;
    lastVerifiedAt = 0;
    writeCachedBrowserSession(null);
    stopBalancePolling();
    sessionController?.abort();
    balanceController?.abort();
    unsubscribeBroadcast();
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(sessionEvent, onSessionSignal);
    window.removeEventListener(balanceEvent, onBalanceSignal);
    window.removeEventListener('pointerdown', onUserActivity);
    window.removeEventListener('keydown', onUserActivity);
    state = { ...initialSnapshot };
    teardownListeners = null;
  };
}

export function useHeaderSession(): HeaderSessionState {
  // Always returns the deterministic SSR-safe snapshot on SSR and cold loads; during
  // client-side route transitions with an already-verified session, starts warm with no flash.
  const [snapshot, setSnapshot] = useState<HeaderSessionSnapshot>(() =>
    verifiedSession ? state : initialSnapshot,
  );

  useEffect(() => {
    if (teardownTimer !== null) {
      window.clearTimeout(teardownTimer);
      teardownTimer = null;
    }
    const sync = () => setSnapshot(state);
    listeners.add(sync);
    activeConsumers++;
    const hadVerified = Boolean(verifiedSession);
    if (activeConsumers === 1 && !teardownListeners) attachListeners();
    sync();
    const recentlyVerified = hadVerified && Date.now() - lastVerifiedAt < 5_000;
    if (!sessionInFlight && !recentlyVerified) refreshSession({ suspend: !hadVerified });

    return () => {
      listeners.delete(sync);
      activeConsumers = Math.max(0, activeConsumers - 1);
      if (activeConsumers === 0) {
        teardownTimer = window.setTimeout(() => {
          teardownTimer = null;
          if (activeConsumers === 0) teardownListeners?.();
        }, 0);
      }
    };
  }, []);

  return { ...snapshot, signOut, refreshBalance };
}
