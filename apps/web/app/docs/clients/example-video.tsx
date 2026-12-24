'use client';

import { useEffect, useRef, useState } from 'react';
import { PlaygroundVideo } from '../../playground-video';

/** The still until the card is close to the screen, then the silent clip on top of it. */
export function ExampleVideo({ src, poster, alt }: { src: string; poster: string; alt: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: '120px' },
    );
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frame}>
      <img src={poster} alt={alt} width={640} height={360} loading="lazy" decoding="async" />
      {near && <PlaygroundVideo src={src} poster={poster} label={`Example video: ${alt}`} />}
    </div>
  );
}
