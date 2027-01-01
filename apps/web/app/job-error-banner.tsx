'use client';

import { resolveCatalogRoute, type Catalog, type Job } from '@media-router/contracts';
import { buildJobErrorSummary } from './job-error-summary';
import { routeIdentity } from './playground-pricing';
import { formatRouteLabel } from './route-identity';

export { buildJobErrorSummary, type JobErrorSummary } from './job-error-summary';

export function JobErrorBanner({
  job,
  catalog,
  onSwitchRoute,
  onEditSettings,
}: {
  job: Pick<
    Job,
    | 'status'
    | 'deliveryStatus'
    | 'error'
    | 'structuredError'
    | 'reservedMicros'
    | 'settledMicros'
    | 'input'
  >;
  catalog?: Catalog;
  onSwitchRoute?: (routeId: string) => void;
  onEditSettings?: () => void;
}) {
  const summary = buildJobErrorSummary(job, catalog, {
    formatRoute: catalog
      ? (routeId) => {
          const resolved = resolveCatalogRoute(catalog, routeId)?.route;
          return resolved
            ? formatRouteLabel(routeIdentity(catalog, resolved, job.input.operation))
            : null;
        }
      : undefined,
  });
  if (!summary) return null;

  const showSwitchAction = Boolean(summary.alternativeRouteId && onSwitchRoute);
  const showEditAction = Boolean(summary.canEditRequest && onEditSettings);

  return (
    <div className="error-notice job-error-banner" role="alert">
      <div className="job-error-banner-head">
        <strong className="job-error-banner-title">{summary.headline}</strong>
        {summary.billingBadge && (
          <span className={`job-error-pill job-error-pill-${summary.billingTone}`}>
            {summary.billingBadge}
          </span>
        )}
      </div>
      {summary.message && <p className="job-error-banner-message">{summary.message}</p>}
      {summary.fieldLabel && summary.fieldCode && (
        <p className="job-error-banner-meta">
          Affected field: <strong>{summary.fieldLabel}</strong> (<code>{summary.fieldCode}</code>)
        </p>
      )}
      {(showSwitchAction || showEditAction) && (
        <div className="job-error-banner-actions">
          {showSwitchAction && summary.alternativeRouteId && (
            <button
              type="button"
              className="job-error-action-btn job-error-action-primary"
              onClick={() => onSwitchRoute?.(summary.alternativeRouteId!)}
            >
              Switch to {summary.alternativeRouteLabel}
              {summary.alternativeRoutePrice ? ` (${summary.alternativeRoutePrice})` : ''}
            </button>
          )}
          {showEditAction && (
            <button
              type="button"
              className="job-error-action-btn"
              onClick={() => onEditSettings?.()}
            >
              Edit request settings
            </button>
          )}
        </div>
      )}
    </div>
  );
}
