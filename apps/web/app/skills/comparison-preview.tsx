'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import type { SkillShowcaseExample } from '../edition-contract';
import { attachSyncedVideoPair } from './synced-video-pair';
import s from './comparison-preview.module.css';

// Let the document, fonts and first posters paint before adding any video traffic.
export function usePreviewMotion() {
  const [autoplay, setAutoplay] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (
      navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }
    ).connection;
    const preference = () => setAutoplay(!motion.matches && !connection?.saveData);
    let frame: number;
    const visibility = () => {
      cancelAnimationFrame(frame);
      if (document.hidden) setReady(false);
      else if (document.readyState === 'complete') {
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => setReady(!document.hidden));
        });
      }
    };
    preference();
    visibility();
    motion.addEventListener('change', preference);
    connection?.addEventListener?.('change', preference);
    window.addEventListener('load', visibility);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener('change', preference);
      connection?.removeEventListener?.('change', preference);
      window.removeEventListener('load', visibility);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  return { autoplay, setAutoplay, ready };
}

// Viewport-rooted intersection also clips each row at its horizontal scrollport.
export function useVisible(ref: RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        setVisible(!!last?.isIntersecting && last.intersectionRatio >= 0.001);
      },
      { threshold: 0.001 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return visible;
}

export function ComparisonPreview({ example }: { example: SkillShowcaseExample }) {
  const box = useRef<HTMLSpanElement>(null);
  const visible = useVisible(box);
  return (
    <span ref={box} className={s.layer} aria-hidden="true" data-comparison-preview="">
      {visible && <Loop example={example} />}
    </span>
  );
}

// A combined silent loop uses one decoder. Other editions can supply just the original pair.
function Loop({ example }: { example: SkillShowcaseExample }) {
  const { comparisonPreviewUrl, originalVideoUrl, replicaVideoUrl, replicaDurationSeconds } =
    example.media;
  const first = useRef<HTMLVideoElement>(null);
  const second = useRef<HTMLVideoElement>(null);
  const duration = Math.max(example.source.durationSeconds, replicaDurationSeconds ?? 0);
  useEffect(() => {
    const left = first.current!;
    const right = second.current;
    left.muted = true;
    left.src = comparisonPreviewUrl ?? originalVideoUrl;
    const dispose = () => {
      for (const video of [left, right]) {
        if (!video) continue;
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    };
    if (!right) {
      void left.play().catch(() => {}); // A browser autoplay block leaves the posters visible.
      return dispose;
    }
    right.muted = true;
    right.src = replicaVideoUrl;
    const pair = attachSyncedVideoPair(left, right, {
      fallbackDuration: duration,
      waitForBothReady: true,
      onTimeChange: () => {},
      onPlayingChange: () => {},
      onDurationChange: () => {},
    });
    pair.start();
    return () => {
      pair.dispose();
      dispose();
    };
  }, [comparisonPreviewUrl, originalVideoUrl, replicaVideoUrl, duration]);

  const props = {
    playsInline: true,
    muted: true,
    preload: 'none' as const,
    onPlaying: (event: React.SyntheticEvent<HTMLVideoElement>) => {
      event.currentTarget.dataset.playing = 'true';
    },
  };
  return (
    <>
      <video ref={first} {...props} loop={!!comparisonPreviewUrl} />
      {!comparisonPreviewUrl && <video ref={second} {...props} />}
    </>
  );
}
