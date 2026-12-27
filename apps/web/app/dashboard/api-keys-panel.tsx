'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { catalog } from '@media-router/catalog';
import {
  keyScopes as permissionScopes,
  lifecycleLabel,
  type RoutingPolicy,
} from '@media-router/contracts';
import { webEditionClient } from '@opengen/web-edition/client';
import { AppLink, Icon } from '../ui';
import { notifyBrowserSessionChanged } from '../gateway-access';
import { usePublicOrigin } from '../public-origin';
import { formatDisclosedRegion, formatRegionList, isDisclosedRegion } from '../route-identity';
import { ApiResponseError, readApiJson, requiresBrowserSessionRevalidation } from './api-response';
import {
  hasWorkspaceAuthority,
  moneyMicros,
  privateWorkspaceHeaders,
  type PrivateWorkspaceAuthority,
} from './activity-view';
import { KeyGovernanceEditor, type GovernanceKey } from '../governance/key-editor';
import { PolicyGovernanceEditor, type GovernancePolicy } from '../governance/policy-editor';
import { CreatedKeyDialog } from './created-key-dialog';
import { copyFirstCommand, firstKeyRequest, type FirstCopy } from './first-key';
import { FirstKeyStart } from './first-key-start';
import type { KeyProfile } from './first-request';
import { useFirstRequest } from './first-request-panel';
import { connectionExpiry } from './connection-expiry';
import { isTimestampExpired, useDialogFocus } from './dialog-focus';
import consoleStyles from './console.module.css';
import styles from './settings-console.module.css';

