'use client';

import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { useLegalPresentation } from './legal/presentation';
import { subscribeBroadcastChannel } from './session-broadcast';
import styles from './onboarding/onboarding.module.css';
import { freeImages } from './agent-setup-prompt';
import { buildLoginHref } from './login-href';
export { buildLoginHref, safeReturnToPath } from './login-href';

const InlineAuthModal = lazy(() =>
  import('./playground-inline-auth-modal').then((mod) => ({
    default: mod.PlaygroundInlineAuthModal,
  })),
);

class InlineAuthErrorBoundary extends Component<
  { loginHref: string; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
    if (typeof window !== 'undefined') {
      window.location.assign(this.props.loginHref);
    }
  }
  override render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

export type AuthProviders = {
  oidc: boolean;
  oidcLabel?: string;
  github: boolean;
  emailOtp: boolean;
};

export type BrowserSession = {
  /** Opaque server namespace binding the current identity, workspace and authority. */
  recoveryScope?: string;
  membershipId?: string;
  authenticated: boolean;
  unavailable?: boolean;
  /** Existing private UI is suspended until the cookie's authority has been checked again. */
  checkingAuthority?: boolean;
  workspaceId?: string;
  scopes?: string[];
  oidcEnabled?: boolean;
  authProviders?: AuthProviders;
  canSwitchWorkspace?: boolean;
  isOperator?: boolean;
  role?: 'admin' | 'member';
  /** Non-secret verified identity issuer/subject when signed in via OIDC, GitHub, or Email OTP. */
  identity?: { issuer: string; subject: string };
  /** Non-secret verified display profile (email, handle, avatar) when available. */
  profile?: {
    email?: string;
    handle?: string;
    avatarUrl?: string;
  };
  /** Non-secret deployment IDs with saved workspace BYOK connections, when known by the server. */
  byokDeploymentIds?: string[];
};

const sessionEvent = 'opengen:session-changed';
const sessionSignal = 'opengen:session-signal';
const sessionChannel = 'opengen-session';

// Pure in-memory cache (never written to browser storage) shared across client-side
// route transitions so soft navigations keep verified session UI mounted while
// revalidating silently in the background. Always null during SSR and cold page loads.
let cachedBrowserSession: BrowserSession | null = null;

export function readCachedBrowserSession(): BrowserSession | null {
  if (typeof window === 'undefined') return null;
  return cachedBrowserSession;
}

export function writeCachedBrowserSession(session: BrowserSession | null): void {
  if (typeof window === 'undefined') return;
  cachedBrowserSession = session;
}

/** Only a random wake-up signal crosses tabs; account data and credentials never enter storage. */
export function notifyBrowserSessionChanged(source?: string): void {
  window.dispatchEvent(new CustomEvent(sessionEvent, { detail: { source } }));
  try {
    localStorage.setItem(sessionSignal, crypto.randomUUID());
  } catch {
    /* Focus/visibility checks remain available when storage is disabled. */
  }
  try {
    const channel = new BroadcastChannel(sessionChannel);
    channel.postMessage({ type: 'changed', source });
    channel.close();
  } catch {
    /* The storage signal supports browsers without BroadcastChannel. */
  }
}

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
    Array.isArray(session.byokDeploymentIds) ? [...session.byokDeploymentIds].sort() : null,
  ]);

