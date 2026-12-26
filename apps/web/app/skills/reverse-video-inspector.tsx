'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { InspectVideoResult, MediaTask } from '@media-router/contracts';
import { webEditionClient } from '@opengen/web-edition/client';
import { hasWorkspaceAuthority, privateWorkspaceHeaders } from '../dashboard/activity-view';
import {
  ApiResponseError,
  readApiJson,
  requiresBrowserSessionRevalidation,
} from '../dashboard/api-response';
import { trackClientEvent } from '../edition-analytics';
import { formatUsdPrice } from '../format-usd';
import { useHeaderSession } from '../header-session';
import { uploadFileToWorkspaceAssets } from '../reference-upload';
import { Icon } from '../ui';
import { exampleModelName, validUrl } from './example-paths';
import {
  buildInspectedClipEstimateRequests,
  fetchWorkflowBatchEstimate,
  type LiveWorkflowEstimate,
} from './example-estimate';
import { detectSourceUrlPlatform } from './skill-catalog-ui';
import styles from './reverse-video-inspector.module.css';

export interface InspectedClipSummary {
  sourceKey: string;
  assetKey: string;
  durationSeconds: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  shotCount: number;
  filename?: string;
}

type InspectPhase = 'idle' | 'importing' | 'inspecting' | 'ready' | 'error';

function durationBucket(seconds: number): string {
  if (seconds <= 10) return '0-10s';
  if (seconds <= 30) return '11-30s';
  if (seconds <= 60) return '31-60s';
  if (seconds <= 120) return '61-120s';
  return '120s+';
}

function formatSeconds(sec: number): string {
  return `${sec.toFixed(1)}s`;
}

function isInspectResult(value: MediaTask['result']): value is InspectVideoResult {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'probe' in value &&
    value.probe &&
    typeof value.probe === 'object' &&
    'shots' in value &&
    Array.isArray(value.shots),
  );
}

