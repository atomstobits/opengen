'use client';

import { pageError } from './sign-in-expired';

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
