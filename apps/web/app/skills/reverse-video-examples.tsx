'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { galleryPath, watchPath, composerPath, sourceMetric, lengthLabel } from './example-paths';
import { ComparisonPreview, PreviewMotionButton, usePreviewMotion } from './comparison-preview';
import { ModelIcon } from '../brand-icons';
import type { SkillShowcaseExample } from '../edition-contract';
import { sortByPublishedAtDesc } from './skill-examples-sort';
import { attachSyncedVideoPair, type SyncedVideoPairController } from './synced-video-pair';
import styles from './skills-playground.module.css';

type AudioChannel = 'mute' | 'left' | 'right';

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function platformLabel(platform: SkillShowcaseExample['source']['platform']): string {
  switch (platform) {
    case 'tiktok':
      return 'TikTok';
    case 'youtube':
      return 'YouTube';
    case 'instagram':
      return 'Instagram';
    case 'x':
      return 'X';
    case 'linkedin':
      return 'LinkedIn';
    default:
      return 'Source';
  }
}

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

function formatPublishedDate(raw: string, includeYear = false): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (!match) return raw;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = MONTH_SHORT[monthIdx];
  if (!month || !Number.isFinite(day)) return raw;
  return includeYear ? `${month} ${day}, ${year}` : `${month} ${day}`;
}

function OriginalCount({ example }: { example: SkillShowcaseExample }) {
  const metric = sourceMetric(example);
  if (!metric) return null;
  return (
    <span className={styles.originalCount} aria-label={metric.description}>
      <svg
        width="12"
        height="12"
        viewBox="0 0 20 20"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.7"
        aria-hidden="true"
      >
        <path d="M1 10s3.2-6.1 9-6.1 9 6.1 9 6.1-3.2 6.1-9 6.1S1 10 1 10Z" />
        <circle cx="10" cy="10" r="2.8" />
      </svg>
      {metric.short}
    </span>
  );
}

function formatHandle(handle: string): string {
  const clean = handle.trim();
  if (!clean) return 'creator';
  return clean.startsWith('@') ? clean : `@${clean}`;
}

function sharedExampleDuration(example: SkillShowcaseExample): number {
  const sourceDur =
    Number.isFinite(example.source.durationSeconds) && example.source.durationSeconds > 0
      ? example.source.durationSeconds
      : 0;
  const replicaDur =
    typeof example.media.replicaDurationSeconds === 'number' &&
    Number.isFinite(example.media.replicaDurationSeconds) &&
    example.media.replicaDurationSeconds > 0
      ? example.media.replicaDurationSeconds
      : 0;
  return Math.max(sourceDur, replicaDur);
}

/**
 * Showcase tiles and modal panes display strictly at `9:16` or `1:1` matching the original video.
 */
