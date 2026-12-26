'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { usePlaygroundAuthority } from './playground-authority';
import { pageError, RequestError } from './sign-in-expired';
import controlStyles from './playground-controls.module.css';
import mediaStyles from './media-widgets.module.css';

export type ReferenceMediaKind = 'image' | 'video' | 'audio' | 'document' | 'mesh';

export type UploadedReference = {
  key: string;
  filename: string;
  mediaType?: string;
  previewUrl?: string;
};

export type UploadWorkspaceAssetOptions = {
  signal?: AbortSignal;
  authority?: Record<string, string>;
  expectedMedia?: ReferenceMediaKind;
};

export const ACCEPT_BY_MEDIA_KIND: Record<ReferenceMediaKind, string> = {
  image: 'image/png,image/jpeg,image/webp',
  video: 'video/mp4,video/webm,video/quicktime,.mov',
  audio: 'audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/webm,audio/ogg,audio/flac',
  document: 'application/pdf,.pdf',
  mesh: 'model/gltf-binary,.glb',
};

const normalizedAllowedByKind: Record<ReferenceMediaKind, readonly string[]> = {
  image: ['image/png', 'image/jpeg', 'image/webp'],
  video: ['video/mp4', 'video/webm', 'video/quicktime'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/webm', 'audio/ogg', 'audio/flac'],
  document: ['application/pdf'],
  mesh: ['model/gltf-binary'],
};

const allSupportedMediaTypes = new Set<string>(Object.values(normalizedAllowedByKind).flat());

export function normalizeUploadMediaType(
  file: Pick<File, 'type' | 'name'>,
  expectedMedia?: ReferenceMediaKind,
): string {
  const base = (file.type || '').split(';')[0]?.trim().toLowerCase() ?? '';
  const lowerName = (file.name || '').toLowerCase();
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (
    base === 'model/gltf-binary' ||
    base === 'model/gltf+binary' ||
    base === 'application/gltf-binary'
  ) {
    return 'model/gltf-binary';
  }
  if (
    (!base || base === 'application/octet-stream') &&
    (expectedMedia === 'mesh' || !expectedMedia) &&
    lowerName.endsWith('.glb')
  ) {
    return 'model/gltf-binary';
  }
  if (
    (!base || base === 'application/octet-stream') &&
    (expectedMedia === 'video' || !expectedMedia) &&
    lowerName.endsWith('.mov')
  ) {
    return 'video/quicktime';
  }
  if (base) return base;
  if ((expectedMedia === 'document' || !expectedMedia) && lowerName.endsWith('.pdf')) {
    return 'application/pdf';
  }
  return '';
}

function createLocalPreviewUrl(file: Blob): string | undefined {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      return URL.createObjectURL(file);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function revokeLocalPreviewUrl(url: string | undefined): void {
  if (
    url &&
    url.startsWith('blob:') &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup failures for already-revoked object URLs.
    }
  }
}

function fallbackFilename(mediaType: string, expectedMedia?: ReferenceMediaKind): string {
  if (mediaType === 'model/gltf-binary' || expectedMedia === 'mesh') return 'model.glb';
  if (mediaType === 'application/pdf' || expectedMedia === 'document') return 'document.pdf';
  if (mediaType.startsWith('image/')) return `upload.${mediaType.split('/')[1] ?? 'png'}`;
  if (mediaType === 'video/quicktime') return 'upload.mov';
  if (mediaType.startsWith('video/')) return `upload.${mediaType.split('/')[1] ?? 'mp4'}`;
  if (mediaType.startsWith('audio/')) return `upload.${mediaType.split('/')[1] ?? 'webm'}`;
  return 'upload';
}

function extractApiError(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback;
  const record = body as { error?: unknown; message?: unknown };
  if (typeof record.error === 'string' && record.error) return record.error;
  if (record.error && typeof record.error === 'object') {
    const nested = (record.error as { message?: unknown }).message;
    if (typeof nested === 'string' && nested) return nested;
  }
  if (typeof record.message === 'string' && record.message) return record.message;
  return fallback;
}

export async function deleteWorkspaceAssetBestEffort(
  key: string,
  authority: Record<string, string> = {},
): Promise<void> {
  try {
    await fetch('/api/assets', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', ...authority },
      body: JSON.stringify({ key }),
    });
  } catch {
    // Cleanup failures should not mask the original upload error.
  }
}

