'use client';

import { webEditionClient } from '@opengen/web-edition/client';
import { CopyForAgentButton } from '../agent-copy-button';
import { formatDisclosedRegion } from '../route-identity';
import { formatRemainingUsd } from '../header-session';
import { usePublicOrigin } from '../public-origin';
import type { ActivityItem } from './activity-view';
import { moneyMicros } from './activity-view';
import { AppLink, CopyButton, Icon } from '../ui';
import { playgroundHref } from '../links';
import { firstImage } from '../agent-setup-prompt';
import type { FreeImage } from './first-request';
import { DashboardModelSearch } from './model-search';
import styles from './console.module.css';

interface WorkspaceOverviewProps {
  availableMicros: number | null;
  reservedMicros: number | null;
  hasReadPermission: boolean;
  recentActivity: ActivityItem[];
  hasMoreActivity: boolean;
  loading: boolean;
  /** Set while this workspace has a free image left. Only the hosted site has them. */
  freeImage: FreeImage | null;
}

function statusClass(status: string): string {
  if (status === 'succeeded') return `${styles.statusPill} ${styles.statusSucceeded}`;
  if (status === 'failed' || status === 'cancelled' || status === 'submission-unknown')
    return `${styles.statusPill} ${styles.statusFailed}`;
  return `${styles.statusPill} ${styles.statusPending}`;
}

function shortDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function resolvedCostLabel(item: ActivityItem): { text: string; settled: boolean } {
  if (item.settledMicros !== null) {
    return { text: moneyMicros(item.settledMicros), settled: true };
  }
  if (item.status === 'queued' || item.status === 'running') {
    return { text: 'Pending', settled: false };
  }
  return { text: 'Unsettled', settled: false };
}

