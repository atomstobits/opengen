'use client';

import type { GalleryExample } from './example-slug';
import { Icon } from './ui';
import styles from './gallery-media.module.css';

const EMPTY_IMAGE_DATA_URI =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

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

function renderThumbnailImg({
  src,
  className,
  priority,
  hideOnMedia,
}: {
  src: string;
  className?: string;
  priority: boolean;
  hideOnMedia?: string;
}) {
  const img = (
    <img
      className={className}
      src={src}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      decoding="async"
      alt=""
    />
  );
  if (priority && hideOnMedia) {
    return (
      <picture>
        <source media={hideOnMedia} srcSet={EMPTY_IMAGE_DATA_URI} />
        {img}
      </picture>
    );
  }
  return img;
}

export function ExampleThumbnail({
  example,
  priority = false,
  hideOnMedia,
}: {
  example: GalleryExample;
  priority?: boolean;
  /** Media query where the thumbnail container is hidden (e.g. desktop CSS display:none), preventing wasted eager downloads. */
  hideOnMedia?: string;
}) {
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
    return renderThumbnailImg({
      src: example.thumbnail,
      priority,
      hideOnMedia,
    });
  }
  if (example.kind === 'video' && !example.thumbnail) {
    const srcWithFrame = example.src.includes('#') ? example.src : `${example.src}#t=0.1`;
    return <video src={srcWithFrame} muted playsInline preload="metadata" aria-hidden="true" />;
  }
  return renderThumbnailImg({
    src: example.thumbnail ?? example.src,
    className: example.operation === 'background-remove' ? styles.alpha : undefined,
    priority,
    hideOnMedia,
  });
}
