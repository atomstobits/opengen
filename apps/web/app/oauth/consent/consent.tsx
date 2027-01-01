'use client';
import { useCallback, useEffect, useState } from 'react';
import { mcpConnectionIdleDays, mcpConnectionMaximumDays } from '@media-router/contracts';
import { webEditionClient } from '@opengen/web-edition/client';
import { trackClientEvent } from '../../edition-analytics';
import { GatewayAccess } from '../../gateway-access';
import { useLegalPresentation } from '../../legal/presentation';
import { usePublicOrigin } from '../../public-origin';
import { CopyButton, Icon } from '../../ui';
import { DeviceCheck } from '../device/device-check';
import styles from './consent.module.css';
import { returnAddress } from './return-address';

interface View {
  /** True when the signed-in actor already approved this request and the grant is still active. */
  alreadyCompleted?: boolean;
  /** Distinguishes redeemed token exchange from an in-flight or expired code handoff. */
  completionState?: 'connected' | 'pending' | 'expired';
  /** Coarse assistant family for analytics only (never used for authorization decisions). */
  assistant?: string;
  /** `host` serves the app's details. It is null when the app registered instead. */
  client: {
    id: string;
    name: string;
    host?: string | null;
    redirectOrigin: string;
    /** The program that asks runs elsewhere and waits there. The person approves here. */
    otherDevice?: boolean;
    /** Only with `otherDevice`: the code that the program shows, for the person to compare. */
    userCode?: string;
  };
  requestedScopes: ('read' | 'generate')[];
  availableScopes: ('read' | 'generate')[];
  workspaces: {
    id: string;
    name: string;
    role: string | null;
    availableMicros?: number;
    freeOffer?: {
      remainingFreeUnits: number | null;
      modelId?: string;
      operations?: string[];
      note: string;
    };
  }[];
  resource: string;
}
function formatBalanceUsd(micros: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(micros / 1_000_000);
}
const permissionCopy = {
  read: {
    title: 'Read workspace activity',
    description: 'View jobs, balance and the model catalog.',
  },
  generate: {
    title: 'Generate images and video',
    description: 'Submit billable generations using this workspace’s credit.',
  },
};

