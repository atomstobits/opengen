'use client';

import {
  lazy,
  memo,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { trackClientEvent } from '../edition-analytics';
import { galleryPath } from './example-paths';
import { PreviewMotionButton, usePreviewMotion } from './comparison-preview';
import type { SkillShowcaseExample } from '../edition-contract';
import type { DialogSignupAction } from './comparison-dialog';
import { sortByPublishedAtDesc } from './skill-examples-sort';
import { formatPublishedDate } from './comparison-format';
import { ComparisonMasonryTile, type ReelItem } from './comparison-tile';

import styles from './skills-showcase.module.css';

const loadComparisonDialog = () =>
  import('./comparison-dialog').then((m) => ({ default: m.ComparisonDetailDialog }));
const preloadComparisonDialog = () => {
  void loadComparisonDialog().catch(() => {});
};
const ComparisonDetailDialog = lazy(loadComparisonDialog);
/**
 * Builds two horizontally scrolling staggered rows from the ordered examples.
 * Each row repeats enough pairs so one half-cycle fills a wide desktop viewport, then mirrors
 * itself for seamless infinite wrapping. Only the first canonical occurrence of each unique
 * example remains in keyboard tab order and the accessibility tree.
 */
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

export const ReverseVideoExamples = memo(function ReverseVideoExamples({
  examples,
  onUseBrief,
  hub = false,
  onViewerChange,
  getSignupAction,
}: {
  examples: readonly SkillShowcaseExample[];
  onUseBrief: (example: SkillShowcaseExample) => void;
  hub?: boolean;
  onViewerChange?: (open: boolean) => void;
  getSignupAction?: (example: SkillShowcaseExample) => DialogSignupAction;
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
  const hoverPausedRef = useRef(false);
  const focusPausedRef = useRef(false);
  const tapPausedRef = useRef(false);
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
      trackClientEvent('skills_example_opened', {
        example_id: example.id,
        source: 'reel',
      });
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
        if (entry) {
          const next = entry.isIntersecting;
          startTransition(() => setInViewport(next));
        }
      },
      { threshold: 0.01 },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasExamples]);

  // Smooth continuous two-row horizontal auto-scroll with seamless infinite wrapping (paused offscreen).
  // Cache row geometry via ResizeObserver outside rAF so animation ticks never force synchronous layout.
  useEffect(() => {
    const rows: Array<{
      scroller: HTMLDivElement | null;
      track: HTMLDivElement | null;
      halfCount: number;
      wrapWidth: number;
      canScroll: boolean;
    }> = [
      {
        scroller: row0ScrollerRef.current,
        track: row0TrackRef.current,
        halfCount: Math.floor(row0Items.length / 2),
        wrapWidth: 0,
        canScroll: false,
      },
      {
        scroller: row1ScrollerRef.current,
        track: row1TrackRef.current,
        halfCount: Math.floor(row1Items.length / 2),
        wrapWidth: 0,
        canScroll: false,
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

    const measureRows = () => {
      for (const row of rows) {
        if (!row.scroller || !row.track) continue;
        const firstChild = row.track.children[0] as HTMLElement | undefined;
        const mirrorStart = row.track.children[row.halfCount] as HTMLElement | undefined;
        const measuredWrap =
          firstChild && mirrorStart ? mirrorStart.offsetLeft - firstChild.offsetLeft : 0;
        const wrapWidth = measuredWrap > 0 ? measuredWrap : row.track.scrollWidth / 2;
        row.wrapWidth = wrapWidth;
        row.canScroll = wrapWidth > row.scroller.clientWidth;
      }
    };
    measureRows();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(measureRows);
      for (const row of rows) {
        if (row.scroller) resizeObserver.observe(row.scroller);
        if (row.track) resizeObserver.observe(row.track);
      }
    }

    let tapPauseTimer: number | null = null;
    const onGlobalPointerDown = () => {
      tapPausedRef.current = true;
      if (tapPauseTimer !== null) window.clearTimeout(tapPauseTimer);
      tapPauseTimer = window.setTimeout(() => {
        tapPauseTimer = null;
        tapPausedRef.current = false;
      }, 650);
    };
    window.addEventListener('pointerdown', onGlobalPointerDown, { passive: true, capture: true });

    let rafId = 0;
    let lastTs = 0;
    // Both tracks advance by the same whole pixels, even after fractional frames.
    const pixelsPerSecond = 20;
    let carryPx = 0;

    const tick = (ts: number) => {
      if (lastTs === 0) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      if (
        !interactionPausedRef.current &&
        !hoverPausedRef.current &&
        !focusPausedRef.current &&
        !tapPausedRef.current &&
        !document.hidden
      ) {
        carryPx += pixelsPerSecond * dt;
        const step = Math.floor(carryPx);
        carryPx -= step;
        if (step > 0) {
          // Batch scrollLeft reads before writes so Row 1 never triggers layout after Row 0 writes.
          const nextLefts: Array<{ scroller: HTMLDivElement; nextLeft: number }> = [];
          for (const row of rows) {
            if (!row.scroller || !row.canScroll || row.wrapWidth <= 0) continue;
            nextLefts.push({
              scroller: row.scroller,
              nextLeft: (row.scroller.scrollLeft + step) % row.wrapWidth,
            });
          }
          for (const item of nextLefts) {
            item.scroller.scrollLeft = item.nextLeft;
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointerdown', onGlobalPointerDown, true);
      if (tapPauseTimer !== null) {
        window.clearTimeout(tapPauseTimer);
        tapPauseTimer = null;
      }
      tapPausedRef.current = false;
      resizeObserver?.disconnect();
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
        interactionPausedRef.current = false;
      }
    };
  }, [autoplay, ready, suspended, inViewport, row0Items, row1Items]);

  const pauseAutoScrollTemporarily = useCallback((resumeAfterMs: number) => {
    interactionPausedRef.current = true;
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    resumeTimerRef.current = window.setTimeout(() => {
      interactionPausedRef.current = false;
      resumeTimerRef.current = null;
    }, resumeAfterMs);
  }, []);

  const stepOpenExample = useCallback(
    (delta: -1 | 1) => {
      if (!ordered.length || !openExampleId) return;
      const idx = ordered.findIndex((item) => item.id === openExampleId);
      const nextIdx = idx === -1 ? 0 : (idx + delta + ordered.length) % ordered.length;
      const next = ordered[nextIdx]!;
      setOpenExampleId(next.id);
      trackClientEvent('skills_example_stepped', {
        example_id: next.id,
        direction: delta > 0 ? 'next' : 'prev',
      });
    },
    [ordered, openExampleId],
  );

  if (ordered.length === 0) return null;

  const allowMotion = ready && autoplay && inViewport && !suspended;
  // Prioritize only Row 0's first pair (the desktop LCP candidate) so preload bandwidth
  // does not contend across four images + fonts; still SSR-render Row 0 tile 1 and Row 1 tile 0
  // eagerly at low priority so above-the-fold posters paint without waiting for JS hydration.
  const renderRow = (items: ReelItem[], rowIndex: number) =>
    (ready && autoplay ? items : items.slice(0, items.length / 2)).map((item, i) => (
      <ComparisonMasonryTile
        key={item.key}
        item={item}
        onUseBrief={onUseBrief}
        onOpenDetail={openDetail}
        immediate={i === 0 || (rowIndex === 0 && i === 1)}
        priority={rowIndex === 0 && i === 0}
        allowMotion={allowMotion}
      />
    ));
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
        onMouseEnter={() => {
          preloadComparisonDialog();
          hoverPausedRef.current = true;
        }}
        onMouseLeave={() => {
          hoverPausedRef.current = false;
        }}
        onFocusCapture={() => {
          preloadComparisonDialog();
          focusPausedRef.current = true;
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            focusPausedRef.current = false;
          }
        }}
        onPointerDown={() => {
          preloadComparisonDialog();
          pauseAutoScrollTemporarily(3500);
        }}
        onWheel={() => pauseAutoScrollTemporarily(2500)}
      >
        <div ref={row0ScrollerRef} className={styles.masonryScroller} data-reel-row="0">
          <div ref={row0TrackRef} className={styles.masonryTrack}>
            {renderRow(row0Items, 0)}
          </div>
        </div>

        <div ref={row1ScrollerRef} className={styles.masonryScroller} data-reel-row="1">
          <div ref={row1TrackRef} className={styles.masonryTrack}>
            {renderRow(row1Items, 1)}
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
            signupAction={getSignupAction?.(openExample)}
          />
        </Suspense>
      ) : null}
    </section>
  );
});
