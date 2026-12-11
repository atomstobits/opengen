import {
  DEFAULT_PREVIEW_MEDIA_BASE_URL,
  resolvePreviewMediaUrl,
} from '@media-router/catalog/preview-models';

/**
 * Resolves the configured public base URL for preview-model showcase media.
 * Supports server-side `OPENGEN_PREVIEW_MEDIA_BASE_URL`, build-time
 * `NEXT_PUBLIC_OPENGEN_PREVIEW_MEDIA_BASE_URL`, and defaults to `https://media.opengen.dev`.
 */
export function previewMediaBaseUrl(): string {
  return (
    process.env.OPENGEN_PREVIEW_MEDIA_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_OPENGEN_PREVIEW_MEDIA_BASE_URL?.trim() ||
    DEFAULT_PREVIEW_MEDIA_BASE_URL
  );
}

export { DEFAULT_PREVIEW_MEDIA_BASE_URL, resolvePreviewMediaUrl };
