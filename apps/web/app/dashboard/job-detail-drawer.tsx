'use client';

import { useRef } from 'react';
import { codeVideoFiles, type Job } from '@media-router/contracts';
import { buildMediaDownloadUrl } from '../audio-waveform-player';
import { JobErrorBanner } from '../job-error-banner';
import { LazyModel3dViewer } from '../model-3d-viewer-lazy';
import { hasPlaceholderRegion } from '../route-identity';
import { CopyButton, Icon } from '../ui';
import { moneyMicros } from './activity-view';
import { useDialogFocus } from './dialog-focus';
import styles from './console.module.css';

interface JobDetailDrawerProps {
  jobId: string | null;
  job: Job | null;
  loading: boolean;
  error: string;
  onClose: () => void;
}

export function JobDetailDrawer({ jobId, job, loading, error, onClose }: JobDetailDrawerProps) {
  const dialogRef = useRef<HTMLElement | null>(null);

  useDialogFocus({
    open: Boolean(jobId),
    dialogRef,
    onClose,
  });

  if (!jobId) return null;

  const prompt =
    job &&
    job.input &&
    typeof job.input === 'object' &&
    'input' in job.input &&
    job.input.input &&
    typeof job.input.input === 'object' &&
    'prompt' in job.input.input &&
    typeof job.input.input.prompt === 'string'
      ? job.input.input.prompt
      : null;

  const settledMicros =
    job && typeof job.settledMicros === 'number' && Number.isSafeInteger(job.settledMicros)
      ? job.settledMicros
      : null;

  const costLabel = !job
    ? '—'
    : settledMicros !== null
      ? moneyMicros(settledMicros)
      : job.status === 'queued' || job.status === 'running'
        ? 'Pending'
        : 'Unsettled';

  return (
    <div
      className={styles.drawerBackdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={`${styles.drawerPanel} workspace-job-detail`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="job-detail-title"
      >
        <div className={styles.drawerHeader}>
          <h2 id="job-detail-title">Generation details</h2>
          <button type="button" className="button button-outline button-sm" onClick={onClose}>
            Close details
          </button>
        </div>

        <div className={styles.drawerBody}>
          {loading && !job && (
            <p className="detail-note" role="status">
              Loading generation details…
            </p>
          )}
          {error && (
            <p className="error-notice" role="alert">
              {error}
            </p>
          )}
          {job && (
            <>
              <dl className={styles.drawerMetaList}>
                <div>
                  <dt>Job</dt>
                  <dd>
                    <code>{job.id}</code> <CopyButton text={job.id} label="Copy job ID" />
                  </dd>
                </div>
                {job.input?.modelId && (
                  <div>
                    <dt>Model</dt>
                    <dd>
                      <strong>{job.input.modelId}</strong>
                      {job.input.operation ? ` · ${job.input.operation}` : ''}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Route</dt>
                  <dd>
                    {hasPlaceholderRegion(job.routeId) ? (
                      <CopyButton
                        label="Copy route ID"
                        text={job.routeId}
                        manualCopyLabel="Route ID"
                      />
                    ) : (
                      <code>{job.routeId}</code>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>{job.status.replaceAll('-', ' ')}</dd>
                </div>
                <div>
                  <dt>Cost</dt>
                  <dd>
                    <strong className={styles.costSettled}>{costLabel}</strong>
                  </dd>
                </div>
                <div>
                  <dt>Output delivery</dt>
                  <dd>{job.deliveryStatus ?? 'Unverified'}</dd>
                </div>
              </dl>

              {prompt && (
                <div className={styles.drawerPromptBox}>
                  <span>Prompt</span>
                  <p>{prompt}</p>
                </div>
              )}

              {(job.structuredError || job.error) && <JobErrorBanner job={job} />}

              {job.deliveryStatus === 'partial' && (
                <p className="error-notice">
                  Generation finished, but some outputs could not be delivered. Contact support with
                  this job ID rather than submitting a duplicate request.
                </p>
              )}
              {job.deliveryStatus === 'failed' &&
                job.status === 'succeeded' &&
                !job.structuredError && (
                  <p className="error-notice">
                    Generation finished, but output delivery failed. Contact support with this job
                    ID rather than submitting a duplicate request.
                  </p>
                )}

              {job.outputs.length > 0 && (
                <div className={`${styles.drawerOutputs} workspace-outputs`}>
                  {job.outputs.map((output) => (
                    <div className={styles.drawerOutputCard} key={output.url}>
                      {output.mediaType.startsWith('image/') ? (
                        <img src={output.url} alt="Generated output" />
                      ) : output.mediaType.startsWith('audio/') ? (
                        <audio
                          src={output.url}
                          controls
                          preload="metadata"
                          aria-label="Generated audio"
                        />
                      ) : codeVideoFiles[output.mediaType] ? (
                        <p>{codeVideoFiles[output.mediaType]!.name}</p>
                      ) : output.mediaType === 'model/gltf-binary' ? (
                        <LazyModel3dViewer
                          src={output.url}
                          title="Generated 3D model (.glb)"
                          byteLength={output.byteLength}
                          variant="compact"
                          showDownload={false}
                        />
                      ) : (
                        <video src={output.url} controls />
                      )}
                      <a
                        className="text-link og-private-content ph-no-capture"
                        href={
                          output.mediaType === 'model/gltf-binary' ||
                          codeVideoFiles[output.mediaType]
                            ? (buildMediaDownloadUrl(output.url) ?? output.url)
                            : output.url
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        {output.mediaType === 'model/gltf-binary' ? 'Download .glb' : 'Open output'}{' '}
                        <Icon name="external" size={13} />
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
