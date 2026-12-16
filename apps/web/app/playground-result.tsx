'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  resolveCatalogRoute,
  type Catalog,
  type GenerateInput,
  type Job,
  type Operation,
  type OutputAsset,
} from '@media-router/contracts';
import { AudioWaveformPlayer } from './audio-waveform-player';
import { BeforeAfterSlider, supportsBeforeAfterComparison } from './before-after-slider';
import { PlaygroundHistory } from './playground-history';
import { routeIdentity } from './playground-pricing';
import {
  buildQuickChainDraft,
  buildSeedanceDraftFinalizationRequest,
  describeRoutingRestrictions,
  isSeedanceDraftFinalizable,
  OutputReuse,
  quickChainActionsForOutput,
  registerJobOutputAsOwnedAsset,
  type QuickChainAction,
} from './playground-reuse';
import { formatDeploymentLabel, formatRouteLabel } from './route-identity';
import { OutputCredentials } from './ui';
import baseStyles from './private-playground.module.css';
import studioStyles from './playground-result.module.css';

const money = (micros: number) =>
  `$${(micros / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 6, minimumFractionDigits: 2 })}`;

export type StatusTimelineStep = {
  id: 'queued' | 'provider-accepted' | 'rendering' | 'delivering';
  label: string;
  state: 'completed' | 'active' | 'pending' | 'failed';
};

export function deriveStatusTimeline(job: Job): StatusTimelineStep[] {
  const accepted = Boolean(
    job.upstreamId ||
    job.status === 'running' ||
    job.status === 'succeeded' ||
    job.progress?.phase === 'running' ||
    job.progress?.phase === 'delivery' ||
    job.progress?.phase === 'complete',
  );
  if (job.status === 'queued') {
    return [
      { id: 'queued', label: 'Queued', state: 'active' },
      { id: 'provider-accepted', label: 'Provider accepted', state: 'pending' },
      { id: 'rendering', label: 'Rendering', state: 'pending' },
      { id: 'delivering', label: 'Delivering', state: 'pending' },
    ];
  }
  if (job.status === 'submitting') {
    return [
      { id: 'queued', label: 'Queued', state: 'completed' },
      { id: 'provider-accepted', label: 'Provider accepted', state: 'active' },
      { id: 'rendering', label: 'Rendering', state: 'pending' },
      { id: 'delivering', label: 'Delivering', state: 'pending' },
    ];
  }
  if (job.status === 'submission-unknown') {
    return [
      { id: 'queued', label: 'Queued', state: 'completed' },
      { id: 'provider-accepted', label: 'Provider accepted', state: 'active' },
      { id: 'rendering', label: 'Rendering', state: 'pending' },
      { id: 'delivering', label: 'Delivering', state: 'pending' },
    ];
  }
  if (job.status === 'running') {
    return [
      { id: 'queued', label: 'Queued', state: 'completed' },
      { id: 'provider-accepted', label: 'Provider accepted', state: 'completed' },
      { id: 'rendering', label: 'Rendering', state: 'active' },
      { id: 'delivering', label: 'Delivering', state: 'pending' },
    ];
  }
  if (job.status === 'succeeded') {
    const deliveryState: StatusTimelineStep['state'] =
      job.deliveryStatus === 'available'
        ? 'completed'
        : job.deliveryStatus === 'failed' || job.deliveryStatus === 'expired'
          ? 'failed'
          : 'active';
    return [
      { id: 'queued', label: 'Queued', state: 'completed' },
      { id: 'provider-accepted', label: 'Provider accepted', state: 'completed' },
      { id: 'rendering', label: 'Rendering', state: 'completed' },
      { id: 'delivering', label: 'Delivering', state: deliveryState },
    ];
  }
  // failed or cancelled
  return [
    { id: 'queued', label: 'Queued', state: 'completed' },
    {
      id: 'provider-accepted',
      label: 'Provider accepted',
      state: accepted ? 'completed' : 'failed',
    },
    { id: 'rendering', label: 'Rendering', state: accepted ? 'failed' : 'pending' },
    { id: 'delivering', label: 'Delivering', state: 'pending' },
  ];
}