export function ReverseVideoInspector({
  sourceMode,
  sourceUrl,
  autoInspect,
  onAutoInspectHandled,
  loginHref,
  onSignInToInspect,
  onInspected,
}: {
  sourceMode: 'url' | 'attachment' | 'local';
  sourceUrl: string;
  autoInspect: boolean;
  onAutoInspectHandled: () => void;
  loginHref: string;
  onSignInToInspect: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  onInspected: (summary: InspectedClipSummary | null) => void;
}) {
  const { session, checkingAuthority } = useHeaderSession();
  const signedIn = Boolean(session?.authenticated && session.workspaceId);
  const canGenerate = Boolean(session?.scopes?.includes('generate'));
  const authority = {
    workspaceId: session?.workspaceId ?? null,
    recoveryScope: session?.recoveryScope ?? null,
  };
  const hasAuthority = signedIn && !checkingAuthority && hasWorkspaceAuthority(authority);
  const isEe = webEditionClient.edition === 'ee';
  const canSignUp = session?.oidcEnabled !== false && isEe;
  const hasValidUrl = sourceMode === 'url' && validUrl(sourceUrl);

  const [phase, setPhase] = useState<InspectPhase>('idle');
  const [statusLabel, setStatusLabel] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [guestPromptOpen, setGuestPromptOpen] = useState(false);
  const [task, setTask] = useState<MediaTask | null>(null);
  const [inspectedAssetKey, setInspectedAssetKey] = useState<string | null>(null);
  const [inspectedFilename, setInspectedFilename] = useState<string | undefined>(undefined);
  const [estimate, setEstimate] = useState<LiveWorkflowEstimate | null>(null);
  const [showAllShots, setShowAllShots] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlAssetCacheRef = useRef<Map<string, string>>(new Map());
  const autoTriggeredRef = useRef(false);

  // Cancel in-flight requests on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Reset inspection result if user switches workspaces or edits the URL to a different link.
  const currentSourceKey =
    sourceMode === 'url' && hasValidUrl ? `url:${sourceUrl.trim()}` : `mode:${sourceMode}`;
  const lastSourceKeyRef = useRef(currentSourceKey);
  useEffect(() => {
    if (lastSourceKeyRef.current !== currentSourceKey) {
      lastSourceKeyRef.current = currentSourceKey;
      if (phase !== 'idle' && !inspectedFilename) {
        abortRef.current?.abort();
        setPhase('idle');
        setTask(null);
        setEstimate(null);
        setErrorMessage('');
        setErrorCode(undefined);
        setInspectedAssetKey(null);
        onInspected(null);
      }
    }
  }, [currentSourceKey, phase, inspectedFilename, onInspected]);

  const pollMediaTask = useCallback(
    async (
      taskId: string,
      headers: Record<string, string>,
      signal: AbortSignal,
    ): Promise<MediaTask> => {
      let current: MediaTask | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await fetch(`/api/media/tasks/${encodeURIComponent(taskId)}?waitMs=15000`, {
          cache: 'no-store',
          headers,
          signal,
        });
        current = await readApiJson<MediaTask>(res, 'Could not read video inspection status.', {
          signal,
          onError: (info) => {
            if (requiresBrowserSessionRevalidation(info)) {
              window.dispatchEvent(new CustomEvent('opengen:session-changed'));
            }
          },
        });
        if (current.status !== 'queued' && current.status !== 'running') {
          return current;
        }
      }
      if (!current) throw new Error('Video inspection timed out.');
      return current;
    },
    [],
  );

  const runInspectForAsset = useCallback(
    async (params: {
      assetKey: string;
      inputKind: 'url' | 'upload';
      sourceKey: string;
      filename?: string;
      headers: Record<string, string>;
      signal: AbortSignal;
    }) => {
      setPhase('inspecting');
      setStatusLabel('Detecting shot cuts, timing & contact sheet…');
      const idempotencyKey = `skills-inspect-${crypto.randomUUID()}`;
      const inspectRes = await fetch('/api/media/inspect', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
          prefer: 'wait=20',
          ...params.headers,
        },
        body: JSON.stringify({
          asset: { assetKey: params.assetKey },
          includeBeats: true,
          includeContactSheet: true,
          maxFrames: 12,
        }),
        signal: params.signal,
      });

      let mediaTask = await readApiJson<MediaTask>(inspectRes, 'Could not inspect this video.', {
        signal: params.signal,
        onError: (info) => {
          if (requiresBrowserSessionRevalidation(info)) {
            window.dispatchEvent(new CustomEvent('opengen:session-changed'));
          }
        },
      });

      if (mediaTask.status === 'queued' || mediaTask.status === 'running') {
        mediaTask = await pollMediaTask(mediaTask.id, params.headers, params.signal);
      }

      if (mediaTask.status !== 'succeeded' || !isInspectResult(mediaTask.result)) {
        const msg =
          mediaTask.error?.message ??
          (mediaTask.status === 'queued' || mediaTask.status === 'running'
            ? 'Inspection is still running. Try again in a few seconds or continue in your MCP agent.'
            : 'Video inspection did not complete.');
        throw new ApiResponseError(msg, 502, {
          code: mediaTask.error?.code ?? 'inspect_failed',
          hasServerMessage: Boolean(mediaTask.error?.message),
        });
      }

      setTask(mediaTask);
      setInspectedAssetKey(params.assetKey);
      setInspectedFilename(params.filename);
      setShowAllShots(false);
      setPhase('ready');
      setStatusLabel('');

      const result = mediaTask.result;
      const summary: InspectedClipSummary = {
        sourceKey: params.sourceKey,
        assetKey: params.assetKey,
        durationSeconds: result.probe.durationSeconds,
        width: result.probe.width,
        height: result.probe.height,
        fps: result.probe.fps,
        hasAudio: result.probe.hasAudio,
        shotCount: Math.max(1, result.shots.length),
        filename: params.filename,
      };
      onInspected(summary);
      trackClientEvent('skills_inspect_succeeded', {
        input_kind: params.inputKind,
        shot_count: summary.shotCount,
        duration_bucket: durationBucket(summary.durationSeconds),
      });

      // Fetch live catalog estimate in background for the detected shot breakdown.
      try {
        const requests = buildInspectedClipEstimateRequests(result);
        const liveEstimate = await fetchWorkflowBatchEstimate(requests, summary.shotCount, {
          signal: params.signal,
        });
        if (!params.signal.aborted) {
          setEstimate(liveEstimate);
        }
      } catch {
        // Estimate is optional enhancement; never hide a completed inspection.
      }
    },
    [onInspected, pollMediaTask],
  );

  const inspectUrl = useCallback(async () => {
    if (!hasValidUrl || !hasAuthority) return;
    if (!canGenerate) {
      setPhase('error');
      setErrorCode('insufficient_scope');
      setErrorMessage(
        'This workspace session is read-only. Switch to an active workspace to inspect clips.',
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const trimmedUrl = sourceUrl.trim();
    const detected = detectSourceUrlPlatform(trimmedUrl);
    const headers = privateWorkspaceHeaders(authority);
    const cacheKey = `${authority.workspaceId}:${trimmedUrl}`;

    setErrorMessage('');
    setErrorCode(undefined);
    setEstimate(null);
    setInspectedFilename(undefined);
    setPhase('importing');
    setStatusLabel(
      detected?.kind === 'social'
        ? `Importing ${detected.label} privately…`
        : 'Importing video link privately…',
    );
    trackClientEvent('skills_inspect_started', {
      input_kind: 'url',
      platform_kind: detected?.kind ?? 'unknown',
    });

    try {
      let assetKey = urlAssetCacheRef.current.get(cacheKey);
      if (!assetKey) {
        const res = await fetch('/api/assets', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': `skills-import-${crypto.randomUUID()}`,
            ...headers,
          },
          body: JSON.stringify({
            source: 'url',
            type: 'video',
            url: trimmedUrl,
          }),
          signal: controller.signal,
        });
        const uploaded = await readApiJson<{ assetKey?: string; key?: string }>(
          res,
          'Could not import this video link.',
          {
            signal: controller.signal,
            onError: (info) => {
              if (requiresBrowserSessionRevalidation(info)) {
                window.dispatchEvent(new CustomEvent('opengen:session-changed'));
              }
            },
          },
        );
        assetKey = uploaded.assetKey ?? uploaded.key;
        if (!assetKey) {
          throw new Error('Asset import returned no asset key.');
        }
        urlAssetCacheRef.current.set(cacheKey, assetKey);
      }

      await runInspectForAsset({
        assetKey,
        inputKind: 'url',
        sourceKey: `url:${trimmedUrl}`,
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const apiErr = error instanceof ApiResponseError ? error : null;
      const code = apiErr?.code ?? 'inspect_error';
      setPhase('error');
      setErrorCode(code);
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not inspect this clip right now.',
      );
      trackClientEvent('skills_inspect_failed', {
        input_kind: 'url',
        error_code: code,
        status: apiErr?.status ?? 0,
      });
    }
  }, [authority, canGenerate, hasAuthority, hasValidUrl, runInspectForAsset, sourceUrl]);

  const inspectFile = useCallback(
    async (file: File) => {
      if (!hasAuthority) return;
      if (!canGenerate) {
        setPhase('error');
        setErrorCode('insufficient_scope');
        setErrorMessage(
          'This workspace session is read-only. Switch to an active workspace to inspect clips.',
        );
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const headers = privateWorkspaceHeaders(authority);
      setErrorMessage('');
      setErrorCode(undefined);
      setEstimate(null);
      setPhase('importing');
      setStatusLabel(`Uploading ${file.name || 'video clip'} privately…`);
      trackClientEvent('skills_inspect_started', {
        input_kind: 'upload',
        platform_kind: 'upload',
      });

      try {
        const uploaded = await uploadFileToWorkspaceAssets(file, {
          expectedMedia: 'video',
          authority: headers,
          signal: controller.signal,
        });
        await runInspectForAsset({
          assetKey: uploaded.key,
          inputKind: 'upload',
          sourceKey: `upload:${uploaded.key}`,
          filename: uploaded.filename,
          headers,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        const apiErr = error instanceof ApiResponseError ? error : null;
        const code = apiErr?.code ?? 'upload_inspect_error';
        setPhase('error');
        setErrorCode(code);
        setErrorMessage(
          error instanceof Error ? error.message : 'Could not upload and inspect this clip.',
        );
        trackClientEvent('skills_inspect_failed', {
          input_kind: 'upload',
          error_code: code,
          status: apiErr?.status ?? 0,
        });
      }
    },
    [authority, canGenerate, hasAuthority, runInspectForAsset],
  );

  // Automatically trigger live clip inspection once right after returning from "Sign in free to inspect".
  useEffect(() => {
    if (!autoInspect || autoTriggeredRef.current) return;
    if (checkingAuthority) return;
    if (signedIn && hasAuthority) {
      autoTriggeredRef.current = true;
      onAutoInspectHandled();
      if (hasValidUrl) {
        void inspectUrl();
      }
    } else if (session && !session.authenticated) {
      autoTriggeredRef.current = true;
      onAutoInspectHandled();
    }
  }, [
    autoInspect,
    checkingAuthority,
    hasAuthority,
    hasValidUrl,
    inspectUrl,
    onAutoInspectHandled,
    session,
    signedIn,
  ]);

  const handleUploadTriggerClick = () => {
    if (signedIn && hasAuthority) {
      fileInputRef.current?.click();
      return;
    }
    setGuestPromptOpen((open) => !open);
  };

  const inspectResult = task && isInspectResult(task.result) ? task.result : null;
  const contactSheet = task?.outputs.find((out) => out.kind === 'contact-sheet');
  const shots = inspectResult?.shots ?? [];
  const visibleShots = showAllShots ? shots : shots.slice(0, 6);
  const busy = phase === 'importing' || phase === 'inspecting';

  return (
    <div className={styles.wrap}>
      {/* Fixed-height single-row upload trigger: identical height for guest and signed-in users so auth transitions cause 0 CLS. */}
      <div className={styles.uploadRow}>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          className={styles.fileInput}
          aria-label="Upload reference video clip"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void inspectFile(file);
          }}
        />
        <button
          type="button"
          className={styles.uploadBtn}
          disabled={busy}
          onClick={handleUploadTriggerClick}
        >
          <Icon name="plus" size={14} />
          <span>Upload video clip to inspect free</span>
        </button>
      </div>

      {/* Contextual inspect panel appears only after a valid URL is entered, upload is clicked as guest, or a clip was inspected. */}
      {(hasValidUrl || guestPromptOpen || phase !== 'idle') && (
        <div className={styles.card} data-phase={phase}>
          {!signedIn ? (
            <div className={styles.guestBar}>
              <div className={styles.guestCopy}>
                <strong>Preview exact shot cuts, timing &amp; OpenGen cost</strong>
                <span>
                  Free Google or GitHub account includes 2 social links &amp; 10 uploaded clips (≤ 2
                  min). No card needed.
                </span>
              </div>
              {canSignUp ? (
                <a
                  href={loginHref}
                  rel="nofollow"
                  className={styles.primaryBtn}
                  onClick={onSignInToInspect}
                >
                  Sign in free to inspect <Icon name="arrow" size={14} />
                </a>
              ) : (
                <a href="#handoff" className={styles.primaryBtn}>
                  Connect agent <Icon name="arrow" size={14} />
                </a>
              )}
            </div>
          ) : (
            <>
              <div className={styles.actionBar}>
                <div className={styles.actionCopy}>
                  <strong>
                    {inspectedFilename
                      ? `Inspected · ${inspectedFilename}`
                      : phase === 'ready'
                        ? 'Clip breakdown ready'
                        : 'Live browser clip inspection'}
                  </strong>
                  <span>
                    {busy
                      ? statusLabel
                      : phase === 'ready'
                        ? 'Saved privately to your workspace and added to your MCP prompt.'
                        : 'Inspect shot cuts, contact sheet & estimated cost before opening your agent.'}
                  </span>
                </div>
                <div className={styles.actionBtns}>
                  {hasValidUrl && (
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={busy}
                      onClick={() => void inspectUrl()}
                    >
                      {busy
                        ? 'Inspecting…'
                        : phase === 'ready'
                          ? 'Re-inspect link'
                          : 'Inspect clip free'}
                    </button>
                  )}
                  {busy && (
                    <button
                      type="button"
                      className={styles.ghostBtn}
                      onClick={() => {
                        abortRef.current?.abort();
                        setPhase('idle');
                        setStatusLabel('');
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              {phase === 'error' && errorMessage && (
                <div className={styles.errorBox} role="alert">
                  <p>{errorMessage}</p>
                  <div className={styles.errorActions}>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Upload video file (10 free)
                    </button>
                    {errorCode === 'funded_workspace_required' && isEe && (
                      <a href="/billing" className={styles.inlineLink}>
                        Add workspace credit →
                      </a>
                    )}
                  </div>
                </div>
              )}

              {phase === 'ready' && inspectResult && (
                <div className={styles.result}>
                  <div className={styles.stats}>
                    <span>{formatSeconds(inspectResult.probe.durationSeconds)}</span>
                    <span>
                      {inspectResult.probe.width}×{inspectResult.probe.height}
                    </span>
                    <span>{Math.round(inspectResult.probe.fps)} fps</span>
                    <span>{inspectResult.probe.hasAudio ? 'Audio track' : 'Silent'}</span>
                    <span>
                      {Math.max(1, shots.length)} {shots.length === 1 ? 'shot' : 'shots'}
                    </span>
                    {inspectResult.beats?.bpm ? (
                      <span>{Math.round(inspectResult.beats.bpm)} BPM</span>
                    ) : null}
                  </div>

                  {contactSheet?.url && (
                    <figure className={styles.sheet}>
                      <img
                        src={contactSheet.url}
                        alt="Detected keyframe contact sheet for the inspected reference clip"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    </figure>
                  )}

                  {shots.length > 0 && (
                    <div className={styles.shots}>
                      <div className={styles.shotsHead}>
                        <strong>Detected cuts</strong>
                        {shots.length > 6 && (
                          <button
                            type="button"
                            className={styles.textBtn}
                            onClick={() => setShowAllShots((v) => !v)}
                          >
                            {showAllShots ? 'Show fewer' : `Show all ${shots.length}`}
                          </button>
                        )}
                      </div>
                      <ol className={styles.shotList}>
                        {visibleShots.map((shot) => (
                          <li key={shot.index}>
                            <b>#{shot.index + 1}</b>
                            <span>
                              {formatSeconds(shot.startSeconds)}–{formatSeconds(shot.endSeconds)}
                            </span>
                            <small>{formatSeconds(shot.durationSeconds)}</small>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {estimate && estimate.totalEstimatedMicros !== null && (
                    <div className={styles.estimate}>
                      <div className={styles.estimateHead}>
                        <span>Estimated multi-shot OpenGen cost</span>
                        <strong>{formatUsdPrice(estimate.totalEstimatedMicros, true)}</strong>
                      </div>
                      <p className={styles.estimateBreakdown}>
                        {estimate.items
                          .map(
                            (item) =>
                              `${item.count}× ${exampleModelName(item.modelId)}${item.subtotalMicros !== null ? ` (${formatUsdPrice(item.subtotalMicros)})` : ''}`,
                          )
                          .join(' · ')}
                        {' · '}Live catalog quote; your agent confirms final models before spending.
                      </p>
                    </div>
                  )}

                  {inspectedAssetKey && (
                    <p className={styles.assetNote}>
                      Ready private asset: <code>{inspectedAssetKey}</code>
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
