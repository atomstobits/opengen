'use client';

import { useEffect, useState } from 'react';
import type {
  WorldSessionEndResponse,
  WorldSessionListPage,
  WorldSessionView,
} from '@media-router/contracts';
import { CopyForAgentButton } from '../agent-copy-button';
import { notifyBrowserSessionChanged } from '../gateway-access';
import { formatDisclosedRegion, hasPlaceholderRegion } from '../route-identity';
import { worldSessionPaths } from '../world-session-paths';
import { readApiJson, requiresBrowserSessionRevalidation } from './api-response';
import {
  activityFilterFields,
  activityIdentity,
  privateWorkspaceHeaders,
  hasWorkspaceAuthority,
  activityQuery,
  moneyMicros,
  sumMicros,
  type ActivityFilters,
  type ActivityItem,
  type ActivityPage,
} from './activity-view';
import styles from './operations.module.css';
import { ActivityAnalytics } from './activity-analytics';

export interface PrivateActivityProps {
  workspaceId: string | null;
  membershipId?: string | null;
  recoveryScope?: string | null;
  permissions: readonly string[];
  onSelectJob?: (id: string) => void;
  embedded?: boolean;
}
/** The identity boundary remounts before a previous workspace's records can render. */
export function PrivateActivity(props: PrivateActivityProps) {
  if (!props.workspaceId || !props.permissions.includes('read'))
    return (
      <p className="detail-note">Your workspace permissions do not include activity access.</p>
    );
  if (!hasWorkspaceAuthority(props))
    return (
      <p className="detail-note" role="status">
        Verify workspace access before loading private activity.
      </p>
    );
  return (
    <ActivityRecords
      key={JSON.stringify([
        props.workspaceId,
        props.membershipId,
        props.recoveryScope,
        [...props.permissions].sort(),
      ])}
      {...props}
    />
  );
}
function ActivityRecords({
  workspaceId,
  recoveryScope,
  permissions,
  onSelectJob,
  embedded = false,
}: PrivateActivityProps) {
  const [view, setView] = useState<'generations' | 'world-sessions'>('generations');
  const [draft, setDraft] = useState<ActivityFilters>({});
  const [filters, setFilters] = useState<ActivityFilters>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [page, setPage] = useState<ActivityPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [showAnalytics, setShowAnalytics] = useState(false);
  useEffect(() => {
    if (view !== 'generations') return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPage(null);
    fetch(`/api/activity?${activityQuery(filters, cursor)}`, {
      cache: 'no-store',
      signal: controller.signal,
      headers: privateWorkspaceHeaders({ workspaceId, recoveryScope }),
    })
      .then(async (response) => {
        const next = await readApiJson<ActivityPage>(
          response,
          'Activity could not be loaded. Try refreshing.',
          {
            signal: controller.signal,
            onError: ({ status, code }) => {
              if (requiresBrowserSessionRevalidation({ status, code })) {
                notifyBrowserSessionChanged();
              }
            },
          },
        );
        if (!controller.signal.aborted) setPage(next);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Activity could not be loaded. Try refreshing.',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [view, workspaceId, recoveryScope, filters, cursor, refresh]);
  const items = page?.items ?? [];
  const observed = items.filter((item) => item.settledMicros !== null);
  const held = items.filter((item) => item.heldMicros !== null);
  function apply(next: ActivityFilters) {
    setPage(null);
    setFilters(next);
    setCursor(null);
    setPrevious([]);
  }
  function navigate(next: string | null) {
    setPage(null);
    setCursor(next);
  }
  return (
    <section className={styles.section} aria-label="Private activity">
      {!embedded && (
        <div className={styles.heading}>
          <div>
            <span className="eyebrow">PRIVATE ACTIVITY</span>
            <h2>Every generation. A clear record.</h2>
            <p>
              Filter exact models and regional deployments. Costs come from your workspace ledger.
            </p>
          </div>
          <button
            className="button button-outline button-sm"
            disabled={view === 'generations' && loading}
            onClick={() => {
              if (view === 'generations') setPage(null);
              setRefresh((n) => n + 1);
            }}
          >
            Refresh
          </button>
        </div>
      )}
      <nav className={styles.tabs} aria-label="Activity view">
        <button
          type="button"
          aria-current={view === 'generations' ? 'page' : undefined}
          onClick={() => setView('generations')}
        >
          Generations
        </button>
        <button
          type="button"
          aria-current={view === 'world-sessions' ? 'page' : undefined}
          onClick={() => setView('world-sessions')}
        >
          World sessions
        </button>
      </nav>
      {view === 'world-sessions' ? (
        <WorldSessionsRecords
          workspaceId={workspaceId}
          recoveryScope={recoveryScope}
          canGenerate={permissions.includes('generate')}
          embedded={embedded}
          refresh={refresh}
        />
      ) : (
        <>
          <form
            className={styles.filters}
            onSubmit={(event) => {
              event.preventDefault();
              apply({ ...draft });
            }}
          >
            <details>
              <summary>
                Filter activity{Object.values(filters).some(Boolean) ? ' · filters applied' : ''}
              </summary>
              <div className={styles.filterGrid}>
                {activityFilterFields.map(([field, label]) => (
                  <label key={field}>
                    {label}
                    <input
                      maxLength={200}
                      value={draft[field] ?? ''}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, [field]: event.target.value }))
                      }
                      placeholder={field === 'keyId' ? 'Stable key ID' : 'Any'}
                    />
                  </label>
                ))}
                <label>
                  From day (UTC)
                  <input
                    type="date"
                    value={draft.since ?? ''}
                    max={draft.until}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, since: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Through day (UTC)
                  <input
                    type="date"
                    value={draft.until ?? ''}
                    min={draft.since}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, until: event.target.value }))
                    }
                  />
                </label>
              </div>
              <div className={styles.actions}>
                <button type="submit" className="button button-dark button-sm" disabled={loading}>
                  Apply filters
                </button>
                <button
                  type="button"
                  className="text-link"
                  disabled={loading}
                  onClick={() => {
                    setDraft({});
                    apply({});
                  }}
                >
                  Clear filters
                </button>
              </div>
            </details>
          </form>
          {error && (
            <p className="error-notice" role="alert">
              {error}
            </p>
          )}
          {embedded ? (
            <div className={styles.compactStats} aria-label="Current page totals">
              <span>
                Generations:<strong>{page ? items.length : '—'}</strong>
              </span>
              <span>
                Settled cost:
                <strong>
                  {page ? moneyMicros(sumMicros(observed.map((item) => item.settledMicros!))) : '—'}
                </strong>
                {page && items.length > observed.length && (
                  <span> ({items.length - observed.length} pending or unknown)</span>
                )}
              </span>
            </div>
          ) : (
            <div className={styles.stats} aria-label="Current page totals">
              <div>
                <span>Generations on this page</span>
                <strong>{page ? items.length : '—'}</strong>
              </div>
              <div>
                <span>Settled on this page</span>
                <strong>
                  {page ? moneyMicros(sumMicros(observed.map((item) => item.settledMicros!))) : '—'}
                </strong>
                <small>
                  {observed.length} confirmed · {items.length - observed.length} pending or unknown
                </small>
              </div>
              <div>
                <span>Still held on this page</span>
                <strong>
                  {page && held.length === items.length
                    ? moneyMicros(sumMicros(held.map((item) => item.heldMicros!)))
                    : 'Unknown'}
                </strong>
                <small>Temporary holds, separate from settled spend</small>
              </div>
            </div>
          )}
          <div
            className={`${styles.tableWrap} ${styles.activityTableWrap}`}
            aria-busy={loading}
            data-loading={loading ? 'true' : 'false'}
          >
            {loading && (
              <span className={styles.srOnly} role="status" aria-live="polite">
                Loading activity…
              </span>
            )}
            <table className={`${styles.table} ${styles.activityTable}`}>
              <caption className={styles.srOnly}>
                Private workspace generation history, newest first
              </caption>
              <colgroup>
                <col
                  className={onSelectJob ? styles.activityColModel : styles.activityColModelWide}
                />
                <col
                  className={onSelectJob ? styles.activityColStatus : styles.activityColStatusWide}
                />
                <col
                  className={onSelectJob ? styles.activityColCost : styles.activityColCostWide}
                />
                <col
                  className={
                    onSelectJob ? styles.activityColIdentity : styles.activityColIdentityWide
                  }
                />
                {onSelectJob && <col className={styles.activityColDetails} />}
              </colgroup>
              <thead>
                <tr>
                  <th>Model &amp; route</th>
                  <th>Generation / delivery</th>
                  <th>Cost</th>
                  <th>Identity &amp; project</th>
                  {onSelectJob && <th>Details</th>}
                </tr>
              </thead>
              <tbody>
                {loading
                  ? [0, 1, 2].map((index) => (
                      <ActivitySkeletonRow key={index} hasDetails={Boolean(onSelectJob)} />
                    ))
                  : items.map((item) => (
                      <ActivityRow key={item.id} item={item} onSelectJob={onSelectJob} />
                    ))}
              </tbody>
            </table>
            {!loading && page && !items.length && (
              <div className={styles.empty}>
                <h3>No generations in this view.</h3>
                <p>
                  Adjust your filters, create in the playground, or copy instructions for your
                  agent.
                </p>
                <div className={styles.emptyActions}>
                  <a className="button button-dark button-sm" href="/playground">
                    Open playground ↗
                  </a>
                  <CopyForAgentButton variant="inline" className={styles.emptyAgentCta} />
                </div>
              </div>
            )}
          </div>
          <div className={styles.pagination}>
            <p>
              Newest first · 25 per page. New generations appear when you return to the newest page.
            </p>
            <div className={styles.actions}>
              <button
                className="button button-outline button-sm"
                disabled={loading || !previous.length}
                onClick={() => {
                  navigate(previous.at(-1) ?? null);
                  setPrevious((value) => value.slice(0, -1));
                }}
              >
                Newer
              </button>
              <button
                className="button button-outline button-sm"
                disabled={loading || !page?.nextCursor}
                onClick={() => {
                  setPrevious((value) => [...value, cursor]);
                  navigate(page!.nextCursor);
                }}
              >
                Older
              </button>
            </div>
          </div>
          <p className="detail-note">
            Legacy identity and missing delivery evidence remain unknown. A reservation is a
            temporary hold; pending settlement does not confirm a refund. These are private page
            totals, not an all-time report.
          </p>
          <div className={styles.actions}>
            <button
              className="button button-outline button-sm"
              aria-expanded={showAnalytics}
              onClick={() => setShowAnalytics((current) => !current)}
            >
              {showAnalytics ? 'Close usage report' : 'View private usage report'}
            </button>
          </div>
          {showAnalytics && (
            <ActivityAnalytics
              key={JSON.stringify([filters, workspaceId, recoveryScope])}
              filters={filters}
              workspaceId={workspaceId}
              recoveryScope={recoveryScope}
            />
          )}
        </>
      )}
    </section>
  );
}