export async function uploadFileToWorkspaceAssets(
  file: File,
  options: UploadWorkspaceAssetOptions = {},
): Promise<UploadedReference> {
  const { signal, authority = {}, expectedMedia } = options;
  const mediaType = normalizeUploadMediaType(file, expectedMedia);
  const allowed = expectedMedia
    ? normalizedAllowedByKind[expectedMedia].includes(mediaType)
    : allSupportedMediaTypes.has(mediaType);
  if (!allowed || !file.size) {
    throw new Error(
      expectedMedia
        ? `Choose a supported, nonempty ${expectedMedia === 'document' ? 'PDF' : expectedMedia === 'mesh' ? '.glb 3D mesh' : expectedMedia} file.`
        : 'Choose a supported, nonempty media file.',
    );
  }

  let key: string | undefined;
  try {
    const prepared = await fetch('/api/assets', {
      signal,
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authority },
      body: JSON.stringify({ mediaType, size: file.size }),
    });
    const preparedBody: unknown = await prepared.json();
    if (!prepared.ok) {
      throw new Error(
        pageError(prepared, extractApiError(preparedBody, 'Upload could not be prepared.')),
      );
    }
    const plan = ((preparedBody as { data?: unknown }).data ?? preparedBody) as {
      key: string;
      uploadUrl: string;
      headers?: Record<string, string>;
    };
    key = plan.key;

    const sent = await fetch(plan.uploadUrl, {
      signal,
      method: 'PUT',
      headers: plan.headers,
      body: file,
      credentials: 'omit',
    });
    if (!sent.ok) {
      throw new Error(
        'The file could not be uploaded. Check your storage connection and try again.',
      );
    }

    const completed = await fetch('/api/assets/complete', {
      signal,
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authority },
      body: JSON.stringify({ key }),
    });
    const completedBody: unknown = await completed.json();
    if (!completed.ok) {
      throw new Error(
        pageError(completed, extractApiError(completedBody, 'Upload could not be verified.')),
      );
    }
    const asset = ((completedBody as { data?: unknown }).data ?? completedBody) as {
      state: string;
      assetKey: string;
      mediaType?: string | null;
      deletionPending?: boolean;
      expiresAt: string | null;
    };

    if (
      asset.state !== 'ready' ||
      asset.assetKey !== key ||
      asset.deletionPending ||
      (asset.expiresAt !== null &&
        (!Number.isFinite(Date.parse(asset.expiresAt)) ||
          Date.parse(asset.expiresAt) <= Date.now()))
    ) {
      throw new Error(`This file is ${asset.state}. Only ready owned inputs can be used.`);
    }

    const resolvedMediaType = asset.mediaType ?? mediaType;
    const filename = file.name || fallbackFilename(resolvedMediaType, expectedMedia);
    const previewUrl = createLocalPreviewUrl(file);
    const result: UploadedReference = {
      key: key!,
      filename,
      mediaType: resolvedMediaType,
      ...(previewUrl ? { previewUrl } : {}),
    };
    key = undefined;
    return result;
  } catch (cause) {
    if (key) {
      void deleteWorkspaceAssetBestEffort(key, authority);
    }
    throw cause;
  }
}

