'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Operation } from '@media-router/contracts';
import styles from './playground-result.module.css';

export function supportsBeforeAfterComparison(operation?: Operation): boolean {
  return (
    operation === 'image-edit' || operation === 'image-upscale' || operation === 'background-remove'
  );
}

export function BeforeAfterSlider({
  beforeUrl,
  afterUrl,
  beforeLabel = 'Input',
  afterLabel = 'Output',
  operation,
  defaultTransparentGrid,
}: {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
  operation?: Operation;
  defaultTransparentGrid?: boolean;
}) {
  const [mode, setMode] = useState<'split' | 'side-by-side'>('split');
  const [position, setPosition] = useState(50);
  const [transparentGrid, setTransparentGrid] = useState(
    () => defaultTransparentGrid ?? operation === 'background-remove',
  );
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTransparentGrid(defaultTransparentGrid ?? operation === 'background-remove');
  }, [operation, defaultTransparentGrid]);

  const updateFromClientX = (clientX: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    setPosition(Math.max(0, Math.min(100, Math.round(raw))));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Synthetic pointer events in tests may not support pointer capture. */
    }
    updateFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromClientX(event.clientX);
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = position - 2;
    else if (event.key === 'ArrowRight') next = position + 2;
    else if (event.key === 'PageDown') next = position - 10;
    else if (event.key === 'PageUp') next = position + 10;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 100;
    if (next === null) return;
    event.preventDefault();
    setPosition(Math.max(0, Math.min(100, next)));
  };

  return (
    <div className={styles.beforeAfterCard} data-compare-mode={mode}>
      <div className={styles.beforeAfterControls}>
        <div className={styles.tabGroup} role="group" aria-label="Comparison view mode">
          <button
            type="button"
            className={styles.tabButton}
            aria-pressed={mode === 'split'}
            onClick={() => setMode('split')}
          >
            Split
          </button>
          <button
            type="button"
            className={styles.tabButton}
            aria-pressed={mode === 'side-by-side'}
            onClick={() => setMode('side-by-side')}
          >
            Side by side
          </button>
        </div>
        <button
          type="button"
          className={styles.toggleChip}
          aria-pressed={transparentGrid}
          onClick={() => setTransparentGrid((prev) => !prev)}
        >
          Transparency grid
        </button>
      </div>

      {mode === 'split' ? (
        <div
          ref={viewportRef}
          className={`${styles.splitViewport} ${transparentGrid ? styles.checkerboard : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={afterUrl}
            alt={afterLabel}
            referrerPolicy="no-referrer"
            className={styles.splitLayerBase}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={beforeUrl}
            alt={beforeLabel}
            referrerPolicy="no-referrer"
            className={styles.splitLayerBefore}
            style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
          />
          <span className={styles.splitTagLeft}>{beforeLabel}</span>
          <span className={styles.splitTagRight}>{afterLabel}</span>
          <div className={styles.splitDivider} style={{ left: `${position}%` }} />
          <div
            role="slider"
            tabIndex={0}
            aria-label="Before and after split divider"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={position}
            aria-valuetext={`${position}% ${beforeLabel}, ${100 - position}% ${afterLabel}`}
            className={styles.sliderHandle}
            style={{ left: `${position}%` }}
            onKeyDown={handleKeyDown}
          >
            ⇄
          </div>
        </div>
      ) : (
        <div className={styles.sideBySideGrid}>
          <figure className={styles.sideBySidePane}>
            <figcaption className={styles.sideBySideLabel}>{beforeLabel}</figcaption>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={beforeUrl} alt={beforeLabel} referrerPolicy="no-referrer" />
          </figure>
          <figure
            className={`${styles.sideBySidePane} ${transparentGrid ? styles.checkerboard : ''}`}
          >
            <figcaption className={styles.sideBySideLabel}>{afterLabel}</figcaption>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={afterUrl} alt={afterLabel} referrerPolicy="no-referrer" />
          </figure>
        </div>
      )}
    </div>
  );
}
