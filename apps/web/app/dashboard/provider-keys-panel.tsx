'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { catalog } from '@media-router/catalog';
import type { Deployment, Provider } from '@media-router/contracts';
import { ProviderIcon } from '../brand-icons';
import { Icon } from '../ui';
import { notifyBrowserSessionChanged } from '../gateway-access';
import {
  formatDeploymentLabel,
  formatDisclosedRegion,
  hasPlaceholderRegion,
} from '../route-identity';
import { readApiJson, requiresBrowserSessionRevalidation } from './api-response';
import {
  hasWorkspaceAuthority,
  privateWorkspaceHeaders,
  type PrivateWorkspaceAuthority,
} from './activity-view';
import { useDialogFocus } from './dialog-focus';
import consoleStyles from './console.module.css';
import styles from './settings-console.module.css';

type Connection = {
  deployment_id: string;
  created_at: string;
};

type ProviderGroup = {
  providerId: string;
  provider: Provider | undefined;
  name: string;
  monogram: string;
  deployments: Deployment[];
  modelCount: number;
  searchHaystack: string;
};

const PROVIDER_MONOGRAMS: Record<string, string> = {
  openai: 'OA',
  google: 'GG',
  byteplus: 'BP',
  alibaba: 'AL',
  kling: 'KL',
  minimax: 'MM',
  fal: 'FL',
  replicate: 'RP',
  runway: 'RW',
  pika: 'PK',
  xai: 'xA',
  bfl: 'BF',
  elevenlabs: 'EL',
  atlascloud: 'AC',
  meta: 'MT',
};

function monogramFor(providerId: string, name: string): string {
  if (PROVIDER_MONOGRAMS[providerId]) return PROVIDER_MONOGRAMS[providerId];
  const letters = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2);
  return (letters || providerId.slice(0, 2)).toUpperCase();
}

