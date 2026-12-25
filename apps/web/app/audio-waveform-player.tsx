'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import styles from './playground-result.module.css';

const DEFAULT_BAR_COUNT = 48;
const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;
const FIRST_PARTY_MEDIA_PATH_RE =
  /^\/media\/v1\.[A-Za-z0-9_-]{50}\.[A-Za-z0-9_-]{43}\.(png|jpg|webp|mp4|mp3|wav|glb|py|blend)$/;

/**
 * Derive the first-party `/media/:token/download` attachment endpoint for a canonical
 * HTTPS media capability URL. Returns `null` for direct external/presigned storage URLs.
 */
export function buildMediaDownloadUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    if (!FIRST_PARTY_MEDIA_PATH_RE.test(parsed.pathname)) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}/download`;
  } catch {
    return null;
  }
}

export function formatAudioClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Deterministic fallback waveform bars used when SSR/headless environments or cross-origin
 * signed URLs prevent `AudioContext.decodeAudioData`.
 */
export function computeFallbackWaveformPeaks(
  seed: string,
  barCount: number = DEFAULT_BAR_COUNT,
): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const peaks: number[] = [];
  for (let i = 0; i < barCount; i++) {
    hash ^= (i + 1) * 374761393;
    hash = Math.imul(hash, 668265263);
    const normalized = ((hash >>> 0) % 1000) / 1000;
    const envelope = Math.sin(((i + 1) / (barCount + 1)) * Math.PI);
    const height = Math.max(0.18, Math.min(0.96, 0.22 + normalized * 0.55 * (0.45 + envelope)));
    peaks.push(Number(height.toFixed(3)));
  }
  return peaks;
}

export function extractPeaksFromAudioBuffer(
  buffer: AudioBuffer,
  barCount: number = DEFAULT_BAR_COUNT,
): number[] {
  const channel = buffer.getChannelData(0);
  if (!channel.length || barCount <= 0) return computeFallbackWaveformPeaks('empty', barCount);
  const blockSize = Math.max(1, Math.floor(channel.length / barCount));
  const raw: number[] = [];
  let maxPeak = 0;
  for (let i = 0; i < barCount; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const sample = Math.abs(channel[j] ?? 0);
      if (sample > peak) peak = sample;
    }
    if (peak > maxPeak) maxPeak = peak;
    raw.push(peak);
  }
  const scale = maxPeak > 0 ? 1 / maxPeak : 1;
  return raw.map((value) => Math.max(0.14, Math.min(1, Number((value * scale).toFixed(3)))));
}

export function AudioWaveformPlayer({
  src,
  title = 'Generated audio',
  downloadName = 'opengen-audio.mp3',
  downloading = false,
  onDownload,
}: {
  src: string;
  title?: string;
  downloadName?: string;
  downloading?: boolean;
  onDownload?: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackPeaks = useMemo(() => computeFallbackWaveformPeaks(src, DEFAULT_BAR_COUNT), [src]);
  const [peaks, setPeaks] = useState<number[]>(fallbackPeaks);
  const [decoded, setDecoded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(0);
  const [audioError, setAudioError] = useState('');

  useEffect(() => {
    setPeaks(fallbackPeaks);
    setDecoded(false);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioError('');
  }, [src, fallbackPeaks]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const controller = new AbortController();
    let audioCtx: AudioContext | null = null;
    void (async () => {
      try {
        const response = await fetch(src, { signal: controller.signal, mode: 'cors' });
        if (!response.ok) return;
        const arrayBuffer = await response.arrayBuffer();
        if (controller.signal.aborted) return;
        audioCtx = new AudioCtx();
        const decodedBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        if (controller.signal.aborted) return;
        setPeaks(extractPeaksFromAudioBuffer(decodedBuffer, DEFAULT_BAR_COUNT));
        if (Number.isFinite(decodedBuffer.duration) && decodedBuffer.duration > 0) {
          setDuration((prev) => (prev > 0 ? prev : decodedBuffer.duration));
        }
        setDecoded(true);
      } catch {
        // Fallback deterministic bars remain active when CORS or headless decode is unavailable.
      } finally {
        if (audioCtx && typeof audioCtx.close === 'function') {
          void audioCtx.close().catch(() => {});
        }
      }
    })();
    return () => controller.abort();
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);
    const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
    const barCount = peaks.length;
    const step = width / Math.max(1, barCount);
    const barWidth = Math.max(2, step * 0.62);
    for (let i = 0; i < barCount; i++) {
      const value = peaks[i] ?? 0.25;
      const barHeight = Math.max(4, Math.round(value * (height - 10)));
      const x = Math.round(i * step + (step - barWidth) / 2);
      const y = Math.round((height - barHeight) / 2);
      const ratio = (i + 0.5) / barCount;
      ctx.fillStyle = ratio <= progress ? '#d81757' : '#8eb3a0';
      ctx.fillRect(x, y, barWidth, barHeight);
    }
  }, [peaks, currentTime, duration]);

  const seekToRatio = useCallback(
    (ratio: number) => {
      const clamped = Math.max(0, Math.min(1, ratio));
      const audio = audioRef.current;
      const total = audio && Number.isFinite(audio.duration) ? audio.duration : duration;
      if (!audio || !(total > 0)) return;
      const nextTime = clamped * total;
      audio.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [duration],
  );

  const handlePointerSeek = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    seekToRatio((event.clientX - rect.left) / rect.width);
  };

  const handleKeySeek = (event: KeyboardEvent<HTMLDivElement>) => {
    const total = duration > 0 ? duration : 0;
    if (!total) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      seekToRatio((currentTime + 5) / total);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seekToRatio((currentTime - 5) / total);
    } else if (event.key === 'Home') {
      event.preventDefault();
      seekToRatio(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      seekToRatio(1);
    } else if (event.key === ' ') {
      event.preventDefault();
      void togglePlay();
    }
  };

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    setAudioError('');
    if (audio.paused) {
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
        setAudioError('Unable to start audio playback in this browser session.');
      }
    } else {
      audio.pause();
      setPlaying(false);
    }
  };

  const cycleRate = () => {
    const nextIndex = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(nextIndex);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_RATES[nextIndex]!;
    }
  };

  const playbackRate = PLAYBACK_RATES[rateIndex]!;
  const progressPercent = duration > 0 ? Math.round((currentTime / duration) * 100) : 0;
  const attachmentHref = buildMediaDownloadUrl(src);

  return (
    <div className={styles.waveformCard} data-waveform-decoded={decoded ? 'true' : 'false'}>
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        aria-label={title}
        onLoadedMetadata={(event) => {
          const nextDuration = event.currentTarget.duration;
          if (Number.isFinite(nextDuration) && nextDuration > 0) setDuration(nextDuration);
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
      />
      <div className={styles.waveformMain}>
        <button
          type="button"
          className={styles.playBtn}
          aria-label={playing ? 'Pause audio' : 'Play audio'}
          aria-pressed={playing}
          onClick={() => void togglePlay()}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <div
          className={styles.waveformCanvasWrap}
          role="slider"
          tabIndex={0}
          aria-label="Audio waveform scrubber"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          aria-valuetext={`${formatAudioClock(currentTime)} of ${formatAudioClock(duration)}`}
          onPointerDown={handlePointerSeek}
          onKeyDown={handleKeySeek}
        >
          <canvas
            ref={canvasRef}
            width={480}
            height={56}
            className={styles.waveformCanvas}
            data-peaks-count={peaks.length}
          />
        </div>
      </div>
      <div className={styles.waveformFooter}>
        <span className={styles.waveformMeta}>
          <span>
            {formatAudioClock(currentTime)} / {formatAudioClock(duration)}
          </span>
        </span>
        <div className={styles.waveformTools}>
          <button
            type="button"
            className={styles.speedBtn}
            onClick={cycleRate}
            aria-label={`Playback speed ${playbackRate}x`}
          >
            {playbackRate}×
          </button>
          {onDownload ? (
            <button
              type="button"
              className={styles.actionBtn}
              disabled={downloading}
              aria-busy={downloading || undefined}
              onClick={onDownload}
            >
              {downloading ? 'Downloading…' : 'Download'}
            </button>
          ) : (
            <a
              className={`${styles.actionBtn} ph-no-deadclick`}
              href={attachmentHref ?? src}
              download={downloadName}
              {...(attachmentHref ? {} : { target: '_blank' })}
              rel="noreferrer"
            >
              Download
            </a>
          )}
        </div>
      </div>
      {audioError && (
        <p className="error-notice" role="alert">
          {audioError}
        </p>
      )}
    </div>
  );
}
