'use client';
import { useEffect, useState, useRef } from 'react';
import type { SkillShowcaseExample as Example } from '../edition-contract';
import { attachSyncedVideoPair, type SyncedVideoPairController } from './synced-video-pair';
import { usePreviewMotion, useVisible } from './comparison-preview';
import { platform, modeLabel } from './example-paths';
import g from './skill-rail.module.css';

export function ExamplePlayer({
  example: e,
  embedded = false,
  suspended = false,
}: {
  example: Example;
  embedded?: boolean;
  suspended?: boolean;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const visible = useVisible(frame);
  const { ready: loaded, autoplay } = usePreviewMotion();
  const manual = useRef(false);
  const a = useRef<HTMLVideoElement>(null),
    b = useRef<HTMLVideoElement>(null);
  const pair = useRef<SyncedVideoPairController | null>(null);
  const source = e.media.originalVideoUrl,
    result = e.media.replicaVideoUrl;
  const fallbackDuration = Math.max(e.source.durationSeconds, e.media.replicaDurationSeconds ?? 0);
  const [playing, setPlaying] = useState(false),
    [time, setTime] = useState(0);
  const [duration, setDuration] = useState(
    Math.max(e.source.durationSeconds, e.media.replicaDurationSeconds ?? 0),
  );
  const [sound, setSound] = useState('mute');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const control = attachSyncedVideoPair(a.current!, b.current!, {
      waitForBothReady: true,
      fallbackDuration,
      onPlayingChange: setPlaying,
      onTimeChange: setTime,
      onDurationChange: setDuration,
      onPlaybackError: setError,
    });
    pair.current = control;
    manual.current = false;
    setReady(true);
    const pause = () => {
      if (document.hidden) control.pause();
    };
    document.addEventListener('visibilitychange', pause);
    return () => {
      pair.current = null;
      control.dispose();
      document.removeEventListener('visibilitychange', pause);
    };
  }, [source, result, fallbackDuration]);
  useEffect(() => {
    if (suspended || !visible || !loaded || !autoplay) pair.current?.pause();
    else if (!manual.current) pair.current?.start();
  }, [source, result, fallbackDuration, visible, loaded, autoplay, suspended]);
  const togglePlayback = () => {
    if (!ready) return;
    manual.current = true;
    if (playing) pair.current?.pause();
    else pair.current?.start();
  };
  return (
    <section
      aria-label="Video comparison"
      data-embedded={embedded}
      data-layout={e.source.aspectRatio}
      className={g.cinema}
    >
      <div ref={frame} className={g.frame} data-aspect={e.source.aspectRatio}>
        <figure>
          <video
            playsInline
            preload="none"
            controls={!ready}
            data-interactive={ready || undefined}
            ref={a}
            muted={sound !== 'original'}
            src={e.media.originalVideoUrl}
            poster={e.media.originalPosterUrl}
            aria-label={'Original from ' + e.source.authorHandle}
            onClick={togglePlayback}
          />
          <figcaption>Original · {platform(e)}</figcaption>
        </figure>
        <figure>
          <video
            playsInline
            preload="none"
            controls={!ready}
            data-interactive={ready || undefined}
            ref={b}
            muted={sound !== 'result'}
            src={e.media.replicaVideoUrl}
            poster={e.media.replicaPosterUrl}
            aria-label={e.title}
            onClick={togglePlayback}
          />
          <figcaption>OpenGen · {modeLabel(e)}</figcaption>
        </figure>
      </div>
      <div className={g.transport}>
        <button type="button" disabled={!ready} onClick={togglePlayback}>
          {playing ? 'Pause both' : 'Play both'}
        </button>
        <button
          type="button"
          className={g.replay}
          aria-label="Replay both videos"
          disabled={!ready}
          onClick={() => {
            manual.current = true;
            pair.current?.replay();
          }}
        >
          ↻
        </button>
        <input
          type="range"
          min="0"
          max={duration}
          value={time}
          step={0.01}
          aria-label="Comparison timeline"
          onChange={(event) => pair.current?.seek(Number(event.target.value))}
        />
        <span>
          {time.toFixed(1)} / {duration.toFixed(1)}s
        </span>
        <select
          aria-label="Audio track"
          value={sound}
          onChange={(event) => setSound(event.target.value)}
        >
          <option value="mute">Muted</option>
          <option value="original">Original</option>
          <option value="result">OpenGen</option>
        </select>
      </div>
      {error && <p role="status">{error}</p>}
    </section>
  );
}
