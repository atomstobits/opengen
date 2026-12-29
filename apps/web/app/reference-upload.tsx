'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { usePlaygroundAuthority } from './playground-authority';
import {
  ACCEPT_BY_MEDIA_KIND,
  deleteWorkspaceAssetBestEffort,
  normalizeUploadMediaType,
  revokeLocalPreviewUrl,
  uploadFileToWorkspaceAssets,
  type ReferenceMediaKind,
  type UploadedReference,
  type UploadWorkspaceAssetOptions,
} from './reference-upload-client';
import { RequestError } from './sign-in-expired';
import controlStyles from './playground-controls.module.css';
import mediaStyles from './media-widgets.module.css';

export {
  ACCEPT_BY_MEDIA_KIND,
  deleteWorkspaceAssetBestEffort,
  normalizeUploadMediaType,
  revokeLocalPreviewUrl,
  uploadFileToWorkspaceAssets,
  type ReferenceMediaKind,
  type UploadedReference,
  type UploadWorkspaceAssetOptions,
};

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