export function ReferenceUpload({
  authenticated,
  media,
  label,
  contextKey,
  showHint = false,
  dropZoneLabel,
  multiple = false,
  disabled = false,
  className,
  onAttach,
}: {
  authenticated: boolean;
  media: ReferenceMediaKind;
  label: string;
  /** Invalidates a pending upload when its destination row or authorized editor changes. */
  contextKey?: string;
  showHint?: boolean;
  dropZoneLabel?: string;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
  onAttach: (value: UploadedReference) => boolean | void;
}) {
  const authority = usePlaygroundAuthority();
  const helpId = useId();
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const activeUpload = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attach = useRef(onAttach);
  attach.current = onAttach;
  const interactive = authenticated && !disabled;

  useEffect(() => {
    setBusy(false);
    setDragActive(false);
    setError('');
    return () => activeUpload.current?.abort();
  }, [authenticated, disabled, media, contextKey]);

  async function uploadFiles(files: FileList | File[]) {
    if (!interactive || busy) return;
    const list = Array.from(files);
    if (!list.length) return;
    const batch = multiple ? list : [list[0]!];
    const controller = new AbortController();
    activeUpload.current?.abort();
    activeUpload.current = controller;
    setBusy(true);
    setError('');
    setAnnouncement('');
    try {
      const attachedNames: string[] = [];
      for (const file of batch) {
        if (controller.signal.aborted) return;
        const uploaded = await uploadFileToWorkspaceAssets(file, {
          signal: controller.signal,
          authority,
          expectedMedia: media,
        });
        if (controller.signal.aborted) {
          revokeLocalPreviewUrl(uploaded.previewUrl);
          void deleteWorkspaceAssetBestEffort(uploaded.key, authority);
          return;
        }
        if (attach.current(uploaded) === false) {
          revokeLocalPreviewUrl(uploaded.previewUrl);
          void deleteWorkspaceAssetBestEffort(uploaded.key, authority);
          throw new Error('The reference limit was reached while this file was uploading.');
        }
        attachedNames.push(uploaded.filename);
      }
      if (attachedNames.length === 1) {
        setAnnouncement(`${attachedNames[0]} attached privately.`);
      } else if (attachedNames.length > 1) {
        setAnnouncement(`${attachedNames.length} files attached privately.`);
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : 'The reference could not be uploaded.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const mediaTitle = media === 'document' ? 'PDF' : media === 'mesh' ? '.glb mesh' : media;
  const pickerLabel = busy ? 'Uploading…' : (dropZoneLabel ?? `Upload ${mediaTitle}`);

  return (
    <div
      className={[
        controlStyles.intake,
        mediaStyles.dropzone,
        !interactive || busy ? mediaStyles.dropzoneDisabled : 'ph-no-deadclick',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-drag-active={dragActive ? 'true' : undefined}
      data-interactive={interactive && !busy ? 'true' : undefined}
      onClick={(event) => {
        if (!interactive || busy) return;
        if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('label, input, button, a')) return;
        fileInputRef.current?.click();
      }}
      onPaste={(event) => {
        if (!interactive || busy) return;
        const files = event.clipboardData.files;
        if (files.length > 0) {
          event.preventDefault();
          void uploadFiles(files);
        }
      }}
      onDragEnter={(event) => {
        if (interactive && !busy && event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragActive(true);
        }
      }}
      onDragOver={(event) => {
        if (interactive && !busy && event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragActive(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={(event) => {
        setDragActive(false);
        const files = event.dataTransfer.files;
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        void uploadFiles(files);
      }}
    >
      <label className={`upload-picker ${!interactive || busy ? 'disabled' : 'ph-no-deadclick'}`}>
        <span>{pickerLabel}</span>
        <input
          ref={fileInputRef}
          type="file"
          className="ph-no-deadclick"
          aria-label={`Upload ${label.toLowerCase()} ${media}`}
          aria-describedby={showHint ? helpId : undefined}
          accept={ACCEPT_BY_MEDIA_KIND[media]}
          multiple={multiple}
          disabled={!interactive || busy}
          onChange={(event) => {
            if (event.target.files?.length) void uploadFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </label>
      {showHint && (
        <span className={controlStyles.note} id={helpId}>
          {authenticated
            ? 'Drop or paste a private file, or provide an HTTPS URL.'
            : 'Sign in with generate access to upload private files, or paste an HTTPS URL.'}
        </span>
      )}
      <span className={controlStyles.uploadStatus} role="status">
        {busy ? 'Uploading private file…' : announcement}
      </span>
      {error && (
        <p className="access-error" role="alert">
          <RequestError text={error} />
        </p>
      )}
    </div>
  );
}