export function McpConsent({
  requestId,
  initialNeedsLogin = false,
}: {
  requestId: string;
  initialNeedsLogin?: boolean;
}) {
  const legal = useLegalPresentation();
  const publicOrigin = usePublicOrigin();
  const canonicalMcpUrl = new URL('/mcp', publicOrigin).href;
  const [view, setView] = useState<View | null>(null),
    [workspace, setWorkspace] = useState('');
  const [selected, setSelected] = useState<('read' | 'generate')[]>([]);
  const [needsLogin, setNeedsLogin] = useState(initialNeedsLogin),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [approvedRedirect, setApprovedRedirect] = useState<string | null>(null);
  const [sessionVersion, setSessionVersion] = useState(0);
  const onSession = useCallback((authenticated: boolean) => {
    if (authenticated) setSessionVersion((value) => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setView(null);
    setError('');
    if (!/^og_req_[A-Za-z0-9_-]{43}$/.test(requestId)) {
      setError('This authorization link is invalid. Start again from your agent.');
      return;
    }
    fetch(`/api/oauth/consent?request=${encodeURIComponent(requestId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setNeedsLogin(true);
          setLoginUrl(typeof data.loginUrl === 'string' ? data.loginUrl : null);
          return;
        }
        if (response.status === 403) setNeedsLogin(true);
        if (!response.ok)
          throw new Error(
            data.error_description ?? data.error?.message ?? 'Authorization could not be loaded.',
          );
        setNeedsLogin(false);
        setView(data);
        setWorkspace(data.workspaces[0]?.id ?? '');
        setSelected(data.availableScopes);
        if (!data.alreadyCompleted) {
          trackClientEvent('mcp_oauth_consent_viewed', {
            scopes: Array.isArray(data.availableScopes) ? data.availableScopes.join(',') : '',
            ...(typeof data.assistant === 'string' && data.assistant
              ? { assistant: data.assistant }
              : {}),
            workspace_count: Array.isArray(data.workspaces) ? data.workspaces.length : 0,
          });
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Authorization is unavailable.');
      });
    return () => controller.abort();
  }, [requestId, sessionVersion]);
  async function decide(approve: boolean) {
    if (!view || !workspace || (approve && !selected.length)) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/oauth/consent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, workspaceId: workspace, scopes: selected, approve }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error_description ?? 'Authorization could not be completed.');
      const target = returnAddress(result.redirectTo, view.client, window.location.origin);
      if (approve && !view.client.otherDevice) {
        setApprovedRedirect(target.href);
      }
      window.location.assign(target.href);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Authorization could not be completed.');
      setBusy(false);
    }
  }
  const appName = view ? (view.client.host ?? view.client.name) : '';
  // Only an address on this computer may use plain HTTP.
  const isLocal = Boolean(view?.client.redirectOrigin.startsWith('http://'));
  // Some hosts serve files that anyone can publish. A host speaks for the app only when the sign-in
  // also returns there. A program on this computer has a warning of its own.
  const isConfirmed = Boolean(
    view?.client.host &&
    (isLocal || new URL(view.client.redirectOrigin).hostname === view.client.host),
  );
  const selectedWorkspace = view?.workspaces.find((item) => item.id === workspace);
  const selectedBalanceMicros =
    typeof selectedWorkspace?.availableMicros === 'number'
      ? selectedWorkspace.availableMicros
      : null;
  const workspaceFreeOffer = selectedWorkspace?.freeOffer;
  const remainingFreeUnits =
    typeof workspaceFreeOffer?.remainingFreeUnits === 'number'
      ? workspaceFreeOffer.remainingFreeUnits
      : null;
  const hasFreeStarter = remainingFreeUnits !== null && remainingFreeUnits > 0;
  const starterPrompt =
    'Use OpenGen to generate a free starter image of coffee dripping through a ceramic dripper in warm morning light.';
  const hasSingleWorkspace = Boolean(view && view.workspaces.length === 1 && selectedWorkspace);
  const isActiveConsent = Boolean(view && !view.alreadyCompleted);
  const canRead = selected.includes('read');
  const canGenerate = selected.includes('generate');
  const canGenerateInClient = view?.alreadyCompleted
    ? view.availableScopes.includes('generate')
    : canGenerate;
  const showStarterPrompt = hasFreeStarter && canGenerateInClient;
  const needsFunding = selectedBalanceMicros === 0 && canGenerate;
  const showBilling = webEditionClient.features.billing;
  const rawMinTopUpCents = webEditionClient.quickTopUp?.minAmountCents;
  const minTopUpCents =
    typeof rawMinTopUpCents === 'number' &&
    Number.isFinite(rawMinTopUpCents) &&
    rawMinTopUpCents > 0
      ? Math.round(rawMinTopUpCents)
      : 500;
  const minTopUpAmount =
    minTopUpCents % 100 === 0 ? String(minTopUpCents / 100) : (minTopUpCents / 100).toFixed(2);
  const billingHref = workspace
    ? `/billing?workspace=${encodeURIComponent(workspace)}&source=mcp&topup=1&amount=${minTopUpAmount}`
    : `/billing?source=mcp&topup=1&amount=${minTopUpAmount}`;
  const generateSummaryPhrase = hasFreeStarter
    ? `run your ${remainingFreeUnits} free starter ${remainingFreeUnits === 1 ? 'image' : 'images'} ($0) and pay-as-you-go generations using this workspace’s credit`
    : 'submit paid generations using this workspace’s credit';
  const permissionSummaryText =
    canRead && canGenerate
      ? `Allows ${appName} to view workspace activity & models and ${generateSummaryPhrase}.`
      : canRead
        ? `Allows ${appName} to view jobs, balance, and the model catalog (read-only).`
        : canGenerate
          ? `Allows ${appName} to ${generateSummaryPhrase}.`
          : 'Select at least one permission below to connect.';
  const endpointTroubleshooting = (
    <div className={styles.endpointBox} data-testid="oauth-canonical-mcp-endpoint">
      <span className={styles.eyebrow}>Canonical MCP endpoint</span>
      <div className={styles.endpointRow}>
        <code>{canonicalMcpUrl}</code>
        <CopyButton
          text={canonicalMcpUrl}
          label="Copy"
          ariaLabel="Copy MCP endpoint URL"
          manualCopyLabel="Canonical MCP endpoint URL"
          className={styles.endpointCopy}
        />
      </div>
      <p className={styles.endpointNote}>
        If your client asks to authorize again, verify the connector URL ends with /mcp (not /mpc or
        the bare domain).
      </p>
    </div>
  );
  return (
    <main className={styles.page} aria-labelledby="consent-title">
      <div className={styles.layout}>
        <header className={styles.intro}>
          <a className={styles.brand} href="/">
            <img src="/brand/opengen-wordmark-on-dark.svg" width="142" height="34" alt="OpenGen" />
          </a>
          <span className={styles.eyebrow}>Agent connection</span>
          <h1 id="consent-title">Connect your agent.</h1>
          <p>
            {isActiveConsent && hasSingleWorkspace
              ? 'Review what this app can do in your OpenGen workspace.'
              : 'Choose a workspace, then review what this app can do on your behalf.'}
          </p>
        </header>

        <div className={styles.introMeta}>
          <div className={styles.assurance}>
            <span className={styles.assuranceMark} aria-hidden="true">
              <Icon name="check" size={15} />
            </span>
            <span>
              Your provider credentials stay on OpenGen. You can revoke access in Connected apps.
            </span>
          </div>
          {isActiveConsent ? (
            <details
              className={styles.troubleshootDetails}
              data-testid="oauth-endpoint-troubleshooting"
            >
              <summary>Connection troubleshooting</summary>
              {endpointTroubleshooting}
            </details>
          ) : (
            endpointTroubleshooting
          )}
        </div>

        <div className={styles.request}>
          {needsLogin && (
            <section className={styles.card} aria-labelledby="sign-in-title">
              <span className={styles.eyebrow}>Account access</span>
              <h2 id="sign-in-title">Sign in to continue</h2>
              {webEditionClient.features.hostedLegal && (
                <p className="legal-review-links">
                  {legal.mode === 'published' ? (
                    <>
                      Review our <a href="/terms">Terms of Service</a> and{' '}
                      <a href="/privacy">Privacy Notice</a>.
                    </>
                  ) : legal.mode === 'staged' ? (
                    <>
                      Policies: <a href="/terms">Terms of Service</a> and{' '}
                      <a href="/privacy">Privacy Notice</a>. Scheduled effective {legal.effectiveAt}{' '}
                      — not yet effective.
                    </>
                  ) : (
                    <>
                      Proposed policies: <a href="/terms">Terms</a> and{' '}
                      <a href="/privacy">Privacy</a>. Not yet effective.
                    </>
                  )}
                </p>
              )}
              {loginUrl ? (
                <a className="button button-dark" href={loginUrl}>
                  Sign in with your account
                </a>
              ) : (
                <p>Connect a scoped workspace key to continue on this installation.</p>
              )}
              <details className={styles.fallback}>
                <summary>Connect a self-hosted workspace key</summary>
                <GatewayAccess
                  onChange={onSession}
                  loginUrl={`/oauth/login?request=${encodeURIComponent(requestId)}`}
                />
              </details>
            </section>
          )}
          {view &&
            view.alreadyCompleted &&
            (() => {
              const completionState = view.completionState ?? 'connected';
              return (
                <section
                  className={`${styles.card} og-private-content`}
                  data-og-private="true"
                  data-testid="oauth-already-connected"
                  data-completion-state={completionState}
                  aria-label="Agent authorization"
                >
                  <div className={styles.client}>
                    <span className={styles.clientMark} aria-hidden="true">
                      {completionState === 'expired' ? (
                        appName.trim().slice(0, 1).toUpperCase() || 'A'
                      ) : (
                        <Icon name="check" size={24} />
                      )}
                    </span>
                    <div>
                      <span className={styles.eyebrow}>
                        {completionState === 'expired'
                          ? 'Connection incomplete'
                          : completionState === 'pending'
                            ? 'Authorization approved'
                            : 'Already connected'}
                      </span>
                      <h2>{appName}</h2>
                      {view.client.host && (
                        <p className={styles.origin}>
                          App name: <bdi>{view.client.name}</bdi>
                        </p>
                      )}
                      <p className={styles.origin}>Client origin: {view.client.redirectOrigin}</p>
                    </div>
                  </div>
                  {completionState === 'expired' ? (
                    <p>
                      <strong>Authorization expired before your agent finished connecting.</strong>{' '}
                      You approved this request
                      {selectedWorkspace ? ` for ${selectedWorkspace.name}` : ''}, but {appName} did
                      not finish exchanging its code in time. Start the connection again from{' '}
                      {appName}.
                    </p>
                  ) : completionState === 'pending' ? (
                    <p>
                      <strong>Authorization approved — waiting for your agent.</strong> Return to{' '}
                      {appName} to finish connecting
                      {selectedWorkspace ? ` to ${selectedWorkspace.name}` : ''}. If it did not
                      finish connecting, start again from {appName}.
                    </p>
                  ) : (
                    <p>
                      <strong>Already connected — return to your agent.</strong> This authorization
                      request was already approved
                      {selectedWorkspace ? ` for ${selectedWorkspace.name}` : ''}. You can manage or
                      revoke access anytime in Connected apps.
                    </p>
                  )}
                  {showStarterPrompt && completionState !== 'expired' && (
                    <div className={styles.starterPromptBox} data-testid="oauth-starter-prompt">
                      <span className={styles.eyebrow}>
                        Try your {remainingFreeUnits} free starter{' '}
                        {remainingFreeUnits === 1 ? 'image' : 'images'} in {appName}
                      </span>
                      <div className={styles.endpointRow}>
                        <code>{starterPrompt}</code>
                        <CopyButton
                          text={starterPrompt}
                          label="Copy prompt"
                          ariaLabel="Copy starter prompt"
                          manualCopyLabel="Starter prompt"
                          className={styles.endpointCopy}
                        />
                      </div>
                    </div>
                  )}
                  {hasFreeStarter && !canGenerateInClient && completionState !== 'expired' && (
                    <p className={styles.note} data-testid="oauth-readonly-reauth-note">
                      This connection has read-only access. Reauthorize with Generate permission
                      from {appName} to run your {remainingFreeUnits} free starter{' '}
                      {remainingFreeUnits === 1 ? 'image' : 'images'} in chat, or try them in
                      Playground.
                    </p>
                  )}
                  <div className={styles.fundingLinks}>
                    {completionState === 'expired' ? (
                      <>
                        <a href="/docs/clients" className="button button-dark">
                          Setup guides
                        </a>
                        <a href="/app/keys" className="button button-outline">
                          Connected apps
                        </a>
                      </>
                    ) : showBilling &&
                      selectedBalanceMicros === 0 &&
                      completionState === 'connected' ? (
                      hasFreeStarter ? (
                        <>
                          <a href="/playground" className="button button-dark">
                            Try a free image
                          </a>
                          <a href={billingHref} className="button button-outline">
                            Add ${minTopUpAmount} credit
                          </a>
                          <a href="/app/keys" className={styles.secondaryLink}>
                            Connected apps
                          </a>
                        </>
                      ) : (
                        <>
                          <a href={billingHref} className="button button-dark">
                            Add ${minTopUpAmount} credit
                          </a>
                          <a href="/app/keys" className="button button-outline">
                            Connected apps
                          </a>
                          <a href="/playground" className={styles.secondaryLink}>
                            Try a free model
                          </a>
                        </>
                      )
                    ) : (
                      <>
                        <a href="/app/keys" className="button button-dark">
                          Connected apps
                        </a>
                        <a href="/playground" className="button button-outline">
                          Open Playground
                        </a>
                      </>
                    )}
                  </div>
                </section>
              );
            })()}
          {view && !view.alreadyCompleted && (
            <section
              className={`${styles.card} og-private-content`}
              data-og-private="true"
              aria-label="Agent authorization"
            >
              {view.client.otherDevice && <DeviceCheck userCode={view.client.userCode} />}
              <div className={styles.client}>
                <span className={styles.clientMark} aria-hidden="true">
                  {appName.trim().slice(0, 1).toUpperCase() || 'A'}
                </span>
                <div>
                  <span className={styles.eyebrow}>Requesting access</span>
                  <h2>{appName}</h2>
                  {view.client.host && (
                    <p className={styles.origin}>
                      App name: <bdi>{view.client.name}</bdi>
                    </p>
                  )}
                  <p className={styles.origin}>Client origin: {view.client.redirectOrigin}</p>
                </div>
              </div>
              {!isConfirmed && (
                <p className={styles.note}>
                  This app chose its own name. OpenGen has not confirmed who runs it.
                </p>
              )}
              {isLocal && !view.client.otherDevice && (
                <p className={styles.note}>
                  It returns to a program on this computer. Continue only if you just started it.
                </p>
              )}
              {hasSingleWorkspace && selectedWorkspace ? (
                <div className={styles.singleWorkspace} data-testid="oauth-single-workspace">
                  <span className={styles.singleWorkspaceLabel}>Workspace</span>
                  <strong>
                    {selectedWorkspace.name}
                    {selectedBalanceMicros !== null
                      ? ` · ${formatBalanceUsd(selectedBalanceMicros)}`
                      : ''}
                  </strong>
                </div>
              ) : (
                <div className={styles.workspace}>
                  <label htmlFor="consent-workspace">Workspace</label>
                  <select
                    id="consent-workspace"
                    value={workspace}
                    disabled={busy}
                    onChange={(event) => {
                      setWorkspace(event.target.value);
                    }}
                  >
                    {view.workspaces.length === 0 && (
                      <option value="">No workspaces available</option>
                    )}
                    {view.workspaces.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.role ?? 'workspace key'}
                        {typeof item.availableMicros === 'number'
                          ? ` · ${formatBalanceUsd(item.availableMicros)}`
                          : ''}
                        )
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {needsFunding && !approvedRedirect && (
                <div className={styles.fundingCallout} data-testid="oauth-zero-balance-callout">
                  <p>
                    {hasFreeStarter ? (
                      <>
                        <strong>
                          {remainingFreeUnits} free starter{' '}
                          {remainingFreeUnits === 1 ? 'image' : 'images'} included ($0.00 needed to
                          start).
                        </strong>{' '}
                        {workspaceFreeOffer!.note} Add credit or BYOK anytime afterward for video
                        and other models.
                      </>
                    ) : (
                      <>
                        <strong>No credit needed to connect ($0.00 balance).</strong>{' '}
                        {workspaceFreeOffer?.note
                          ? workspaceFreeOffer.note
                          : showBilling
                            ? 'Free starter generations are included for verified Google & GitHub accounts, or add credit / BYOK anytime afterward.'
                            : 'Connect BYOK keys or request operator credit anytime afterward.'}
                      </>
                    )}
                  </p>
                </div>
              )}
              {approvedRedirect && (
                <div
                  className={styles.fundingCallout}
                  role="status"
                  data-testid="oauth-approved-handoff"
                >
                  <p>
                    <strong>Authorized {appName}.</strong> Returning to your agent…{' '}
                    {showStarterPrompt
                      ? `Try your ${remainingFreeUnits} free starter ${remainingFreeUnits === 1 ? 'image' : 'images'} in ${appName} right away, or add credit anytime for video and other models.`
                      : hasFreeStarter && !canGenerateInClient
                        ? `This connection has read-only access — reauthorize with Generate permission from ${appName} to run your ${remainingFreeUnits} free starter ${remainingFreeUnits === 1 ? 'image' : 'images'} in chat, or try them in Playground.`
                        : showBilling
                          ? `Need credit to start generating? Add $${minTopUpAmount} credit or try a free model in Playground.`
                          : 'Ready to test? Open Playground or configure BYOK provider keys.'}
                  </p>
                  {showStarterPrompt && (
                    <div className={styles.starterPromptBox} data-testid="oauth-starter-prompt">
                      <span className={styles.eyebrow}>First prompt to try in {appName}</span>
                      <div className={styles.endpointRow}>
                        <code>{starterPrompt}</code>
                        <CopyButton
                          text={starterPrompt}
                          label="Copy prompt"
                          ariaLabel="Copy starter prompt"
                          manualCopyLabel="Starter prompt"
                          className={styles.endpointCopy}
                        />
                      </div>
                    </div>
                  )}
                  <div className={styles.fundingLinks}>
                    <a href={approvedRedirect} className="button button-dark">
                      Return to {appName}
                    </a>
                    {showBilling && (
                      <a
                        href={billingHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="button button-outline"
                      >
                        Add ${minTopUpAmount} credit
                      </a>
                    )}
                    <a
                      href="/playground"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.secondaryLink}
                    >
                      Try a free model
                    </a>
                  </div>
                </div>
              )}
              <div className={styles.permissionSummary} data-testid="oauth-permissions-summary">
                <p>{permissionSummaryText}</p>
                <details
                  className={styles.permissionsDetails}
                  data-testid="oauth-customize-permissions"
                >
                  <summary>Customize permissions</summary>
                  <fieldset className={styles.permissions} disabled={busy}>
                    <legend className={styles.srOnly}>Permissions</legend>
                    {view.requestedScopes.map((scope) => (
                      <label className={styles.permission} key={scope}>
                        <input
                          type="checkbox"
                          checked={selected.includes(scope)}
                          disabled={!view.availableScopes.includes(scope)}
                          onChange={(event) => {
                            setSelected((values) =>
                              event.target.checked
                                ? [...values, scope]
                                : values.filter((value) => value !== scope),
                            );
                          }}
                        />
                        <span>
                          <strong>{permissionCopy[scope].title}</strong>
                          <small>
                            {scope === 'generate' && hasFreeStarter
                              ? 'Run your free starter images ($0) and pay-as-you-go generations using this workspace’s credit.'
                              : permissionCopy[scope].description}
                          </small>
                        </span>
                        {scope === 'generate' && hasFreeStarter && (
                          <span className={styles.freeBadge} data-testid="oauth-free-starter-badge">
                            {remainingFreeUnits} free included
                          </span>
                        )}
                      </label>
                    ))}
                  </fieldset>
                </details>
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  className="button button-outline"
                  onClick={() => decide(false)}
                  disabled={busy || !workspace}
                >
                  Deny
                </button>
                <button
                  type="button"
                  className="button button-dark"
                  onClick={() => decide(true)}
                  disabled={busy || !workspace || !selected.length}
                >
                  Connect {appName} <Icon name="arrow" size={16} />
                </button>
              </div>
              <p className={styles.note}>
                Workspace budgets and regional restrictions still apply. This connection ends after{' '}
                {mcpConnectionIdleDays} days without use, and at the latest{' '}
                {mcpConnectionMaximumDays} days from now.
              </p>
            </section>
          )}
          {!view && !needsLogin && !error && (
            <section
              className={`${styles.card} ${styles.cardLoading}`}
              aria-busy="true"
              data-testid="oauth-consent-loading"
            >
              <p role="status">Loading authorization…</p>
              <div className={styles.loadingBlock} aria-hidden="true" />
              <div className={styles.loadingBlock} aria-hidden="true" />
              <div className={styles.loadingBlockShort} aria-hidden="true" />
            </section>
          )}
          {error && (
            <p className="error-notice" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