export function computeJobElapsedMs(job: Job, nowMs: number = Date.now()): number | null {
  const withTiming = job as Job & { executionTiming?: { durationMs?: number } };
  const isActive =
    job.status === 'queued' || job.status === 'submitting' || job.status === 'running';
  if (
    !isActive &&
    typeof withTiming.executionTiming?.durationMs === 'number' &&
    Number.isFinite(withTiming.executionTiming.durationMs) &&
    withTiming.executionTiming.durationMs >= 0
  ) {
    return withTiming.executionTiming.durationMs;
  }
  const start = Date.parse(job.createdAt);
  if (!Number.isFinite(start)) return null;
  if (isActive) {
    return Math.max(0, nowMs - start);
  }
  const end = Date.parse(job.updatedAt);
  if (!Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

export function formatElapsedSeconds(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '0.0s';
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

function mediaExtension(mediaType: string): string {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  switch (normalized) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'video/mp4':
      return 'mp4';
    case 'video/webm':
      return 'webm';
    case 'audio/mpeg':
      return 'mp3';
    case 'audio/wav':
    case 'audio/x-wav':
      return 'wav';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/flac':
      return 'flac';
    case 'audio/mp4':
      return 'm4a';
    case 'audio/webm':
      return 'weba';
    default:
      return 'bin';
  }
}

export function buildOutputDownloadFilename(
  job: Pick<Job, 'input'>,
  output: Pick<OutputAsset, 'mediaType'>,
  index: number,
): string {
  const modelSlug = job.input.modelId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '');
  const opSlug = job.input.operation.replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `${modelSlug || 'opengen'}-${opSlug}-${index + 1}.${mediaExtension(output.mediaType)}`;
}

export function usableLink(output: OutputAsset): boolean {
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

const CORS_FRAME_EXPORT_MESSAGE =
  'Video host blocks frame export (CORS); download the clip or upload a local frame.';

function isSecurityCorsError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; message?: unknown };
  if (candidate.name === 'SecurityError') return true;
  if (
    typeof candidate.message === 'string' &&
    /tainted|cross-origin|SecurityError|CORS/i.test(candidate.message)
  ) {
    return true;
  }
  return false;
}

export interface VideoFrameSourceElement {
  crossOrigin: string | null;
  muted: boolean;
  playsInline: boolean;
  preload: string;
  src: string;
  duration: number;
  currentTime: number;
  videoWidth: number;
  videoHeight: number;
  readyState?: number;
  addEventListener: (event: string, handler: () => void, options?: { once?: boolean }) => void;
  removeEventListener?: (event: string, handler: () => void) => void;
  load?: () => void;
}

const FRAME_SEEK_TIMEOUT_MESSAGE =
  'Timed out waiting for the video to seek to its final frame. Wait for playback buffering to finish and retry.';

export interface FrameCanvasElement {
  width: number;
  height: number;
  getContext: (type: '2d') => {
    drawImage: (source: unknown, dx: number, dy: number, dw: number, dh: number) => void;
  } | null;
  toBlob: (callback: (blob: Blob | null) => void, type?: string) => void;
}

