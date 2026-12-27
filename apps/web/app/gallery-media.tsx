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
import { exampleSlug, type GalleryExample } from './example-slug';
import { LazyModel3dViewer } from './model-3d-viewer-lazy';
import { Icon } from './ui';
import { ExampleViewer, ExampleText } from './example-viewer';
import design from './example-viewer.module.css';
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
  if (example.kind === '3d') {
    if (!example.thumbnail) {
      return (
        <div className={styles.wave} aria-hidden="true">
          <Icon name="box" size={34} />
        </div>
      );
    }
    return <img src={example.thumbnail} loading="lazy" decoding="async" alt="" />;
  }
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
  viewerVariant = 'default',
}: {
  example: GalleryExample;
  autoPlay?: boolean;
  viewerVariant?: 'default' | 'compact' | 'expanded';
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
  if (example.kind === '3d')
    return (
      <LazyModel3dViewer
        key={example.src}
        src={example.src}
        poster={example.thumbnail}
        title={example.title}
        downloadName={`${exampleSlug(example)}.glb`}
        variant={viewerVariant}
        publicPreview
        showDownload
      />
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
  step,
  picker,
  media,
  autoPlay,
}: {
  example: GalleryExample;
  modelName: string;
  children: ReactNode;
  close: () => void;
  step?: (direction: -1 | 1) => void;
  picker?: ReactNode;
  media?: ReactNode;
  autoPlay?: boolean;
}) {
  const speech = example.kind === 'audio';
  return (
    <ExampleViewer
      title={example.title}
      close={close}
      step={step}
      identity={
        <>
          <ModelIcon modelId={example.modelId} size={16} />
          {modelName} · {operationLabel(example.operation)}
        </>
      }
      actions={children}
    >
      <div className={styles.view}>
        {media ?? (
          <ExampleMedia
            example={example}
            autoPlay={autoPlay}
            viewerVariant={example.kind === '3d' ? 'expanded' : undefined}
          />
        )}
      </div>
      {picker}
      <div className={design.details}>
        <span>{example.settings}</span>
        {example.license && (
          <span className={styles.licenseNote} data-testid="example-license">
            License: {example.license}
          </span>
        )}
        {example.source && (
          <a href={example.source.url} target="_blank" rel="noreferrer">
            Source · {example.source.label} <Icon name="external" size={13} />
          </a>
        )}
      </div>
      {example.prompt && <ExampleText text={example.prompt} kind={speech ? 'script' : 'prompt'} />}
      {!example.prompt && example.script && (
        <ExampleText text={example.script} kind="script" code />
      )}
    </ExampleViewer>
  );
}
