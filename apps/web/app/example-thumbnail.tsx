'use client';

import type { GalleryExample } from './example-slug';
import { Icon } from './ui';
import styles from './gallery-media.module.css';

export function Waveform({ peaks }: { peaks?: string }) {
  if (!peaks) return <Icon name="activity" size={34} />;
  const bars = peaks.split(' ').map(Number);
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${bars.length * 4} 100`} preserveAspectRatio="none">
      {bars.map((height, index) => (
        <rect
          key={index}
          x={index * 4}
          y={(100 - height) / 2}
          width="2.5"
          height={height}
          rx="1.25"
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

export function ExampleThumbnail({
  example,
  priority = false,
}: {
  example: GalleryExample;
  priority?: boolean;
}) {
  const loading = priority ? 'eager' : 'lazy';
  const fetchPriority = priority ? 'high' : undefined;
  if (example.kind === 'audio')
    return (
      <div className={styles.wave}>
        <Waveform peaks={example.waveform} />
      </div>
    );
  if (example.kind === '3d') {
    if (!example.thumbnail) {
      return (
        <div className={styles.wave} aria-hidden="true">
          <Icon name="box" size={34} />
        </div>
      );
    }
    return (
      <img
        src={example.thumbnail}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
        alt=""
      />
    );
  }
  if (example.kind === 'video' && !example.thumbnail) {
    const srcWithFrame = example.src.includes('#') ? example.src : `${example.src}#t=0.1`;
    return <video src={srcWithFrame} muted playsInline preload="metadata" aria-hidden="true" />;
  }
  return (
    <img
      className={example.operation === 'background-remove' ? styles.alpha : undefined}
      src={example.thumbnail ?? example.src}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      alt=""
    />
  );
}
