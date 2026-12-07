'use client';

import { useEffect, useState } from 'react';
import {
  resolveCatalogRoute,
  type Catalog,
  type GenerateInput,
  type Job,
  type OutputAsset,
} from '@media-router/contracts';
import { routeIdentity } from './playground-pricing';
import { formatDeploymentLabel, formatRouteLabel } from './route-identity';
import { OutputCredentials } from './ui';
import { OutputReuse } from './playground-reuse';
import styles from './private-playground.module.css';

const money = (micros: number) =>
  `$${(micros / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 6, minimumFractionDigits: 2 })}`;

function usableLink(output: OutputAsset) {
  try {
    const url = new URL(output.url);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !!output.expiresAt &&
      Date.parse(output.expiresAt) > Date.now()
    );
  } catch {
    return false;
  }
}

function OutputPreview({ output }: { output: OutputAsset }) {
  const [, setExpired] = useState(false);
  useEffect(() => {
    const remaining = Date.parse(output.expiresAt ?? '') - Date.now();
    if (!(remaining > 0 && remaining < 2 ** 31)) return;
    const timeout = setTimeout(() => setExpired((expired) => !expired), remaining);
    return () => clearTimeout(timeout);
  }, [output.expiresAt]);
  if (!usableLink(output))
    return (
      <p className="detail-note">
        Private preview link unavailable. Refresh the existing job for current access.
      </p>
    );

  return (
    <div className={`${styles.mediaFrame} og-private-content`} data-og-private="true">
      <div className={styles.mediaStage}>
        {output.mediaType.startsWith('image/') ? (
          <img src={output.url} alt="Generated output" referrerPolicy="no-referrer" />
        ) : output.mediaType.startsWith('video/') ? (
          <video
            src={output.url}
            controls
            playsInline
            preload="metadata"
            aria-label="Generated video"
          />
        ) : output.mediaType.startsWith('audio/') ? (
          <audio src={output.url} controls preload="metadata" aria-label="Generated audio" />
        ) : null}
      </div>
      <div className={styles.mediaBar}>
        <span className={styles.scope}>
          Link expires {new Date(output.expiresAt!).toLocaleString()}
        </span>
        <a className="text-link" href={output.url} target="_blank" rel="noreferrer">
          Open private output ↗
        </a>
      </div>
    </div>
  );
}

export function PlaygroundResult({
  job,
  draft,
  catalog,
  resultKey,
  expectedHeaders,
  view,
  allowModelTransfer,
  onReuse,
  onRefresh,
  onCopySettings,
  onNewAttempt,
  onCancel,
  error,
}: {
  job: Job;
  draft: GenerateInput;
  catalog: Catalog;
  resultKey?: string;
  expectedHeaders: Record<string, string>;
  view: 'preview' | 'json';
  allowModelTransfer: boolean;
  onReuse: (
    request: GenerateInput,
    outputIndex: number,
    lineage: string,
    asset: { assetKey: string; expiresAt: string | null },
  ) => void;
  onRefresh: () => void;
  onCopySettings?: () => void;
  onNewAttempt?: () => void;
  onCancel?: () => void;
  error: string;
}) {
  const deployment = catalog.deployments.find(({ id }) => id === job.deploymentId);
  const route = resolveCatalogRoute(catalog, job.routeId)?.route;
  const identity = route && routeIdentity(catalog, route, job.input.operation);
  const exactModel = catalog.models.find(({ id }) => id === job.input.modelId);
  const routeText = identity
    ? formatRouteLabel(identity)
    : deployment
      ? formatDeploymentLabel(
          deployment,
          catalog.providers.find(({ id }) => id === deployment.providerId),
        )
      : job.deploymentId;

  return (
    <div className={styles.resultStack}>
      {job.error && <p className="error-notice">{job.structuredError?.message ?? job.error}</p>}

      {view === 'json' ? (
        <div className={styles.resultJsonWrap}>
          <p className={styles.scope}>
            Private workspace response. Signed media links are hidden in JSON view.
          </p>
          <pre
            className={`${styles.responseJson} og-private-content`}
            data-og-private="true"
            tabIndex={0}
            aria-label="Private response JSON"
          >
            {JSON.stringify(
              job,
              (key, value) =>
                key === 'url' || key === 'storageKey' || key === 'upstreamId' ? undefined : value,
              2,
            )}
          </pre>
        </div>
      ) : (
        <>
          {job.outputs.length === 0 && (
            <div className={styles.resultPending}>
              <p className="detail-note">
                {job.status === 'queued' || job.status === 'running'
                  ? 'Generation in progress. Private output will appear here once ready.'
                  : 'No private preview is available for this job.'}
              </p>
            </div>
          )}
          {job.outputs.map((output, index) => {
            const slot =
              output.outputIndex ?? (job.deliveryStatus === 'available' ? index : undefined);
            return (
              <section
                className="job-output"
                aria-label={`Output ${(slot ?? index) + 1}`}
                key={slot ?? index}
              >
                <OutputPreview output={output} />
                <OutputCredentials asset={output} />
                {resultKey && slot !== undefined && (
                  <OutputReuse
                    sourceJobId={job.id}
                    outputIndex={slot}
                    output={output}
                    draft={draft}
                    catalog={catalog}
                    recoveryNamespace={resultKey}
                    expectedHeaders={expectedHeaders}
                    allowModelTransfer={allowModelTransfer}
                    onApply={(next, lineage, asset) => onReuse(next, slot, lineage, asset)}
                  />
                )}
              </section>
            );
          })}
        </>
      )}

      <div className={styles.receiptCard}>
        <div className={styles.receiptHead}>
          <div className={`job-status ${job.status}`} role="status">
            <span className="status-dot" />
            {job.status.replaceAll('-', ' ')} · Delivery {job.deliveryStatus ?? 'unverified'}
          </div>
          <code className="job-id">{job.id}</code>
        </div>
        <dl className={styles.receiptFacts}>
          <div>
            <dt>Model</dt>
            <dd>
              {exactModel?.name ?? job.input.modelId} · {job.input.operation}
            </dd>
          </div>
          <div>
            <dt>Route</dt>
            <dd>{routeText}</dd>
          </div>
          <div>
            <dt>Credit hold</dt>
            <dd>{job.input.billing === 'byok' ? 'Provider account' : money(job.reservedMicros)}</dd>
          </div>
          <div>
            <dt>Settled</dt>
            <dd>
              {job.input.billing === 'byok'
                ? 'Billed by provider'
                : job.settledMicros === null
                  ? 'Pending'
                  : money(job.settledMicros)}
            </dd>
          </div>
        </dl>
        <div className={styles.outputActions}>
          <button type="button" onClick={onRefresh}>
            Refresh existing job
          </button>
          {onCopySettings && (
            <button type="button" onClick={onCopySettings}>
              Copy settings to form
            </button>
          )}
          {onNewAttempt && (
            <button type="button" onClick={onNewAttempt}>
              Prepare a new attempt
            </button>
          )}
          {onCancel && (
            <button type="button" onClick={onCancel}>
              Cancel queued generation
            </button>
          )}
        </div>
        {job.status === 'submission-unknown' && (
          <p className="detail-note">
            Provider acceptance is unresolved. Keep this job ID for reconciliation.
          </p>
        )}
        {error && (
          <p className="error-notice" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
