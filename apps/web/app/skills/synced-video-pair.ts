export interface SyncedVideoLike {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  readonly ended: boolean;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface SyncedVideoPairCallbacks {
  fallbackDuration: number;
  onPlayingChange: (playing: boolean) => void;
  onTimeChange: (seconds: number) => void;
  onDurationChange: (seconds: number) => void;
  onPlaybackError?: (message: string | null) => void;
}

export interface SyncedVideoPairController {
  start(): void;
  pause(): void;
  toggle(): void;
  replay(): void;
  seek(seconds: number): void;
  dispose(): void;
}

function knownDuration(video: SyncedVideoLike): number | null {
  return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
}

function clampToDuration(video: SyncedVideoLike, seconds: number): number {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const dur = knownDuration(video);
  return dur !== null ? Math.min(safe, dur) : safe;
}

function isAtEnd(video: SyncedVideoLike, atTime = video.currentTime): boolean {
  const dur = knownDuration(video);
  return video.ended || (dur !== null && atTime >= dur - 0.02);
}

function computeSharedDuration(
  left: SyncedVideoLike,
  right: SyncedVideoLike,
  fallbackDuration: number,
): number {
  const leftDur = knownDuration(left);
  const rightDur = knownDuration(right);
  if (leftDur !== null && rightDur !== null) return Math.max(leftDur, rightDur);
  return leftDur ?? rightDur ?? fallbackDuration;
}

const PLAYBACK_ERROR_MESSAGE =
  'Unable to play both comparison videos in sync. Try again or open the original post.';

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Coordinates synchronized playback, seeking, drift correction, and shared-end looping
 * across two comparison `<video>` elements that may differ slightly in duration.
 *
 * Shared end boundary: `max(left.duration, right.duration)`. When the shorter clip
 * finishes first, its natural end-of-media `pause` event is ignored so the longer clip
 * finishes uninterrupted; once both clips reach their end, both restart synchronously at `0`.
 */
export function attachSyncedVideoPair(
  left: SyncedVideoLike,
  right: SyncedVideoLike,
  callbacks: SyncedVideoPairCallbacks,
): SyncedVideoPairController {
  let syncing = false;
  let pendingSeekSource: 'left' | 'right' | null = null;
  let desiredPlaying = false;
  let disposed = false;
  let playAttemptToken = 0;

  const withGuard = (fn: () => void) => {
    if (syncing) return;
    syncing = true;
    try {
      fn();
    } finally {
      syncing = false;
    }
  };

  const failComparisonPlayback = (token: number, err: unknown) => {
    if (disposed || token !== playAttemptToken || isAbortError(err)) return;
    playAttemptToken += 1;
    desiredPlaying = false;
    callbacks.onPlayingChange(false);
    callbacks.onPlaybackError?.(PLAYBACK_ERROR_MESSAGE);
    withGuard(() => {
      if (!left.paused) left.pause();
      if (!right.paused) right.pause();
    });
  };

  const attemptPlay = (video: SyncedVideoLike, token: number): void => {
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        void result.catch((err: unknown) => {
          failComparisonPlayback(token, err);
        });
      }
    } catch (err: unknown) {
      failComparisonPlayback(token, err);
    }
  };

  const currentSharedTime = (): number => {
    if (!left.paused && !left.ended) return left.currentTime;
    if (!right.paused && !right.ended) return right.currentTime;
    return Math.max(left.currentTime, right.currentTime);
  };

  const start = () => {
    const sharedDur = computeSharedDuration(left, right, callbacks.fallbackDuration);
    const leftFinished = isAtEnd(left);
    const rightFinished = isAtEnd(right);
    const resetFromEnd =
      (leftFinished && rightFinished) || (sharedDur > 0 && currentSharedTime() >= sharedDur - 0.02);

    const token = ++playAttemptToken;
    desiredPlaying = true;
    callbacks.onPlaybackError?.(null);
    callbacks.onPlayingChange(true);
    withGuard(() => {
      if (resetFromEnd) {
        left.currentTime = 0;
        right.currentTime = 0;
        callbacks.onTimeChange(0);
        attemptPlay(left, token);
        attemptPlay(right, token);
        return;
      }

      const targetTime = currentSharedTime();
      const leftTarget = clampToDuration(left, targetTime);
      const rightTarget = clampToDuration(right, targetTime);
      if (Math.abs(left.currentTime - leftTarget) > 0.15) left.currentTime = leftTarget;
      if (Math.abs(right.currentTime - rightTarget) > 0.15) right.currentTime = rightTarget;

      if (!isAtEnd(left, leftTarget) && left.paused) attemptPlay(left, token);
      if (!isAtEnd(right, rightTarget) && right.paused) attemptPlay(right, token);
    });
  };

  const pause = () => {
    playAttemptToken += 1;
    desiredPlaying = false;
    callbacks.onPlayingChange(false);
    withGuard(() => {
      if (!left.paused) left.pause();
      if (!right.paused) right.pause();
    });
  };

  const toggle = () => {
    const anyPlaying = (!left.paused && !left.ended) || (!right.paused && !right.ended);
    if (anyPlaying) {
      pause();
    } else {
      start();
    }
  };

  const replay = () => {
    const token = ++playAttemptToken;
    desiredPlaying = true;
    callbacks.onPlaybackError?.(null);
    callbacks.onPlayingChange(true);
    withGuard(() => {
      left.currentTime = 0;
      right.currentTime = 0;
      callbacks.onTimeChange(0);
      attemptPlay(left, token);
      attemptPlay(right, token);
    });
  };

  const seek = (seconds: number) => {
    const safeTime = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    callbacks.onTimeChange(safeTime);
    withGuard(() => {
      const leftTarget = clampToDuration(left, safeTime);
      const rightTarget = clampToDuration(right, safeTime);
      left.currentTime = leftTarget;
      right.currentTime = rightTarget;
      if (desiredPlaying) {
        const leftAtEnd = isAtEnd(left, leftTarget);
        const rightAtEnd = isAtEnd(right, rightTarget);
        if (leftAtEnd && rightAtEnd) {
          playAttemptToken += 1;
          desiredPlaying = false;
          callbacks.onPlayingChange(false);
          if (!left.paused) left.pause();
          if (!right.paused) right.pause();
        } else {
          const token = ++playAttemptToken;
          if (leftAtEnd) {
            if (!left.paused) left.pause();
          } else if (left.paused) {
            attemptPlay(left, token);
          }
          if (rightAtEnd) {
            if (!right.paused) right.pause();
          } else if (right.paused) {
            attemptPlay(right, token);
          }
        }
      }
    });
  };

  const syncPlay = (source: SyncedVideoLike, target: SyncedVideoLike) => () => {
    // Guard against stale queued `play` tasks delivered after an intervening Pause.
    if (syncing || source.paused) return;
    const token = ++playAttemptToken;
    desiredPlaying = true;
    callbacks.onPlaybackError?.(null);
    callbacks.onPlayingChange(true);
    withGuard(() => {
      const desired = clampToDuration(target, source.currentTime);
      if (Math.abs(desired - target.currentTime) > 0.2) {
        target.currentTime = desired;
      }
      if (!isAtEnd(target, desired) && target.paused) {
        attemptPlay(target, token);
      }
    });
  };

  const syncPause = (source: SyncedVideoLike, target: SyncedVideoLike) => () => {
    // Browsers emit `pause` right before `ended` on natural completion; never stop the longer clip.
    if (syncing || !source.paused || source.ended) return;
    playAttemptToken += 1;
    desiredPlaying = false;
    callbacks.onPlayingChange(false);
    withGuard(() => {
      if (!target.paused) target.pause();
    });
  };

  const markSeeking = (side: 'left' | 'right') => () => {
    if (syncing) return;
    if (pendingSeekSource === null || pendingSeekSource === side) {
      pendingSeekSource = side;
    }
  };

  const syncSeek =
    (source: SyncedVideoLike, target: SyncedVideoLike, side: 'left' | 'right') => () => {
      if (pendingSeekSource !== null && pendingSeekSource !== side) {
        if (!target.seeking) pendingSeekSource = null;
        return;
      }
      const desired = clampToDuration(target, source.currentTime);
      if (Math.abs(desired - target.currentTime) > 0.1) {
        pendingSeekSource = side;
        withGuard(() => {
          target.currentTime = desired;
        });
        if (!target.seeking) pendingSeekSource = null;
      } else {
        pendingSeekSource = null;
      }
    };

  const onTimeUpdate = () => {
    callbacks.onTimeChange(currentSharedTime());
    if (
      syncing ||
      pendingSeekSource !== null ||
      left.seeking ||
      right.seeking ||
      left.paused ||
      right.paused ||
      left.ended ||
      right.ended
    ) {
      return;
    }
    const rightDur = knownDuration(right);
    if (rightDur !== null && left.currentTime >= rightDur - 0.02) {
      return;
    }
    if (Math.abs(left.currentTime - right.currentTime) > 0.22) {
      pendingSeekSource = 'left';
      withGuard(() => {
        right.currentTime = clampToDuration(right, left.currentTime);
      });
      if (!right.seeking) pendingSeekSource = null;
    }
  };

  const onLoadedMetadata = () => {
    callbacks.onDurationChange(computeSharedDuration(left, right, callbacks.fallbackDuration));
  };

  const onVideoEnded = (_finished: SyncedVideoLike, other: SyncedVideoLike) => () => {
    if (syncing) return;
    // Let the longer clip finish its remaining segment before looping the pair together.
    if (!other.paused && !other.ended) return;
    if (!desiredPlaying) {
      callbacks.onPlayingChange(false);
      return;
    }
    const token = ++playAttemptToken;
    withGuard(() => {
      left.currentTime = 0;
      right.currentTime = 0;
      callbacks.onTimeChange(0);
      callbacks.onPlayingChange(true);
      attemptPlay(left, token);
      attemptPlay(right, token);
    });
  };

  const onLeftPlay = syncPlay(left, right);
  const onRightPlay = syncPlay(right, left);
  const onLeftPause = syncPause(left, right);
  const onRightPause = syncPause(right, left);
  const onLeftSeeking = markSeeking('left');
  const onRightSeeking = markSeeking('right');
  const onLeftSeeked = syncSeek(left, right, 'left');
  const onRightSeeked = syncSeek(right, left, 'right');
  const onLeftEnded = onVideoEnded(left, right);
  const onRightEnded = onVideoEnded(right, left);

  left.addEventListener('play', onLeftPlay);
  right.addEventListener('play', onRightPlay);
  left.addEventListener('pause', onLeftPause);
  right.addEventListener('pause', onRightPause);
  left.addEventListener('seeking', onLeftSeeking);
  right.addEventListener('seeking', onRightSeeking);
  left.addEventListener('seeked', onLeftSeeked);
  right.addEventListener('seeked', onRightSeeked);
  left.addEventListener('timeupdate', onTimeUpdate);
  right.addEventListener('timeupdate', onTimeUpdate);
  left.addEventListener('loadedmetadata', onLoadedMetadata);
  right.addEventListener('loadedmetadata', onLoadedMetadata);
  left.addEventListener('ended', onLeftEnded);
  right.addEventListener('ended', onRightEnded);

  return {
    start,
    pause,
    toggle,
    replay,
    seek,
    dispose() {
      disposed = true;
      playAttemptToken += 1;
      left.removeEventListener('play', onLeftPlay);
      right.removeEventListener('play', onRightPlay);
      left.removeEventListener('pause', onLeftPause);
      right.removeEventListener('pause', onRightPause);
      left.removeEventListener('seeking', onLeftSeeking);
      right.removeEventListener('seeking', onRightSeeking);
      left.removeEventListener('seeked', onLeftSeeked);
      right.removeEventListener('seeked', onRightSeeked);
      left.removeEventListener('timeupdate', onTimeUpdate);
      right.removeEventListener('timeupdate', onTimeUpdate);
      left.removeEventListener('loadedmetadata', onLoadedMetadata);
      right.removeEventListener('loadedmetadata', onLoadedMetadata);
      left.removeEventListener('ended', onLeftEnded);
      right.removeEventListener('ended', onRightEnded);
      left.pause();
      right.pause();
    },
  };
}