type ApiKey = {
  id: string;
  name: string;
  scopes: string[];
  policy_id: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type GovernanceKeyRow = {
  id: string;
  name: string;
  secretVersion: number;
  monthlyCapMicros: number | null;
  revokedAt: string | null;
  expiresAt: string | null;
  coverageStartedAt?: string | null;
  admissionMonth?: string | null;
  grossDebitMicros?: number | null;
  heldMicros?: number | null;
  legacyCoverage?: string | null;
};

type SavedPolicy = {
  id: string;
  name: string;
  policy: RoutingPolicy;
  max_cost_micros: string | null;
};

type OAuthGrant = {
  id: string;
  client_name: string;
  scopes: string[];
  resource?: string | null;
  created_at: string;
  expires_at: string;
  ends_with_key?: boolean;
  revoked_at: string | null;
};

function formatGrantAudience(resource?: string | null): string | null {
  if (!resource) return null;
  try {
    return new URL(resource).pathname || resource;
  } catch {
    return resource;
  }
}

type ScopePreset = 'api' | 'readonly' | 'custom';

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

function mapGovernanceKey(row: GovernanceKeyRow): GovernanceKey | null {
  if (
    !row ||
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    !isAmount(row.secretVersion) ||
    row.secretVersion < 1 ||
    (row.monthlyCapMicros !== null && !isAmount(row.monthlyCapMicros)) ||
    (row.revokedAt !== null && !isDate(row.revokedAt)) ||
    (row.expiresAt != null && !isDate(row.expiresAt))
  ) {
    return null;
  }
  const coverage =
    isDate(row.coverageStartedAt) && row.legacyCoverage === 'since_cutover'
      ? { since: row.coverageStartedAt, legacyUsageUnknown: true }
      : null;
  const month =
    coverage &&
    typeof row.admissionMonth === 'string' &&
    /^\d{4}-\d{2}-01$/.test(row.admissionMonth) &&
    isAmount(row.grossDebitMicros) &&
    isAmount(row.heldMicros)
      ? {
          utcMonth: row.admissionMonth.slice(0, 7),
          settledMicros: row.grossDebitMicros,
          heldMicros: row.heldMicros,
        }
      : null;
  return {
    id: row.id,
    name: row.name,
    secretVersion: row.secretVersion,
    monthlyCapMicros: row.monthlyCapMicros,
    revokedAt: row.revokedAt,
    expiresAt: row.expiresAt ?? null,
    coverage,
    month,
  };
}

function shortDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function summarizeScopes(scopes: readonly string[]): string[] {
  if (scopes.length === 2 && scopes.includes('read') && scopes.includes('generate')) {
    return ['API (read · generate)'];
  }
  return [...scopes];
}

export interface ApiKeysConsoleProps {
  workspaceId?: string | null;
  recoveryScope?: string | null;
  permissions?: readonly string[];
}

export function ApiKeysConsole(props: ApiKeysConsoleProps) {
  const authority = {
    workspaceId: props.workspaceId ?? null,
    recoveryScope: props.recoveryScope,
  };
  if (!hasWorkspaceAuthority(authority)) {
    return (
      <p className="detail-note" role="status">
        Verify workspace access before loading API keys.
      </p>
    );
  }
  return (
    <ApiKeysInner
      key={JSON.stringify([
        authority.workspaceId,
        authority.recoveryScope,
        [...(props.permissions ?? [])].sort(),
      ])}
      workspaceId={authority.workspaceId}
      recoveryScope={authority.recoveryScope}
      permissions={props.permissions ?? []}
    />
  );
}

function ApiKeysInner({
  workspaceId,
  recoveryScope,
  permissions,
}: {
  workspaceId: string;
  recoveryScope: string;
  permissions: readonly string[];
}) {
  const authority: PrivateWorkspaceAuthority = { workspaceId, recoveryScope };
  const canManageKeys = permissions.includes('keys:write');
  const canManagePolicies = permissions.includes('policies:write');
  const canRead = permissions.includes('read');
  const allowedScopes = permissionScopes.filter((scope) => permissions.includes(scope));

  const active = useRef(true);
  const mutation = useRef<AbortController | null>(null);
  const sessionRevalidated = useRef(false);
  useEffect(() => {
    active.current = true;
    sessionRevalidated.current = false;
    return () => {
      active.current = false;
      mutation.current?.abort();
    };
  }, []);

  const request = useCallback(
    async <T,>(path: string, method = 'GET', input?: unknown, signal?: AbortSignal): Promise<T> => {
      if (!active.current) throw new DOMException('Workspace authority changed.', 'AbortError');
      const pending = signal ?? mutation.current?.signal;
      const response = await fetch(path, {
        method,
        cache: 'no-store',
        signal: pending,
        headers: {
          ...privateWorkspaceHeaders(authority),
          ...(input === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      });
      const value = await readApiJson<T>(response, 'The gateway could not complete this request.', {
        signal: pending,
        onError: ({ status, code }) => {
          if (
            active.current &&
            !sessionRevalidated.current &&
            requiresBrowserSessionRevalidation({ status, code })
          ) {
            sessionRevalidated.current = true;
            notifyBrowserSessionChanged();
          }
        },
      });
      pending?.throwIfAborted();
      if (!active.current) throw new DOMException('Workspace authority changed.', 'AbortError');
      return value;
    },
    [workspaceId, recoveryScope],
  );

  const [section, setSection] = useState<'keys' | 'policies'>(() =>
    canManageKeys || !canManagePolicies ? 'keys' : 'policies',
  );
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [keysLoaded, setKeysLoaded] = useState(false);
  const [govKeys, setGovKeys] = useState<Record<string, GovernanceKey>>({});
  const [govKeysState, setGovKeysState] = useState<'loading' | 'loaded' | 'error'>(() =>
    canManageKeys ? 'loading' : 'loaded',
  );
  const [govKeysError, setGovKeysError] = useState('');
  const [policies, setPolicies] = useState<SavedPolicy[]>([]);
  const [govPolicies, setGovPolicies] = useState<GovernancePolicy[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [grants, setGrants] = useState<OAuthGrant[]>([]);
  const [loading, setLoading] = useState(true);
  const [grantsLoading, setGrantsLoading] = useState(canRead);
  const [grantsError, setGrantsError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revokingGrantId, setRevokingGrantId] = useState('');
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);

  // Create API key modal state
  const [createKeyOpen, setCreateKeyOpen] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [scopePreset, setScopePreset] = useState<ScopePreset>('api');
  const [keyScopes, setKeyScopes] = useState<string[]>(() =>
    ['read', 'generate'].filter((scope) => permissions.includes(scope)),
  );
  const [keyPolicy, setKeyPolicy] = useState('');
  const [expiryDays, setExpiryDays] = useState('30');
  const [expiresAt, setExpiresAt] = useState('');
  const [createdKeyId, setCreatedKeyId] = useState('');
  const [createdKey, setCreatedKey] = useState('');
  const [createdKeyName, setCreatedKeyName] = useState('');
  const [firstRequestKey, setFirstRequestKey] = useState<{
    id: string;
    profile?: KeyProfile;
    /** Made with one press, so the page already asked what this key can run, and copies that. */
    copying?: FirstCopy;
  } | null>(null);

  // The first key takes one press. The page asks what it could run before that, with the session.
  const publicOrigin = usePublicOrigin();
  const offerFirstKey =
    canManageKeys &&
    canRead &&
    permissions.includes('generate') &&
    section === 'keys' &&
    keysLoaded &&
    keys.length === 0;
  const firstRequest = useFirstRequest(offerFirstKey, authority);

  // Manage existing key modal (Governance editor)
  const [managingKeyId, setManagingKeyId] = useState<string | null>(null);
  const mountedGovEditorKeyIdRef = useRef<string | null>(null);
  const [rotatingKeyId, setRotatingKeyId] = useState<string | null>(null);

  // Routing profile modal state
  const [createPolicyOpen, setCreatePolicyOpen] = useState(false);
  const [policyName, setPolicyName] = useState('');
  const [preference, setPreference] = useState<RoutingPolicy['preference']>('cost');
  const [regions, setRegions] = useState<string[]>([]);
  const [maxCost, setMaxCost] = useState('');
  const [managingPolicyId, setManagingPolicyId] = useState<string | null>(null);

  const createKeyDialogRef = useRef<HTMLDivElement | null>(null);
  const manageKeyDialogRef = useRef<HTMLDivElement | null>(null);
  const createPolicyDialogRef = useRef<HTMLDivElement | null>(null);
  const managePolicyDialogRef = useRef<HTMLDivElement | null>(null);
  const keysTabRef = useRef<HTMLButtonElement | null>(null);
  const policiesTabRef = useRef<HTMLButtonElement | null>(null);
  const addKeyButtonRef = useRef<HTMLButtonElement | null>(null);

  const endpointRegions = [
    ...new Set(catalog.deployments.map((item) => item.endpointRegion).filter(isDisclosedRegion)),
  ].sort((left, right) =>
    (formatDisclosedRegion(left) ?? left).localeCompare(formatDisclosedRegion(right) ?? right),
  );

  const catalogModels = catalog.models.map(({ id, name, lifecycle }) => ({
    id,
    name: lifecycle ? `${name} (${lifecycleLabel(lifecycle)})` : name,
  }));
  const catalogProviders = catalog.providers.map(({ id, name }) => ({ id, name }));

  // Load keys, governance metadata, policies, and OAuth grants
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const tasks: Promise<void>[] = [];

    if (canManageKeys) {
      setGovKeysState('loading');
      setGovKeysError('');
      tasks.push(
        request<ApiKey[]>('/api/keys', 'GET', undefined, controller.signal).then((list) => {
          if (cancelled) return;
          setKeys(Array.isArray(list) ? list : []);
          setKeysLoaded(true);
        }),
      );
      tasks.push(
        request<GovernanceKeyRow[]>('/api/governance/keys', 'GET', undefined, controller.signal)
          .then((rows) => {
            if (cancelled) return;
            if (!Array.isArray(rows)) {
              setGovKeys({});
              setGovKeysState('error');
              setGovKeysError('Monthly cap and rotation metadata could not be verified.');
              return;
            }
            const next: Record<string, GovernanceKey> = {};
            for (const row of rows) {
              const mapped = mapGovernanceKey(row);
              if (mapped) next[mapped.id] = mapped;
            }
            setGovKeys(next);
            setGovKeysState('loaded');
          })
          .catch((cause) => {
            if (cancelled) return;
            setGovKeys({});
            setGovKeysState('error');
            setGovKeysError(
              cause instanceof ApiResponseError
                ? cause.message
                : 'Monthly cap and rotation metadata could not be loaded.',
            );
          }),
      );
    }

    if ((canManageKeys || canManagePolicies) && canRead) {
      tasks.push(
        request<SavedPolicy[]>('/api/policies', 'GET', undefined, controller.signal).then(
          (list) => {
            if (!cancelled) setPolicies(Array.isArray(list) ? list : []);
          },
        ),
      );
      if (canManagePolicies) {
        tasks.push(
          request<GovernancePolicy[]>(
            `/api/governance/policies?includeArchived=${includeArchived}`,
            'GET',
            undefined,
            controller.signal,
          )
            .then((list) => {
              if (!cancelled) setGovPolicies(Array.isArray(list) ? list : []);
            })
            .catch(() => {
              // Optional governance policies degrade cleanly
            }),
        );
      }
    }

    if (canRead) {
      setGrantsLoading(true);
      setGrantsError('');
      tasks.push(
        request<OAuthGrant[]>('/api/oauth/grants', 'GET', undefined, controller.signal)
          .then((list) => {
            if (!cancelled) setGrants(Array.isArray(list) ? list : []);
          })
          .catch((cause) => {
            if (cancelled) return;
            setGrants([]);
            setGrantsError(
              cause instanceof ApiResponseError
                ? cause.message
                : 'Authorized apps could not be loaded. Try refreshing.',
            );
          })
          .finally(() => {
            if (!cancelled) setGrantsLoading(false);
          }),
      );
    }

    Promise.all(tasks)
      .catch((cause) => {
        if (!cancelled) {
          setError(
            cause instanceof ApiResponseError
              ? cause.message
              : 'API keys could not be loaded. Try refreshing.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [canManageKeys, canManagePolicies, canRead, includeArchived, refresh, request]);

  async function act(operation: () => Promise<void>, inModal = false) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError('');
    setModalError('');
    setNotice('');
    try {
      await operation();
      if (!active.current || controller.signal.aborted) return;
      setRefresh((n) => n + 1);
    } catch (cause) {
      if (active.current && !controller.signal.aborted) {
        const message = cause instanceof Error ? cause.message : 'Action could not be completed.';
        if (inModal) setModalError(message);
        else setError(message);
      }
    } finally {
      mutation.current = null;
      if (active.current) setBusy(false);
    }
  }

  /** Only a press may call this: it makes a key, and the browser copies only inside a press. */
  function createFirstKey() {
    void act(async () => {
      const { state, latest } = firstRequest;
      const key = request<ApiKey & { token: string }>('/api/keys', 'POST', firstKeyRequest());
      const copying = new AbortController();
      const done = copyFirstCommand({
        key,
        answer: latest(),
        shown: state.status === 'ready' ? state.first : null,
        origin: publicOrigin,
        signal: copying.signal,
      });
      const { id, name, token } = await key;
      setFirstRequestKey({ id, copying: { done, stop: () => copying.abort() } });
      setCreatedKeyId(id);
      setCreatedKeyName(name);
      setCreatedKey(token);
    });
  }

  function applyScopePreset(preset: ScopePreset) {
    setScopePreset(preset);
    if (preset === 'api') {
      setKeyScopes(['read', 'generate'].filter((scope) => permissions.includes(scope)));
    } else if (preset === 'readonly') {
      setKeyScopes(['read'].filter((scope) => permissions.includes(scope)));
    }
  }

  async function revokeGrant(id: string) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setRevokingGrantId(id);
    setError('');
    setNotice('');
    try {
      await request<unknown>(
        `/api/oauth/grants/${encodeURIComponent(id)}`,
        'DELETE',
        undefined,
        controller.signal,
      );
      if (!active.current) return;
      setNotice(
        'App authorization revoked. Connect again from Agents & AI Tools if you need access later.',
      );
      setRefresh((n) => n + 1);
    } catch (cause) {
      if (active.current && !controller.signal.aborted) {
        setError(
          cause instanceof ApiResponseError
            ? cause.message
            : 'Authorization could not be revoked. Please try again.',
        );
      }
    } finally {
      mutation.current = null;
      if (active.current) setRevokingGrantId('');
    }
  }

  const managedGovKey = managingKeyId ? (govKeys[managingKeyId] ?? null) : null;
  const managedGovPolicy = managingPolicyId
    ? (govPolicies.find((item) => item.id === managingPolicyId) ?? null)
    : null;
  const nowMs = Date.now();
  const activeKeyCount = keys.filter(
    (item) => !item.revoked_at && !isTimestampExpired(item.expires_at, nowMs),
  ).length;
  const activeGrantCount = grants.filter(
    (item) => !item.revoked_at && !isTimestampExpired(item.expires_at, nowMs, true),
  ).length;

  useDialogFocus({
    open: createKeyOpen,
    dialogRef: createKeyDialogRef,
    canClose: !busy,
    onClose: () => {
      setCreateKeyOpen(false);
      setModalError('');
    },
  });

  useDialogFocus({
    open: Boolean(managedGovKey),
    dialogRef: manageKeyDialogRef,
    canClose: !rotatingKeyId,
    onClose: () => setManagingKeyId(null),
  });

  useDialogFocus({
    open: createPolicyOpen,
    dialogRef: createPolicyDialogRef,
    canClose: !busy,
    onClose: () => {
      setCreatePolicyOpen(false);
      setModalError('');
    },
  });

  useDialogFocus({
    open: Boolean(managedGovPolicy),
    dialogRef: managePolicyDialogRef,
    canClose: !busy,
    onClose: () => setManagingPolicyId(null),
  });

  return (
    <div className={styles.stack}>
      {(canManageKeys || canManagePolicies) && (
        <div className={styles.toolbar}>
          {canManageKeys && canManagePolicies ? (
            <div className={styles.segmented} role="tablist" aria-label="API key sections">
              <button
                ref={keysTabRef}
                type="button"
                role="tab"
                aria-selected={section === 'keys'}
                tabIndex={section === 'keys' ? 0 : -1}
                className={
                  section === 'keys' ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn
                }
                onClick={() => {
                  setSection('keys');
                  setError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    setSection('policies');
                    setError('');
                    policiesTabRef.current?.focus();
                  }
                }}
              >
                API keys
                <span className={styles.segCount}>{activeKeyCount}</span>
              </button>
              <button
                ref={policiesTabRef}
                type="button"
                role="tab"
                aria-selected={section === 'policies'}
                tabIndex={section === 'policies' ? 0 : -1}
                className={
                  section === 'policies' ? `${styles.segBtn} ${styles.segBtnActive}` : styles.segBtn
                }
                onClick={() => {
                  setSection('policies');
                  setError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    setSection('keys');
                    setError('');
                    keysTabRef.current?.focus();
                  }
                }}
              >
                Routing profiles
                <span className={styles.segCount}>{policies.length}</span>
              </button>
            </div>
          ) : (
            <div />
          )}
          <div className={styles.toolbarRight}>
            {section === 'policies' && canManagePolicies && (
              <label className={styles.checkboxInline}>
                <input
                  type="checkbox"
                  disabled={!canRead}
                  checked={includeArchived}
                  onChange={(event) => setIncludeArchived(event.target.checked)}
                />
                Show archived
              </label>
            )}
            <button
              type="button"
              className="button button-outline button-sm"
              disabled={loading || busy}
              onClick={() => setRefresh((n) => n + 1)}
            >
              Refresh
            </button>
            {section === 'keys' && canManageKeys && (
              <button
                ref={addKeyButtonRef}
                type="button"
                className={`button ${offerFirstKey ? 'button-outline' : 'button-dark'} button-sm`}
                disabled={busy || Boolean(createdKey)}
                onClick={() => {
                  setError('');
                  setModalError('');
                  setNotice('');
                  setCreateKeyOpen(true);
                }}
              >
                <Icon name="plus" size={14} /> Add key
              </button>
            )}
            {section === 'policies' && canManagePolicies && (
              <button
                type="button"
                className="button button-dark button-sm"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setModalError('');
                  setNotice('');
                  setCreatePolicyOpen(true);
                }}
              >
                <Icon name="plus" size={14} /> Add profile
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="error-notice" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="recovery-notice" role="status">
          {notice}
        </p>
      )}

      {section === 'keys' && (
        <>
          {!canManageKeys ? (
            <div className={styles.card}>
              <div className={styles.emptyState}>
                <h3>Workspace administrator access required</h3>
                <p>
                  Your workspace administrator manages API keys and routing profiles. You can
                  connect your own account to Claude Code, Codex, Cursor, or ChatGPT in{' '}
                  <AppLink className="text-link" href="/app/apps">
                    Agents &amp; AI Tools
                  </AppLink>
                  .
                </p>
              </div>
            </div>
          ) : (
            <section className={`${styles.card} workspace-settings`} aria-label="API keys">
              <div className={styles.cardHeader}>
                <div className={styles.cardTitleGroup}>
                  <h2>API keys</h2>
                  <p>
                    {workspaceId.startsWith('user-') ? (
                      'Use scoped keys for backends, scripts, and CI pipelines in your personal workspace.'
                    ) : (
                      <>
                        Use scoped keys for backends, scripts, and CI pipelines. Bound strictly to{' '}
                        <code>{workspaceId}</code>.
                      </>
                    )}
                  </p>
                </div>
              </div>
              {govKeysError && (
                <p className="error-notice" role="alert" style={{ margin: '14px 18px 0' }}>
                  {govKeysError}
                </p>
              )}
              <div className={consoleStyles.panelBodyReserve}>
                {loading && !keys.length ? (
                  <div
                    className={consoleStyles.panelLoadingRows}
                    role="status"
                    aria-live="polite"
                    aria-busy="true"
                    data-testid="keys-panel-loading"
                  >
                    <span className="sr-only">Loading API keys…</span>
                    <span className={consoleStyles.panelLoadingRow} aria-hidden="true" />
                    <span className={consoleStyles.panelLoadingRow} aria-hidden="true" />
                    <span className={consoleStyles.panelLoadingRow} aria-hidden="true" />
                  </div>
                ) : keys.length > 0 ? (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Permissions</th>
                          <th>Monthly cap</th>
                          <th>Status</th>
                          <th className={styles.alignRight}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {keys.map((item) => {
                          const gov = govKeys[item.id];
                          const isRevoked = Boolean(item.revoked_at);
                          const isExpired =
                            !isRevoked && isTimestampExpired(item.expires_at, nowMs);
                          return (
                            <tr key={item.id}>
                              <td>
                                <div className={styles.cellMain}>
                                  <strong>{item.name}</strong>
                                  <code className={styles.cellMono}>{item.id}</code>
                                </div>
                              </td>
                              <td>
                                <div className={styles.scopeList}>
                                  {summarizeScopes(item.scopes).map((scope) => (
                                    <span key={scope} className={styles.scopePill}>
                                      {scope}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td>
                                <div className={styles.cellMain}>
                                  <span>
                                    {gov
                                      ? gov.monthlyCapMicros !== null
                                        ? `${moneyMicros(gov.monthlyCapMicros)} / mo`
                                        : 'No cap'
                                      : govKeysState === 'loading'
                                        ? 'Loading…'
                                        : 'Unavailable'}
                                  </span>
                                  {gov?.month && (
                                    <span className={styles.cellSub}>
                                      {moneyMicros(gov.month.settledMicros)} spent (
                                      {gov.month.utcMonth})
                                    </span>
                                  )}
                                  {!gov && govKeysState !== 'loading' && (
                                    <span className={styles.cellSub}>Cap metadata unavailable</span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <div className={styles.cellMain}>
                                  <span
                                    className={`${styles.statusBadge} ${isRevoked || isExpired ? styles.statusMuted : styles.statusActive}`}
                                  >
                                    <span className={styles.statusDot} aria-hidden="true" />
                                    {isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Active'}
                                  </span>
                                  {!isRevoked && (
                                    <span className={styles.cellSub}>
                                      {item.expires_at
                                        ? `${isExpired ? 'Expired' : 'Expires'} ${shortDate(item.expires_at)}`
                                        : 'No expiry'}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <div className={styles.rowActions}>
                                  {!isRevoked && gov && (
                                    <button
                                      type="button"
                                      className="button button-outline button-sm"
                                      disabled={busy}
                                      onClick={() => setManagingKeyId(item.id)}
                                    >
                                      Manage
                                    </button>
                                  )}
                                  {!isRevoked && (
                                    <button
                                      type="button"
                                      className="button button-outline button-sm"
                                      disabled={busy}
                                      onClick={() =>
                                        void act(async () => {
                                          await request(
                                            `/api/keys/${encodeURIComponent(item.id)}`,
                                            'DELETE',
                                          );
                                          if (item.id === createdKeyId) {
                                            setCreatedKey('');
                                            setCreatedKeyId('');
                                            setCreatedKeyName('');
                                          }
                                          setNotice(
                                            'Key revoked. Sessions using that key also lose access.',
                                          );
                                        })
                                      }
                                    >
                                      Revoke
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : offerFirstKey ? (
                  <FirstKeyStart
                    state={firstRequest.state}
                    hosted={webEditionClient.features.billing}
                    busy={busy || Boolean(createdKey)}
                    onCreate={createFirstKey}
                    onOtherSettings={() => {
                      setModalError('');
                      setCreateKeyOpen(true);
                    }}
                  />
                ) : (
                  <div className={styles.emptyState}>
                    <h3>No API keys yet</h3>
                    <p>
                      Create a scoped API key to call <code>/v1/generations</code> from your
                      application, or connect an editor with OAuth in Agents &amp; AI Tools.
                    </p>
                    <button
                      type="button"
                      className="button button-dark button-sm"
                      disabled={busy || Boolean(createdKey)}
                      onClick={() => {
                        setModalError('');
                        setCreateKeyOpen(true);
                      }}
                    >
                      <Icon name="plus" size={14} /> Add key
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}
        </>
      )}

      {section === 'policies' && canManagePolicies && (
        <section className={styles.card} aria-label="Routing profiles">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <h2>Routing profiles</h2>
              <p>
                Restrict endpoint regions and per-generation spending ceilings, then attach a
                profile when creating an API key.
              </p>
            </div>
          </div>
          {policies.length > 0 || govPolicies.length > 0 ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Profile</th>
                    <th>Preference</th>
                    <th>Allowed regions</th>
                    <th>Max per run</th>
                    <th className={styles.alignRight}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(govPolicies.length > 0
                    ? govPolicies
                    : policies.map((p) => ({
                        id: p.id,
                        name: p.name,
                        policy: p.policy,
                        maxCostMicros:
                          p.max_cost_micros !== null && p.max_cost_micros !== ''
                            ? Number(p.max_cost_micros)
                            : null,
                        archivedAt: null,
                      }))
                  ).map((profile) => {
                    const hasGov = govPolicies.some((g) => g.id === profile.id);
                    const regionsLabel = profile.policy.endpointRegions
                      ? formatRegionList(profile.policy.endpointRegions)
                      : 'Any region';
                    return (
                      <tr key={profile.id}>
                        <td>
                          <div className={styles.cellMain}>
                            <strong>{profile.name}</strong>
                            {'archivedAt' in profile && profile.archivedAt && (
                              <span className={styles.cellSub}>Archived</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={styles.scopePill}>
                            {profile.policy.preference ?? 'cost'}
                          </span>
                        </td>
                        <td>{regionsLabel}</td>
                        <td>
                          {profile.maxCostMicros === null
                            ? 'No ceiling'
                            : moneyMicros(profile.maxCostMicros)}
                        </td>
                        <td>
                          <div className={styles.rowActions}>
                            {hasGov && (
                              <button
                                type="button"
                                className="button button-outline button-sm"
                                onClick={() => setManagingPolicyId(profile.id)}
                              >
                                Manage
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={styles.emptyState}>
              <h3>No routing profiles yet</h3>
              <p>
                Create a routing profile to pin preferred regions or cap per-generation spend across
                API keys.
              </p>
              <button
                type="button"
                className="button button-dark button-sm"
                onClick={() => {
                  setModalError('');
                  setCreatePolicyOpen(true);
                }}
              >
                <Icon name="plus" size={14} /> Add profile
              </button>
            </div>
          )}
        </section>
      )}

      {/* Integrated Authorized OAuth apps (Connected apps) section — always reachable for read-scoped users */}
      {canRead && (
        <section id="authorized-apps" className={styles.card} aria-label="Authorized apps">
          <div className={styles.cardHeader}>
            <div className={styles.cardTitleGroup}>
              <div className={styles.cardTitleRow}>
                <h2>Authorized apps (OAuth &amp; MCP)</h2>
                {!grantsError && <span className={styles.segCount}>{activeGrantCount}</span>}
              </div>
              <p>
                Agents &amp; AI Tools authorized via OAuth for this workspace. Revoking stops access
                and refresh tokens without cancelling accepted generations.
              </p>
            </div>
            <div className={styles.cardActions}>
              {!(canManageKeys || canManagePolicies) && (
                <button
                  type="button"
                  className="button button-outline button-sm"
                  disabled={grantsLoading || Boolean(revokingGrantId)}
                  onClick={() => setRefresh((n) => n + 1)}
                >
                  Refresh
                </button>
              )}
              <AppLink className="button button-outline button-sm" href="/app/apps">
                Connect AI tool <Icon name="arrow" size={13} />
              </AppLink>
            </div>
          </div>
          {grantsError ? (
            <div className={styles.emptyState}>
              <p className="error-notice" role="alert" style={{ margin: 0 }}>
                {grantsError}
              </p>
              <button
                type="button"
                className="button button-outline button-sm"
                disabled={grantsLoading}
                onClick={() => setRefresh((n) => n + 1)}
              >
                Try again
              </button>
            </div>
          ) : grantsLoading && !grants.length ? (
            <p className="detail-note" style={{ padding: '18px' }} role="status">
              Loading authorized apps…
            </p>
          ) : grants.length > 0 ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>App</th>
                    <th>Permissions</th>
                    <th>Status</th>
                    <th className={styles.alignRight}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map((grant) => {
                    const isRevoked = Boolean(grant.revoked_at);
                    const isExpired =
                      !isRevoked && isTimestampExpired(grant.expires_at, nowMs, true);
                    const audience = formatGrantAudience(grant.resource);
                    return (
                      <tr key={grant.id}>
                        <td>
                          <div className={styles.cellMain}>
                            <strong>{grant.client_name}</strong>
                            <span className={styles.cellSub}>
                              {audience ? `${audience} · ` : ''}Authorized{' '}
                              {shortDate(grant.created_at)}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className={styles.scopeList}>
                            {summarizeScopes(grant.scopes).map((scope) => (
                              <span key={scope} className={styles.scopePill}>
                                {scope}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div className={styles.cellMain}>
                            <span
                              className={`${styles.statusBadge} ${isRevoked || isExpired ? styles.statusMuted : styles.statusActive}`}
                            >
                              <span className={styles.statusDot} aria-hidden="true" />
                              {isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Connected'}
                            </span>
                            {!isRevoked && (
                              <span className={styles.cellSub}>
                                {connectionExpiry(grant, nowMs, shortDate)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className={styles.rowActions}>
                            {!isRevoked && (
                              <button
                                type="button"
                                className="button button-outline button-sm"
                                disabled={Boolean(revokingGrantId)}
                                aria-label={`Revoke ${grant.client_name}`}
                                onClick={() => void revokeGrant(grant.id)}
                              >
                                {revokingGrantId === grant.id ? 'Revoking…' : 'Revoke access'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={styles.emptyState}>
              <h3>No authorized apps yet</h3>
              <p>
                Authorize Claude Code, Codex, Cursor, ChatGPT, or Claude with OAuth—no static API
                key required.
              </p>
              <AppLink className="text-link" href="/app/apps">
                Open Agents &amp; AI Tools setup <Icon name="arrow" size={13} />
              </AppLink>
            </div>
          )}
        </section>
      )}

      {/* ── Create API Key Modal ─────────────────────────────────────────────────────── */}
      {createKeyOpen && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setCreateKeyOpen(false);
              setModalError('');
            }
          }}
        >
          <div
            ref={createKeyDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-key-title"
          >
            <div className={styles.modalHeader}>
              <div>
                <h2 id="create-key-title">Create API key</h2>
                <p>
                  {workspaceId.startsWith('user-')
                    ? 'Scoped to your personal workspace. The secret is displayed once on creation.'
                    : `Scoped to workspace ${workspaceId}. The secret is displayed once on creation.`}
                </p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                aria-label="Close create key dialog"
                disabled={busy}
                onClick={() => {
                  if (!busy) {
                    setCreateKeyOpen(false);
                    setModalError('');
                  }
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className={styles.modalBody}>
              {modalError && (
                <p className="error-notice" role="alert">
                  {modalError}
                </p>
              )}
              <form
                className={styles.modalForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  void act(async () => {
                    const requestedName = keyName.trim();
                    const result = await request<ApiKey & { token: string }>('/api/keys', 'POST', {
                      name: requestedName,
                      scopes: keyScopes,
                      ...(keyPolicy ? { policyId: keyPolicy } : {}),
                      expiresAt:
                        expiryDays === 'custom'
                          ? new Date(expiresAt).toISOString()
                          : new Date(Date.now() + Number(expiryDays) * 86_400_000).toISOString(),
                    });
                    setCreatedKey(result.token);
                    setCreatedKeyId(result.id);
                    setCreatedKeyName(result.name || requestedName);
                    const profile = policies.find((item) => item.id === keyPolicy);
                    setFirstRequestKey(
                      keyScopes.includes('generate') && permissions.includes('read')
                        ? {
                            id: result.id,
                            ...(profile && {
                              profile: {
                                policy: profile.policy,
                                ...(profile.max_cost_micros !== null && {
                                  maxCostMicros: Number(profile.max_cost_micros),
                                }),
                              },
                            }),
                          }
                        : null,
                    );
                    setKeyName('');
                    setModalError('');
                    setCreateKeyOpen(false);
                  }, true);
                }}
              >
                <label>
                  Key name
                  <input
                    required
                    autoFocus
                    maxLength={80}
                    value={keyName}
                    onChange={(event) => setKeyName(event.target.value)}
                    placeholder="Production app"
                  />
                </label>

                <div>
                  <span
                    className={styles.endpointLabel}
                    style={{ display: 'block', marginBottom: 8 }}
                  >
                    Permission preset
                  </span>
                  <div
                    className={styles.presetGrid}
                    role="radiogroup"
                    aria-label="Permission preset"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={scopePreset === 'api'}
                      className={
                        scopePreset === 'api'
                          ? `${styles.presetBtn} ${styles.presetBtnActive}`
                          : styles.presetBtn
                      }
                      onClick={() => applyScopePreset('api')}
                    >
                      <strong>API</strong>
                      <small>Read &amp; generate</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={scopePreset === 'readonly'}
                      className={
                        scopePreset === 'readonly'
                          ? `${styles.presetBtn} ${styles.presetBtnActive}`
                          : styles.presetBtn
                      }
                      onClick={() => applyScopePreset('readonly')}
                    >
                      <strong>Read only</strong>
                      <small>Catalog &amp; history</small>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={scopePreset === 'custom'}
                      className={
                        scopePreset === 'custom'
                          ? `${styles.presetBtn} ${styles.presetBtnActive}`
                          : styles.presetBtn
                      }
                      onClick={() => setScopePreset('custom')}
                    >
                      <strong>Custom</strong>
                      <small>Pick exact scopes</small>
                    </button>
                  </div>
                </div>

                {scopePreset === 'custom' && (
                  <fieldset
                    style={{ border: '1px solid var(--line-subtle)', borderRadius: 6, padding: 12 }}
                  >
                    <legend style={{ padding: '0 6px', fontSize: 12, color: 'var(--subtle)' }}>
                      Permissions
                    </legend>
                    <div className="settings-checkboxes">
                      {allowedScopes.map((scope) => (
                        <label key={scope}>
                          <input
                            type="checkbox"
                            checked={keyScopes.includes(scope)}
                            onChange={(event) =>
                              setKeyScopes((current) =>
                                event.target.checked
                                  ? [...current, scope]
                                  : current.filter((value) => value !== scope),
                              )
                            }
                          />
                          {scope}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}

                <div className="field-grid">
                  <label>
                    Key expiry
                    <select
                      value={expiryDays}
                      onChange={(event) => setExpiryDays(event.target.value)}
                    >
                      <option value="7">In 7 days</option>
                      <option value="30">In 30 days (recommended)</option>
                      <option value="90">In 90 days</option>
                      <option value="custom">Choose a date and time</option>
                    </select>
                  </label>
                  <label>
                    Routing profile
                    <select
                      value={keyPolicy}
                      onChange={(event) => setKeyPolicy(event.target.value)}
                    >
                      <option value="">Workspace defaults</option>
                      {policies.map((policy) => (
                        <option key={policy.id} value={policy.id}>
                          {policy.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {expiryDays === 'custom' && (
                  <label>
                    Expiry date <span className="optional">your local time</span>
                    <input
                      required
                      type="datetime-local"
                      value={expiresAt}
                      onChange={(event) => setExpiresAt(event.target.value)}
                    />
                  </label>
                )}

                <div className={styles.modalFooter}>
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    disabled={busy}
                    onClick={() => {
                      if (!busy) {
                        setCreateKeyOpen(false);
                        setModalError('');
                      }
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    className="button button-dark button-sm"
                    type="submit"
                    disabled={
                      busy ||
                      !keyName.trim() ||
                      !keyScopes.length ||
                      (expiryDays === 'custom' &&
                        (!expiresAt || Date.parse(expiresAt) <= Date.now()))
                    }
                  >
                    {busy ? 'Creating…' : 'Create API key'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Created API Key Confirmation Dialog ──────────────────────────────────────── */}
      {createdKey && (
        <CreatedKeyDialog
          token={createdKey}
          workspaceId={workspaceId}
          keyName={createdKeyName}
          fallbackFocusRef={addKeyButtonRef}
          firstRequest={
            firstRequestKey && {
              keyId: firstRequestKey.id,
              profile: firstRequestKey.profile,
              authority: { workspaceId, recoveryScope },
              ...(firstRequestKey.copying && { answer: firstRequest }),
            }
          }
          copying={firstRequestKey?.copying}
          onConfirmSaved={() => {
            firstRequestKey?.copying?.stop();
            setFirstRequestKey(null);
            setCreatedKey('');
            setCreatedKeyId('');
            setCreatedKeyName('');
          }}
        />
      )}

      {/* ── Manage Key Modal (Monthly cap & secret rotation) ─────────────────────────── */}
      {managedGovKey && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !rotatingKeyId) {
              setManagingKeyId(null);
            }
          }}
        >
          <div
            ref={manageKeyDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="manage-key-title"
          >
            <div className={styles.modalHeader}>
              <div>
                <h2 id="manage-key-title">Manage key</h2>
                <p>Change this key’s name, monthly cap or expiry, or rotate its secret.</p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                aria-label="Close manage key dialog"
                disabled={Boolean(rotatingKeyId)}
                onClick={() => {
                  if (!rotatingKeyId) setManagingKeyId(null);
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div
              className={styles.modalBody}
              ref={(node) => {
                mountedGovEditorKeyIdRef.current = node ? managedGovKey.id : null;
              }}
            >
              <KeyGovernanceEditor
                workspaceId={workspaceId}
                identityId={recoveryScope}
                permissions={permissions}
                apiKey={managedGovKey}
                updateKey={async (targetWs, id, changes) => {
                  if (targetWs !== workspaceId) throw new Error('Workspace changed.');
                  await request(`/api/keys/${encodeURIComponent(id)}`, 'PATCH', changes);
                  setRefresh((n) => n + 1);
                }}
                rotateKey={async (targetWs, id, expectedSecretVersion) => {
                  if (targetWs !== workspaceId) throw new Error('Workspace changed.');
                  setRotatingKeyId(id);
                  try {
                    const result = await request<{
                      id: string;
                      token: string;
                      secretVersion: number;
                    }>(`/api/keys/${encodeURIComponent(id)}/rotate`, 'POST', {
                      expectedSecretVersion,
                    });
                    if (
                      result.id !== id ||
                      typeof result.token !== 'string' ||
                      !result.token.length ||
                      result.token.length > 512 ||
                      /[\u0000-\u001f\u007f]/.test(result.token) ||
                      !isAmount(result.secretVersion) ||
                      result.secretVersion <= expectedSecretVersion
                    ) {
                      throw new Error('Rotation confirmation is unavailable.');
                    }
                    setGovKeys((current) => {
                      const prev = current[id];
                      if (!prev) return current;
                      return {
                        ...current,
                        [id]: { ...prev, secretVersion: result.secretVersion },
                      };
                    });
                    if (active.current && mountedGovEditorKeyIdRef.current !== id) {
                      setCreatedKey(result.token);
                      setCreatedKeyId(id);
                      setCreatedKeyName(govKeys[id]?.name ?? '');
                      setFirstRequestKey(null);
                      setManagingKeyId(null);
                    }
                    return result;
                  } finally {
                    if (active.current) setRotatingKeyId(null);
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Create Routing Profile Modal ─────────────────────────────────────────────── */}
      {createPolicyOpen && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setCreatePolicyOpen(false);
              setModalError('');
            }
          }}
        >
          <div
            ref={createPolicyDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-policy-title"
          >
            <div className={styles.modalHeader}>
              <div>
                <h2 id="create-policy-title">Create routing profile</h2>
                <p>Attach a profile to API keys to restrict regions or cap spend per run.</p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                aria-label="Close create profile dialog"
                disabled={busy}
                onClick={() => {
                  if (!busy) {
                    setCreatePolicyOpen(false);
                    setModalError('');
                  }
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className={styles.modalBody}>
              {modalError && (
                <p className="error-notice" role="alert">
                  {modalError}
                </p>
              )}
              <form
                className={styles.modalForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  void act(async () => {
                    const limit = maxCost.trim() ? Number(maxCost) : undefined;
                    if (limit !== undefined && (!Number.isFinite(limit) || limit <= 0)) {
                      throw new Error('Enter a positive spending limit.');
                    }
                    await request('/api/policies', 'POST', {
                      name: policyName,
                      policy: {
                        preference,
                        ...(regions.length ? { endpointRegions: regions } : {}),
                      },
                      ...(limit === undefined
                        ? {}
                        : { maxCostMicros: Math.round(limit * 1_000_000) }),
                    });
                    setPolicyName('');
                    setMaxCost('');
                    setRegions([]);
                    setModalError('');
                    setCreatePolicyOpen(false);
                    setNotice('Routing profile saved. You can now attach it to a new API key.');
                  }, true);
                }}
              >
                <div className="field-grid">
                  <label>
                    Profile name
                    <input
                      required
                      autoFocus
                      maxLength={80}
                      value={policyName}
                      onChange={(event) => setPolicyName(event.target.value)}
                      placeholder="EU production"
                    />
                  </label>
                  <label>
                    Route preference
                    <select
                      value={preference}
                      onChange={(event) =>
                        setPreference(event.target.value as RoutingPolicy['preference'])
                      }
                    >
                      <option value="cost">Lowest eligible price</option>
                      <option value="speed">Lowest observed latency</option>
                      <option value="reliability">Highest observed reliability</option>
                    </select>
                  </label>
                </div>
                <label>
                  Maximum spend per generation, USD <span className="optional">optional</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={maxCost}
                    onChange={(event) => setMaxCost(event.target.value)}
                    placeholder="2.00"
                  />
                </label>
                <fieldset
                  style={{ border: '1px solid var(--line-subtle)', borderRadius: 6, padding: 12 }}
                >
                  <legend style={{ padding: '0 6px', fontSize: 12, color: 'var(--subtle)' }}>
                    Allowed endpoint regions (none selected means any)
                  </legend>
                  <div className="settings-checkboxes">
                    {endpointRegions.map((region) => (
                      <label key={region}>
                        <input
                          type="checkbox"
                          checked={regions.includes(region)}
                          onChange={(event) =>
                            setRegions((current) =>
                              event.target.checked
                                ? [...current, region]
                                : current.filter((value) => value !== region),
                            )
                          }
                        />
                        {formatDisclosedRegion(region) ?? region}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className={styles.modalFooter}>
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    disabled={busy}
                    onClick={() => {
                      if (!busy) {
                        setCreatePolicyOpen(false);
                        setModalError('');
                      }
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    className="button button-dark button-sm"
                    type="submit"
                    disabled={busy || !policyName.trim()}
                  >
                    {busy ? 'Saving…' : 'Save routing profile'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Manage Routing Profile Modal ─────────────────────────────────────────────── */}
      {managedGovPolicy && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setManagingPolicyId(null);
          }}
        >
          <div
            ref={managePolicyDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="manage-policy-title"
          >
            <div className={styles.modalHeader}>
              <div>
                <h2 id="manage-policy-title">Manage routing profile</h2>
                <p>Update allowed models, providers, regions, or archive this profile.</p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                aria-label="Close manage profile dialog"
                onClick={() => setManagingPolicyId(null)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className={styles.modalBody}>
              <PolicyGovernanceEditor
                workspaceId={workspaceId}
                identityId={recoveryScope}
                permissions={permissions}
                profile={managedGovPolicy}
                models={catalogModels}
                providers={catalogProviders}
                updatePolicy={async (targetWs, id, expectedRevision, changes) => {
                  if (targetWs !== workspaceId) throw new Error('Workspace changed.');
                  const updated = await request<GovernancePolicy>(
                    `/api/policies/${encodeURIComponent(id)}`,
                    'PATCH',
                    {
                      expectedRevision,
                      ...changes,
                    },
                  );
                  if (updated && typeof updated.revision === 'number') {
                    setGovPolicies((current) =>
                      current.map((item) => (item.id === id ? updated : item)),
                    );
                  }
                  setRefresh((n) => n + 1);
                }}
                archivePolicy={async (targetWs, id, expectedRevision) => {
                  if (targetWs !== workspaceId) throw new Error('Workspace changed.');
                  const archived = await request<GovernancePolicy>(
                    `/api/policies/${encodeURIComponent(id)}/archive`,
                    'POST',
                    {
                      expectedRevision,
                    },
                  );
                  if (includeArchived && archived && typeof archived.revision === 'number') {
                    setGovPolicies((current) =>
                      current.map((item) => (item.id === id ? archived : item)),
                    );
                  } else {
                    setManagingPolicyId(null);
                  }
                  setRefresh((n) => n + 1);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
