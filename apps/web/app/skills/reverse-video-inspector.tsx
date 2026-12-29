'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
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
import {
  ACCEPT_BY_MEDIA_KIND,
  revokeLocalPreviewUrl,
  uploadFileToWorkspaceAssets,
} from '../reference-upload-client';
import { Icon } from '../ui';
import { exampleModelName, validUrl } from './example-paths';
import {
  buildInspectedClipEstimatePlan,
  fetchWorkflowBatchEstimate,
  type LiveWorkflowEstimate,
} from './example-estimate';
import { detectSourceUrlPlatform } from './reverse-video-brief';
import styles from './reverse-video-inspector.module.css';

export interface InspectedClipSummary {
  authorityKey: string;
  sourceKey: string;
  assetKey: string;
  inspectTaskId: string;
  durationSeconds: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  shotCount: number;
  filename?: string;
}

interface PendingInspectReceipt {
  authorityKey: string;
  sourceKey: string;
  assetKey: string;
  idempotencyKey: string;
  taskId?: string;
  inputKind: 'url' | 'upload';
  filename?: string;
}

type InspectPhase = 'idle' | 'importing' | 'inspecting' | 'pending' | 'ready' | 'error';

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

function formatInspectErrorMessage(message: string, code?: string): string {
  const trimmed = message.trim();
  if (code === 'input_preparation_failed' || /No generation was admitted/i.test(trimmed)) {
    return 'Could not download this video link automatically (it may be private, region-locked, over 100 MB, or blocked by the host). Upload the clip directly (10 free), try a sample clip, or paste a direct MP4/MOV/WebM link.';
  }
  return trimmed || 'Could not inspect this clip right now.';
}