export async function extractLastFrameFromVideoUrl({
  videoUrl,
  expectedHeaders = {},
  fetchFn = fetch,
  createVideo,
  createCanvas,
  createObjectUrl,
  seekTimeoutMs = 8000,
}: {
  videoUrl: string;
  expectedHeaders?: Record<string, string>;
  fetchFn?: typeof fetch;
  createVideo?: () => VideoFrameSourceElement;
  createCanvas?: () => FrameCanvasElement;
  createObjectUrl?: (blob: Blob) => string;
  seekTimeoutMs?: number;
}): Promise<{ assetKey: string; previewUrl?: string; expiresAt: string | null }> {
  const videoFactory =
    createVideo ?? (() => document.createElement('video') as unknown as VideoFrameSourceElement);
  const canvasFactory =
    createCanvas ?? (() => document.createElement('canvas') as unknown as FrameCanvasElement);
  const urlFactory =
    createObjectUrl ??
    ((blob: Blob) =>
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(blob)
        : '');

  const video = videoFactory();
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener?.('loadeddata', onReady);
      video.removeEventListener?.('loadedmetadata', onReady);
      video.removeEventListener?.('error', onError);
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onReady = () => finish(resolve);
    const onError = () => finish(() => reject(new Error(CORS_FRAME_EXPORT_MESSAGE)));
    const timer = setTimeout(
      () => finish(() => reject(new Error(FRAME_SEEK_TIMEOUT_MESSAGE))),
      seekTimeoutMs,
    );
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('loadedmetadata', onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.src = videoUrl;
    video.load?.();
  });

  const targetTime =
    Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.05) : 0;

  if (targetTime > 0) {
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener?.('seeked', onSeeked);
        video.removeEventListener?.('error', onError);
      };
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        cleanup();
        fn();
      };
      const onSeeked = () => finish(resolve);
      const onError = () => finish(() => reject(new Error(CORS_FRAME_EXPORT_MESSAGE)));
      const timer = setTimeout(
        () => finish(() => reject(new Error(FRAME_SEEK_TIMEOUT_MESSAGE))),
        seekTimeoutMs,
      );
      video.addEventListener('seeked', onSeeked, { once: true });
      video.addEventListener('error', onError, { once: true });
      video.currentTime = targetTime;
    });
  }

  // Ensure the target frame is actually decoded (HTMLMediaElement.HAVE_CURRENT_DATA === 2) before drawImage().
  if (typeof video.readyState === 'number' && video.readyState < 2) {
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener?.('loadeddata', onDecoded);
        video.removeEventListener?.('canplay', onDecoded);
        video.removeEventListener?.('error', onError);
      };
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        cleanup();
        fn();
      };
      const onDecoded = () => {
        if (typeof video.readyState === 'number' && video.readyState < 2) return;
        finish(resolve);
      };
      const onError = () => finish(() => reject(new Error(CORS_FRAME_EXPORT_MESSAGE)));
      const timer = setTimeout(
        () => finish(() => reject(new Error(FRAME_SEEK_TIMEOUT_MESSAGE))),
        seekTimeoutMs,
      );
      video.addEventListener('loadeddata', onDecoded, { once: true });
      video.addEventListener('canplay', onDecoded, { once: true });
      video.addEventListener('error', onError, { once: true });
    });
  }

  const width = video.videoWidth > 0 ? video.videoWidth : 1280;
  const height = video.videoHeight > 0 ? video.videoHeight : 720;
  const canvas = canvasFactory();
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable for frame extraction.');

  let pngBlob: Blob | null = null;
  try {
    ctx.drawImage(video, 0, 0, width, height);
    pngBlob = await new Promise<Blob | null>((resolve, reject) => {
      try {
        canvas.toBlob((blob) => resolve(blob), 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  } catch (err) {
    if (isSecurityCorsError(err)) {
      throw new Error(CORS_FRAME_EXPORT_MESSAGE);
    }
    throw err;
  }

  if (!pngBlob || pngBlob.size <= 0) {
    throw new Error(CORS_FRAME_EXPORT_MESSAGE);
  }

  let uploadedKey: string | undefined;
  try {
    const prepared = await fetchFn('/api/assets', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...expectedHeaders },
      body: JSON.stringify({ mediaType: 'image/png', size: pngBlob.size }),
    });
    const preparedBody = await prepared.json();
    if (!prepared.ok) {
      throw new Error(
        typeof preparedBody?.error === 'string'
          ? preparedBody.error
          : (preparedBody?.error?.message ?? 'Could not prepare frame upload.'),
      );
    }
    const plan = preparedBody.data ?? preparedBody;
    uploadedKey = plan.key;
    const putResponse = await fetchFn(plan.uploadUrl, {
      method: 'PUT',
      headers: plan.headers,
      body: pngBlob,
      credentials: 'omit',
    });
    if (!putResponse.ok) {
      throw new Error('Could not upload extracted frame to private workspace storage.');
    }
    const completed = await fetchFn('/api/assets/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...expectedHeaders },
      body: JSON.stringify({ key: uploadedKey }),
    });
    const completedBody = await completed.json();
    if (!completed.ok) {
      throw new Error(
        typeof completedBody?.error === 'string'
          ? completedBody.error
          : (completedBody?.error?.message ?? 'Could not verify extracted frame upload.'),
      );
    }
    const asset = completedBody.data ?? completedBody;
    if (asset.state !== 'ready' || typeof asset.assetKey !== 'string') {
      throw new Error(`Extracted frame upload is ${asset.state ?? 'unverified'}.`);
    }
    uploadedKey = undefined;
    const previewUrl = urlFactory(pngBlob) || undefined;
    return {
      assetKey: asset.assetKey,
      ...(previewUrl ? { previewUrl } : {}),
      expiresAt: asset.expiresAt ?? null,
    };
  } finally {
    if (uploadedKey) {
      void fetchFn('/api/assets', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', ...expectedHeaders },
        body: JSON.stringify({ key: uploadedKey }),
      }).catch(() => {});
    }
  }
}

