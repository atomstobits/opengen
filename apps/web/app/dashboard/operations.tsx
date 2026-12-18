'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { notifyBrowserSessionChanged } from '../gateway-access';
import { formatRemainingUsd } from '../header-session';
import { readApiJson, requiresBrowserSessionRevalidation } from './api-response';
import {
  moneyMicros,
  privateWorkspaceHeaders,
  hasWorkspaceAuthority,
  type PrivateWorkspaceAuthority,
} from './activity-view';
import styles from './operations.module.css';

type AlertSettings = {
  enabled: boolean;
  low_balance_micros: number | string | null;
  spending_limit_micros: number | string | null;
  key_expiry_hours: number | null;
  webhook_failures: boolean;
};
type Alert = {
  alert_key: string;
  active: boolean;
  data: Record<string, unknown>;
  updated_at: string;
};
type Notification = {
  id: string;
  type: 'alert.triggered' | 'alert.resolved';
  createdAt: string;
  readAt: string | null;
  data: Record<string, unknown>;
};
type Preferences = {
  inApp: boolean;
  eventTypes: ('alert.triggered' | 'alert.resolved')[];
  email: boolean;
  emailRecipient?: string | null;
  recipientVerified?: boolean;
  emailAvailable: boolean;
};
interface OperationsProps {
  workspaceId: string | null;
  membershipId?: string | null;
  recoveryScope?: string | null;
  permissions: readonly string[];
  initialView?: 'alerts' | 'notifications';
}