export function WorkspaceOverview({
  availableMicros,
  reservedMicros,
  hasReadPermission,
  recentActivity,
  hasMoreActivity,
  loading,
  freeImage,
}: WorkspaceOverviewProps) {
  const origin = usePublicOrigin();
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
  const cliCommand =
    origin === 'https://opengen.dev'
      ? 'npx @opengen-dev/cli login'
      : `OPENGEN_API_URL='${origin.replace(/'/g, "'\\''")}' npx @opengen-dev/cli login`;
  const free = showBilling ? freeImage : null;
  const isZeroCredit = availableMicros !== null && availableMicros <= 0;
  const hasRuns = recentActivity.length > 0;
  const countLabel = !hasReadPermission
    ? null
    : loading && !hasRuns
      ? '—'
      : `${recentActivity.length}${hasMoreActivity ? '+' : ''}`;

  return (
    <div className={styles.overview}>
      <DashboardModelSearch />

      <div className={styles.topBento}>
        <section className={styles.creditCard} aria-label="Available credit">
          <div className={styles.creditTop}>
            <span className={styles.cardEyebrow}>Available credit</span>
            <strong className={styles.creditValue}>
              {availableMicros !== null ? formatRemainingUsd(availableMicros) : '—'}
            </strong>
            <p className={styles.creditNote}>
              {availableMicros === null
                ? hasReadPermission
                  ? loading
                    ? 'Loading workspace balance…'
                    : 'Balance unavailable'
                  : 'Read permission required to view balance'
                : free
                  ? `You have ${free.remaining} free ${free.remaining === 1 ? 'image' : 'images'} left. No credit needed.`
                  : reservedMicros !== null && reservedMicros > 0
                    ? `${formatRemainingUsd(reservedMicros)} reserved for running jobs · 0% model markup`
                    : isZeroCredit
                      ? showBilling
                        ? `Add prepaid credit (from $${minTopUpAmount}) or connect a BYOK provider key.`
                        : 'Connect a BYOK provider key or configure workspace credit on your gateway.'
                      : 'Pay as you go · 0% model route markup'}
            </p>
          </div>
          <div
            className={styles.creditActions}
            data-checking={showBilling && loading && availableMicros === null ? 'true' : undefined}
          >
            {free ? (
              <>
                <AppLink
                  className="button button-dark button-sm"
                  href={playgroundHref(firstImage.modelId, free.routeId, firstImage.operation)}
                >
                  <Icon name="spark" size={14} /> Make a free image
                </AppLink>
                <AppLink className={styles.panelAction} href="/billing">
                  Add credit <Icon name="arrow" size={13} />
                </AppLink>
              </>
            ) : showBilling ? (
              <>
                <AppLink className="button button-dark button-sm" href="/billing">
                  <Icon name="plus" size={14} /> Add credit
                </AppLink>
                <AppLink className={styles.panelAction} href="/billing">
                  Manage billing <Icon name="arrow" size={13} />
                </AppLink>
              </>
            ) : (
              <>
                <AppLink className="button button-dark button-sm" href="/app/providers">
                  <Icon name="plug" size={14} /> Provider keys (BYOK)
                </AppLink>
                <AppLink className={styles.panelAction} href="/app/keys">
                  API keys <Icon name="arrow" size={13} />
                </AppLink>
              </>
            )}
          </div>
        </section>

        <nav className={styles.quickLaunchCard} aria-label="Quick launch">
          <div className={styles.quickLaunchHeader}>
            <span className={styles.cardEyebrow}>Quick launch</span>
          </div>
          <ul className={styles.quickLaunchList}>
            <li>
              <AppLink href="/playground" className={styles.quickLaunchItem}>
                <span
                  className={`${styles.quickTile} ${styles.quickTilePlayground}`}
                  aria-hidden="true"
                >
                  <Icon name="spark" size={15} />
                </span>
                <span className={styles.quickLaunchText}>
                  <strong>Playground</strong>
                  <span>Test models &amp; compare provider rates</span>
                </span>
                <span className={styles.shortcutChevron} aria-hidden="true">
                  <Icon name="arrow" size={14} />
                </span>
              </AppLink>
            </li>
            <li>
              <AppLink href="/app/apps" className={styles.quickLaunchItem}>
                <span className={`${styles.quickTile} ${styles.quickTileAgent}`} aria-hidden="true">
                  <Icon name="link" size={15} />
                </span>
                <span className={styles.quickLaunchText}>
                  <strong>Agents &amp; AI Tools</strong>
                  <span>Connect Claude Code, Codex, Cursor, or ChatGPT</span>
                </span>
                <span className={styles.shortcutChevron} aria-hidden="true">
                  <Icon name="arrow" size={14} />
                </span>
              </AppLink>
            </li>
            <li>
              <AppLink href="/docs/api" className={styles.quickLaunchItem}>
                <span className={`${styles.quickTile} ${styles.quickTileApi}`} aria-hidden="true">
                  <Icon name="code" size={15} />
                </span>
                <span className={styles.quickLaunchText}>
                  <strong>API &amp; CLI docs</strong>
                  <span>HTTP reference, curl snippets &amp; portable CLI</span>
                </span>
                <span className={styles.shortcutChevron} aria-hidden="true">
                  <Icon name="arrow" size={14} />
                </span>
              </AppLink>
            </li>
          </ul>
        </nav>
      </div>

      <section className={styles.panel} aria-label="Recent generations">
        <div className={styles.panelHeader}>
          <div className={styles.panelHeadingGroup}>
            <h2>Recent generations</h2>
            {countLabel !== null && <span className={styles.countBadge}>{countLabel}</span>}
          </div>
        </div>

        {!hasReadPermission ? (
          <p className={styles.emptyWell}>
            Your workspace permissions do not include activity access. Ask a workspace administrator
            for read permission.
          </p>
        ) : (
          <div className={styles.recentBody}>
            {hasRuns ? (
              <>
                <ul className={styles.activityList}>
                  {recentActivity.slice(0, 5).map((item) => {
                    const region = formatDisclosedRegion(item.endpointRegion);
                    const cost = resolvedCostLabel(item);
                    return (
                      <li className={styles.activityRow} key={item.id}>
                        <div className={styles.activityMain}>
                          <div className={styles.activityTitleRow}>
                            <strong>{item.modelId}</strong>
                            <span className={styles.opTag}>{item.operation}</span>
                          </div>
                          <span className={styles.activityMeta}>
                            {[
                              item.providerId ?? 'Unknown provider',
                              region,
                              shortDate(item.createdAt),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                        <div className={styles.activityCost}>
                          <span className={statusClass(item.status)}>
                            {item.status.replaceAll('-', ' ')}
                          </span>
                          <span className={cost.settled ? styles.costSettled : styles.costPending}>
                            {cost.text}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <AppLink className={styles.activityFooterRow} href="/app/activity">
                  <span>View activity</span>
                  <Icon name="arrow" size={14} />
                </AppLink>
              </>
            ) : loading ? (
              <>
                <span className="sr-only" role="status" aria-live="polite">
                  Loading recent generations…
                </span>
                <ul
                  className={styles.activityList}
                  aria-hidden="true"
                  data-testid="overview-recent-loading"
                >
                  {[0, 1, 2].map((index) => (
                    <li className={styles.activityRow} key={index}>
                      <span className={styles.recentSkeletonRow} />
                    </li>
                  ))}
                </ul>
                <AppLink className={styles.activityFooterRow} href="/app/activity">
                  <span>View activity</span>
                  <Icon name="arrow" size={14} />
                </AppLink>
              </>
            ) : (
              <>
                <div className={styles.emptyRecent}>
                  <p>
                    No generations yet. Search a model above, open Playground, or copy setup
                    instructions for your agent.
                  </p>
                  <div className={styles.emptyRecentActions}>
                    <AppLink className="button button-dark button-sm" href="/playground">
                      Open Playground <Icon name="arrow" size={14} />
                    </AppLink>
                    <CopyForAgentButton variant="inline" className={styles.inlineMatchSm} />
                  </div>
                </div>
                <div className={styles.cliStrip}>
                  <div className={styles.cliCommand}>
                    <span className={styles.cliPrompt} aria-hidden="true">
                      $
                    </span>
                    <code>{cliCommand}</code>
                  </div>
                  <CopyButton text={cliCommand} label="Copy CLI login command" />
                </div>
                <AppLink className={styles.activityFooterRow} href="/app/activity">
                  <span>View activity</span>
                  <Icon name="arrow" size={14} />
                </AppLink>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
