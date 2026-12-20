'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SkillShowcaseExample } from '../edition-contract';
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
      return 'Source video';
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

function formatUsd(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

function formatHandle(handle: string): string {
  const clean = handle.trim();
  if (!clean) return 'creator';
  return clean.startsWith('@') ? clean : `@${clean}`;
}

function sortExamplesNewestFirst(
  examples: readonly SkillShowcaseExample[],
): SkillShowcaseExample[] {
  return [...examples].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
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

export function ReverseVideoExamples({
  examples,
  onUseBrief,
}: {
  examples: readonly SkillShowcaseExample[];
  onUseBrief: (example: SkillShowcaseExample) => void;
}) {
  const ordered = useMemo(() => sortExamplesNewestFirst(examples), [examples]);
  const [selectedId, setSelectedId] = useState<string>(() => ordered[0]?.id ?? '');
  const active = useMemo(
    () => ordered.find((item) => item.id === selectedId) ?? ordered[0] ?? null,
    [ordered, selectedId],
  );

  const leftVideoRef = useRef<HTMLVideoElement | null>(null);
  const rightVideoRef = useRef<HTMLVideoElement | null>(null);
  const syncingRef = useRef(false);
  const pendingSeekRef = useRef<'left' | 'right' | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [audio, setAudio] = useState<AudioChannel>('mute');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(active?.source.durationSeconds ?? 0);
  const [loadedBriefId, setLoadedBriefId] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    setIsPlaying(false);
    setAudio('mute');
    setCurrentTime(0);
    setDuration(active.source.durationSeconds);
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (lv) {
      lv.pause();
      lv.currentTime = 0;
    }
    if (rv) {
      rv.pause();
      rv.currentTime = 0;
    }
  }, [active]);

  useEffect(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (lv) lv.muted = audio !== 'left';
    if (rv) rv.muted = audio !== 'right';
  }, [audio, active?.id]);

  useEffect(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (!lv || !rv || !active) return;

    syncingRef.current = false;
    pendingSeekRef.current = null;

    const withGuard = (fn: () => void) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      try {
        fn();
      } finally {
        queueMicrotask(() => {
          syncingRef.current = false;
        });
      }
    };

    const syncPlay = (source: HTMLVideoElement, target: HTMLVideoElement) => () => {
      setIsPlaying(true);
      withGuard(() => {
        if (Math.abs(source.currentTime - target.currentTime) > 0.2) {
          target.currentTime = source.currentTime;
        }
        if (target.paused) void target.play().catch(() => {});
      });
    };

    const syncPause = (target: HTMLVideoElement) => () => {
      setIsPlaying(false);
      withGuard(() => {
        if (!target.paused) target.pause();
      });
    };

    const markSeeking = (side: 'left' | 'right') => () => {
      if (syncingRef.current) return;
      if (pendingSeekRef.current === null || pendingSeekRef.current === side) {
        pendingSeekRef.current = side;
      }
    };

    const syncSeek =
      (source: HTMLVideoElement, target: HTMLVideoElement, side: 'left' | 'right') => () => {
        if (pendingSeekRef.current !== null && pendingSeekRef.current !== side) {
          if (!target.seeking) pendingSeekRef.current = null;
          return;
        }
        if (Math.abs(source.currentTime - target.currentTime) > 0.1) {
          pendingSeekRef.current = side;
          withGuard(() => {
            target.currentTime = source.currentTime;
          });
          if (!target.seeking) pendingSeekRef.current = null;
        } else {
          pendingSeekRef.current = null;
        }
      };

    const onTimeUpdate = () => {
      setCurrentTime(lv.currentTime);
      if (
        syncingRef.current ||
        pendingSeekRef.current !== null ||
        lv.seeking ||
        rv.seeking ||
        lv.paused ||
        rv.paused
      ) {
        return;
      }
      if (Math.abs(lv.currentTime - rv.currentTime) > 0.22) {
        pendingSeekRef.current = 'left';
        withGuard(() => {
          rv.currentTime = lv.currentTime;
        });
        if (!rv.seeking) pendingSeekRef.current = null;
      }
    };

    const onLoadedMetadata = () => {
      if (Number.isFinite(lv.duration) && lv.duration > 0) {
        setDuration(lv.duration);
      }
    };

    const onEnded = () => {
      withGuard(() => {
        lv.currentTime = 0;
        rv.currentTime = 0;
        setCurrentTime(0);
        void lv.play().catch(() => {});
        void rv.play().catch(() => {});
      });
    };

    const onLeftPlay = syncPlay(lv, rv);
    const onRightPlay = syncPlay(rv, lv);
    const onLeftPause = syncPause(rv);
    const onRightPause = syncPause(lv);
    const onLeftSeeking = markSeeking('left');
    const onRightSeeking = markSeeking('right');
    const onLeftSeeked = syncSeek(lv, rv, 'left');
    const onRightSeeked = syncSeek(rv, lv, 'right');

    lv.addEventListener('play', onLeftPlay);
    rv.addEventListener('play', onRightPlay);
    lv.addEventListener('pause', onLeftPause);
    rv.addEventListener('pause', onRightPause);
    lv.addEventListener('seeking', onLeftSeeking);
    rv.addEventListener('seeking', onRightSeeking);
    lv.addEventListener('seeked', onLeftSeeked);
    rv.addEventListener('seeked', onRightSeeked);
    lv.addEventListener('timeupdate', onTimeUpdate);
    lv.addEventListener('loadedmetadata', onLoadedMetadata);
    lv.addEventListener('ended', onEnded);

    return () => {
      lv.removeEventListener('play', onLeftPlay);
      rv.removeEventListener('play', onRightPlay);
      lv.removeEventListener('pause', onLeftPause);
      rv.removeEventListener('pause', onRightPause);
      lv.removeEventListener('seeking', onLeftSeeking);
      rv.removeEventListener('seeking', onRightSeeking);
      lv.removeEventListener('seeked', onLeftSeeked);
      rv.removeEventListener('seeked', onRightSeeked);
      lv.removeEventListener('timeupdate', onTimeUpdate);
      lv.removeEventListener('loadedmetadata', onLoadedMetadata);
      lv.removeEventListener('ended', onEnded);
      lv.pause();
      rv.pause();
    };
  }, [active]);

  const startBoth = useCallback(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (!lv || !rv) return;
    if (Math.abs(lv.currentTime - rv.currentTime) > 0.15) {
      rv.currentTime = lv.currentTime;
    }
    void lv.play().catch(() => {});
    void rv.play().catch(() => {});
  }, []);

  const togglePlayPause = useCallback(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (!lv || !rv) return;
    if (lv.paused) {
      startBoth();
    } else {
      lv.pause();
      rv.pause();
    }
  }, [startBoth]);

  const replayBoth = useCallback(() => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    if (!lv || !rv) return;
    syncingRef.current = true;
    try {
      lv.currentTime = 0;
      rv.currentTime = 0;
      setCurrentTime(0);
    } finally {
      queueMicrotask(() => {
        syncingRef.current = false;
      });
    }
    void lv.play().catch(() => {});
    void rv.play().catch(() => {});
  }, []);

  const handleScrub = useCallback((nextTime: number) => {
    const lv = leftVideoRef.current;
    const rv = rightVideoRef.current;
    setCurrentTime(nextTime);
    if (!lv || !rv) return;
    syncingRef.current = true;
    try {
      lv.currentTime = nextTime;
      rv.currentTime = nextTime;
    } finally {
      queueMicrotask(() => {
        syncingRef.current = false;
      });
    }
  }, []);

  const selectAudio = useCallback(
    (channel: AudioChannel) => {
      setAudio(channel);
      if (channel !== 'mute' && leftVideoRef.current?.paused) {
        startBoth();
      }
    },
    [startBoth],
  );

  const handleUseBrief = useCallback(() => {
    if (!active) return;
    onUseBrief(active);
    setLoadedBriefId(active.id);
    window.setTimeout(() => {
      setLoadedBriefId((curr) => (curr === active.id ? null : curr));
    }, 2200);
  }, [active, onUseBrief]);

  if (!active) return null;

  const safePostUrl = isSafeHttpUrl(active.source.postUrl) ? active.source.postUrl : null;
  const latestDate = ordered[0] ? formatPublishedDate(ordered[0].publishedAt) : null;
  const effectiveDuration = duration > 0 ? duration : active.source.durationSeconds;
  const spendValue = active.workflow.actualCostUsd ?? active.workflow.estimatedCostUsd;
  const spendLabel =
    active.workflow.actualCostUsd !== undefined ? 'Settled spend' : 'Estimated spend';
  const renderLabel =
    active.workflow.renderMode === 'composition' ? 'Stage 2B HTML/SVG' : 'Stage 2A FFmpeg';
  const modeLabel = active.mode === 'replicate' ? 'Faithful replica' : 'Theme remix';
  const platformName = platformLabel(active.source.platform);

  return (
    <section className={styles.showcase} id="examples" aria-labelledby="rv-examples-heading">
      <div className={styles.showcaseTopBar}>
        <div className={styles.showcaseHeadingGroup}>
          <span className={styles.eyebrowRow}>
            <span className={styles.showcaseDot} aria-hidden="true" />
            <span className={styles.eyebrow}>
              Side-by-Side Examples · {ordered.length} {ordered.length === 1 ? 'pair' : 'pairs'}
              {latestDate ? ` · Updated ${latestDate}` : ''}
            </span>
          </span>
          <h2 id="rv-examples-heading" className={styles.showcaseSectionTitle}>
            Original social post vs. OpenGen Reverse Video
          </h2>
        </div>

        {ordered.length > 1 ? (
          <div
            className={styles.showcasePicker}
            role="tablist"
            aria-label="Reverse Video side-by-side examples"
          >
            {ordered.map((item) => {
              const selected = item.id === active.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`${styles.showcaseTab}${selected ? ' ph-no-deadclick' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <span className={styles.showcaseTabTitle}>{item.title}</span>
                  <span className={styles.showcaseTabMeta}>
                    {item.mode === 'replicate' ? 'Replica' : 'Remix'} ·{' '}
                    {formatPublishedDate(item.publishedAt)}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className={styles.showcaseStage} data-aspect={active.source.aspectRatio}>
        {/* Left: Synchronized dual-video cinema theater */}
        <div className={styles.cinemaColumn}>
          <div className={styles.videoCompareGrid} data-aspect={active.source.aspectRatio}>
            <figure className={styles.videoPane}>
              <figcaption className={styles.paneHeader}>
                <div className={styles.paneIdentity}>
                  <span className={styles.paneKicker}>Original · {platformName}</span>
                  <span className={styles.paneHandle}>
                    {formatHandle(active.source.authorHandle)}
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
                data-aspect={active.source.aspectRatio}
                onClick={togglePlayPause}
              >
                <video
                  key={`${active.id}:orig`}
                  ref={leftVideoRef}
                  className={styles.videoEl}
                  src={active.media.originalVideoUrl}
                  poster={active.media.originalPosterUrl}
                  playsInline
                  muted={audio !== 'left'}
                  preload="metadata"
                  aria-label={`Original ${platformName} video by ${formatHandle(active.source.authorHandle)}`}
                />
                {audio === 'left' && isPlaying ? (
                  <span className={styles.audioActiveTag}>Audio</span>
                ) : null}
              </div>
            </figure>

            <figure className={styles.videoPane}>
              <figcaption className={styles.paneHeader}>
                <div className={styles.paneIdentity}>
                  <span className={styles.paneKickerAccent}>OpenGen · {modeLabel}</span>
                  <span className={styles.paneHandle}>
                    {formatUsd(spendValue)} · {active.workflow.shotCount} shots
                  </span>
                </div>
                {active.metrics?.durationDeltaSeconds !== undefined ? (
                  <span className={styles.paneMetric}>
                    Δ {active.metrics.durationDeltaSeconds.toFixed(3)}s
                  </span>
                ) : null}
              </figcaption>
              <div
                className={styles.videoFrame}
                data-aspect={active.source.aspectRatio}
                onClick={togglePlayPause}
              >
                <video
                  key={`${active.id}:rep`}
                  ref={rightVideoRef}
                  className={styles.videoEl}
                  src={active.media.replicaVideoUrl}
                  poster={active.media.replicaPosterUrl}
                  playsInline
                  muted={audio !== 'right'}
                  preload="metadata"
                  aria-label={`OpenGen Reverse Video output: ${active.title}`}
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
                aria-label={`Play synchronized comparison for ${active.title}`}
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
        </div>

        {/* Right: Editorial breakdown, pipeline specs, and composer handoff */}
        <aside className={styles.breakdownColumn} aria-label="Example pipeline breakdown">
          <div className={styles.breakdownMetaRow}>
            <span className={styles.modeTag} data-mode={active.mode}>
              {modeLabel}
            </span>
            <span className={styles.breakdownDate}>
              Published {formatPublishedDate(active.publishedAt, true)}
            </span>
          </div>

          <h3 className={styles.breakdownTitle}>{active.title}</h3>
          <p className={styles.breakdownSummary}>{active.summary}</p>

          <dl className={styles.specGrid}>
            <div className={styles.specCell}>
              <dt>{spendLabel}</dt>
              <dd>
                <strong>{formatUsd(spendValue)}</strong>
                <span>Utilities $0</span>
              </dd>
            </div>
            <div className={styles.specCell}>
              <dt>Pipeline</dt>
              <dd>
                <strong>{active.workflow.shotCount} shots</strong>
                <span>{renderLabel}</span>
              </dd>
            </div>
            <div className={styles.specCell}>
              <dt>Models</dt>
              <dd className={styles.specModels}>
                {active.workflow.models.map((modelId) => (
                  <code key={modelId}>{modelId}</code>
                ))}
              </dd>
            </div>
            <div className={styles.specCell}>
              <dt>Diff QA</dt>
              <dd>
                <strong>
                  {active.metrics?.ssimMean !== undefined
                    ? `SSIM ${active.metrics.ssimMean.toFixed(2)}`
                    : `${active.source.durationSeconds.toFixed(1)}s`}
                </strong>
                <span>
                  {active.metrics?.durationDeltaSeconds !== undefined
                    ? `Δ ${active.metrics.durationDeltaSeconds.toFixed(3)}s`
                    : (active.workflow.wallTimeLabel ?? active.source.aspectRatio)}
                </span>
              </dd>
            </div>
          </dl>

          <details className={styles.briefDisclosure}>
            <summary>
              <span>Inspect prompt brief &amp; original caption</span>
              <span className={styles.briefDisclosureHint}>Expand</span>
            </summary>
            <div className={styles.briefDisclosureBody}>
              <div className={styles.briefBlock}>
                <span className={styles.briefBlockLabel}>Reverse Video brief</span>
                <p>{active.workflow.brief}</p>
              </div>
              {active.source.caption ? (
                <div className={styles.briefBlock}>
                  <span className={styles.briefBlockLabel}>
                    Original {platformName} caption ({formatHandle(active.source.authorHandle)})
                  </span>
                  <p>{active.source.caption}</p>
                </div>
              ) : null}
            </div>
          </details>

          <div className={styles.breakdownActions}>
            <button type="button" className={styles.useBriefBtn} onClick={handleUseBrief}>
              {loadedBriefId === active.id
                ? 'Loaded into brief composer ✓'
                : 'Use this brief in composer ↓'}
            </button>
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
    </section>
  );
}