export function buildProviderGroups(): ProviderGroup[] {
  const byokDeployments = catalog.deployments.filter((item) => item.credentialEnv);
  const grouped = new Map<string, Deployment[]>();
  for (const deployment of byokDeployments) {
    const existing = grouped.get(deployment.providerId);
    if (existing) existing.push(deployment);
    else grouped.set(deployment.providerId, [deployment]);
  }

  const deploymentProvider = new Map(
    catalog.deployments.map((deployment) => [deployment.id, deployment.providerId]),
  );
  const modelsByProvider = new Map<string, Set<string>>();
  for (const route of catalog.routes) {
    if (route.status === 'retired') continue;
    const providerId = deploymentProvider.get(route.deploymentId);
    if (!providerId) continue;
    let set = modelsByProvider.get(providerId);
    if (!set) {
      set = new Set<string>();
      modelsByProvider.set(providerId, set);
    }
    set.add(route.modelId);
  }

  const providerIndex = new Map(catalog.providers.map((provider) => [provider.id, provider]));

  return [...grouped.entries()].map(([providerId, deployments]) => {
    const provider = providerIndex.get(providerId);
    const name = provider?.name ?? providerId;
    const regionTerms = deployments
      .map((item) => formatDisclosedRegion(item.endpointRegion))
      .filter(Boolean)
      .join(' ');
    const deploymentIds = deployments.map((item) => item.id).join(' ');
    return {
      providerId,
      provider,
      name,
      monogram: monogramFor(providerId, name),
      deployments,
      modelCount: modelsByProvider.get(providerId)?.size ?? 0,
      searchHaystack: `${name} ${providerId} ${regionTerms} ${deploymentIds}`.toLowerCase(),
    };
  });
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

async function requestForAuthority<T>(
  authority: PrivateWorkspaceAuthority,
  path: string,
  method = 'GET',
  input?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    signal,
    headers: {
      ...privateWorkspaceHeaders(authority),
      ...(input === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  });
  return readApiJson<T>(response, 'The gateway could not complete this request.', {
    signal,
    onError: ({ status, code }) => {
      if (requiresBrowserSessionRevalidation({ status, code })) notifyBrowserSessionChanged();
    },
  });
}

interface ProviderKeysConsoleProps {
  workspaceId?: string | null;
  recoveryScope?: string | null;
  permissions?: readonly string[];
}

export function ProviderKeysConsole(props: ProviderKeysConsoleProps = {}) {
  const authority = {
    workspaceId: props.workspaceId ?? null,
    recoveryScope: props.recoveryScope,
  };
  if (!hasWorkspaceAuthority(authority)) {
    return (
      <p className="detail-note" role="status">
        Verify workspace access before loading provider keys.
      </p>
    );
  }
  if (!props.permissions?.includes('connections:write')) {
    return (
      <p className="detail-note">
        Your workspace administrator manages encrypted provider connections (BYOK).
      </p>
    );
  }
  return (
    <ProviderKeysRecords
      key={JSON.stringify([
        authority.workspaceId,
        authority.recoveryScope,
        [...props.permissions].sort(),
      ])}
      workspaceId={authority.workspaceId}
      recoveryScope={authority.recoveryScope}
    />
  );
}

function ProviderKeysRecords({
  workspaceId,
  recoveryScope,
}: {
  workspaceId: string;
  recoveryScope: string;
}) {
  const active = useRef(true);
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      mutation.current?.abort();
    };
  }, []);

  const request = useCallback(
    async <T,>(path: string, method = 'GET', input?: unknown, signal?: AbortSignal): Promise<T> => {
      if (!active.current) throw new DOMException('Workspace authority changed.', 'AbortError');
      const pending = signal ?? mutation.current?.signal;
      const value = await requestForAuthority<T>(
        { workspaceId, recoveryScope },
        path,
        method,
        input,
        pending,
      );
      pending?.throwIfAborted();
      if (!active.current) throw new DOMException('Workspace authority changed.', 'AbortError');
      return value;
    },
    [workspaceId, recoveryScope],
  );

  const providerGroups = useMemo(() => buildProviderGroups(), []);

  const [connections, setConnections] = useState<Connection[]>([]);
  const [connectionsState, setConnectionsState] = useState<
    'loading' | 'loaded' | 'stale' | 'error'
  >('loading');
  const hasLoadedOnceRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);

  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'connected'>('all');

  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [providerEndpoint, setProviderEndpoint] = useState('');
  const [modalError, setModalError] = useState('');
  const [modalNotice, setModalNotice] = useState('');
  const draftRevRef = useRef(0);
  const providerDialogRef = useRef<HTMLElement | null>(null);
  const allFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const radioRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    if (!hasLoadedOnceRef.current) {
      setConnectionsState('loading');
    }
    request<Connection[]>('/api/connections', 'GET', undefined, controller.signal)
      .then((next) => {
        if (!cancelled) {
          hasLoadedOnceRef.current = true;
          setConnections(Array.isArray(next) ? next : []);
          setConnectionsState('loaded');
          setLoadError('');
        }
      })
      .catch((cause) => {
        if (!cancelled) {
          setConnectionsState(hasLoadedOnceRef.current ? 'stale' : 'error');
          setLoadError(
            cause instanceof Error ? cause.message : 'Provider connections could not be loaded.',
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
  }, [refresh, request]);

  const forceCloseModal = useCallback(() => {
    setActiveProviderId(null);
    setSelectedDeploymentId('');
    setApiKey('');
    setProviderEndpoint('');
    setModalError('');
    setModalNotice('');
    draftRevRef.current += 1;
  }, []);

  const dismissModal = useCallback(() => {
    if (busy) return;
    forceCloseModal();
  }, [busy, forceCloseModal]);

  const connectionMap = useMemo(
    () => new Map(connections.map((item) => [item.deployment_id, item])),
    [connections],
  );

  const connectedProviderCount = useMemo(
    () =>
      providerGroups.filter((group) =>
        group.deployments.some((deployment) => connectionMap.has(deployment.id)),
      ).length,
    [providerGroups, connectionMap],
  );

  const visibleGroups = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return providerGroups.filter((group) => {
      const isConnected = group.deployments.some((deployment) => connectionMap.has(deployment.id));
      if (filterMode === 'connected' && !isConnected) return false;
      if (!trimmed) return true;
      return group.searchHaystack.includes(trimmed);
    });
  }, [providerGroups, connectionMap, filterMode, query]);

  const activeGroup = useMemo(
    () => providerGroups.find((group) => group.providerId === activeProviderId) ?? null,
    [providerGroups, activeProviderId],
  );

  const activeDeployment = useMemo(
    () =>
      activeGroup?.deployments.find((item) => item.id === selectedDeploymentId) ??
      activeGroup?.deployments[0] ??
      null,
    [activeGroup, selectedDeploymentId],
  );

  useDialogFocus({
    open: Boolean(activeGroup && activeDeployment),
    dialogRef: providerDialogRef,
    canClose: !busy,
    onClose: dismissModal,
    fallbackFocusRef: allFilterBtnRef,
  });

  const selectDeployment = (deploymentId: string) => {
    if (busy) return;
    draftRevRef.current += 1;
    setSelectedDeploymentId(deploymentId);
    setApiKey('');
    setProviderEndpoint('');
    setModalError('');
  };

  const openProviderModal = (group: ProviderGroup) => {
    const firstConnected = group.deployments.find((item) => connectionMap.has(item.id));
    draftRevRef.current += 1;
    setActiveProviderId(group.providerId);
    setSelectedDeploymentId((firstConnected ?? group.deployments[0])?.id ?? '');
    setApiKey('');
    setProviderEndpoint('');
    setModalError('');
    setModalNotice('');
    setError('');
    setNotice('');
  };

  async function act(operation: () => Promise<void>, inModal = false) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError('');
    setModalError('');
    setModalNotice('');
    setNotice('');
    try {
      await operation();
      if (!active.current || controller.signal.aborted) return;
      setRefresh((value) => value + 1);
    } catch (cause) {
      if (active.current && !controller.signal.aborted) {
        const message =
          cause instanceof Error ? cause.message : 'Provider connection could not be saved.';
        if (inModal) setModalError(message);
        else setError(message);
      }
    } finally {
      mutation.current = null;
      if (active.current) setBusy(false);
    }
  }

  return (
    <section className={styles.stack} aria-label="Provider keys (BYOK)">
      <div className={styles.feeBanner}>
        <div className={styles.feeBannerCopy}>
          <strong>Bring Your Own Keys · $0 OpenGen platform fee</strong>
          <p>
            Bill your own provider accounts directly when selecting “Pay with your provider account”
            on eligible routes. Keys are encrypted at rest on the gateway and never returned.
          </p>
        </div>
        <span className={styles.feeStat}>
          {connectionsState === 'error'
            ? 'Status unavailable'
            : connectionsState === 'stale'
              ? `${connectedProviderCount} / ${providerGroups.length} connected (stale)`
              : `${connectedProviderCount} / ${providerGroups.length} providers connected`}
        </span>
      </div>

      {loadError && (
        <div
          className="error-notice"
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>
            {connectionsState === 'stale'
              ? `Connection status may be out of date: ${loadError}`
              : loadError}
          </span>
          <button
            type="button"
            className="button button-outline button-sm"
            disabled={loading || busy}
            onClick={() => setRefresh((value) => value + 1)}
          >
            Retry
          </button>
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

      <div className={styles.filterBar}>
        <label className={styles.searchBox}>
          <Icon name="search" size={15} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search providers or regions…"
            aria-label="Search providers or regions"
          />
        </label>

        <div className={styles.segmented} role="group" aria-label="Filter providers">
          <button
            ref={allFilterBtnRef}
            type="button"
            aria-pressed={filterMode === 'all'}
            className={`${styles.segBtn} ${filterMode === 'all' ? styles.segBtnActive : ''}`}
            onClick={() => setFilterMode('all')}
          >
            All <span className={styles.segCount}>{providerGroups.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={filterMode === 'connected'}
            className={`${styles.segBtn} ${filterMode === 'connected' ? styles.segBtnActive : ''}`}
            onClick={() => setFilterMode('connected')}
          >
            Connected <span className={styles.segCount}>{connectedProviderCount}</span>
          </button>
        </div>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <div className={styles.cardTitleRow}>
              <h2>Provider integrations</h2>
              {!loading && <span className={styles.segCount}>{visibleGroups.length}</span>}
            </div>
            <p>
              {workspaceId.startsWith('user-') ? (
                'Select a provider to store or rotate its encrypted regional API key for your personal workspace.'
              ) : (
                <>
                  Select a provider to store or rotate its encrypted regional API key for workspace{' '}
                  <code>{workspaceId}</code>.
                </>
              )}
            </p>
          </div>
        </div>

        {loading && connections.length === 0 ? (
          <div
            className={consoleStyles.providerLoadingList}
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="providers-panel-loading"
          >
            <span className="sr-only">Loading provider connections…</span>
            {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
              <span key={index} className={consoleStyles.providerLoadingRow} aria-hidden="true" />
            ))}
          </div>
        ) : visibleGroups.length > 0 ? (
          <ul className={styles.providerList}>
            {visibleGroups.map((group) => {
              const connectedDeployments = group.deployments.filter((item) =>
                connectionMap.has(item.id),
              );
              const isConnected = connectedDeployments.length > 0;
              const isMultiRegion = group.deployments.length > 1;
              const singleRegionLabel =
                !isMultiRegion && group.deployments[0]
                  ? formatDisclosedRegion(group.deployments[0].endpointRegion)
                  : null;
              const singleSavedAt =
                !isMultiRegion && connectedDeployments[0]
                  ? connectionMap.get(connectedDeployments[0].id)?.created_at
                  : null;

              const subtitleParts = [
                `${group.modelCount} ${group.modelCount === 1 ? 'model' : 'models'}`,
                isMultiRegion
                  ? `${group.deployments.length} regional endpoints`
                  : singleRegionLabel
                    ? `${singleRegionLabel} endpoint`
                    : 'Direct API',
                singleSavedAt ? `Saved ${shortDate(singleSavedAt)}` : null,
              ].filter(Boolean);

              return (
                <li key={group.providerId} className={styles.providerRow}>
                  <span
                    className={`${styles.providerGlyph} ${isConnected ? styles.providerGlyphConnected : ''}`}
                    aria-hidden="true"
                  >
                    <ProviderIcon
                      providerId={group.providerId}
                      fallback={group.monogram}
                      size={22}
                    />
                  </span>

                  <div className={styles.providerMeta}>
                    <div className={styles.providerNameRow}>
                      <strong>{group.name}</strong>
                      {isMultiRegion && <span className={styles.scopePill}>Regional keys</span>}
                    </div>
                    <small>{subtitleParts.join(' · ')}</small>
                  </div>

                  <div className={styles.regionChipList}>
                    {connectionsState === 'error' ? (
                      <span className={`${styles.statusBadge} ${styles.statusMuted}`}>
                        Status unavailable
                      </span>
                    ) : isConnected ? (
                      isMultiRegion ? (
                        connectedDeployments.map((item) => {
                          const label = formatDisclosedRegion(item.endpointRegion);
                          return label ? (
                            <span key={item.id} className={styles.regionChip}>
                              {label}
                            </span>
                          ) : null;
                        })
                      ) : (
                        <span className={`${styles.statusBadge} ${styles.statusActive}`}>
                          <span className={styles.statusDot} aria-hidden="true" />
                          {connectionsState === 'stale' ? 'Connected (stale)' : 'Connected'}
                        </span>
                      )
                    ) : (
                      <span className={`${styles.statusBadge} ${styles.statusMuted}`}>
                        {connectionsState === 'stale' ? 'Not configured (stale)' : 'Not configured'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="button button-outline button-sm"
                    onClick={() => openProviderModal(group)}
                    aria-label={`${isConnected ? 'Manage' : 'Configure'} ${group.name}`}
                  >
                    {isConnected ? 'Manage' : 'Configure'}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className={styles.emptyState}>
            <h3>
              {filterMode === 'connected' && !query.trim()
                ? 'No provider keys configured yet.'
                : 'No matching providers.'}
            </h3>
            <p>
              {filterMode === 'connected' && !query.trim()
                ? 'Switch to All providers to configure an encrypted BYOK provider key.'
                : 'Try searching by provider name (for example OpenAI, Alibaba, or Kling) or region.'}
            </p>
            {(filterMode === 'connected' || query.trim()) && (
              <button
                type="button"
                className="button button-outline button-sm"
                onClick={() => {
                  setQuery('');
                  setFilterMode('all');
                }}
              >
                Show all providers
              </button>
            )}
          </div>
        )}
      </div>

      <p className="detail-note">
        Removing a provider key blocks new requests on that regional deployment. Accepted
        generations keep their original provider account and can still finish and be billed.
      </p>

      {activeGroup && activeDeployment && (
        <div
          className={styles.modalBackdrop}
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) dismissModal();
          }}
        >
          <section
            ref={providerDialogRef}
            tabIndex={-1}
            className={styles.modalDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="provider-modal-title"
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleWithIcon}>
                <span className={styles.providerGlyph} aria-hidden="true">
                  <ProviderIcon
                    providerId={activeGroup.providerId}
                    fallback={activeGroup.monogram}
                    size={22}
                  />
                </span>
                <div>
                  <h2 id="provider-modal-title">{activeGroup.name}</h2>
                  <p>
                    {activeGroup.deployments.length > 1
                      ? 'Choose a regional deployment separately. Credentials are encrypted by your gateway and never returned.'
                      : 'Credentials are encrypted by your gateway and never returned after saving.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                aria-label="Close modal"
                disabled={busy}
                onClick={dismissModal}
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
              {modalNotice && (
                <p className="recovery-notice" role="status">
                  {modalNotice}
                </p>
              )}

              {activeGroup.deployments.length > 1 && (
                <div
                  className={styles.regionSelectorList}
                  role="radiogroup"
                  aria-label="Regional provider deployment"
                >
                  {activeGroup.deployments.map((item, index) => {
                    const saved = connectionMap.get(item.id);
                    const isSelected = item.id === activeDeployment.id;
                    const label = formatDeploymentLabel(item, activeGroup.provider);
                    return (
                      <div
                        key={item.id}
                        className={`${styles.regionOptionRow} ${isSelected ? styles.regionOptionRowActive : ''}`}
                      >
                        <button
                          ref={(node) => {
                            radioRefs.current[item.id] = node;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={isSelected ? 0 : -1}
                          disabled={busy}
                          className={styles.regionOptionBtn}
                          onClick={() => selectDeployment(item.id)}
                          onKeyDown={(event) => {
                            if (busy) return;
                            const count = activeGroup.deployments.length;
                            let nextIndex: number | null = null;
                            if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                              nextIndex = (index + 1) % count;
                            } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
                              nextIndex = (index - 1 + count) % count;
                            } else if (event.key === 'Home') {
                              nextIndex = 0;
                            } else if (event.key === 'End') {
                              nextIndex = count - 1;
                            }
                            if (nextIndex !== null) {
                              event.preventDefault();
                              const nextDeployment = activeGroup.deployments[nextIndex];
                              if (nextDeployment) {
                                selectDeployment(nextDeployment.id);
                                radioRefs.current[nextDeployment.id]?.focus();
                              }
                            }
                          }}
                        >
                          <div className={styles.cellMain}>
                            <strong>{label}</strong>
                            {(!hasPlaceholderRegion(item.id) || saved) && (
                              <span className={styles.cellSub}>
                                {!hasPlaceholderRegion(item.id) && <code>{item.id}</code>}
                                {saved && (
                                  <>
                                    {!hasPlaceholderRegion(item.id) && ' · '}Saved{' '}
                                    {shortDate(saved.created_at)}
                                  </>
                                )}
                              </span>
                            )}
                          </div>
                        </button>
                        <div className={styles.rowActions}>
                          {saved ? (
                            <>
                              <span className={`${styles.statusBadge} ${styles.statusActive}`}>
                                Connected
                              </span>
                              <button
                                type="button"
                                className="button button-outline button-sm"
                                disabled={busy}
                                onClick={() =>
                                  void act(async () => {
                                    await request(
                                      `/api/connections/${encodeURIComponent(item.id)}`,
                                      'DELETE',
                                    );
                                    const message = `${label} connection removed.`;
                                    setNotice(message);
                                    setModalNotice(message);
                                  }, true)
                                }
                              >
                                Remove
                              </button>
                            </>
                          ) : (
                            <span className={`${styles.statusBadge} ${styles.statusMuted}`}>
                              Not set
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeGroup.deployments.length === 1 && connectionMap.has(activeDeployment.id) && (
                <div className={styles.regionOptionRow}>
                  <div className={styles.cellMain}>
                    <strong>{formatDeploymentLabel(activeDeployment, activeGroup.provider)}</strong>
                    <span className={styles.cellSub}>
                      {!hasPlaceholderRegion(activeDeployment.id) && (
                        <>
                          <code>{activeDeployment.id}</code> ·{' '}
                        </>
                      )}
                      Saved {shortDate(connectionMap.get(activeDeployment.id)!.created_at)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await request(
                          `/api/connections/${encodeURIComponent(activeDeployment.id)}`,
                          'DELETE',
                        );
                        setNotice(`${activeGroup.name} provider connection removed.`);
                        forceCloseModal();
                      }, true)
                    }
                  >
                    Remove key
                  </button>
                </div>
              )}

              <form
                className={styles.modalForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  const targetDeployment = activeDeployment;
                  const targetLabel = formatDeploymentLabel(targetDeployment, activeGroup.provider);
                  const submittedDraftRev = draftRevRef.current;
                  const submittedApiKey = apiKey;
                  const submittedEndpoint = providerEndpoint.trim();
                  void act(async () => {
                    await request(
                      `/api/connections/${encodeURIComponent(targetDeployment.id)}`,
                      'PUT',
                      {
                        apiKey: submittedApiKey,
                        ...(targetDeployment.endpointEnv && submittedEndpoint
                          ? { endpoint: submittedEndpoint }
                          : {}),
                      },
                    );
                    if (draftRevRef.current === submittedDraftRev) {
                      setApiKey('');
                      setProviderEndpoint('');
                    }
                    const message = `${targetLabel} saved. Select Pay with your provider account when generating on its routes.`;
                    setNotice(message);
                    if (activeGroup.deployments.length === 1) {
                      forceCloseModal();
                    } else {
                      setModalNotice(message);
                    }
                  }, true);
                }}
              >
                {activeGroup.deployments.length > 1 && (
                  <p className={styles.cellSub} style={{ margin: 0 }}>
                    Target: {formatDeploymentLabel(activeDeployment, activeGroup.provider)}
                    {!hasPlaceholderRegion(activeDeployment.id) && (
                      <>
                        {' '}
                        (<code>{activeDeployment.id}</code>)
                      </>
                    )}
                  </p>
                )}
                <label>
                  Provider API key
                  <input
                    type="password"
                    required
                    disabled={busy}
                    autoComplete="off"
                    value={apiKey}
                    onChange={(event) => {
                      draftRevRef.current += 1;
                      setApiKey(event.target.value);
                    }}
                    placeholder="Stored encrypted on your gateway"
                  />
                </label>

                {activeDeployment.endpointEnv && (
                  <label>
                    Alibaba regional workspace endpoint
                    <input
                      type="url"
                      required
                      disabled={busy}
                      autoComplete="off"
                      value={providerEndpoint}
                      onChange={(event) => {
                        draftRevRef.current += 1;
                        setProviderEndpoint(event.target.value);
                      }}
                      placeholder="https://... matching this regional provider key"
                    />
                  </label>
                )}

                <p className="detail-note">
                  Removing a connection blocks new requests. Accepted generations retain their
                  original provider account and can still finish and be billed.
                </p>

                <div className={styles.modalFooter}>
                  <button
                    type="button"
                    className="button button-outline button-sm"
                    disabled={busy}
                    onClick={dismissModal}
                  >
                    {activeGroup.deployments.length > 1 ? 'Done' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="button button-dark button-sm"
                    disabled={
                      busy ||
                      !apiKey.trim() ||
                      Boolean(activeDeployment.endpointEnv && !providerEndpoint.trim())
                    }
                  >
                    {busy
                      ? 'Saving…'
                      : connectionMap.has(activeDeployment.id)
                        ? 'Update key'
                        : 'Save provider connection'}
                  </button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