async function requestForWorkspace<T>(
  authority: PrivateWorkspaceAuthority,
  path: string,
  signal: AbortSignal,
  method = 'GET',
  input?: unknown,
  fallback = 'The request could not be completed.',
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
  return readApiJson<T>(response, fallback, {
    signal,
    onError: ({ status, code }) => {
      if (requiresBrowserSessionRevalidation({ status, code })) {
        notifyBrowserSessionChanged();
      }
    },
  });
}
function useOperationRequest({ workspaceId, recoveryScope }: PrivateWorkspaceAuthority) {
  return useCallback(
    async <T,>(
      path: string,
      signal: AbortSignal,
      method = 'GET',
      input?: unknown,
      fallback = 'The request could not be completed.',
    ): Promise<T> =>
      requestForWorkspace<T>({ workspaceId, recoveryScope }, path, signal, method, input, fallback),
    [workspaceId, recoveryScope],
  );
}
/** Re-keying also removes one-time secrets before another identity can render. */
export function WorkspaceOperations(props: OperationsProps) {
  if (!props.workspaceId) return null;
  if (!hasWorkspaceAuthority(props))
    return (
      <p className="detail-note" role="status">
        Verify workspace access before loading private operations.
      </p>
    );
  return (
    <OperationViews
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
function OperationViews(props: OperationsProps) {
  const canManage = props.permissions.includes('webhooks:write');
  const canNotify = props.permissions.includes('read') && Boolean(props.membershipId);
  const preferredView =
    props.initialView === 'notifications' && canNotify
      ? 'notifications'
      : props.initialView === 'alerts' && canManage
        ? 'alerts'
        : canManage
          ? 'alerts'
          : 'notifications';
  const [view, setView] = useState<'alerts' | 'notifications'>(preferredView);
  useEffect(() => {
    setView(preferredView);
  }, [preferredView]);
  if (!canManage && !canNotify)
    return (
      <p className="detail-note">
        Alert settings require workspace administration permission. Personal notifications require
        an active workspace membership.
      </p>
    );
  const tabs = [
    ...(canManage ? (['alerts'] as const) : []),
    ...(canNotify ? (['notifications'] as const) : []),
  ];
  return (
    <section className={styles.section} aria-label="Workspace operations">
      <nav className={styles.tabs} aria-label="Operations sections">
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            aria-current={tab === view ? 'page' : undefined}
            onClick={() => setView(tab)}
          >
            {tab === 'alerts' ? 'Alerts' : 'Your notifications'}
          </button>
        ))}
      </nav>
      {view === 'alerts' && canManage ? (
        <Alerts authority={props} />
      ) : canNotify ? (
        <Notifications authority={props} />
      ) : null}
    </section>
  );
}
function useActions() {
  const active = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);
  async function act(operation: (signal: AbortSignal) => Promise<string | void>) {
    if (controller.current) return;
    const pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await operation(pending.signal);
      if (active.current) {
        setNotice(next ?? 'Saved.');
        setRefresh((n) => n + 1);
      }
    } catch (cause) {
      if (active.current && !pending.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'The request could not be completed.');
    } finally {
      controller.current = null;
      if (active.current) setBusy(false);
    }
  }
  return { busy, error, notice, refresh, setRefresh, setError, act };
}
function Messages({ error, notice }: { error: string; notice: string }) {
  return (
    <>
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
    </>
  );
}
const defaultAlerts: AlertSettings = {
  enabled: false,
  low_balance_micros: null,
  spending_limit_micros: null,
  key_expiry_hours: null,
  webhook_failures: false,
};
function Alerts({ authority }: { authority: PrivateWorkspaceAuthority }) {
  const request = useOperationRequest(authority);
  const state = useActions();
  const [settings, setSettings] = useState<AlertSettings>(defaultAlerts);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      request<AlertSettings>(
        '/api/alerts/settings',
        controller.signal,
        'GET',
        undefined,
        'Alerts could not be loaded.',
      ),
      request<Alert[]>(
        '/api/alerts',
        controller.signal,
        'GET',
        undefined,
        'Alerts could not be loaded.',
      ),
    ])
      .then(([nextSettings, nextAlerts]) => {
        if (!controller.signal.aborted) {
          setSettings(nextSettings);
          setAlerts(nextAlerts);
          state.setError('');
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          state.setError(cause instanceof Error ? cause.message : 'Alerts could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [state.refresh, request]);
  return (
    <>
      <div className={styles.heading}>
        <div>
          <span className="eyebrow">WORKSPACE HEALTH</span>
          <h2>Keep the useful signals close.</h2>
          <p>
            Alert conditions resolve when they clear. Personal read state is separate for every
            member.
          </p>
        </div>
      </div>
      <Messages error={state.error} notice={state.notice} />
      <div className={styles.split}>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            void state.act(async (signal) => {
              await request('/api/alerts/settings', signal, 'PUT', {
                enabled: settings.enabled,
                lowBalanceMicros:
                  settings.low_balance_micros === null ? null : Number(settings.low_balance_micros),
                spendingLimitMicros:
                  settings.spending_limit_micros === null
                    ? null
                    : Number(settings.spending_limit_micros),
                keyExpiryHours: settings.key_expiry_hours,
                webhookFailures: settings.webhook_failures,
              });
              return 'Workspace alert settings saved.';
            });
          }}
        >
          <fieldset disabled={state.busy || loading} className={styles.fieldset}>
            <legend>Alert settings</legend>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(event) =>
                  setSettings((value) => ({ ...value, enabled: event.target.checked }))
                }
              />
              Enable workspace alerts
            </label>
            <MoneyInput
              label="Low balance, USD"
              value={settings.low_balance_micros}
              onChange={(value) =>
                setSettings((current) => ({ ...current, low_balance_micros: value }))
              }
            />
            <MoneyInput
              label="Settled spend in 24 hours, USD"
              value={settings.spending_limit_micros}
              onChange={(value) =>
                setSettings((current) => ({ ...current, spending_limit_micros: value }))
              }
            />
            <label>
              Key expiry warning, hours
              <input
                type="number"
                min={1}
                max={720}
                step={1}
                value={settings.key_expiry_hours ?? ''}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    key_expiry_hours: event.target.value ? Number(event.target.value) : null,
                  }))
                }
                placeholder="Disabled"
              />
            </label>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={settings.webhook_failures}
                onChange={(event) =>
                  setSettings((value) => ({ ...value, webhook_failures: event.target.checked }))
                }
              />
              Alert when webhook delivery fails
            </label>
            <button type="submit" className="button button-dark button-sm">
              {state.busy ? 'Saving…' : 'Save alert settings'}
            </button>
          </fieldset>
        </form>
        <div className={styles.records} aria-busy={loading}>
          {loading && <p role="status">Loading alerts…</p>}
          {alerts.map((alert) => (
            <article className={styles.record} key={alert.alert_key}>
              <div className={styles.recordHeading}>
                <h3>{alertTitle(alert.data, alert.alert_key)}</h3>
                <span className={styles.status}>{alert.active ? 'Active' : 'Resolved'}</span>
              </div>
              <AlertEvidence data={alert.data} />
              <small>{new Date(alert.updated_at).toLocaleString()}</small>
            </article>
          ))}
          {!loading && !alerts.length && <p>No alert conditions recorded.</p>}
        </div>
      </div>
    </>
  );
}
function MoneyInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | string | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min="0"
        max="9007199254"
        step="0.000001"
        value={value === null ? '' : Number(value) / 1_000_000}
        onChange={(event) => {
          const next =
            event.target.value === '' ? null : Math.round(Number(event.target.value) * 1_000_000);
          if (next === null || Number.isSafeInteger(next)) onChange(next);
        }}
        placeholder="Disabled"
      />
    </label>
  );
}
function alertTitle(data: Record<string, unknown>, fallback: string): string {
  return data.kind === 'low_balance'
    ? 'Credit is running low'
    : data.kind === 'spending'
      ? 'Spending threshold reached'
      : data.kind === 'key_expiry'
        ? 'An API key is nearing expiry'
        : data.kind === 'webhook_delivery'
          ? 'Webhook delivery needs attention'
          : fallback === 'balance'
            ? 'Balance alert'
            : 'Workspace alert';
}
/** Only explicitly safe fields are rendered, never an arbitrary event-data dump. */
function AlertEvidence({ data }: { data: Record<string, unknown> }) {
  const rows: ReactNode[] = [];
  for (const [field, label] of [
    ['availableMicros', 'Available'],
    ['spentMicros', 'Settled spend'],
    ['thresholdMicros', 'Threshold'],
  ] as const)
    if (typeof data[field] === 'number' && Number.isSafeInteger(data[field]))
      rows.push(
        <p key={field}>
          {label}:{' '}
          {field === 'availableMicros'
            ? formatRemainingUsd(data[field] as number)
            : moneyMicros(data[field] as number)}
        </p>,
      );
  if (data.reason === 'condition_cleared')
    rows.push(<p key="reason">The condition has cleared.</p>);
  if (data.reason === 'alerts_disabled')
    rows.push(<p key="reason">Workspace alerts were disabled.</p>);
  return <>{rows}</>;
}
function Notifications({ authority }: { authority: PrivateWorkspaceAuthority }) {
  const request = useOperationRequest(authority);
  const state = useActions();
  const [items, setItems] = useState<Notification[]>([]);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [cursor, setCursor] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setItems([]);
    Promise.all([
      request<{ items: Notification[]; nextCursor: string | null }>(
        `/api/notifications?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        controller.signal,
        'GET',
        undefined,
        'Notifications could not be loaded.',
      ),
      request<Preferences>(
        '/api/notifications/preferences',
        controller.signal,
        'GET',
        undefined,
        'Notifications could not be loaded.',
      ),
    ])
      .then(([page, nextPreferences]) => {
        if (!controller.signal.aborted) {
          setItems(page.items);
          setNextCursor(page.nextCursor);
          setPreferences(nextPreferences);
          state.setError('');
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          state.setError(
            cause instanceof Error ? cause.message : 'Notifications could not be loaded.',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [state.refresh, cursor, request]);
  return (
    <>
      <div className={styles.heading}>
        <div>
          <span className="eyebrow">JUST FOR YOU</span>
          <h2>Your workspace notifications.</h2>
          <p>Marking a notification read changes only your read state in this workspace.</p>
        </div>
        <button
          className="button button-outline button-sm"
          disabled={loading || state.busy}
          onClick={() => state.setRefresh((n) => n + 1)}
        >
          Refresh
        </button>
      </div>
      <Messages error={state.error} notice={state.notice} />
      <div className={styles.split}>
        <div className={styles.records} aria-busy={loading}>
          {loading && <p role="status">Loading notifications…</p>}
          {items.map((item) => (
            <article key={item.id} className={styles.record}>
              <div className={styles.recordHeading}>
                <h3>{alertTitle(item.data, String(item.data.alertKey ?? ''))}</h3>
                <span className={styles.status}>
                  {item.readAt ? 'Read' : 'Unread'} ·{' '}
                  {item.type === 'alert.resolved' ? 'Resolved' : 'Triggered'}
                </span>
              </div>
              <AlertEvidence data={item.data} />
              <small>{new Date(item.createdAt).toLocaleString()}</small>
              {!item.readAt && (
                <button
                  className="text-link"
                  disabled={state.busy}
                  onClick={() =>
                    void state.act(async (signal) => {
                      await request(
                        `/api/notifications/${encodeURIComponent(item.id)}/read`,
                        signal,
                        'POST',
                      );
                      return 'Notification marked read for you.';
                    })
                  }
                >
                  Mark read
                </button>
              )}
            </article>
          ))}
          {!loading && !items.length && <p>No notifications in this view.</p>}
          <div className={styles.actions}>
            <button
              className="button button-outline button-sm"
              disabled={loading || !previous.length}
              onClick={() => {
                setCursor(previous.at(-1) ?? null);
                setPrevious((current) => current.slice(0, -1));
              }}
            >
              Newer
            </button>
            <button
              className="button button-outline button-sm"
              disabled={loading || !nextCursor}
              onClick={() => {
                setPrevious((current) => [...current, cursor]);
                setCursor(nextCursor);
              }}
            >
              Older
            </button>
          </div>
        </div>
        {preferences && (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void state.act(async (signal) => {
                await request('/api/notifications/preferences', signal, 'PUT', {
                  inApp: preferences.inApp,
                  eventTypes: preferences.eventTypes,
                  email: preferences.email,
                });
                return 'Your notification preferences saved.';
              });
            }}
          >
            <fieldset className={styles.fieldset} disabled={state.busy}>
              <legend>Your preferences</legend>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={preferences.inApp}
                  onChange={(event) =>
                    setPreferences(
                      (current) => current && { ...current, inApp: event.target.checked },
                    )
                  }
                />
                Show in-app notifications
              </label>
              {(['alert.triggered', 'alert.resolved'] as const).map((type) => (
                <label key={type} className={styles.check}>
                  <input
                    type="checkbox"
                    checked={preferences.eventTypes.includes(type)}
                    onChange={(event) =>
                      setPreferences(
                        (current) =>
                          current && {
                            ...current,
                            eventTypes: event.target.checked
                              ? [...current.eventTypes, type]
                              : current.eventTypes.filter((value) => value !== type),
                          },
                      )
                    }
                  />
                  {type === 'alert.triggered'
                    ? 'New alert conditions'
                    : 'Resolved alert conditions'}
                </label>
              ))}
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={preferences.email}
                  disabled={!preferences.emailAvailable}
                  onChange={(event) =>
                    setPreferences(
                      (current) => current && { ...current, email: event.target.checked },
                    )
                  }
                />
                Email operational alerts
                {preferences.emailRecipient ? ` to ${preferences.emailRecipient}` : ''}
              </label>
              <p className="detail-note">
                {preferences.emailAvailable
                  ? 'Email contains only a short notice and a sign-in link. Queued retries stop when you disable it; an already sent request may still arrive.'
                  : 'Email notifications are not enabled here. A configured relay and your verified sign-in address are required for this membership.'}
              </p>
              <button className="button button-dark button-sm" type="submit">
                {state.busy ? 'Saving…' : 'Save preferences'}
              </button>
            </fieldset>
          </form>
        )}
      </div>
    </>
  );
}
