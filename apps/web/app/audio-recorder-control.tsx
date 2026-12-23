'use client';

import { useEffect, useRef, useState } from 'react';
import { usePlaygroundAuthority } from './playground-authority';
import {
  revokeLocalPreviewUrl,
  uploadFileToWorkspaceAssets,
  type UploadedReference,
} from './reference-upload';
import { RequestError } from './sign-in-expired';
import styles from './media-widgets.module.css';

export const SUPPORTED_RECORDER_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4'] as const;
export const AUDIO_WARNING_THRESHOLD_MS = 15_000;

export function hasAudioRecordingSupport(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function selectSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  for (const candidate of SUPPORTED_RECORDER_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return 'audio/webm';
}

export function normalizeRecordedAudioMimeType(rawMimeType: string | undefined): string {
  const base = (rawMimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/ogg' || base === 'audio/mp4' || base === 'audio/webm') {
    return base;
  }
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'video/mp4') return 'audio/mp4';
  return 'audio/webm';
}

export function recordingFilenameForMime(mimeType: string): string {
  if (mimeType === 'audio/ogg') return 'recording.ogg';
  if (mimeType === 'audio/mp4') return 'recording.m4a';
  return 'recording.webm';
}

export function formatRecordingDuration(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function AudioRecorderControl({
  onUploaded,
  disabled = false,
}: {
  onUploaded: (uploaded: UploadedReference) => void;
  disabled?: boolean;
}) {
  const authority = usePlaygroundAuthority();
  const authorityKey = JSON.stringify(authority);
  const [mounted, setMounted] = useState(false);
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'preview' | 'uploading'>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | undefined>(undefined);
  const [error, setError] = useState('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadAttemptRef = useRef(0);
  const mountedRef = useRef(true);
  const attemptIdRef = useRef(0);
  const requestingRef = useRef(false);
  const previewUrlRef = useRef<string | undefined>(undefined);
  previewUrlRef.current = previewUrl;
  const onUploadedRef = useRef(onUploaded);
  onUploadedRef.current = onUploaded;

  const stopTimer = () => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopTracks = (stream: MediaStream | null) => {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore already-stopped media tracks.
      }
    }
  };

  const stopStreamTracks = () => {
    const stream = streamRef.current;
    streamRef.current = null;
    stopTracks(stream);
  };

  useEffect(() => {
    mountedRef.current = true;
    setMounted(true);
    setSupported(hasAudioRecordingSupport());
    return () => {
      mountedRef.current = false;
      attemptIdRef.current += 1;
      requestingRef.current = false;
      stopTimer();
      uploadAbortRef.current?.abort();
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignore recorder stop failures during unmount.
          }
        }
      }
      stopStreamTracks();
      revokeLocalPreviewUrl(previewUrlRef.current);
    };
  }, []);

  async function startRecording() {
    if (disabled || !supported || phase !== 'idle' || requestingRef.current) return;
    requestingRef.current = true;
    const attemptId = ++attemptIdRef.current;
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || attemptIdRef.current !== attemptId) {
        stopTracks(stream);
        return;
      }
      streamRef.current = stream;
      chunksRef.current = [];
      const chosenMime = selectSupportedAudioMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType: chosenMime });
      } catch {
        recorder = new MediaRecorder(stream);
      }
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (!mountedRef.current || attemptIdRef.current !== attemptId) return;
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        stopTimer();
        stopStreamTracks();
        if (!mountedRef.current || attemptIdRef.current !== attemptId) {
          chunksRef.current = [];
          return;
        }
        const mimeType = normalizeRecordedAudioMimeType(recorder.mimeType || chosenMime);
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        if (!blob.size) {
          setError('No audio was captured. Check your microphone and try again.');
          setPhase('idle');
          return;
        }
        revokeLocalPreviewUrl(previewUrlRef.current);
        const nextPreviewUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(blob)
            : undefined;
        setRecordedBlob(blob);
        setPreviewUrl(nextPreviewUrl);
        setPhase('preview');
      };

      recorder.onerror = () => {
        stopTimer();
        stopStreamTracks();
        if (!mountedRef.current || attemptIdRef.current !== attemptId) return;
        setError('Recording failed. Check microphone permissions and try again.');
        setPhase('idle');
      };

      startedAtRef.current = Date.now();
      setElapsedMs(0);
      setPhase('recording');
      recorder.start(250);
      timerRef.current = setInterval(() => {
        if (!mountedRef.current || attemptIdRef.current !== attemptId) {
          stopTimer();
          return;
        }
        setElapsedMs(Date.now() - startedAtRef.current);
      }, 100);
    } catch (cause) {
      stopTimer();
      stopStreamTracks();
      if (!mountedRef.current || attemptIdRef.current !== attemptId) return;
      const name =
        cause && typeof cause === 'object' && 'name' in cause
          ? String((cause as { name?: unknown }).name)
          : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(
          'Microphone permission was denied. Allow mic access in browser settings or upload an audio file.',
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setError('No microphone device was found.');
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not start microphone recording.');
      }
      setPhase('idle');
    } finally {
      if (attemptIdRef.current === attemptId) {
        requestingRef.current = false;
      }
    }
  }

  function stopRecording() {
    if (phase !== 'recording') return;
    stopTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      stopStreamTracks();
      setPhase('idle');
    }
  }

  function discardRecording() {
    if (phase === 'uploading') return;
    revokeLocalPreviewUrl(previewUrl);
    setPreviewUrl(undefined);
    setRecordedBlob(null);
    setElapsedMs(0);
    setError('');
    setPhase('idle');
  }

  useEffect(() => {
    return () => {
      uploadAttemptRef.current += 1;
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
    };
  }, [authorityKey]);

  async function useRecording() {
    if (!recordedBlob || phase !== 'preview') return;
    setError('');
    setPhase('uploading');
    const controller = new AbortController();
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = controller;
    const uploadAttempt = ++uploadAttemptRef.current;
    try {
      const mimeType = normalizeRecordedAudioMimeType(recordedBlob.type);
      const file = new File([recordedBlob], recordingFilenameForMime(mimeType), {
        type: mimeType,
      });
      const uploaded = await uploadFileToWorkspaceAssets(file, {
        signal: controller.signal,
        authority,
        expectedMedia: 'audio',
      });
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        uploadAttemptRef.current !== uploadAttempt
      ) {
        revokeLocalPreviewUrl(uploaded.previewUrl);
        return;
      }
      onUploadedRef.current(uploaded);
      revokeLocalPreviewUrl(previewUrlRef.current);
      setPreviewUrl(undefined);
      setRecordedBlob(null);
      setElapsedMs(0);
      setPhase('idle');
    } catch (cause) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        uploadAttemptRef.current !== uploadAttempt
      )
        return;
      setError(cause instanceof Error ? cause.message : 'Could not upload audio recording.');
      setPhase('preview');
    }
  }

  const unavailableTooltip = disabled
    ? 'Sign in with generate access to record private audio'
    : !supported
      ? 'Microphone recording is unavailable in this browser'
      : 'Record audio from your microphone';

  return (
    <div className={styles.recorderBar}>
      {phase === 'idle' && (
        <>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={disabled || !supported}
            title={unavailableTooltip}
            onClick={() => void startRecording()}
          >
            Record audio
          </button>
          {mounted && !supported && !disabled && (
            <span className={styles.modalSubtitle}>Mic recording unsupported</span>
          )}
        </>
      )}

      {phase === 'recording' && (
        <div className={styles.recorderLive} role="status" aria-live="polite">
          <span className={styles.recorderDot} aria-hidden="true" />
          <span className={styles.recorderTimer}>{formatRecordingDuration(elapsedMs)}</span>
          {elapsedMs >= AUDIO_WARNING_THRESHOLD_MS && (
            <span className={styles.recorderWarn}>15s+ recorded</span>
          )}
          <button type="button" className={styles.primaryBtn} onClick={stopRecording}>
            Stop &amp; preview
          </button>
        </div>
      )}

      {(phase === 'preview' || phase === 'uploading') && (
        <div className={styles.recorderPreview}>
          {previewUrl && (
            <audio
              className={styles.recorderAudio}
              controls
              src={previewUrl}
              aria-label="Recorded audio preview"
            />
          )}
          <span className={styles.recorderTimer}>{formatRecordingDuration(elapsedMs)}</span>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={phase === 'uploading'}
            onClick={discardRecording}
          >
            Discard
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={phase === 'uploading' || !recordedBlob}
            onClick={() => void useRecording()}
          >
            {phase === 'uploading' ? 'Uploading…' : 'Use recording'}
          </button>
        </div>
      )}

      {error && (
        <p className={styles.errorBanner} role="alert">
          <RequestError text={error} />
        </p>
      )}
    </div>
  );
}