/** Customer sign-in reuses configured identity providers and opaque HttpOnly sessions. */
export function GatewayAccess({
  onChange,
  onSession,
  loginUrl = '/auth/login',
  returnTo,
  compact = false,
  hideConnectedBar = false,
  hideWhileChecking = false,
}: {
  onChange: (authenticated: boolean) => void;
  onSession?: (session: BrowserSession) => void;
  loginUrl?: string;
  returnTo?: string;
  compact?: boolean;
  hideConnectedBar?: boolean;
  hideWhileChecking?: boolean;
}) {
  const legal = useLegalPresentation();
  const [session, setSession] = useState<BrowserSession | null>(() => readCachedBrowserSession());
  const [resolvedLoginUrl, setResolvedLoginUrl] = useState(() =>
    returnTo !== undefined ? buildLoginHref({ loginUrl, returnTo }) : loginUrl,
  );
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [inlineAuthOpen, setInlineAuthOpen] = useState(false);
  const [inlineAuthUnavailable, setInlineAuthUnavailable] = useState(false);
  const [checkingAuthority, setCheckingAuthority] = useState(false);
  const sessionVersion = useRef(0);
  const verifiedSession = useRef<BrowserSession | null>(session);
  const readController = useRef<AbortController | null>(null);
  const pendingPassive = useRef(false);
  const mutationActive = useRef(false);
  const queuedRefresh = useRef(false);
  const signalSource = useRef<string>('');
  const callbacks = useRef({ onChange, onSession });
  callbacks.current = { onChange, onSession };
  const refreshAuthority = useRef<
    (options?: { preserveError?: boolean; suspend?: boolean }) => void
  >(() => {});

  useEffect(() => {
    const syncHref = () => setResolvedLoginUrl(buildLoginHref({ loginUrl, returnTo }));
    syncHref();
    window.addEventListener('hashchange', syncHref);
    window.addEventListener('popstate', syncHref);
    return () => {
      window.removeEventListener('hashchange', syncHref);
      window.removeEventListener('popstate', syncHref);
    };
  }, [loginUrl, returnTo]);

  function publishSession(current: BrowserSession) {
    const previous = verifiedSession.current;
    const identityUnchanged = sessionIdentity(previous) === sessionIdentity(current);
    const verified = identityUnchanged ? previous! : current;
    verifiedSession.current = verified;
    writeCachedBrowserSession(verified);
    setSession(verified);
    setCheckingAuthority(false);
    callbacks.current.onChange(verified.authenticated);
    callbacks.current.onSession?.(verified);
  }
  function suspendPrivateUI() {
    writeCachedBrowserSession(null);
    if (verifiedSession.current?.authenticated) {
      callbacks.current.onChange(false);
      callbacks.current.onSession?.({
        ...verifiedSession.current,
        authenticated: false,
        checkingAuthority: true,
      });
    }
    setCheckingAuthority(true);
  }
  useEffect(() => {
    let mounted = true;
    signalSource.current ||= crypto.randomUUID();
    const refresh = (options: { preserveError?: boolean; suspend?: boolean } = {}) => {
      const { preserveError = false, suspend = true } = options;
      if (mutationActive.current) {
        queuedRefresh.current = true;
        return;
      }
      // Coalesce back-to-back visibilitychange + focus events into one passive recheck.
      if (!suspend && pendingPassive.current) return;
      readController.current?.abort();
      const controller = new AbortController();
      readController.current = controller;
      pendingPassive.current = !suspend;
      const version = ++sessionVersion.current;
      if (suspend) suspendPrivateUI();
      void fetch('/api/session', { signal: controller.signal, cache: 'no-store' })
        .then(async (response) => {
          if (!response.ok)
            throw new Error('Sign-in is temporarily unavailable. Please try again.');
          const body = await response.json();
          if (!mounted || controller.signal.aborted || version !== sessionVersion.current) return;
          const current = (body.data ?? body) as BrowserSession;
          if (typeof current?.authenticated !== 'boolean')
            throw new Error('Invalid session response.');
          publishSession(current);
          if (!preserveError) setError('');
        })
        .catch(() => {
          if (!mounted || controller.signal.aborted || version !== sessionVersion.current) return;
          verifiedSession.current = null;
          writeCachedBrowserSession(null);
          setSession(null);
          setCheckingAuthority(false);
          callbacks.current.onSession?.({ authenticated: false, unavailable: true });
          callbacks.current.onChange(false);
          if (!preserveError) setError('Sign-in is temporarily unavailable. Please try again.');
        })
        .finally(() => {
          if (readController.current === controller) pendingPassive.current = false;
        });
    };
    refreshAuthority.current = refresh;
    const onFocus = () => {
      if (!document.hidden) refresh({ suspend: false });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh({ suspend: false });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === sessionSignal) refresh({ suspend: true });
    };
    const onSignal = (event: Event) => {
      if ((event as CustomEvent<{ source?: string }>).detail?.source !== signalSource.current)
        refresh({ suspend: true });
    };
    const unsubscribeBroadcast = subscribeBroadcastChannel(
      sessionChannel,
      (event: MessageEvent) => {
        if (event.data?.type === 'changed' && event.data?.source !== signalSource.current)
          refresh({ suspend: true });
      },
      {
        onHide: (event) => {
          if (!event.persisted || !readController.current) return;
          readController.current.abort();
          readController.current = null;
          pendingPassive.current = false;
        },
        onRestore: () => refresh({ suspend: false }),
      },
    );
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    window.addEventListener(sessionEvent, onSignal);
    if (verifiedSession.current) {
      callbacks.current.onChange(verifiedSession.current.authenticated);
      callbacks.current.onSession?.(verifiedSession.current);
      refresh({ suspend: false });
    } else {
      refresh({ suspend: true });
    }
    return () => {
      mounted = false;
      sessionVersion.current++;
      pendingPassive.current = false;
      readController.current?.abort();
      refreshAuthority.current = () => {};
      unsubscribeBroadcast();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(sessionEvent, onSignal);
    };
  }, [retry]);
  async function changeSession(signIn: boolean) {
    const version = ++sessionVersion.current;
    mutationActive.current = true;
    readController.current?.abort();
    suspendPrivateUI();
    setBusy(true);
    setError('');
    let failed = false;
    try {
      const response = await fetch('/api/session', {
        method: signIn ? 'POST' : 'DELETE',
        ...(signIn
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }
          : {}),
      });
      if (!response.ok)
        throw new Error(
          signIn
            ? 'This workspace key could not be connected. Check its expiry and permissions with your administrator.'
            : 'Sign-out could not be completed. Please try again.',
        );
      const body = await response.json();
      if (version !== sessionVersion.current) return;
      const current = (body.data ?? body) as BrowserSession;
      publishSession(current);
      notifyBrowserSessionChanged(signalSource.current);
    } catch (cause) {
      if (version !== sessionVersion.current) return;
      failed = true;
      setError(cause instanceof Error ? cause.message : 'Sign-in could not be completed.');
    } finally {
      mutationActive.current = false;
      setToken('');
      setBusy(false);
      if (failed || queuedRefresh.current) {
        queuedRefresh.current = false;
        refreshAuthority.current({ preserveError: failed, suspend: true });
      }
    }
  }

  const providers = session?.authProviders;
  const signInAvailable = Boolean(
    session?.oidcEnabled || providers?.oidc || providers?.github || providers?.emailOtp,
  );
  const providerLabels: string[] = [];
  if (providers?.oidc) providerLabels.push(providers.oidcLabel || 'Single sign-on');
  if (providers?.github) providerLabels.push('GitHub');
  if (providers?.emailOtp) providerLabels.push('Email code');
  const showProviderSummary =
    providerLabels.length > 1 ||
    Boolean(providers?.oidcLabel) ||
    Boolean(providers?.github) ||
    Boolean(providers?.emailOtp);
  const supportsInlineAuth =
    webEditionClient.edition === 'ee' && signInAvailable && !inlineAuthUnavailable;
  const openInlineAuth = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      !supportsInlineAuth ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.defaultPrevented
    ) {
      return;
    }
    event.preventDefault();
    setInlineAuthOpen(true);
  };

  if (compact) {
    return (
      <section className={`${styles.accessCompact} gateway-access`} aria-label="OpenGen account">
        {session?.authenticated ? (
          <div className={`${styles.connectedCompact} gateway-connected`}>
            <span className={styles.compactStatus}>
              <span className="status-dot" />{' '}
              {checkingAuthority ? 'Checking access to' : 'Connected to'}{' '}
              <strong>{session.workspaceId ?? 'your workspace'}</strong>
            </span>
            <button
              type="button"
              className={styles.compactButton}
              onClick={() => changeSession(false)}
              disabled={busy}
            >
              Sign out
            </button>
          </div>
        ) : (
          <div className={styles.compactSignedOut}>
            <div className={styles.compactBar}>
              {!session && !error && (
                <span className={styles.compactNote} role="status">
                  Checking workspace sign-in…
                </span>
              )}
              {signInAvailable && (
                <>
                  <span className={styles.compactNote}>
                    Sign in to generate privately in your workspace.
                    {webEditionClient.features.hostedLegal && (
                      <>
                        {' '}
                        <a href="/terms">
                          {legal.mode === 'draft' ? 'Terms draft' : 'Terms'}
                        </a> ·{' '}
                        <a href="/privacy">
                          {legal.mode === 'draft' ? 'Privacy draft' : 'Privacy'}
                        </a>
                      </>
                    )}
                  </span>
                  <a className={styles.compactPrimary} href={resolvedLoginUrl} rel="nofollow">
                    Sign in or create account
                  </a>
                </>
              )}
              {session && !signInAvailable && (
                <span className={styles.compactNote} role="status">
                  Account sign-in is not configured on this installation.
                </span>
              )}
            </div>
            {session && (
              <details className={styles.compactKeyDisclosure}>
                <summary>Self-hosted access with an existing workspace key</summary>
                <div className={styles.compactKeyForm}>
                  <label>
                    Workspace API key
                    <input
                      type="password"
                      autoComplete="off"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder="Your scoped workspace key"
                    />
                  </label>
                  <button
                    type="button"
                    className={styles.primary}
                    onClick={() => changeSession(true)}
                    disabled={busy || checkingAuthority || !token.trim()}
                  >
                    {busy ? 'Connecting…' : 'Connect workspace'}
                  </button>
                </div>
              </details>
            )}
          </div>
        )}
        {error && (
          <div className={styles.compactError} role="alert">
            <span>{error}</span>
            <button
              type="button"
              className={styles.compactButton}
              disabled={busy}
              onClick={() => setRetry((value) => value + 1)}
            >
              Try again
            </button>
          </div>
        )}
      </section>
    );
  }

  if (hideWhileChecking && !session && !error) {
    return null;
  }

  if (hideConnectedBar && session?.authenticated && !error) {
    return null;
  }

  return (
    <section className={`${styles.access} gateway-access`} aria-label="OpenGen account">
      {session?.authenticated ? (
        <div className={`${styles.connected} gateway-connected`}>
          <span>
            <span className="status-dot" />{' '}
            {checkingAuthority ? 'Checking access to' : 'Connected to'}{' '}
            <strong>{session.workspaceId ?? 'your workspace'}</strong>
          </span>
          <button
            className="button button-outline"
            onClick={() => changeSession(false)}
            disabled={busy}
          >
            Sign out
          </button>
        </div>
      ) : (
        <>
          <span className="eyebrow">A PLACE FOR YOUR IDEAS</span>
          <h2>Welcome to OpenGen.</h2>
          <p>One account for creating in your browser, connecting an agent and using the API.</p>
          {webEditionClient.features.hostedLegal && (
            <p className="legal-review-links">
              {legal.mode === 'published' ? (
                <>
                  Review the <a href="/terms">Terms of Service</a> and{' '}
                  <a href="/privacy">Privacy Notice</a>.
                </>
              ) : legal.mode === 'staged' ? (
                <>
                  Review the <a href="/terms">Terms of Service</a> and{' '}
                  <a href="/privacy">Privacy Notice</a>. Scheduled effective {legal.effectiveAt} —
                  not yet effective.
                </>
              ) : (
                <>
                  Review the <a href="/terms">Terms draft</a> and{' '}
                  <a href="/privacy">Privacy draft</a>. These proposals are not yet effective.
                </>
              )}
            </p>
          )}
          {!session && !error && <p role="status">Checking available sign-in…</p>}
          {signInAvailable && (
            <>
              <div className={styles.actions}>
                <a
                  className={styles.primary}
                  href={resolvedLoginUrl}
                  rel="nofollow"
                  onClick={openInlineAuth}
                >
                  Sign in or create account
                </a>
                <a className={styles.quiet} href="/docs/clients">
                  Explore agent setup ↗
                </a>
              </div>
              {showProviderSummary && (
                <p className="auth-providers-summary">Sign in with {providerLabels.join(' · ')}.</p>
              )}
              <p>
                {webEditionClient.features.billing
                  ? `First sign-in creates your account and a personal workspace. Your workspace starts with $0 credit. ${freeImages}`
                  : 'First sign-in creates your account and a personal workspace for operator-funded runs or BYOK provider keys.'}
              </p>
            </>
          )}
          {session && !signInAvailable && (
            <p role="status">
              Account sign-in is not configured on this installation yet. You can explore models and
              agent guides now. Contact your installation operator for account access.
            </p>
          )}
          {session && (
            <details>
              <summary>Self-hosted access with an existing workspace key</summary>
              <p>
                For customers who already have a scoped OpenGen workspace key. Get one from your
                workspace administrator. Installation and provider secrets belong in server
                configuration.
              </p>
              <label>
                Workspace API key
                <input
                  type="password"
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Your scoped workspace key"
                />
              </label>
              <button
                className={styles.primary}
                onClick={() => changeSession(true)}
                disabled={busy || checkingAuthority || !token.trim()}
              >
                {busy ? 'Connecting…' : 'Connect workspace'}
              </button>
              <p>The key is exchanged for an HttpOnly session and cleared from this form.</p>
            </details>
          )}
        </>
      )}
      {error && (
        <div role="alert">
          <p>{error}</p>
          <button
            className="button button-outline"
            disabled={busy}
            onClick={() => setRetry((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {supportsInlineAuth && inlineAuthOpen && (
        <InlineAuthErrorBoundary
          loginHref={resolvedLoginUrl}
          onError={() => {
            setInlineAuthOpen(false);
            setInlineAuthUnavailable(true);
          }}
        >
          <Suspense fallback={null}>
            <InlineAuthModal
              open={inlineAuthOpen}
              onClose={() => setInlineAuthOpen(false)}
              onAuthenticated={() => {
                setInlineAuthOpen(false);
                refreshAuthority.current({ suspend: false });
              }}
              loginHref={resolvedLoginUrl}
              authProviders={session?.authProviders}
              heading="Sign in to your workspace"
              contextText="Personal workspace · Pay as you go or BYOK"
              footerText="Stays on this page — your workspace opens as soon as you sign in."
              testId="app-inline-auth-modal"
            />
          </Suspense>
        </InlineAuthErrorBoundary>
      )}
    </section>
  );
}
