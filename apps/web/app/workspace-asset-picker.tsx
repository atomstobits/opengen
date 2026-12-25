'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { OwnedAssetView } from '@media-router/contracts';
import { usePlaygroundAuthority } from './playground-authority';
import { pageError, RequestError } from './sign-in-expired';
import styles from './media-widgets.module.css';

export type WorkspaceAssetMediaPrefix =
  'image/' | 'video/' | 'audio/' | 'application/pdf' | 'model/gltf-binary';

export type WorkspaceAssetSelection = {
  assetKey: string;
  mediaType: string;
  previewUrl?: string;
};

export type WorkspaceAssetPreviewCache = Record<string, { previewUrl: string; mediaType: string }>;

const filterOptions: readonly { value: WorkspaceAssetMediaPrefix | 'all'; label: string }[] = [
  { value: 'all', label: 'All media' },
  { value: 'image/', label: 'Images' },
  { value: 'video/', label: 'Videos' },
  { value: 'audio/', label: 'Audio' },
  { value: 'application/pdf', label: 'PDF' },
  { value: 'model/gltf-binary', label: '3D models' },
];

function isOwnedAssetView(value: unknown): value is OwnedAssetView {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.assetKey === 'string' && typeof record.state === 'string';
}

export function parseWorkspaceAssetListResponse(
  body: unknown,
  headers?: Pick<Headers, 'get'> | null,
): { items: OwnedAssetView[]; nextCursor: string | null } {
  const headerCursor = headers?.get('x-next-cursor') ?? null;
  if (Array.isArray(body)) {
    return { items: body.filter(isOwnedAssetView), nextCursor: headerCursor };
  }
  if (!body || typeof body !== 'object') {
    return { items: [], nextCursor: headerCursor };
  }
  const root = body as Record<string, unknown>;
  const container =
    root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  if (Array.isArray(root.data)) {
    return { items: root.data.filter(isOwnedAssetView), nextCursor: headerCursor };
  }
  const rawItems = Array.isArray(container.items) ? container.items : [];
  const nextCursor =
    typeof container.nextCursor === 'string' && container.nextCursor
      ? container.nextCursor
      : headerCursor;
  return { items: rawItems.filter(isOwnedAssetView), nextCursor };
}

export function shortenAssetKey(assetKey: string): string {
  const segment = assetKey.split('/').filter(Boolean).at(-1) ?? assetKey;
  if (segment.length <= 24) return segment;
  const dotIndex = segment.lastIndexOf('.');
  const ext = dotIndex > 0 && segment.length - dotIndex <= 6 ? segment.slice(dotIndex) : '';
  const stem = ext ? segment.slice(0, dotIndex) : segment;
  return `${stem.slice(0, 10)}…${stem.slice(-6)}${ext}`;
}