function OutputPreview({
  output,
  job,
  index,
  beforePreviewUrl,
  onDownload,
}: {
  output: OutputAsset;
  job: Job;
  index: number;
  beforePreviewUrl?: string;
  onDownload: () => void;
}) {
  const [, setExpired] = useState(false);
  useEffect(() => {
    const remaining = Date.parse(output.expiresAt ?? '') - Date.now();
    if (!(remaining > 0 && remaining < 2 ** 31)) return;
    const timeout = setTimeout(() => setExpired((expired) => !expired), remaining);
    return () => clearTimeout(timeout);
  }, [output.expiresAt]);

  if (!usableLink(output)) {
    return (
      <p className="detail-note">
        Private preview link unavailable. Refresh the existing job for current access.
      </p>
    );
  }

  const showBeforeAfter = Boolean(
    beforePreviewUrl &&
    output.mediaType.startsWith('image/') &&
    supportsBeforeAfterComparison(job.input.operation),
  );

  return (
    <div className={`${baseStyles.mediaFrame} og-private-content`} data-og-private="true">
      {showBeforeAfter && beforePreviewUrl ? (
        <BeforeAfterSlider
          beforeUrl={beforePreviewUrl}
          afterUrl={output.url}
          operation={job.input.operation}
          defaultTransparentGrid={
            job.input.operation === 'background-remove' ||
            job.input.input.background === 'transparent'
          }
        />
      ) : (
        <div className={baseStyles.mediaStage}>
          {output.mediaType.startsWith('image/') ? (
            // eslint-disable-next-line @next/next/no-img-element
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
            <AudioWaveformPlayer
              src={output.url}
              title={`Generated audio output ${index + 1}`}
              downloadName={buildOutputDownloadFilename(job, output, index)}
              onDownload={onDownload}
            />
          ) : null}
        </div>
      )}
      <div className={baseStyles.mediaBar}>
        <span className={baseStyles.scope}>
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
  job = null,
  draft,
  catalog,
  resultKey,
  expectedHeaders = {},
  view = 'preview',
  allowModelTransfer = true,
  onReuse,
  onRefresh,
  onCopySettings,
  onNewAttempt,
  onCancel,
  error = '',
  resultTab,
  onResultTabChange,
  activeModelId,
  activeOperation,
  beforePreviewUrl,
  onChainAction,
  onDraftFinalize,
  onExtractLastFrame,
  onSelectHistoryJob,
  onReuseHistoryJob,
  initialHistoryItems,
  initialHistoryNextCursor,
}: {
  job?: Job | null;
  draft?: GenerateInput;
  catalog: Catalog;
  resultKey?: string;
  expectedHeaders?: Record<string, string>;
  view?: 'preview' | 'json';
  allowModelTransfer?: boolean;
  onReuse?: (
    request: GenerateInput,
    outputIndex: number,
    lineage: string,
    asset: { assetKey: string; expiresAt: string | null },
  ) => void;
  onRefresh?: () => void;
  onCopySettings?: () => void;
  onNewAttempt?: () => void;
  onCancel?: () => void;
  error?: string;
  resultTab?: 'output' | 'history';
  onResultTabChange?: (tab: 'output' | 'history') => void;
  activeModelId?: string;
  activeOperation?: Operation;
  beforePreviewUrl?: string;
  onChainAction?: (
    request: GenerateInput,
    lineage: string,
    asset: { assetKey: string; expiresAt: string | null },
    targetModelId?: string,
  ) => void;
  onDraftFinalize?: (request: GenerateInput) => void;
  onExtractLastFrame?: (result: {
    assetKey: string;
    previewUrl?: string;
    expiresAt: string | null;
    outputIndex: number;
    sourceJobId: string;
  }) => void;
  onSelectHistoryJob?: (job: Job) => void;
  onReuseHistoryJob?: (job: Job) => void;
  initialHistoryItems?: Job[];
  initialHistoryNextCursor?: string | null;
}) {
  const [internalTab, setInternalTab] = useState<'output' | 'history'>('output');
  const activeTab = resultTab ?? internalTab;
  const setActiveTab = (tab: 'output' | 'history') => {
    if (onResultTabChange) onResultTabChange(tab);
    else setInternalTab(tab);
  };

  const [selectedOutputIdx, setSelectedOutputIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const mountedRef = useRef(true);
  const jobId = job?.id ?? '';
  const outputCount = job?.outputs.length ?? 0;
  const draftVersion = JSON.stringify(draft ?? job?.input ?? null);
  const latestJobIdRef = useRef(jobId);
  latestJobIdRef.current = jobId;
  const latestDraftVersionRef = useRef(draftVersion);
  latestDraftVersionRef.current = draftVersion;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSelectedOutputIdx(0);
    setLightboxOpen(false);
    setActionError('');
    setActionBusy('');
  }, [jobId]);

  useEffect(() => {
    if (selectedOutputIdx >= outputCount && outputCount > 0) {
      setSelectedOutputIdx(0);
    }
  }, [selectedOutputIdx, outputCount]);

  const isJobRunning = Boolean(
    job && (job.status === 'queued' || job.status === 'submitting' || job.status === 'running'),
  );

  useEffect(() => {
    if (!isJobRunning) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [isJobRunning]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setLightboxOpen(false);
      } else if (event.key === 'ArrowRight' && outputCount > 1) {
        event.preventDefault();
        setSelectedOutputIdx((prev) => (prev + 1) % outputCount);
      } else if (event.key === 'ArrowLeft' && outputCount > 1) {
        event.preventDefault();
        setSelectedOutputIdx((prev) => (prev - 1 + outputCount) % outputCount);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, outputCount]);

  const triggerDownload = useCallback(
    async (output: OutputAsset, index: number) => {
      if (!job || !usableLink(output)) return;
      const filename = buildOutputDownloadFilename(job, output, index);
      setActionError('');
      try {
        const response = await fetch(output.url);
        if (!response.ok) throw new Error('Download unavailable');
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      } catch {
        const anchor = document.createElement('a');
        anchor.href = output.url;
        anchor.download = filename;
        anchor.target = '_blank';
        anchor.rel = 'noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      }
    },
    [job],
  );

  const runQuickChain = async (action: QuickChainAction, output: OutputAsset, slot: number) => {
    if (!job || actionBusy) return;
    const startJobId = job.id;
    const startDraftVersion = latestDraftVersionRef.current;
    const baseDraft = draft ?? job.input;
    const eligibleProbe = buildQuickChainDraft({
      catalog,
      draft: baseDraft,
      action,
      assetKey: 'inputs/probe/eligibility-check',
    });
    if (!eligibleProbe) {
      setActionError(
        `No destination route for ${action.label} matches your current ${describeRoutingRestrictions(baseDraft.routing)}. Update routing restrictions before chaining.`,
      );
      return;
    }
    setActionBusy(action.id);
    setActionError('');
    try {
      const asset = await registerJobOutputAsOwnedAsset({
        sourceJobId: startJobId,
        outputIndex: slot,
        expectedMediaPrefix: `${action.mediaType}/`,
        recoveryNamespace: resultKey ?? `studio:${job.workspaceId}`,
        expectedHeaders,
      });
      if (
        !mountedRef.current ||
        latestJobIdRef.current !== startJobId ||
        latestDraftVersionRef.current !== startDraftVersion
      ) {
        return;
      }
      const nextRequest = buildQuickChainDraft({
        catalog,
        draft: baseDraft,
        action,
        assetKey: asset.assetKey,
      });
      if (!nextRequest) {
        throw new Error(
          `No destination route for ${action.label} matches your current ${describeRoutingRestrictions(baseDraft.routing)}. Update routing restrictions before chaining.`,
        );
      }
      const lineageNote = `Private parent job ${startJobId}, output ${slot + 1}. Owned input ${asset.assetKey}${asset.expiresAt ? ` expires ${asset.expiresAt}` : ''}.`;
      if (onChainAction) {
        onChainAction(
          nextRequest,
          lineageNote,
          {
            assetKey: asset.assetKey,
            expiresAt: asset.expiresAt,
          },
          action.targetModelId,
        );
      } else if (onReuse) {
        onReuse(nextRequest, slot, lineageNote, {
          assetKey: asset.assetKey,
          expiresAt: asset.expiresAt,
        });
      }
    } catch (cause) {
      if (!mountedRef.current || latestJobIdRef.current !== startJobId) return;
      setActionError(cause instanceof Error ? cause.message : 'Quick-chain failed.');
    } finally {
      if (mountedRef.current && latestJobIdRef.current === startJobId) {
        setActionBusy('');
      }
    }
  };

  const runExtractLastFrame = async (output: OutputAsset, slot: number) => {
    if (!job || actionBusy || !usableLink(output)) return;
    const sourceJobId = job.id;
    const startDraftVersion = latestDraftVersionRef.current;
    setActionBusy('extract-frame');
    setActionError('');
    try {
      const extracted = await extractLastFrameFromVideoUrl({
        videoUrl: output.url,
        expectedHeaders,
      });
      if (!mountedRef.current || latestJobIdRef.current !== sourceJobId) {
        return;
      }
      if (onExtractLastFrame) {
        onExtractLastFrame({
          ...extracted,
          outputIndex: slot,
          sourceJobId,
        });
        return;
      }
      if (latestDraftVersionRef.current !== startDraftVersion) {
        return;
      }
      const baseDraft = draft ?? job.input;
      const nextRequest: GenerateInput = {
        ...baseDraft,
        operation: 'image-to-video',
        input: {
          ...baseDraft.input,
          firstFrame: { assetKey: extracted.assetKey },
        },
      };
      const lineageNote = `Extracted last frame from job ${sourceJobId}, output ${slot + 1}. Owned input ${extracted.assetKey}.`;
      if (onChainAction) {
        onChainAction(
          nextRequest,
          lineageNote,
          { assetKey: extracted.assetKey, expiresAt: extracted.expiresAt },
          baseDraft.modelId,
        );
      } else if (onReuse) {
        onReuse(nextRequest, slot, lineageNote, {
          assetKey: extracted.assetKey,
          expiresAt: extracted.expiresAt,
        });
      }
    } catch (cause) {
      if (!mountedRef.current || latestJobIdRef.current !== sourceJobId) return;
      setActionError(cause instanceof Error ? cause.message : CORS_FRAME_EXPORT_MESSAGE);
    } finally {
      if (mountedRef.current && latestJobIdRef.current === sourceJobId) {
        setActionBusy('');
      }
    }
  };

  const runFinalizeDraft = () => {
    if (!job) return;
    const finalRequest = buildSeedanceDraftFinalizationRequest(job, catalog);
    if (!finalRequest) return;
    const draftModelName =
      job.input.modelId === 'kling/kling-4.5-preview' ? 'Kling 4.5 Preview' : 'Seedance 2.5';
    if (onDraftFinalize) {
      onDraftFinalize(finalRequest);
    } else if (onChainAction) {
      onChainAction(
        finalRequest,
        `Finalizing ${draftModelName} draft ${job.id}.`,
        { assetKey: '', expiresAt: null },
        finalRequest.modelId,
      );
    } else if (onReuse) {
      onReuse(finalRequest, 0, `Finalizing ${draftModelName} draft ${job.id}.`, {
        assetKey: '',
        expiresAt: null,
      });
    }
  };

  const tabBar = (
    <div className={studioStyles.studioTabBar}>
      <div className={studioStyles.tabGroup} role="tablist" aria-label="Result workspace">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'output'}
          className={studioStyles.tabButton}
          onClick={() => setActiveTab('output')}
        >
          Output
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          className={studioStyles.tabButton}
          onClick={() => setActiveTab('history')}
        >
          History
        </button>
      </div>
    </div>
  );

  if (activeTab === 'history') {
    return (
      <div className={studioStyles.studioShell}>
        {tabBar}
        <PlaygroundHistory
          catalog={catalog}
          activeModelId={activeModelId ?? draft?.modelId ?? job?.input.modelId}
          activeOperation={activeOperation ?? draft?.operation ?? job?.input.operation}
          expectedHeaders={expectedHeaders}
          initialItems={initialHistoryItems}
          initialNextCursor={initialHistoryNextCursor}
          onOpenJob={(selectedJob) => {
            onSelectHistoryJob?.(selectedJob);
            setActiveTab('output');
          }}
          onReuseJob={onReuseHistoryJob}
        />
      </div>
    );
  }

  if (!job) {
    return (
      <div className={studioStyles.studioShell}>
        {tabBar}
        <div className={baseStyles.resultPending}>
          <p className="detail-note">
            No active generation selected. Configure inputs to generate or open a past run from
            History.
          </p>
        </div>
      </div>
    );
  }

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

  const timeline = deriveStatusTimeline(job);
  const elapsedLabel = formatElapsedSeconds(computeJobElapsedMs(job, nowMs));
  const activeOutput = job.outputs[selectedOutputIdx] ?? job.outputs[0];
  const activeSlot =
    activeOutput?.outputIndex ??
    (job.deliveryStatus === 'available' ? selectedOutputIdx : undefined);
  const quickChains = activeOutput
    ? quickChainActionsForOutput(activeOutput.mediaType, job.input.modelId, catalog)
    : [];
  const canFinalizeDraft = isSeedanceDraftFinalizable(job, catalog);
  const effectiveDraft = draft ?? job.input;
  const activeLinkUsable = activeOutput ? usableLink(activeOutput) : false;
  const canLightbox = Boolean(
    activeOutput &&
    activeLinkUsable &&
    (activeOutput.mediaType.startsWith('image/') || activeOutput.mediaType.startsWith('video/')),
  );

  return (
    <div className={`${studioStyles.studioShell} ${baseStyles.resultStack}`}>
      {tabBar}
      {job.error && <p className="error-notice">{job.structuredError?.message ?? job.error}</p>}

      {view === 'json' ? (
        <div className={baseStyles.resultJsonWrap}>
          <p className={baseStyles.scope}>
            Private workspace response. Signed media links are hidden in JSON view.
          </p>
          <pre
            className={`${baseStyles.responseJson} og-private-content`}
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
          <div className={studioStyles.telemetryRow}>
            <ol className={studioStyles.timeline} aria-label="Generation status timeline">
              {timeline.map((step) => (
                <li key={step.id} className={studioStyles.timelineStep} data-state={step.state}>
                  <span className={studioStyles.stepDot} aria-hidden="true" />
                  <span>{step.label}</span>
                </li>
              ))}
            </ol>
            <span className={studioStyles.elapsedBadge} aria-label="Elapsed time">
              {elapsedLabel}
            </span>
          </div>

          {job.outputs.length === 0 && (
            <div className={baseStyles.resultPending}>
              <p className="detail-note">
                {job.status === 'queued' || job.status === 'running' || job.status === 'submitting'
                  ? 'Generation in progress. Private output will appear here once ready.'
                  : 'No private preview is available for this job.'}
              </p>
            </div>
          )}

          {job.outputs.length > 1 && (
            <div className={studioStyles.outputCounterRow}>
              <span className={studioStyles.outputIndexBadge}>
                {selectedOutputIdx + 1} of {job.outputs.length}
              </span>
              <div
                className={studioStyles.multiOutputGrid}
                role="group"
                aria-label="Generated outputs"
              >
                {job.outputs.map((output, index) => {
                  const slot =
                    output.outputIndex ?? (job.deliveryStatus === 'available' ? index : index);
                  const linkValid = usableLink(output);
                  return (
                    <button
                      key={slot}
                      type="button"
                      className={studioStyles.thumbBtn}
                      aria-pressed={selectedOutputIdx === index}
                      aria-label={`Select output ${index + 1} of ${job.outputs.length}`}
                      onClick={() => setSelectedOutputIdx(index)}
                    >
                      <span className={studioStyles.thumbIndex}>{index + 1}</span>
                      {linkValid && output.mediaType.startsWith('image/') ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={output.url}
                          alt={`Output ${index + 1}`}
                          referrerPolicy="no-referrer"
                        />
                      ) : linkValid && output.mediaType.startsWith('video/') ? (
                        <video src={output.url} muted playsInline preload="metadata" />
                      ) : (
                        <span>#{index + 1}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeOutput && (
            <section
              className="job-output"
              aria-label={`Output ${(activeSlot ?? selectedOutputIdx) + 1}`}
            >
              <OutputPreview
                output={activeOutput}
                job={job}
                index={selectedOutputIdx}
                beforePreviewUrl={beforePreviewUrl}
                onDownload={() => void triggerDownload(activeOutput, selectedOutputIdx)}
              />

              <div className={studioStyles.actionBar} role="toolbar" aria-label="Output actions">
                {activeLinkUsable && (
                  <button
                    type="button"
                    className={studioStyles.actionBtn}
                    onClick={() => void triggerDownload(activeOutput, selectedOutputIdx)}
                  >
                    Download
                  </button>
                )}
                {canLightbox && (
                  <button
                    type="button"
                    className={studioStyles.actionBtn}
                    onClick={() => setLightboxOpen(true)}
                  >
                    Full screen
                  </button>
                )}
                {canFinalizeDraft && (
                  <button
                    type="button"
                    className={`${studioStyles.actionBtn} ${studioStyles.actionBtnPrimary}`}
                    disabled={Boolean(actionBusy)}
                    onClick={runFinalizeDraft}
                  >
                    Render final from draft
                  </button>
                )}
                {activeOutput.mediaType.startsWith('video/') && activeLinkUsable && (
                  <button
                    type="button"
                    className={studioStyles.actionBtn}
                    disabled={Boolean(actionBusy)}
                    onClick={() =>
                      void runExtractLastFrame(activeOutput, activeSlot ?? selectedOutputIdx)
                    }
                  >
                    {actionBusy === 'extract-frame'
                      ? 'Extracting frame…'
                      : 'Extract last frame → First frame'}
                  </button>
                )}
                {quickChains.length > 0 && activeSlot !== undefined && (
                  <>
                    <span className={studioStyles.actionDivider} aria-hidden="true" />
                    {quickChains.map((action) => (
                      <button
                        key={action.id}
                        type="button"
                        className={studioStyles.actionBtn}
                        disabled={Boolean(actionBusy)}
                        onClick={() => void runQuickChain(action, activeOutput, activeSlot)}
                      >
                        {actionBusy === action.id ? 'Preparing…' : action.label}
                      </button>
                    ))}
                  </>
                )}
              </div>

              {actionError && (
                <p className="error-notice" role="alert">
                  {actionError}
                </p>
              )}

              <OutputCredentials asset={activeOutput} />

              {resultKey && activeSlot !== undefined && onReuse && (
                <OutputReuse
                  sourceJobId={job.id}
                  outputIndex={activeSlot}
                  output={activeOutput}
                  draft={effectiveDraft}
                  catalog={catalog}
                  recoveryNamespace={resultKey}
                  expectedHeaders={expectedHeaders}
                  allowModelTransfer={allowModelTransfer}
                  onApply={(next, lineage, asset) => onReuse(next, activeSlot, lineage, asset)}
                />
              )}
            </section>
          )}
        </>
      )}

      <div className={baseStyles.receiptCard}>
        <div className={baseStyles.receiptHead}>
          <div className={`job-status ${job.status}`} role="status">
            <span className="status-dot" />
            {job.status.replaceAll('-', ' ')} · Delivery {job.deliveryStatus ?? 'unverified'}
          </div>
          <code className="job-id">{job.id}</code>
        </div>
        <dl className={baseStyles.receiptFacts}>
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
        <div className={baseStyles.outputActions}>
          {onRefresh && (
            <button type="button" onClick={onRefresh}>
              Refresh existing job
            </button>
          )}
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

      {lightboxOpen && activeOutput && activeLinkUsable && (
        <div
          className={studioStyles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Full screen output preview"
          onClick={(event) => {
            if (event.target === event.currentTarget) setLightboxOpen(false);
          }}
        >
          <div className={studioStyles.lightboxHeader}>
            <span className={studioStyles.outputIndexBadge}>
              Output {selectedOutputIdx + 1} of {job.outputs.length}
            </span>
            <button
              type="button"
              className={studioStyles.actionBtn}
              onClick={() => setLightboxOpen(false)}
            >
              Close (Esc)
            </button>
          </div>
          <div className={studioStyles.lightboxStage}>
            {activeOutput.mediaType.startsWith('image/') ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={activeOutput.url}
                alt={`Full screen output ${selectedOutputIdx + 1}`}
                referrerPolicy="no-referrer"
              />
            ) : activeOutput.mediaType.startsWith('video/') ? (
              <video
                src={activeOutput.url}
                controls
                autoPlay
                playsInline
                aria-label={`Full screen video ${selectedOutputIdx + 1}`}
              />
            ) : null}
          </div>
          <div className={studioStyles.lightboxFooter}>
            {job.outputs.length > 1 ? (
              <div className={studioStyles.tabGroup}>
                <button
                  type="button"
                  className={studioStyles.actionBtn}
                  onClick={() =>
                    setSelectedOutputIdx(
                      (prev) => (prev - 1 + job.outputs.length) % job.outputs.length,
                    )
                  }
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  className={studioStyles.actionBtn}
                  onClick={() => setSelectedOutputIdx((prev) => (prev + 1) % job.outputs.length)}
                >
                  Next →
                </button>
              </div>
            ) : (
              <span />
            )}
            <button
              type="button"
              className={studioStyles.actionBtn}
              onClick={() => void triggerDownload(activeOutput, selectedOutputIdx)}
            >
              Download
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
