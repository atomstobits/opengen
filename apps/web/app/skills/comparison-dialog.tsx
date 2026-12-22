'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sourceMetric, lengthLabel, watchPath } from './example-paths';
import { ModelIcon } from '../brand-icons';
import { attachSyncedVideoPair, type SyncedVideoPairController } from './synced-video-pair';
import styles from './skills-playground.module.css';
import type { SkillShowcaseExample } from '../edition-contract';
import {
  formatPublishedDate,
  platformLabel,
  sharedExampleDuration,
  formatHandle,
} from './comparison-format';
type AudioChannel = 'mute' | 'left' | 'right';

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

async function copyBriefText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback.
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function PlaySvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4 2.75L13.25 8L4 13.25V2.75Z" />
    </svg>
  );
}

function PauseSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3.5" y="2.75" width="3.2" height="10.5" rx="0.8" />
      <rect x="9.3" y="2.75" width="3.2" height="10.5" rx="0.8" />
    </svg>
  );
}

function ReplaySvg() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8a5 5 0 1 0 1.4-3.5L3 6" />
      <path d="M3 2.8V6h3.2" />
    </svg>
  );
}

function VolumeSvg({ muted }: { muted: boolean }) {
  return muted ? (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 6.2h2.4l3.3-2.7v9l-3.3-2.7H2.5z" />
      <path d="M11 6l3 4M14 6l-3 4" />
    </svg>
  ) : (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 6.2h2.4l3.3-2.7v9l-3.3-2.7H2.5z" />
      <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.9 3.7a6 6 0 0 1 0 8.6" />
    </svg>
  );
}