function normalizeDisplayAspect(
  aspect: SkillShowcaseExample['source']['aspectRatio'],
): '9:16' | '1:1' {
  return aspect === '9:16' ? '9:16' : '1:1';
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

function ExpandCornersSvg() {
  return (
    <svg
      className={styles.tileExpandIcon}
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5" />
    </svg>
  );
}

/**
 * Builds two horizontally scrolling staggered rows from the ordered examples.
 * Each row repeats enough pairs so one half-cycle fills a wide desktop viewport, then mirrors
 * itself for seamless infinite wrapping. Only the first canonical occurrence of each unique
 * example remains in keyboard tab order and the accessibility tree.
 */
interface ReelItem {
  readonly key: string;
  readonly example: SkillShowcaseExample;
  readonly isClone: boolean;
}

function buildRowItems(
  sequence: readonly SkillShowcaseExample[],
  rowIndex: number,
  seenCanonicalIds: Set<string>,
): ReelItem[] {
  if (sequence.length === 0) return [];
  const baseRepeats = Math.max(1, Math.ceil(5 / sequence.length));
  const halfCycle: ReelItem[] = [];
  for (let rep = 0; rep < baseRepeats; rep += 1) {
    for (let i = 0; i < sequence.length; i += 1) {
      const example = sequence[i]!;
      const isCanonical = !seenCanonicalIds.has(example.id);
      if (isCanonical) seenCanonicalIds.add(example.id);
      halfCycle.push({
        key: `r${rowIndex}-a-${rep}-${i}-${example.id}`,
        example,
        isClone: !isCanonical,
      });
    }
  }
  const secondHalf: ReelItem[] = halfCycle.map((item, idx) => ({
    key: `r${rowIndex}-b-${idx}-${item.example.id}`,
    example: item.example,
    isClone: true,
  }));
  return [...halfCycle, ...secondHalf];
}

function buildTwoReelRows(ordered: readonly SkillShowcaseExample[]): [ReelItem[], ReelItem[]] {
  if (ordered.length === 0) return [[], []];
  const seenCanonicalIds = new Set<string>();
  const row0 = buildRowItems(ordered, 0, seenCanonicalIds);
  const rotateBy = ordered.length > 1 ? Math.max(1, Math.floor(ordered.length / 2)) : 0;
  const row1Seq = [...ordered.slice(rotateBy), ...ordered.slice(0, rotateBy)];
  const row1 = buildRowItems(row1Seq, 1, seenCanonicalIds);
  return [row0, row1];
}

// Preserve the existing two-row reel. Each public example has a crawlable page.
// Decorative repeat tiles stay out of the tab order and load only as they approach.
function ComparisonMasonryTile({
  item,
  onOpenDetail,
  onUseBrief,
  immediate,
  allowMotion,
}: {
  item: ReelItem;
  onOpenDetail: (example: SkillShowcaseExample) => void;
  onUseBrief?: (example: SkillShowcaseExample) => void;
  immediate: boolean;
  allowMotion: boolean;
}) {
  const { example: ex, isClone } = item;
  const aspect = normalizeDisplayAspect(ex.source.aspectRatio);
  const metric = sourceMetric(ex);
  const el = useRef<HTMLElement>(null);
  const [near, setNear] = useState(immediate);
  const tag = ex.source.platform === 'direct' ? null : platformLabel(ex.source.platform);
  useEffect(() => {
    const tile = el.current;
    if (!tile || near) return;
    if (!('IntersectionObserver' in window)) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true);
          observer.disconnect();
        }
      },
      { root: tile.parentElement?.parentElement, rootMargin: '0px 110px' },
    );
    observer.observe(tile);
    return () => observer.disconnect();
  }, [near]);
  return (
    <article
      className={styles.masonryCard}
      data-aspect={aspect}
      id={isClone ? undefined : 'example-' + ex.id}
      ref={el}
      aria-hidden={isClone ? 'true' : undefined}
    >
      <div className={styles.masonryTile} data-duration-seconds={sharedExampleDuration(ex)}>
        <button
          type="button"
          className={styles.tileCoverBtn}
          tabIndex={isClone ? -1 : 0}
          aria-haspopup="dialog"
          aria-label={
            onUseBrief
              ? 'Play original and ' + ex.title + (metric ? ' · ' + metric.description : '')
              : 'Inspect side-by-side comparison · Original' +
                (tag ? ' ' + tag : '') +
                ' · ' +
                ex.title
          }
          onClick={() => onOpenDetail(ex)}
        >
          <div className={styles.tileSplitGrid} data-aspect={aspect}>
            {(['source', 'result'] as const).map((kind) => {
              const original = kind === 'source';
              const poster = original ? ex.media.originalPosterUrl : ex.media.replicaPosterUrl;
              return (
                <div key={kind} className={styles.tileHalf}>
                  {near && (
                    <img
                      src={poster}
                      alt=""
                      loading="eager"
                      fetchPriority={immediate ? 'high' : 'low'}
                      decoding="async"
                      className={styles.tilePoster}
                    />
                  )}
                  {original ? (
                    <span className={styles.tileHalfPill} data-platform={ex.source.platform}>
                      <span className={tag ? styles.tileHalfOrigPrefix : undefined}>
                        Original{tag ? ' · ' : ''}
                      </span>
                      {tag && <span className={styles.tileHalfPlatform}>{tag}</span>}
                      <OriginalCount example={ex} />
                    </span>
                  ) : (
                    <span className={styles.tileHalfPillAccent} data-mode={ex.mode}>
                      OpenGen
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {allowMotion && <ComparisonPreview example={ex} />}
          <ExpandCornersSvg />
        </button>
        <div className={styles.tileOverlay}>
          {onUseBrief ? (
            <>
              <div className={styles.tileIdentity}>
                <a
                  className={styles.tileTitle}
                  href={watchPath(ex.id)}
                  tabIndex={isClone ? -1 : 0}
                  title={ex.title}
                >
                  {ex.title}
                </a>
                <div className={styles.hubFacts}>
                  <span>
                    {lengthLabel(ex)} · {ex.workflow.shotCount} shots
                  </span>
                </div>
              </div>
              <a
                className={styles.hubUse}
                href={composerPath(ex.id)}
                tabIndex={isClone ? -1 : 0}
                aria-label={'Use ' + ex.title}
                onClick={(ev) => {
                  if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
                  ev.preventDefault();
                  onUseBrief(ex);
                }}
              >
                Use <span aria-hidden="true">→</span>
              </a>
            </>
          ) : (
            <div className={styles.tileIdentity}>
              <strong className={styles.tileTitle}>{ex.title}</strong>
              <span className={styles.tileMeta}>
                {formatHandle(ex.source.authorHandle)} · {lengthLabel(ex)} · {aspect}
              </span>
            </div>
          )}
        </div>
      </div>
    </article>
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
  const displayAspect = normalizeDisplayAspect(example.source.aspectRatio);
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
                <dt>Diff QA</dt>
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
              <button
                type="button"
                className={styles.useBriefBtn}
                onClick={() => {
                  onClose();
                  onUseBrief(example);
                }}
              >
                Use in Reverse Video →
              </button>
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
      </div>
    </dialog>
  );
}

export function ReverseVideoExamples({
  examples,
  onUseBrief,
  hub = false,
  onViewerChange,
}: {
  examples: readonly SkillShowcaseExample[];
  onUseBrief: (example: SkillShowcaseExample) => void;
  hub?: boolean;
  onViewerChange?: (open: boolean) => void;
}) {
  const ordered = useMemo(() => sortByPublishedAtDesc(examples), [examples]);
  const [row0Items, row1Items] = useMemo(() => buildTwoReelRows(ordered), [ordered]);

  const reelContainerRef = useRef<HTMLDivElement | null>(null);
  const row0ScrollerRef = useRef<HTMLDivElement | null>(null);
  const row1ScrollerRef = useRef<HTMLDivElement | null>(null);
  const row0TrackRef = useRef<HTMLDivElement | null>(null);
  const row1TrackRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const interactionPausedRef = useRef(false);
  const resumeTimerRef = useRef<number | null>(null);

  const { autoplay, toggleMotion, ready } = usePreviewMotion();
  const [inViewport, setInViewport] = useState(false);
  const [openExampleId, setOpenExampleId] = useState<string | null>(null);

  const openDetail = useCallback(
    (example: SkillShowcaseExample) => {
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        openerRef.current = document.activeElement;
      }
      setOpenExampleId(example.id);
      onViewerChange?.(true);
    },
    [onViewerChange],
  );

  const closeDetail = useCallback(() => {
    setOpenExampleId(null);
    onViewerChange?.(false);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      queueMicrotask(() => opener.focus());
    }
  }, [onViewerChange]);

  const openExample = useMemo(
    () => (openExampleId ? (ordered.find((item) => item.id === openExampleId) ?? null) : null),
    [ordered, openExampleId],
  );
  const suspended = Boolean(openExample);
  const hasExamples = ordered.length > 0;

  // Gate both video playback and horizontal auto-scroll on whether the showcase is in the viewport.
  useEffect(() => {
    const container = reelContainerRef.current;
    if (!container || !hasExamples) {
      setInViewport(false);
      return;
    }
    if (!('IntersectionObserver' in window)) {
      setInViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInViewport(entry.isIntersecting);
      },
      { threshold: 0.01 },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasExamples]);

  // Smooth continuous two-row horizontal auto-scroll with seamless infinite wrapping (paused offscreen).
  useEffect(() => {
    const rows: Array<{
      scroller: HTMLDivElement | null;
      track: HTMLDivElement | null;
      halfCount: number;
    }> = [
      {
        scroller: row0ScrollerRef.current,
        track: row0TrackRef.current,
        halfCount: Math.floor(row0Items.length / 2),
      },
      {
        scroller: row1ScrollerRef.current,
        track: row1TrackRef.current,
        halfCount: Math.floor(row1Items.length / 2),
      },
    ];
    if (
      !autoplay ||
      !ready ||
      suspended ||
      !inViewport ||
      row0Items.length === 0 ||
      rows.every((row) => !row.scroller || !row.track)
    ) {
      return;
    }

    let rafId = 0;
    let lastTs = 0;
    // Both tracks advance by the same whole pixels, even after fractional frames.
    const pixelsPerSecond = 20;
    let carryPx = 0;

    const tick = (ts: number) => {
      if (lastTs === 0) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      if (!interactionPausedRef.current && !document.hidden) {
        carryPx += pixelsPerSecond * dt;
        const step = Math.floor(carryPx);
        carryPx -= step;
        if (step > 0)
          for (const row of rows) {
            if (!row.scroller || !row.track) continue;
            const firstChild = row.track.children[0] as HTMLElement | undefined;
            const mirrorStart = row.track.children[row.halfCount] as HTMLElement | undefined;
            const measuredWrap =
              firstChild && mirrorStart ? mirrorStart.offsetLeft - firstChild.offsetLeft : 0;
            const wrapWidth = measuredWrap > 0 ? measuredWrap : row.track.scrollWidth / 2;
            if (wrapWidth > row.scroller.clientWidth) {
              row.scroller.scrollLeft = (row.scroller.scrollLeft + step) % wrapWidth;
            }
          }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
        interactionPausedRef.current = false;
      }
    };
  }, [autoplay, ready, suspended, inViewport, row0Items, row1Items]);

  const pauseAutoScrollTemporarily = useCallback((resumeAfterMs?: number) => {
    interactionPausedRef.current = true;
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    if (resumeAfterMs !== undefined) {
      resumeTimerRef.current = window.setTimeout(() => {
        interactionPausedRef.current = false;
        resumeTimerRef.current = null;
      }, resumeAfterMs);
    }
  }, []);

  const resumeAutoScroll = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    interactionPausedRef.current = false;
  }, []);

  const stepOpenExample = useCallback(
    (delta: -1 | 1) => {
      if (!ordered.length || !openExampleId) return;
      const idx = ordered.findIndex((item) => item.id === openExampleId);
      const nextIdx = idx === -1 ? 0 : (idx + delta + ordered.length) % ordered.length;
      setOpenExampleId(ordered[nextIdx]!.id);
    },
    [ordered, openExampleId],
  );

  if (ordered.length === 0) return null;

  const renderTile = (item: ReelItem, i: number) => (
    <ComparisonMasonryTile
      key={item.key}
      item={item}
      onUseBrief={hub ? onUseBrief : undefined}
      onOpenDetail={openDetail}
      immediate={i === 0}
      allowMotion={ready && autoplay && inViewport && !suspended}
    />
  );
  const latestDate = formatPublishedDate(ordered[0]!.publishedAt);

  return (
    <section
      className={styles.showcase}
      data-hub={hub || undefined}
      id="examples"
      aria-labelledby="rv-examples-heading"
    >
      <div className={styles.showcaseTopBar}>
        <div className={styles.showcaseHeadingGroup}>
          <span className={styles.showcaseDot} aria-hidden="true" />
          <h2 id="rv-examples-heading" className={styles.showcaseSectionTitle}>
            {hub ? 'Originals & remixes' : 'Original social post vs. OpenGen Reverse Video'}
          </h2>
          {!hub && (
            <>
              {' '}
              <span className={styles.showcaseCount}>
                {ordered.length} {ordered.length === 1 ? 'pair' : 'pairs'}
                {latestDate ? ` · ${latestDate}` : ''}
              </span>
            </>
          )}
        </div>

        <div className={styles.showcaseHeaderTools}>
          {hub ? (
            <>
              <PreviewMotionButton autoplay={autoplay} onToggle={toggleMotion} />
              <a className={styles.allExamples} href={galleryPath}>
                View more →
              </a>
            </>
          ) : (
            <>
              <span className={styles.showcaseClickHint}>
                Click any pair for details &amp; audio
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={autoplay}
                className={styles.motionSwitch}
                onClick={toggleMotion}
              >
                Autoplay <span aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      <div
        ref={reelContainerRef}
        className={styles.masonryRows}
        data-testid="reverse-video-examples-reel"
        onMouseEnter={() => pauseAutoScrollTemporarily()}
        onMouseLeave={resumeAutoScroll}
        onFocusCapture={() => pauseAutoScrollTemporarily()}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            resumeAutoScroll();
          }
        }}
        onPointerDown={() => pauseAutoScrollTemporarily(3500)}
        onWheel={() => pauseAutoScrollTemporarily(2500)}
      >
        <div ref={row0ScrollerRef} className={styles.masonryScroller} data-reel-row="0">
          <div ref={row0TrackRef} className={styles.masonryTrack}>
            {row0Items.map(renderTile)}
          </div>
        </div>

        <div ref={row1ScrollerRef} className={styles.masonryScroller} data-reel-row="1">
          <div ref={row1TrackRef} className={styles.masonryTrack}>
            {row1Items.map(renderTile)}
          </div>
        </div>
      </div>

      {openExample ? (
        <ComparisonDetailDialog
          example={openExample}
          examplesCount={ordered.length}
          onStep={stepOpenExample}
          onClose={closeDetail}
          onUseBrief={onUseBrief}
        />
      ) : null}
    </section>
  );
}