function WorldSessionsRecords({
  workspaceId,
  recoveryScope,
  canGenerate,
  embedded,
  refresh,
}: {
  workspaceId: string | null;
  recoveryScope?: string | null;
  canGenerate: boolean;
  embedded: boolean;
  refresh: number;
}) {
  const [cursor, setCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [page, setPage] = useState<WorldSessionListPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPage(null);
    const params = new URLSearchParams({ limit: '25' });
    if (cursor) params.set('cursor', cursor);
    fetch(`/v1/world-sessions?${params.toString()}`, {
      cache: 'no-store',
      signal: controller.signal,
      headers: privateWorkspaceHeaders({ workspaceId, recoveryScope }),
    })
      .then(async (response) => {
        const next = await readApiJson<WorldSessionListPage>(
          response,
          'World sessions could not be loaded. Try refreshing.',
          {
            signal: controller.signal,
            onError: ({ status, code }) => {
              if (requiresBrowserSessionRevalidation({ status, code })) {
                notifyBrowserSessionChanged();
              }
            },
          },
        );
        if (!controller.signal.aborted) setPage(next);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'World sessions could not be loaded. Try refreshing.',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [workspaceId, recoveryScope, cursor, refresh, localRefresh]);

  async function handleStopSession(sessionId: string) {
    if (!canGenerate || stoppingId) return;
    setStoppingId(sessionId);
    setError('');
    try {
      const response = await fetch(worldSessionPaths(sessionId).end, {
        method: 'POST',
        cache: 'no-store',
        headers: privateWorkspaceHeaders({ workspaceId, recoveryScope }),
      });
      const ended = await readApiJson<WorldSessionEndResponse>(
        response,
        'World session could not be stopped. Try refreshing.',
        {
          onError: ({ status, code }) => {
            if (requiresBrowserSessionRevalidation({ status, code })) {
              notifyBrowserSessionChanged();
            }
          },
        },
      );
      setPage((current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) =>
                item.id === sessionId
                  ? {
                      ...item,
                      status: ended.status,
                      endReason: ended.endReason,
                      endedAt: ended.endedAt,
                      settledMicros: ended.settledMicros,
                      reservedMicros: ended.reservedMicros,
                    }
                  : item,
              ),
            }
          : current,
      );
      setLocalRefresh((n) => n + 1);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'World session could not be stopped. Try refreshing.',
      );
    } finally {
      setStoppingId(null);
    }
  }

  const items = page?.items ?? [];
  const settled = items.filter((item) => item.settledMicros !== null);
  const activeHeld = items.filter(
    (item) => item.status === 'creating' || item.status === 'active' || item.status === 'closing',
  );

  return (
    <>
      {error && (
        <p
          className="error-notice og-private-content ph-no-capture"
          data-og-private="true"
          role="alert"
        >
          {error}
        </p>
      )}
      {embedded ? (
        <div className={styles.compactStats} aria-label="Current page world session totals">
          <span>
            World sessions:<strong>{page ? items.length : '—'}</strong>
          </span>
          <span>
            Settled cost:
            <strong>
              {page ? moneyMicros(sumMicros(settled.map((item) => item.settledMicros!))) : '—'}
            </strong>
            {page && items.length > settled.length && (
              <span> ({items.length - settled.length} pending or unsettled)</span>
            )}
          </span>
          <span>
            Active holds:
            <strong>
              {page ? moneyMicros(sumMicros(activeHeld.map((item) => item.reservedMicros))) : '—'}
            </strong>
          </span>
        </div>
      ) : (
        <div className={styles.stats} aria-label="Current page world session totals">
          <div>
            <span>World sessions on this page</span>
            <strong>{page ? items.length : '—'}</strong>
          </div>
          <div>
            <span>Settled on this page</span>
            <strong>
              {page ? moneyMicros(sumMicros(settled.map((item) => item.settledMicros!))) : '—'}
            </strong>
            <small>
              {settled.length} settled · {items.length - settled.length} active or unsettled
            </small>
          </div>
          <div>
            <span>Active / unclaimed holds</span>
            <strong>
              {page ? moneyMicros(sumMicros(activeHeld.map((item) => item.reservedMicros))) : '—'}
            </strong>
            <small>Upper-bound holds; unused credit releases on settlement</small>
          </div>
        </div>
      )}
      <div
        className={`${styles.tableWrap} ${styles.activityTableWrap}`}
        aria-busy={loading}
        data-loading={loading ? 'true' : 'false'}
      >
        {loading && (
          <span className={styles.srOnly} role="status" aria-live="polite">
            Loading world sessions…
          </span>
        )}
        <table className={`${styles.table} ${styles.activityTable}`}>
          <caption className={styles.srOnly}>
            Private workspace interactive world sessions, newest first
          </caption>
          <colgroup>
            <col className={styles.activityColModel} />
            <col className={styles.activityColStatus} />
            <col className={styles.activityColCost} />
            <col className={styles.activityColIdentity} />
            <col className={styles.activityColDetails} />
          </colgroup>
          <thead>
            <tr>
              <th>Model &amp; route</th>
              <th>Status &amp; end reason</th>
              <th>Held / settled</th>
              <th>Session &amp; project</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading
              ? [0, 1, 2].map((index) => <ActivitySkeletonRow key={index} hasDetails />)
              : items.map((session) => (
                  <WorldSessionRow
                    key={session.id}
                    session={session}
                    canGenerate={canGenerate}
                    stopping={stoppingId === session.id}
                    onStop={() => void handleStopSession(session.id)}
                  />
                ))}
          </tbody>
        </table>
        {!loading && page && !items.length && (
          <div className={styles.empty}>
            <h3>No world sessions in this view.</h3>
            <p>
              Start an interactive world session in the playground, or create one via{' '}
              <code>POST /v1/world-sessions</code> or MCP <code>world_session_create</code>.
            </p>
            <div className={styles.emptyActions}>
              <a className="button button-dark button-sm" href="/playground">
                Open playground ↗
              </a>
              <CopyForAgentButton variant="inline" className={styles.emptyAgentCta} />
            </div>
          </div>
        )}
      </div>
      <div className={styles.pagination}>
        <p>Newest first · 25 per page. Active and unclaimed sessions can be stopped immediately.</p>
        <div className={styles.actions}>
          <button
            type="button"
            className="button button-outline button-sm"
            disabled={loading || !previous.length}
            onClick={() => {
              setPage(null);
              setCursor(previous.at(-1) ?? null);
              setPrevious((value) => value.slice(0, -1));
            }}
          >
            Newer
          </button>
          <button
            type="button"
            className="button button-outline button-sm"
            disabled={loading || !page?.nextCursor}
            onClick={() => {
              setPrevious((value) => [...value, cursor]);
              setPage(null);
              setCursor(page!.nextCursor);
            }}
          >
            Older
          </button>
        </div>
      </div>
      <p className="detail-note">
        Interactive world sessions reserve an upper-bound credit hold up to{' '}
        <code>maxDurationSeconds</code>. Ending a session stops upstream billing and releases any
        unused hold once settled.
      </p>
    </>
  );
}