export function formatAssetBytes(byteLength: number | null): string {
  if (byteLength === null || !Number.isFinite(byteLength) || byteLength < 0) {
    return 'Unknown size';
  }
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  if (byteLength < 1024 * 1024 * 1024) return `${(byteLength / (1024 * 1024)).toFixed(2)} MB`;
  return `${(byteLength / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatAssetExpiry(expiresAt: string | null): string {
  if (!expiresAt) return 'Retained in workspace';
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return `Expires ${expiresAt}`;
  if (parsed <= Date.now()) return 'Expired';
  const isoDate = new Date(parsed).toISOString().slice(0, 10);
  return `Expires ${isoDate}`;
}

export function mediaTypeBadgeLabel(mediaType: string | null): string {
  if (!mediaType) return 'FILE';
  if (mediaType.startsWith('image/')) return 'IMG';
  if (mediaType.startsWith('video/')) return 'VID';
  if (mediaType.startsWith('audio/')) return 'AUD';
  if (mediaType === 'application/pdf') return 'PDF';
  if (mediaType === 'model/gltf-binary') return '3D';
  return 'FILE';
}

function extractErrorMessage(body: unknown, fallback: string): string {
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

export function WorkspaceAssetPicker({
  open,
  mediaPrefix,
  onSelect,
  onClose,
  previewCache,
  initialItems,
  initialNextCursor = null,
}: {
  open: boolean;
  mediaPrefix?: WorkspaceAssetMediaPrefix;
  onSelect: (asset: WorkspaceAssetSelection) => void;
  onClose: () => void;
  previewCache?: WorkspaceAssetPreviewCache;
  initialItems?: OwnedAssetView[];
  initialNextCursor?: string | null;
}) {
  const authority = usePlaygroundAuthority();
  const titleId = useId();
  const [activePrefix, setActivePrefix] = useState<WorkspaceAssetMediaPrefix | 'all'>(
    mediaPrefix ?? 'all',
  );
  const [items, setItems] = useState<OwnedAssetView[]>(() => initialItems ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const effectivePrefix = mediaPrefix ?? (activePrefix === 'all' ? undefined : activePrefix);

  useEffect(() => {
    setActivePrefix(mediaPrefix ?? 'all');
  }, [mediaPrefix]);

  const fetchPage = useCallback(
    async (cursor?: string | null, append = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({ limit: '24', state: 'ready' });
        if (effectivePrefix) params.set('mediaTypePrefix', effectivePrefix);
        if (cursor) params.set('cursor', cursor);
        const response = await fetch(`/api/assets?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
          headers: authority,
        });
        const body: unknown = await response.json();
        if (!response.ok) {
          throw new Error(
            pageError(response, extractErrorMessage(body, 'Could not load workspace assets.')),
          );
        }
        const parsed = parseWorkspaceAssetListResponse(body, response.headers);
        if (controller.signal.aborted) return;
        setItems((current) => {
          if (!append) return parsed.items;
          const seen = new Set(current.map((entry) => entry.assetKey));
          return [...current, ...parsed.items.filter((entry) => !seen.has(entry.assetKey))];
        });
        setNextCursor(parsed.nextCursor);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : 'Could not load workspace assets.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [authority, effectivePrefix],
  );

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      return;
    }
    if (initialItems === undefined) {
      void fetchPage(null, false);
    }
    return () => abortRef.current?.abort();
  }, [open, effectivePrefix, fetchPage, initialItems]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const visibleItems = useMemo(() => {
    if (!effectivePrefix) return items;
    return items.filter((item) => !item.mediaType || item.mediaType.startsWith(effectivePrefix));
  }, [effectivePrefix, items]);

  if (!open) return null;

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.modalDialog} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className={styles.modalHeader}>
          <div className={styles.modalTitleWrap}>
            <h2 id={titleId} className={styles.modalTitle}>
              Workspace assets
            </h2>
            <p className={styles.modalSubtitle}>
              Reuse private files previously uploaded to this workspace.
            </p>
          </div>
          <button
            type="button"
            className={styles.modalClose}
            aria-label="Close workspace assets"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.pickerToolbar}>
            {mediaPrefix ? (
              <span className={styles.modalSubtitle}>
                Filtered to{' '}
                <strong>
                  {mediaPrefix === 'application/pdf'
                    ? 'PDF documents'
                    : mediaPrefix === 'model/gltf-binary'
                      ? '3D models (.glb)'
                      : mediaPrefix.replace('/', '')}
                </strong>
              </span>
            ) : (
              <div className={styles.pickerFilters} role="group" aria-label="Filter by media type">
                {filterOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={styles.secondaryBtn}
                    aria-pressed={activePrefix === option.value}
                    onClick={() => setActivePrefix(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className={styles.secondaryBtn}
              disabled={loading}
              onClick={() => void fetchPage(null, false)}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>

          {error && (
            <p className={styles.errorBanner} role="alert">
              <RequestError text={error} />
            </p>
          )}

          {loading && visibleItems.length === 0 ? (
            <p className={styles.pickerEmpty} role="status">
              Loading workspace assets…
            </p>
          ) : visibleItems.length === 0 ? (
            <p className={styles.pickerEmpty}>
              No ready workspace assets match this filter yet. Upload a file to store it here.
            </p>
          ) : (
            <div className={styles.pickerGrid}>
              {visibleItems.map((item) => {
                const cached = previewCache?.[item.assetKey];
                const resolvedMediaType =
                  item.mediaType ?? cached?.mediaType ?? 'application/octet-stream';
                const usable = item.state === 'ready' && !item.deletionPending;
                const shortKey = shortenAssetKey(item.assetKey);
                const badge = mediaTypeBadgeLabel(resolvedMediaType);

                return (
                  <button
                    key={item.assetKey}
                    type="button"
                    className={styles.pickerCard}
                    disabled={!usable}
                    title={item.assetKey}
                    aria-label={`Select ${shortKey} (${resolvedMediaType})`}
                    onClick={() => {
                      if (!usable) return;
                      onSelect({
                        assetKey: item.assetKey,
                        mediaType: resolvedMediaType,
                        ...(cached?.previewUrl ? { previewUrl: cached.previewUrl } : {}),
                      });
                    }}
                  >
                    <div className={styles.pickerThumbWrap}>
                      {cached?.previewUrl && resolvedMediaType.startsWith('image/') ? (
                        <img
                          className={styles.pickerThumb}
                          src={cached.previewUrl}
                          alt={shortKey}
                        />
                      ) : cached?.previewUrl && resolvedMediaType.startsWith('video/') ? (
                        <video
                          className={styles.pickerThumb}
                          src={cached.previewUrl}
                          muted
                          playsInline
                          preload="metadata"
                        />
                      ) : (
                        <div className={styles.pickerPlaceholder}>
                          <span className={styles.pickerKindBadge}>{badge}</span>
                        </div>
                      )}
                    </div>
                    <div className={styles.pickerMeta}>
                      <span className={styles.pickerKey}>{shortKey}</span>
                      <span className={styles.pickerSub}>{resolvedMediaType}</span>
                      <span className={styles.pickerSub}>
                        {formatAssetBytes(item.byteLength)} · {formatAssetExpiry(item.expiresAt)}
                      </span>
                      {!usable && (
                        <span className={styles.pickerStateBadge}>
                          {item.deletionPending ? 'Deletion pending' : item.state}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className={styles.modalFooter}>
          <span className={styles.modalSubtitle}>
            {visibleItems.length} asset{visibleItems.length === 1 ? '' : 's'} shown
          </span>
          <div className={styles.modalActions}>
            {nextCursor && (
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={loadingMore}
                onClick={() => void fetchPage(nextCursor, true)}
              >
                {loadingMore ? 'Loading more…' : 'Load more'}
              </button>
            )}
            <button type="button" className={styles.secondaryBtn} onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
