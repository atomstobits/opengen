'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import { ModelIcon } from './brand-icons';
import type { GalleryExample } from './example-library-core';
import { CopyButton, Icon } from './ui';
import styles from './gallery-media.module.css';

function Waveform({ peaks }: { peaks?: string }) {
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

export function ExampleThumbnail({ example }: { example: GalleryExample }) {
  if (example.kind === 'audio')
    return (
      <div className={styles.wave}>
        <Waveform peaks={example.waveform} />
      </div>
    );
  if (example.kind === 'video' && !example.thumbnail) {
    const srcWithFrame = example.src.includes('#') ? example.src : `${example.src}#t=0.1`;
    return <video src={srcWithFrame} muted playsInline preload="metadata" aria-hidden="true" />;
  }
  return (
    <img
      className={example.operation === 'background-remove' ? styles.alpha : undefined}
      src={example.thumbnail ?? example.src}
      loading="lazy"
      decoding="async"
      alt=""
    />
  );
}

export function ExampleMedia({
  example,
  autoPlay = false,
}: {
  example: GalleryExample;
  autoPlay?: boolean;
}) {
  const pausedAtPointerDown = useRef<boolean | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    pausedAtPointerDown.current = undefined;
    setPlaying(false);
    setMuted(false);
  }, [example.src, example.kind]);

  const handleVideoPointerDown = useCallback((event: PointerEvent<HTMLVideoElement>) => {
    pausedAtPointerDown.current = event.currentTarget.paused;
  }, []);

  const handleVideoClick = useCallback((event: MouseEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    const rect = video.getBoundingClientRect();
    if (rect.height > 0 && event.clientY - rect.top > rect.height - 52) return;
    const pausedBefore = pausedAtPointerDown.current;
    pausedAtPointerDown.current = undefined;
    if (pausedBefore === undefined) return;
    window.requestAnimationFrame(() => {
      if (!video.isConnected || video.paused !== pausedBefore) return;
      if (video.paused) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    });
  }, []);

  if (example.kind === 'video')
    return (
      <video
        key={example.src}
        src={example.src}
        poster={example.thumbnail}
        className="ph-no-deadclick"
        controls
        playsInline
        preload={example.thumbnail && !autoPlay ? 'none' : 'metadata'}
        autoPlay={autoPlay}
        aria-label={example.title}
        data-playing={playing ? 'true' : 'false'}
        data-muted={muted ? 'true' : 'false'}
        onPointerDown={handleVideoPointerDown}
        onClick={handleVideoClick}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onVolumeChange={(event) =>
          setMuted(event.currentTarget.muted || event.currentTarget.volume === 0)
        }
      />
    );
  if (example.kind === 'audio')
    return (
      <div className={styles.audio}>
        <div className={styles.wave}>
          <Waveform peaks={example.waveform} />
        </div>
        <audio
          key={example.src}
          src={example.src}
          className="ph-no-deadclick"
          preload="metadata"
          autoPlay={autoPlay}
          controls
          aria-label={example.title}
          data-playing={playing ? 'true' : 'false'}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      </div>
    );
  return (
    <img
      className={example.operation === 'background-remove' ? styles.alpha : undefined}
      src={example.src}
      alt={example.title}
      fetchPriority="high"
      decoding="async"
    />
  );
}

export function ExampleDialog({
  example,
  modelName,
  children,
  close,
  picker,
  media,
  autoPlay,
}: {
  example: GalleryExample;
  modelName: string;
  children: ReactNode;
  close: () => void;
  picker?: ReactNode;
  media?: ReactNode;
  autoPlay?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const speech = example.kind === 'audio';
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-label={example.title}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
      onCancel={close}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div>
        <header>
          <div>
            <div className={styles.identity}>
              <ModelIcon modelId={example.modelId} size={16} />
              {modelName} · {operationLabel(example.operation)}
            </div>
            <h2>{example.title}</h2>
          </div>
          <button type="button" aria-label="Close example" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <div className={styles.view}>
          {media ?? <ExampleMedia example={example} autoPlay={autoPlay} />}
        </div>
        {picker}
        <div className={styles.actions}>
          <span>{example.settings}</span>
          {example.prompt && (
            <CopyButton
              key={example.id}
              text={example.prompt}
              label={speech ? 'Copy script' : 'Copy prompt'}
            />
          )}
          {children}
        </div>
        {example.prompt && (
          <p key={example.id} className={styles.prompt} tabIndex={0}>
            {example.prompt}
          </p>
        )}
        {example.source && (
          <a href={example.source.url} className={styles.credit} target="_blank" rel="noreferrer">
            Source · {example.source.label} <Icon name="external" size={13} />
          </a>
        )}
      </div>
    </dialog>
  );
}