function CloseSvg() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function ComparisonDetailDialog({
  example,
  examplesCount,
  onStep,
  onClose,
  onUseBrief,
}: {
  example: SkillShowcaseExample;
  examplesCount: number;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onUseBrief: (example: SkillShowcaseExample) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOutsideRef = useRef(false);
  const leftVideoRef = useRef<HTMLVideoElement | null>(null);
  const rightVideoRef = useRef<HTMLVideoElement | null>(null);
  const controllerRef = useRef<SyncedVideoPairController | null>(null);

  const fallbackDuration = sharedExampleDuration(example);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audio, setAudio] = useState<AudioChannel>('mute');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(fallbackDuration);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const isOutsideDialog = (clientX: number, clientY: number) => {
    const rect = dialogRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return false;
    return (
      clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom
    );
  };

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    if (typeof node.showModal === 'function' && !node.open) {
      node.showModal();
    }
    return () => {
      if (node.open) node.close();
    };
  }, []);

  useEffect(() => {
    setIsPlaying(false);
    setAudio('mute');
    setCurrentTime(0);
    setDuration(fallbackDuration);
    setPlaybackError(null);
    setCopiedBrief(false);
  }, [example, fallbackDuration]);

  useEffect(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (lv) lv.muted = audio !== 'left';
    if (rv) rv.muted = audio !== 'right';
  }, [audio, example.id]);

  useEffect(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (!lv || !rv) return;

    const controller = attachSyncedVideoPair(lv, rv, {
      fallbackDuration,
      waitForBothReady: true,
      onPlayingChange: setIsPlaying,
      onTimeChange: setCurrentTime,
      onDurationChange: setDuration,
      onPlaybackError: setPlaybackError,
    });
    controllerRef.current = controller;

    // Autoplay synchronously muted when the comparison modal opens unless reduced motion is requested.
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reducedMotion) {
      lv.muted = true;
      rv.muted = true;
      controller.start();
    }

    return () => {
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [example, fallbackDuration]);

  const togglePlayPause = useCallback(() => {
    if (isPlaying) controllerRef.current?.pause();
    else controllerRef.current?.start();
  }, [isPlaying]);

  const replayBoth = useCallback(() => {
    controllerRef.current?.replay();
  }, []);

  const handleScrub = useCallback((nextTime: number) => {
    controllerRef.current?.seek(nextTime);
  }, []);

  const selectAudio = useCallback(
    (channel: AudioChannel) => {
      setAudio(channel);
      if (channel !== 'mute' && !isPlaying) {
        controllerRef.current?.start();
      }
    },
    [isPlaying],
  );

  const handleCopyBrief = useCallback(async () => {
    const ok = await copyBriefText(example.workflow.brief);
    if (ok) {
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 2000);
    }
  }, [example.workflow.brief]);

  const safePostUrl = isSafeHttpUrl(example.source.postUrl) ? example.source.postUrl : null;
  const displayAspect = example.source.aspectRatio;
  const effectiveDuration = duration > 0 ? duration : fallbackDuration;
  const metric = sourceMetric(example);
  const renderLabel =
    example.workflow.renderMode === 'composition' ? 'Stage 2B HTML/SVG' : 'Stage 2A FFmpeg';
  const modeLabel = example.mode === 'replicate' ? 'Faithful replica' : 'Theme remix';
  const platformName = platformLabel(example.source.platform);

  return (
    <dialog
      ref={dialogRef}
      className={styles.compareDialog}
      aria-labelledby="rv-compare-modal-title"
      data-testid="reverse-video-compare-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        pointerDownOutsideRef.current =
          event.target === dialogRef.current && isOutsideDialog(event.clientX, event.clientY);
      }}
      onClick={(event) => {
        const startedOutside = pointerDownOutsideRef.current;
        pointerDownOutsideRef.current = false;
        if (
          startedOutside &&
          event.target === dialogRef.current &&
          isOutsideDialog(event.clientX, event.clientY)
        ) {
          onClose();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
        if (
          examplesCount > 1 &&
          event.target instanceof HTMLElement &&
          event.target.tagName !== 'INPUT'
        ) {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            onStep(-1);
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            onStep(1);
          }
        }
      }}
    >
      <div className={styles.compareDialogInner}>
        <header className={styles.compareDialogHeader}>
          <div className={styles.compareDialogTitleGroup}>
            <div className={styles.breakdownMetaRow}>
              <span className={styles.modeTag} data-mode={example.mode}>
                {modeLabel}
              </span>
              <span className={styles.breakdownDate}>
                Published {formatPublishedDate(example.publishedAt, true)}
              </span>
            </div>
            <h2 id="rv-compare-modal-title" className={styles.compareDialogTitle}>
              {example.title}
            </h2>
          </div>

          <div className={styles.compareDialogControls}>
            {examplesCount > 1 ? (
              <>
                <button
                  type="button"
                  className={styles.dialogIconBtn}
                  onClick={() => onStep(-1)}
                  aria-label="Previous example"
                  title="Previous example (Left arrow)"
                >
                  ←
                </button>
                <button
                  type="button"
                  className={styles.dialogIconBtn}
                  onClick={() => onStep(1)}
                  aria-label="Next example"
                  title="Next example (Right arrow)"
                >
                  →
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={styles.dialogCloseBtn}
              onClick={onClose}
              aria-label="Close comparison details"
            >
              <CloseSvg />
            </button>
          </div>
        </header>

        <div className={styles.compareDialogStage} data-aspect={displayAspect}>
          <div className={styles.cinemaColumn}>
            <div className={styles.videoCompareGrid} data-aspect={displayAspect}>
              <figure className={styles.videoPane}>
                <figcaption className={styles.paneHeader}>
                  <div className={styles.paneIdentity}>
                    <span className={styles.paneKicker}>Original · {platformName}</span>
                    <span className={styles.paneHandle}>
                      {formatHandle(example.source.authorHandle)}
                    </span>
                  </div>
                  {safePostUrl ? (
                    <a
                      href={safePostUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.paneExternalLink}
                    >
                      Post ↗
                    </a>
                  ) : null}
                </figcaption>
                <div
                  className={styles.videoFrame}
                  data-aspect={displayAspect}
                  onClick={togglePlayPause}
                >
                  <video
                    key={`${example.id}:orig`}
                    ref={leftVideoRef}
                    className={styles.videoEl}
                    src={example.media.originalVideoUrl}
                    poster={example.media.originalPosterUrl}
                    playsInline
                    muted={audio !== 'left'}
                    preload="auto"
                    aria-label={`Original ${platformName} video by ${formatHandle(example.source.authorHandle)}`}
                  />
                  {audio === 'left' && isPlaying ? (
                    <span className={styles.audioActiveTag}>Audio</span>
                  ) : null}
                </div>
              </figure>

              <figure className={styles.videoPane}>
                <figcaption className={styles.paneHeader}>
                  <div className={styles.paneIdentity}>
                    <span className={styles.paneKickerAccent}>
                      OpenGen · {example.mode === 'replicate' ? 'Replica' : 'Remix'}
                    </span>
                    <span className={styles.paneHandle}>
                      {lengthLabel(example)} · {example.workflow.shotCount} shots
                    </span>
                  </div>
                  {example.metrics?.durationDeltaSeconds !== undefined ? (
                    <span className={styles.paneMetric}>
                      Δ {example.metrics.durationDeltaSeconds.toFixed(3)}s
                    </span>
                  ) : null}
                </figcaption>
                <div
                  className={styles.videoFrame}
                  data-aspect={displayAspect}
                  onClick={togglePlayPause}
                >
                  <video
                    key={`${example.id}:rep`}
                    ref={rightVideoRef}
                    className={styles.videoEl}
                    src={example.media.replicaVideoUrl}
                    poster={example.media.replicaPosterUrl}
                    playsInline
                    muted={audio !== 'right'}
                    preload="auto"
                    aria-label={`OpenGen Reverse Video output: ${example.title}`}
                  />
                  {audio === 'right' && isPlaying ? (
                    <span className={styles.audioActiveTag}>Audio</span>
                  ) : null}
                </div>
              </figure>

              {!isPlaying ? (
                <button
                  type="button"
                  className={styles.centerPlayOverlay}
                  onClick={togglePlayPause}
                  aria-label={`Play synchronized comparison for ${example.title}`}
                >
                  <PlaySvg />
                  <span>Play side-by-side</span>
                </button>
              ) : null}
            </div>

            <div className={styles.transportBar} aria-label="Synchronized video controls">
              <div className={styles.transportLeft}>
                <button
                  type="button"
                  className={styles.transportBtn}
                  onClick={togglePlayPause}
                  aria-label={isPlaying ? 'Pause both videos' : 'Play both videos'}
                >
                  {isPlaying ? <PauseSvg /> : <PlaySvg />}
                </button>
                <button
                  type="button"
                  className={styles.transportBtn}
                  onClick={replayBoth}
                  aria-label="Replay both videos from 0:00"
                  title="Replay from 0:00"
                >
                  <ReplaySvg />
                </button>
                <span className={styles.timecode}>
                  {formatClock(currentTime)} / {formatClock(effectiveDuration)}
                </span>
              </div>

              <input
                type="range"
                className={styles.scrubber}
                min={0}
                max={effectiveDuration || 1}
                step={0.05}
                value={Math.min(currentTime, effectiveDuration || 1)}
                aria-label="Seek both videos together"
                onChange={(event) => handleScrub(Number(event.target.value))}
              />

              <div className={styles.audioGroup} role="group" aria-label="Audio channel">
                <span className={styles.audioIcon} aria-hidden="true">
                  <VolumeSvg muted={audio === 'mute'} />
                </span>
                {(
                  [
                    ['mute', 'Mute'],
                    ['left', 'Original'],
                    ['right', 'OpenGen'],
                  ] as const
                ).map(([channel, label]) => (
                  <button
                    key={channel}
                    type="button"
                    className={styles.audioBtn}
                    aria-pressed={audio === channel}
                    onClick={() => selectAudio(channel)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {playbackError ? (
              <div className={styles.playbackError} role="status">
                {playbackError}
              </div>
            ) : null}
          </div>

          <aside className={styles.breakdownColumn} aria-label="Example pipeline breakdown">
            <p className={styles.breakdownSummary}>{example.summary}</p>

            <dl className={styles.specGrid}>
              {metric && (
                <div className={styles.specCell}>
                  <dt>Original post</dt>
                  <dd>
                    <strong>{metric.exact}</strong>
                    <span>
                      {metric.date} · {metric.source}
                    </span>
                  </dd>
                </div>
              )}
              <div className={styles.specCell}>
                <dt>Pipeline</dt>
                <dd>
                  <strong>{example.workflow.shotCount} shots</strong>
                  <span>{renderLabel}</span>
                </dd>
              </div>
              <div className={styles.specCell}>
                <dt>Models</dt>
                <dd className={styles.specModels}>
                  {example.workflow.models.map((modelId) => (
                    <code key={modelId}>
                      <ModelIcon modelId={modelId} inline size={13} />
                      {modelId}
                    </code>
                  ))}
                </dd>
              </div>
              <div className={styles.specCell}>
                <dt>{example.metrics?.ssimMean === undefined ? 'Source format' : 'Diff QA'}</dt>
                <dd>
                  <strong>
                    {example.metrics?.ssimMean !== undefined
                      ? `SSIM ${example.metrics.ssimMean.toFixed(2)}`
                      : `${example.source.durationSeconds.toFixed(1)}s`}
                  </strong>
                  <span>
                    {example.metrics?.durationDeltaSeconds !== undefined
                      ? `Δ ${example.metrics.durationDeltaSeconds.toFixed(3)}s`
                      : (example.workflow.wallTimeLabel ?? example.source.aspectRatio)}
                  </span>
                </dd>
              </div>
            </dl>

            <div className={styles.modalBriefBox}>
              <div className={styles.modalBriefHead}>
                <span className={styles.briefBlockLabel}>Reverse Video brief</span>
                <button
                  type="button"
                  className={styles.modalCopyBtn}
                  onClick={() => void handleCopyBrief()}
                >
                  {copiedBrief ? 'Copied brief' : 'Copy brief'}
                </button>
              </div>
              <p className={styles.modalBriefText}>{example.workflow.brief}</p>
            </div>

            {example.source.caption ? (
              <div className={styles.briefBlock}>
                <span className={styles.briefBlockLabel}>
                  Original {platformName} caption ({formatHandle(example.source.authorHandle)})
                </span>
                <p>{example.source.caption}</p>
              </div>
            ) : null}

            <div className={styles.breakdownActions}>
              <a className={styles.originalPostBtn} href={watchPath(example.id)}>
                Full example ↗
              </a>
              {safePostUrl ? (
                <a
                  href={safePostUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.originalPostBtn}
                >
                  View original {platformName} ↗
                </a>
              ) : null}
            </div>
          </aside>
        </div>
        <div className={styles.remixFooter}>
          <button
            type="button"
            className={styles.useBriefBtn}
            onClick={() => {
              onClose();
              onUseBrief(example);
            }}
          >
            Remix this example →
          </button>
        </div>
      </div>
    </dialog>
  );
}