export const ReverseVideoInspector = memo(function ReverseVideoInspector({
  sourceMode,
  sourceUrl,
  autoInspect,
  onAutoInspectHandled,
  loginHref,
  onSignInToInspect,
  onInspected,
  onTryExample,
  onTryFreePreview,
}: {
  sourceMode: 'url' | 'attachment' | 'local';
  sourceUrl: string;
  autoInspect: boolean;
  onAutoInspectHandled: () => void;
  loginHref: string;
  onSignInToInspect: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  onInspected: (summary: InspectedClipSummary | null) => void;
  onTryExample?: () => void;
  onTryFreePreview?: (placement: 'inspector_ready' | 'inspector_error') => void;
}) {
  const { session, checkingAuthority } = useHeaderSession();
  const signedIn = Boolean(session?.authenticated && session.workspaceId);
  const canGenerate = Boolean(session?.scopes?.includes('generate'));
  const authority = {
    workspaceId: session?.workspaceId ?? null,
    recoveryScope: session?.recoveryScope ?? null,
  };
  const hasAuthority = signedIn && !checkingAuthority && hasWorkspaceAuthority(authority);
  const authorityKey = hasAuthority
    ? JSON.stringify([authority.workspaceId, authority.recoveryScope ?? null])
    : '';
  const isEe = webEditionClient.edition === 'ee';
  const canSignUp = session?.oidcEnabled !== false && isEe;
  const hasValidUrl = sourceMode === 'url' && validUrl(sourceUrl);

  const [phase, setPhase] = useState<InspectPhase>('idle');
  const [statusLabel, setStatusLabel] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [guestPromptOpen, setGuestPromptOpen] = useState(false);
  const [task, setTask] = useState<MediaTask | null>(null);
  const [pendingReceipt, setPendingReceipt] = useState<PendingInspectReceipt | null>(null);
  const [inspectedAssetKey, setInspectedAssetKey] = useState<string | null>(null);
  const [inspectedFilename, setInspectedFilename] = useState<string | undefined>(undefined);
  const [estimate, setEstimate] = useState<LiveWorkflowEstimate | null>(null);
  const [showAllShots, setShowAllShots] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const urlAssetCacheRef = useRef<Map<string, string>>(new Map());
  const urlImportKeyRef = useRef<Map<string, string>>(new Map());
  const pendingReceiptRef = useRef<PendingInspectReceipt | null>(null);
  const authorityEpochRef = useRef(0);
  const lastAuthorityKeyRef = useRef(authorityKey);
  const autoTriggeredRef = useRef(false);

  const updatePendingReceipt = useCallback((next: PendingInspectReceipt | null) => {
    pendingReceiptRef.current = next;
    setPendingReceipt(next);
  }, []);

  const clearPrivateState = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    updatePendingReceipt(null);
    setPhase('idle');
    setStatusLabel('');
    setTask(null);
    setEstimate(null);
    setErrorMessage('');
    setErrorCode(undefined);
    setInspectedAssetKey(null);
    setInspectedFilename(undefined);
    onInspected(null);
  }, [onInspected, updatePendingReceipt]);

  // Cancel in-flight requests on unmount.
  useEffect(() => {
    return () => {
      authorityEpochRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  // Fence all workspace-private state (contact sheets, asset keys, pending receipts, caches)
  // across workspace switches, sign-outs, or authority revalidation.
  useEffect(() => {
    if (lastAuthorityKeyRef.current !== authorityKey) {
      lastAuthorityKeyRef.current = authorityKey;
      authorityEpochRef.current += 1;
      urlAssetCacheRef.current.clear();
      urlImportKeyRef.current.clear();
      clearPrivateState();
    }
  }, [authorityKey, clearPrivateState]);

  // Reset inspection result if user edits the URL to a different link or switches source mode.
  const currentSourceKey =
    sourceMode === 'url' && hasValidUrl ? `url:${sourceUrl.trim()}` : `mode:${sourceMode}`;
  const lastSourceKeyRef = useRef(currentSourceKey);
  useEffect(() => {
    if (lastSourceKeyRef.current !== currentSourceKey) {
      lastSourceKeyRef.current = currentSourceKey;
      if (phase !== 'idle' || pendingReceiptRef.current) {
        clearPrivateState();
      }
    }
  }, [clearPrivateState, currentSourceKey, phase]);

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

  const finalizeMediaTask = useCallback(
    async (
      mediaTask: MediaTask,
      receipt: PendingInspectReceipt,
      epoch: number,
      signal: AbortSignal,
    ) => {
      if (signal.aborted || authorityEpochRef.current !== epoch) return;

      if (mediaTask.status === 'queued' || mediaTask.status === 'running') {
        const updatedReceipt: PendingInspectReceipt = { ...receipt, taskId: mediaTask.id };
        updatePendingReceipt(updatedReceipt);
        setTask(mediaTask);
        setPhase('pending');
        setStatusLabel(
          'Inspection is still processing server-side. Check status again to resume this task without resubmitting.',
        );
        return;
      }

      updatePendingReceipt(null);

      if (mediaTask.status !== 'succeeded' || !isInspectResult(mediaTask.result)) {
        const msg = mediaTask.error?.message ?? 'Video inspection did not complete.';
        throw new ApiResponseError(msg, 502, {
          code: mediaTask.error?.code ?? 'inspect_failed',
          hasServerMessage: Boolean(mediaTask.error?.message),
        });
      }

      setTask(mediaTask);
      setInspectedAssetKey(receipt.assetKey);
      setInspectedFilename(receipt.filename);
      setShowAllShots(false);
      setPhase('ready');
      setStatusLabel('');

      const result = mediaTask.result;
      const summary: InspectedClipSummary = {
        authorityKey: receipt.authorityKey,
        sourceKey: receipt.sourceKey,
        assetKey: receipt.assetKey,
        inspectTaskId: mediaTask.id,
        durationSeconds: result.probe.durationSeconds,
        width: result.probe.width,
        height: result.probe.height,
        fps: result.probe.fps,
        hasAudio: result.probe.hasAudio,
        shotCount: Math.max(1, result.shots.length),
        filename: receipt.filename,
      };
      onInspected(summary);
      trackClientEvent('skills_inspect_succeeded', {
        input_kind: receipt.inputKind,
        shot_count: summary.shotCount,
        duration_bucket: durationBucket(summary.durationSeconds),
      });

      // Fetch full live catalog estimate in background for the detected shot breakdown.
      try {
        const plan = buildInspectedClipEstimatePlan(result);
        const liveEstimate = await fetchWorkflowBatchEstimate(plan, { signal });
        if (!signal.aborted && authorityEpochRef.current === epoch) {
          setEstimate(liveEstimate);
        }
      } catch {
        // Estimate is optional enhancement; never hide a completed inspection.
      }
    },
    [onInspected, updatePendingReceipt],
  );

  const runInspectForReceipt = useCallback(
    async (params: {
      receipt: PendingInspectReceipt;
      headers: Record<string, string>;
      epoch: number;
      signal: AbortSignal;
    }) => {
      const { headers, epoch, signal } = params;
      let receipt = params.receipt;
      if (signal.aborted || authorityEpochRef.current !== epoch) return;

      // Persist the submission receipt BEFORE sending any request so retries always resume
      // the existing task or recover by idempotencyKey instead of creating duplicate tasks.
      updatePendingReceipt(receipt);
      setPhase('inspecting');
      setErrorMessage('');
      setErrorCode(undefined);

      let mediaTask: MediaTask | null = null;

      if (receipt.taskId) {
        setStatusLabel('Resuming inspection task…');
        mediaTask = await pollMediaTask(receipt.taskId, headers, signal);
      } else {
        // If we are retrying a previously dispatched idempotencyKey without a recorded taskId,
        // recover read-only first via /api/media/tasks/lookup before submitting.
        setStatusLabel('Detecting shot cuts, timing & contact sheet…');
        const inspectRes = await fetch('/api/media/inspect', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': receipt.idempotencyKey,
            prefer: 'wait=20',
            ...headers,
          },
          body: JSON.stringify({
            asset: { assetKey: receipt.assetKey },
            includeBeats: true,
            includeContactSheet: true,
            maxFrames: 12,
          }),
          signal,
        });

        mediaTask = await readApiJson<MediaTask>(inspectRes, 'Could not inspect this video.', {
          signal,
          onError: (info) => {
            if (requiresBrowserSessionRevalidation(info)) {
              window.dispatchEvent(new CustomEvent('opengen:session-changed'));
            }
          },
        });

        if (signal.aborted || authorityEpochRef.current !== epoch) return;

        // Persist the returned task ID immediately before starting long-poll retries.
        receipt = { ...receipt, taskId: mediaTask.id };
        updatePendingReceipt(receipt);
        setTask(mediaTask);

        if (mediaTask.status === 'queued' || mediaTask.status === 'running') {
          mediaTask = await pollMediaTask(mediaTask.id, headers, signal);
        }
      }

      if (!mediaTask || signal.aborted || authorityEpochRef.current !== epoch) return;
      await finalizeMediaTask(mediaTask, receipt, epoch, signal);
    },
    [finalizeMediaTask, pollMediaTask, updatePendingReceipt],
  );

  const resumePendingInspect = useCallback(async () => {
    const existing = pendingReceiptRef.current;
    if (!existing || !hasAuthority || existing.authorityKey !== authorityKey) return;
    if (!canGenerate) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = authorityEpochRef.current;
    const headers = privateWorkspaceHeaders(authority);

    try {
      let receipt = existing;
      if (!receipt.taskId) {
        setPhase('inspecting');
        setStatusLabel('Checking existing inspection receipt…');
        const lookupRes = await fetch(
          `/api/media/tasks/lookup?idempotencyKey=${encodeURIComponent(receipt.idempotencyKey)}`,
          { cache: 'no-store', headers, signal: controller.signal },
        );
        if (lookupRes.ok) {
          const found = await readApiJson<MediaTask>(
            lookupRes,
            'Could not look up inspection task.',
            { signal: controller.signal },
          );
          if (controller.signal.aborted || authorityEpochRef.current !== epoch) return;
          receipt = { ...receipt, taskId: found.id };
          updatePendingReceipt(receipt);
          if (found.status !== 'queued' && found.status !== 'running') {
            await finalizeMediaTask(found, receipt, epoch, controller.signal);
            return;
          }
        } else if (lookupRes.status !== 404) {
          await readApiJson<MediaTask>(lookupRes, 'Could not look up inspection task.', {
            signal: controller.signal,
            onError: (info) => {
              if (requiresBrowserSessionRevalidation(info)) {
                window.dispatchEvent(new CustomEvent('opengen:session-changed'));
              }
            },
          });
        }
      }

      await runInspectForReceipt({
        receipt,
        headers,
        epoch,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || authorityEpochRef.current !== epoch) return;
      const apiErr = error instanceof ApiResponseError ? error : null;
      const code = apiErr?.code ?? 'inspect_error';
      if (
        apiErr &&
        apiErr.status >= 400 &&
        apiErr.status < 500 &&
        apiErr.status !== 408 &&
        apiErr.status !== 429
      ) {
        updatePendingReceipt(null);
        if (existing.inputKind === 'url' && existing.sourceKey.startsWith('url:')) {
          const urlCacheKey = `${existing.authorityKey}:${existing.sourceKey.slice(4)}`;
          urlAssetCacheRef.current.delete(urlCacheKey);
          urlImportKeyRef.current.delete(urlCacheKey);
        }
      }
      setPhase('error');
      setErrorCode(code);
      setErrorMessage(
        formatInspectErrorMessage(
          error instanceof Error ? error.message : 'Could not resume video inspection right now.',
          code,
        ),
      );
      trackClientEvent('skills_inspect_failed', {
        input_kind: existing.inputKind,
        error_code: code,
        status: apiErr?.status ?? 0,
      });
    }
  }, [
    authority,
    authorityKey,
    canGenerate,
    finalizeMediaTask,
    hasAuthority,
    runInspectForReceipt,
    updatePendingReceipt,
  ]);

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

    const trimmedUrl = sourceUrl.trim();
    const sourceKey = `url:${trimmedUrl}`;
    const existing = pendingReceiptRef.current;
    if (existing && existing.authorityKey === authorityKey && existing.sourceKey === sourceKey) {
      await resumePendingInspect();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const epoch = authorityEpochRef.current;

    const detected = detectSourceUrlPlatform(trimmedUrl);
    const headers = privateWorkspaceHeaders(authority);
    const cacheKey = `${authorityKey}:${trimmedUrl}`;

    setErrorMessage('');
    setErrorCode(undefined);
    setTask(null);
    setEstimate(null);
    setInspectedAssetKey(null);
    setInspectedFilename(undefined);
    onInspected(null);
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
        let importKey = urlImportKeyRef.current.get(cacheKey);
        if (!importKey) {
          importKey = `skills-import-${crypto.randomUUID()}`;
          urlImportKeyRef.current.set(cacheKey, importKey);
        }
        const res = await fetch('/api/assets', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': importKey,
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
        if (controller.signal.aborted || authorityEpochRef.current !== epoch) return;
        assetKey = uploaded.assetKey ?? uploaded.key;
        if (!assetKey) {
          throw new Error('Asset import returned no asset key.');
        }
        urlAssetCacheRef.current.set(cacheKey, assetKey);
      }

      const receipt: PendingInspectReceipt = {
        authorityKey,
        sourceKey,
        assetKey,
        idempotencyKey: `skills-inspect-${crypto.randomUUID()}`,
        inputKind: 'url',
      };
      await runInspectForReceipt({
        receipt,
        headers,
        epoch,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || authorityEpochRef.current !== epoch) return;
      const apiErr = error instanceof ApiResponseError ? error : null;
      const code = apiErr?.code ?? 'inspect_error';
      if (
        apiErr &&
        apiErr.status >= 400 &&
        apiErr.status < 500 &&
        apiErr.status !== 408 &&
        apiErr.status !== 429
      ) {
        updatePendingReceipt(null);
        urlAssetCacheRef.current.delete(cacheKey);
        urlImportKeyRef.current.delete(cacheKey);
      }
      setPhase('error');
      setErrorCode(code);
      setErrorMessage(
        formatInspectErrorMessage(
          error instanceof Error ? error.message : 'Could not inspect this clip right now.',
          code,
        ),
      );
      trackClientEvent('skills_inspect_failed', {
        input_kind: 'url',
        error_code: code,
        status: apiErr?.status ?? 0,
      });
    }
  }, [
    authority,
    authorityKey,
    canGenerate,
    hasAuthority,
    hasValidUrl,
    onInspected,
    resumePendingInspect,
    runInspectForReceipt,
    sourceUrl,
    updatePendingReceipt,
  ]);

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
      const epoch = authorityEpochRef.current;

      const headers = privateWorkspaceHeaders(authority);
      updatePendingReceipt(null);
      setErrorMessage('');
      setErrorCode(undefined);
      setTask(null);
      setEstimate(null);
      setInspectedAssetKey(null);
      setInspectedFilename(undefined);
      onInspected(null);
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
        revokeLocalPreviewUrl(uploaded.previewUrl);
        if (controller.signal.aborted || authorityEpochRef.current !== epoch) return;
        const receipt: PendingInspectReceipt = {
          authorityKey,
          sourceKey: `upload:${uploaded.key}`,
          assetKey: uploaded.key,
          idempotencyKey: `skills-inspect-${crypto.randomUUID()}`,
          inputKind: 'upload',
          filename: uploaded.filename,
        };
        await runInspectForReceipt({
          receipt,
          headers,
          epoch,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted || authorityEpochRef.current !== epoch) return;
        const apiErr = error instanceof ApiResponseError ? error : null;
        const code = apiErr?.code ?? 'upload_inspect_error';
        if (
          apiErr &&
          apiErr.status >= 400 &&
          apiErr.status < 500 &&
          apiErr.status !== 408 &&
          apiErr.status !== 429
        ) {
          updatePendingReceipt(null);
        }
        setPhase('error');
        setErrorCode(code);
        setErrorMessage(
          formatInspectErrorMessage(
            error instanceof Error ? error.message : 'Could not upload and inspect this clip.',
            code,
          ),
        );
        trackClientEvent('skills_inspect_failed', {
          input_kind: 'upload',
          error_code: code,
          status: apiErr?.status ?? 0,
        });
      }
    },
    [
      authority,
      authorityKey,
      canGenerate,
      hasAuthority,
      onInspected,
      runInspectForReceipt,
      updatePendingReceipt,
    ],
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
  const hasResumablePending = Boolean(
    pendingReceipt && pendingReceipt.authorityKey === authorityKey,
  );

  return (
    <div className={styles.wrap}>
      {/* Fixed-height single-row upload trigger: identical height for guest and signed-in users so auth transitions cause 0 CLS. */}
      <div className={styles.uploadRow}>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT_BY_MEDIA_KIND.video}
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
                        : phase === 'pending'
                          ? 'Inspection in progress'
                          : 'Live browser clip inspection'}
                  </strong>
                  <span>
                    {busy || phase === 'pending'
                      ? statusLabel
                      : phase === 'ready'
                        ? 'Saved privately to your workspace and added to your MCP prompt.'
                        : 'Inspect shot cuts, contact sheet & estimated cost before opening your agent.'}
                  </span>
                </div>
                <div className={styles.actionBtns}>
                  {hasResumablePending && !busy ? (
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      onClick={() => void resumePendingInspect()}
                    >
                      Check inspection status
                    </button>
                  ) : hasValidUrl ? (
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
                  ) : null}
                  {busy && (
                    <button
                      type="button"
                      className={styles.ghostBtn}
                      onClick={() => {
                        abortRef.current?.abort();
                        if (pendingReceiptRef.current) {
                          setPhase('pending');
                          setStatusLabel(
                            'Inspection continues server-side. Click Check inspection status to resume without resubmitting.',
                          );
                        } else {
                          setPhase('idle');
                          setStatusLabel('');
                        }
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
                    {hasValidUrl && !busy && (
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        onClick={() => void inspectUrl()}
                      >
                        Retry link
                      </button>
                    )}
                    {onTryExample && (
                      <button type="button" className={styles.ghostBtn} onClick={onTryExample}>
                        Try a sample clip
                      </button>
                    )}
                    {onTryFreePreview && errorCode !== 'funded_workspace_required' && (
                      <button
                        type="button"
                        className={styles.ghostBtn}
                        onClick={() => onTryFreePreview('inspector_error')}
                      >
                        Try 2 free preview frames
                      </button>
                    )}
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
                        <span>
                          Estimated OpenGen cost (full{' '}
                          {formatSeconds(estimate.quotedDurationSeconds)})
                        </span>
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

                  <div className={styles.readyActions}>
                    <a href="#handoff" className={styles.primaryBtn}>
                      Continue to agent setup <Icon name="arrow" size={14} />
                    </a>
                    {onTryFreePreview && (
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => onTryFreePreview('inspector_ready')}
                      >
                        <Icon name="spark" size={14} />
                        Try 2 free still frames ($0)
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});
