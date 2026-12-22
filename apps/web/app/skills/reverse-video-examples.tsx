'use client';

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { galleryPath, watchPath, composerPath, sourceMetric, lengthLabel } from './example-paths';
import { ComparisonPreview, PreviewMotionButton, usePreviewMotion } from './comparison-preview';
import type { SkillShowcaseExample } from '../edition-contract';
import { sortByPublishedAtDesc } from './skill-examples-sort';
import {
  formatPublishedDate,
  platformLabel,
  sharedExampleDuration,
  normalizeDisplayAspect,
  formatHandle,
} from './comparison-format';

import styles from './skills-playground.module.css';

const ComparisonDetailDialog = lazy(() =>
  import('./comparison-dialog').then((m) => ({ default: m.ComparisonDetailDialog })),
);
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
                aria-label={'Remix ' + ex.title}
                onClick={(ev) => {
                  if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
                  ev.preventDefault();
                  onUseBrief(ex);
                }}
              >
                Remix <span aria-hidden="true">→</span>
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
  // The second half only exists for seamless scrolling. Keep every example
  // in HTML, but defer the duplicate DOM until the first posters have painted.
  const renderRow = (items: ReelItem[]) =>
    (ready && autoplay ? items : items.slice(0, items.length / 2)).map(renderTile);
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
            {renderRow(row0Items)}
          </div>
        </div>

        <div ref={row1ScrollerRef} className={styles.masonryScroller} data-reel-row="1">
          <div ref={row1TrackRef} className={styles.masonryTrack}>
            {renderRow(row1Items)}
          </div>
        </div>
      </div>

      {openExample ? (
        <Suspense
          fallback={
            <span role="status" className="sr-only">
              Opening comparison…
            </span>
          }
        >
          <ComparisonDetailDialog
            example={openExample}
            examplesCount={ordered.length}
            onStep={stepOpenExample}
            onClose={closeDetail}
            onUseBrief={onUseBrief}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
