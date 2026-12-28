'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react';

// A stage and its dialog share a source. Only start playback on the visible
// surface, and preserve a user's pause across dialogs.
export function PlaygroundVideo({
  src,
  poster,
  label,
  suspended = false,
}: {
  src: string;
  poster?: string;
  label: string;
  suspended?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const resume = useRef(true);
  const pausedAtPointerDown = useRef<boolean | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    pausedAtPointerDown.current = undefined;
    setPlaying(false);
    setMuted(true);
  }, [src]);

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

  const handlePointerDown = useCallback((event: PointerEvent<HTMLVideoElement>) => {
    pausedAtPointerDown.current = event.currentTarget.paused;
  }, []);

  const handleClick = useCallback((event: MouseEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    const rect = video.getBoundingClientRect();
    // Ignore clicks in the native bottom controls bar.
    if (rect.height > 0 && event.clientY - rect.top > rect.height - 52) return;
    const pausedBefore = pausedAtPointerDown.current;
    pausedAtPointerDown.current = undefined;
    if (pausedBefore === undefined) return;
    // Defer one frame so browsers that natively toggle <video controls> on click
    // flip `video.paused` first and never get double-toggled.
    window.requestAnimationFrame(() => {
      if (!video.isConnected || video.paused !== pausedBefore) return;
      if (video.paused) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    });
  }, []);

  return (
    <video
      ref={ref}
      src={src}
      poster={poster}
      className="ph-no-deadclick"
      controls
      aria-label={label}
      data-playing={playing ? 'true' : 'false'}
      data-muted={muted ? 'true' : 'false'}
      muted
      playsInline
      loop
      preload={poster ? 'none' : 'metadata'}
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onEnded={() => setPlaying(false)}
      onVolumeChange={(event) =>
        setMuted(event.currentTarget.muted || event.currentTarget.volume === 0)
      }
    />
  );
}