function WorldSessionRow({
  session,
  canGenerate,
  stopping,
  onStop,
}: {
  session: WorldSessionView;
  canGenerate: boolean;
  stopping: boolean;
  onStop: () => void;
}) {
  const canStop = session.status === 'creating' || session.status === 'active';
  const statusClass =
    session.status === 'settled' || session.status === 'ended'
      ? styles.statusSucceeded
      : session.status === 'failed'
        ? styles.statusFailed
        : styles.statusPending;
  return (
    <tr>
      <td>
        <strong>{session.modelId}</strong>
        <small>
          world-session · up to {session.maxDurationSeconds}s (min {session.minBillableSeconds}s) ·{' '}
          {new Date(session.createdAt).toLocaleString()}
        </small>
        {!hasPlaceholderRegion(session.routeId) && <code>{session.routeId}</code>}
        {!hasPlaceholderRegion(session.deploymentId) && (
          <small title={session.deploymentId}>{session.deploymentId}</small>
        )}
      </td>
      <td>
        <span className={`${styles.status} ${statusClass}`}>
          {session.status.replaceAll('-', ' ')}
        </span>
        {session.endReason ? (
          <small>End reason: {session.endReason.replaceAll('_', ' ')}</small>
        ) : session.status === 'creating' ? (
          <small>
            Unclaimed hold · expires {new Date(session.creatingExpiresAt).toLocaleTimeString()}
          </small>
        ) : session.status === 'active' && session.deadlineAt ? (
          <small>Active · cap {new Date(session.deadlineAt).toLocaleTimeString()}</small>
        ) : null}
        {session.error && (
          <small className="og-private-content ph-no-capture" data-og-private="true">
            {session.error}
          </small>
        )}
      </td>
      <td>
        <strong>
          {session.settledMicros !== null
            ? moneyMicros(session.settledMicros)
            : canStop || session.status === 'closing'
              ? 'Pending'
              : 'Unsettled'}
        </strong>
        <small>Hold: {moneyMicros(session.reservedMicros)}</small>
      </td>
      <td>
        {session.metadata?.project ? (
          <small className="og-private-content ph-no-capture" data-og-private="true">
            {session.metadata.project}
          </small>
        ) : (
          <small>No project recorded</small>
        )}
        <code className="og-private-content ph-no-capture" data-og-private="true">
          {session.id}
        </code>
      </td>
      <td>
        <div className={styles.actions}>
          <a
            className="text-link og-private-content ph-no-capture"
            data-og-private="true"
            href={`/playground?model=${encodeURIComponent(session.modelId)}&operation=world-session&worldSession=${encodeURIComponent(session.id)}`}
          >
            Open in Playground ↗
          </a>
          {canStop && (
            <button
              type="button"
              className="button button-outline button-sm"
              disabled={!canGenerate || stopping}
              title={
                canGenerate
                  ? 'Stop this world session and release unused hold'
                  : 'Requires generate permission to stop sessions'
              }
              onClick={onStop}
            >
              {stopping ? 'Stopping…' : 'Stop session'}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}
function ActivitySkeletonRow({ hasDetails }: { hasDetails: boolean }) {
  return (
    <tr aria-hidden="true" data-testid="activity-skeleton-row">
      <td>
        <div className={styles.activitySkeletonStack}>
          <span className={styles.activitySkeletonLineLg} />
          <span className={styles.activitySkeletonLineMd} />
          <span className={styles.activitySkeletonLineMd} />
          <span className={styles.activitySkeletonLineSm} />
        </div>
      </td>
      <td>
        <div className={styles.activitySkeletonStack}>
          <span className={styles.activitySkeletonPill} />
          <span className={styles.activitySkeletonLineMd} />
        </div>
      </td>
      <td>
        <div className={styles.activitySkeletonStack}>
          <span className={styles.activitySkeletonLineSm} />
        </div>
      </td>
      <td>
        <div className={styles.activitySkeletonStack}>
          <span className={styles.activitySkeletonLineMd} />
          <span className={styles.activitySkeletonLineSm} />
          <span className={styles.activitySkeletonLineLg} />
        </div>
      </td>
      {hasDetails && (
        <td>
          <span className={styles.activitySkeletonLineSm} />
        </td>
      )}
    </tr>
  );
}
function ActivityRow({
  item,
  onSelectJob,
}: {
  item: ActivityItem;
  onSelectJob?: (id: string) => void;
}) {
  const region = formatDisclosedRegion(item.endpointRegion);
  return (
    <tr>
      <td>
        <strong>{item.modelId}</strong>
        <small>
          {item.operation} · {new Date(item.createdAt).toLocaleString()}
        </small>
        {!hasPlaceholderRegion(item.routeId) && <code>{item.routeId}</code>}
        <small>
          {region
            ? `${item.providerId ?? 'Unknown provider'} · ${region}`
            : (item.providerId ?? 'Unknown provider')}
        </small>
        {!hasPlaceholderRegion(item.deploymentId) && (
          <small title={item.deploymentId}>{item.deploymentId}</small>
        )}
      </td>
      <td>
        <span
          className={`${styles.status} ${
            item.status === 'succeeded'
              ? styles.statusSucceeded
              : item.status === 'failed' ||
                  item.status === 'cancelled' ||
                  item.status === 'submission-unknown'
                ? styles.statusFailed
                : styles.statusPending
          }`}
        >
          {item.status.replaceAll('-', ' ')}
        </span>
        <small>Delivery: {item.deliveryStatus ?? 'Unverified'}</small>
        {item.progress && (
          <small>
            {item.progress.phase}
            {item.progress.percent == null ? '' : ` · ${item.progress.percent}%`} ·{' '}
            {item.progress.source}
          </small>
        )}
      </td>
      <td>
        <strong>
          {item.settledMicros !== null
            ? moneyMicros(item.settledMicros)
            : item.status === 'queued' || item.status === 'running'
              ? 'Pending'
              : 'Unsettled'}
        </strong>
        {item.accountingState === 'mismatch' && <small>Ledger reconciliation needed</small>}
      </td>
      <td>
        <span className={styles.identity}>{activityIdentity(item)}</span>
        {item.attribution?.keyId && item.attribution.membershipId && (
          <small>Key {item.attribution.keyId}</small>
        )}
        <small>{item.project ?? 'No project recorded'}</small>
        <code>{item.id}</code>
      </td>
      {onSelectJob && (
        <td>
          <button
            type="button"
            className="text-link"
            aria-label={`View generation ${item.id}`}
            onClick={() => onSelectJob(item.id)}
          >
            View ↗
          </button>
        </td>
      )}
    </tr>
  );
}
