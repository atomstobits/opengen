'use client';

import { useEffect, useRef } from 'react';

// The desktop stage and compact mobile preview share a source. Only start
// playback on the visible surface, and preserve a user's pause across dialogs.
export function PlaygroundVideo({
  src,
  poster,
  label,
  suspended = false,
}: {
  src: string;
  poster?: string;
  label?: string;
  suspended?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const resume = useRef(true);

  useEffect(() => {
    const video = ref.current!;
    if (suspended) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let active = false;
    let disposed = false;
    function sync() {
      const next = visible && !document.hidden && !motion.matches;
      if (active === next) {
        // A manual start is allowed with reduced motion, but should still stop
        // if the player leaves the screen or the tab becomes hidden.
        if (!visible || document.hidden) video.pause();
        return;
      }
      active = next;
      if (!active) {
        resume.current = !video.paused;
        video.pause();
      } else if (resume.current) {
        // A browser can still block autoplay in low power or data saver mode.
        void video.play().catch(() => {});
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (disposed) return;
      visible = !!entry?.isIntersecting;
      sync();
    });
    observer.observe(video);
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', sync);
      // Manual playback is still possible when reduced motion is enabled.
      if (active) resume.current = !video.paused;
      video.pause();
    };
  }, [suspended]);

  return (
    <video
      ref={ref}
      src={src}
      poster={poster}
      controls={!!label}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      muted
      playsInline
      loop
      preload={poster ? 'none' : 'metadata'}
    />
  );
}
