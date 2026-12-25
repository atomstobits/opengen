'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { operationLabels, type Catalog, type Job, type Operation } from '@media-router/contracts';
import { pageError, RequestError } from './sign-in-expired';
import { Icon } from './ui';
import styles from './playground-result.module.css';

export function buildGenerationsHistoryPath({
  limit = 24,
  cursor,
  modelId,
}: {
  limit?: number;
  cursor?: string | null;
  modelId?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (modelId) params.set('modelId', modelId);
  if (cursor) params.set('cursor', cursor);
  return `/api/generations?${params.toString()}`;
}

export function parseGenerationsHistoryResponse(
  response: Pick<Response, 'headers'>,
  body: unknown,
): { items: Job[]; nextCursor: string | null } {
  const items = Array.isArray(body)
    ? (body as Job[])
    : body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
      ? ((body as { data: Job[] }).data ?? [])
      : [];
  const rawCursor = response.headers.get('x-next-cursor');
  const nextCursor = rawCursor && rawCursor.trim() ? rawCursor.trim() : null;
  return { items, nextCursor };
}

function hasUsableThumbnailUrl(urlValue: string, expiresAt?: string): boolean {
  try {
    const parsed = new URL(urlValue);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    if (
      expiresAt &&
      (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())
    )
      return false;
    return true;
  } catch {
    return false;
  }
}

export function PlaygroundHistory({
  catalog,
  activeModelId,
  activeOperation: _activeOperation,
  expectedHeaders = {},
  initialItems,
  initialNextCursor = null,
  onOpenJob,
  onReuseJob,
}: {
  catalog: Catalog;
  activeModelId?: string;
  activeOperation?: Operation;
  expectedHeaders?: Record<string, string>;
  initialItems?: Job[];
  initialNextCursor?: string | null;
  onOpenJob?: (job: Job) => void;
  onReuseJob?: (job: Job) => void;
}) {
  const [scopeFilter, setScopeFilter] = useState<'all' | 'active'>('all');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const [items, setItems] = useState<Job[]>(initialItems ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [loading, setLoading] = useState(initialItems === undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const headersSignature = JSON.stringify(expectedHeaders);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const loadPage = useCallback(
    async (cursor: string | null, append: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const requestId = ++requestIdRef.current;
      const isStale = () =>
        !mountedRef.current || controller.signal.aborted || requestIdRef.current !== requestId;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError('');
      try {
        const path = buildGenerationsHistoryPath({
          limit: 24,
          cursor,
          modelId: scopeFilter === 'active' ? activeModelId : undefined,
        });
        const response = await fetch(path, {
          cache: 'no-store',
          headers: expectedHeaders,
          signal: controller.signal,
        });
        const body = await response.json();
        if (isStale()) return;
        if (!response.ok) {
          throw new Error(
            pageError(
              response,
              typeof body?.error === 'string'
                ? body.error
                : (body?.error?.message ?? 'Could not load workspace generation history.'),
            ),
          );
        }
        const page = parseGenerationsHistoryResponse(response, body);
        if (isStale()) return;
        setItems((previous) => {
          if (!append) return page.items;
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...page.items.filter((item) => !seen.has(item.id))];
        });
        setNextCursor(page.nextCursor);
      } catch (cause) {
        if (isStale()) return;
        setError(
          cause instanceof Error ? cause.message : 'Could not load workspace generation history.',
        );
      } finally {
        if (mountedRef.current && requestIdRef.current === requestId) {
          if (abortRef.current === controller) abortRef.current = null;
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopeFilter, activeModelId, headersSignature],
  );

  useEffect(() => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    if (initialItems !== undefined && scopeFilter === 'all') {
      setLoading(false);
      setLoadingMore(false);
      return;
    }
    void loadPage(null, false);
    return () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [loadPage, initialItems, scopeFilter]);

  const filteredItems =
    scopeFilter === 'active' && activeModelId
      ? items.filter((item) => item.input.modelId === activeModelId)
      : items;

  return (
    <div className={styles.historyWrap} data-history-layout={layout}>
      <div className={styles.historyToolbar}>
        <div className={styles.historyFilters} role="group" aria-label="History model filter">
          <div className={styles.tabGroup}>
            <button
              type="button"
              className={styles.tabButton}
              aria-pressed={scopeFilter === 'all'}
              onClick={() => setScopeFilter('all')}
            >
              All models
            </button>
            {activeModelId && (
              <button
                type="button"
                className={styles.tabButton}
                aria-pressed={scopeFilter === 'active'}
                onClick={() => setScopeFilter('active')}
              >
                Active model
              </button>
            )}
          </div>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={loading}
            onClick={() => void loadPage(null, false)}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <div className={styles.tabGroup} role="group" aria-label="History layout">
          <button
            type="button"
            className={styles.tabButton}
            aria-pressed={layout === 'list'}
            onClick={() => setLayout('list')}
          >
            List
          </button>
          <button
            type="button"
            className={styles.tabButton}
            aria-pressed={layout === 'grid'}
            onClick={() => setLayout('grid')}
          >
            Grid
          </button>
        </div>
      </div>

      {error && (
        <p className="error-notice" role="alert">
          <RequestError text={error} />
        </p>
      )}

      {loading && filteredItems.length === 0 ? (
        <p className="detail-note" role="status">
          Loading workspace history…
        </p>
      ) : filteredItems.length === 0 ? (
        <p className="detail-note">
          {scopeFilter === 'active'
            ? 'No workspace generations recorded for this model yet.'
            : 'No workspace generations recorded yet.'}
        </p>
      ) : (
        <div className={layout === 'grid' ? styles.historyGrid : styles.historyList}>
          {filteredItems.map((item) => {
            const model = catalog.models.find((entry) => entry.id === item.input.modelId);
            const firstOutput = item.outputs[0];
            const showImageThumb =
              firstOutput &&
              firstOutput.mediaType.startsWith('image/') &&
              hasUsableThumbnailUrl(firstOutput.url, firstOutput.expiresAt);
            const showVideoThumb =
              !showImageThumb &&
              firstOutput &&
              firstOutput.mediaType.startsWith('video/') &&
              hasUsableThumbnailUrl(firstOutput.url, firstOutput.expiresAt);
            const hasThumb = Boolean(showImageThumb || showVideoThumb || firstOutput);
            const promptText = item.input.input.prompt?.trim();
            const canOpenCard = Boolean(onOpenJob);
            return (
              <article
                key={item.id}
                className={styles.historyItem}
                data-has-thumb={hasThumb ? 'true' : 'false'}
                data-clickable={canOpenCard ? 'true' : 'false'}
                onClick={
                  canOpenCard
                    ? (event) => {
                        if ((event.target as HTMLElement | null)?.closest('button, a')) return;
                        onOpenJob?.(item);
                      }
                    : undefined
                }
              >
                {hasThumb &&
                  (canOpenCard ? (
                    <button
                      type="button"
                      className={styles.historyThumbBtn}
                      aria-label={`Open ${model?.name ?? item.input.modelId} job`}
                      onClick={() => onOpenJob?.(item)}
                    >
                      <span className={styles.historyThumb}>
                        {showImageThumb && firstOutput ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={firstOutput.url}
                            alt={`${model?.name ?? item.input.modelId} output`}
                            referrerPolicy="no-referrer"
                          />
                        ) : showVideoThumb && firstOutput ? (
                          <>
                            <video
                              src={
                                firstOutput.url.includes('#')
                                  ? firstOutput.url
                                  : `${firstOutput.url}#t=0.1`
                              }
                              muted
                              playsInline
                              preload="metadata"
                            />
                            <span className={styles.historyPlayBadge} aria-hidden="true">
                              ▶
                            </span>
                          </>
                        ) : firstOutput?.mediaType.startsWith('audio/') ? (
                          <span aria-hidden="true">♪</span>
                        ) : firstOutput?.mediaType === 'model/gltf-binary' ? (
                          <span
                            aria-label="3D model (.glb)"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontFamily: 'var(--mono)',
                              fontSize: '12px',
                              fontWeight: 600,
                            }}
                          >
                            <Icon name="box" size={18} />
                            3D
                          </span>
                        ) : (
                          <span className={styles.historyExpiredHint}>Tap to open</span>
                        )}
                      </span>
                    </button>
                  ) : (
                    <div className={styles.historyThumb}>
                      {showImageThumb && firstOutput ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={firstOutput.url}
                          alt={`${model?.name ?? item.input.modelId} output`}
                          referrerPolicy="no-referrer"
                        />
                      ) : showVideoThumb && firstOutput ? (
                        <>
                          <video
                            src={
                              firstOutput.url.includes('#')
                                ? firstOutput.url
                                : `${firstOutput.url}#t=0.1`
                            }
                            muted
                            playsInline
                            preload="metadata"
                          />
                          <span className={styles.historyPlayBadge} aria-hidden="true">
                            ▶
                          </span>
                        </>
                      ) : firstOutput?.mediaType.startsWith('audio/') ? (
                        <span aria-hidden="true">♪</span>
                      ) : firstOutput?.mediaType === 'model/gltf-binary' ? (
                        <span
                          aria-label="3D model (.glb)"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontFamily: 'var(--mono)',
                            fontSize: '12px',
                            fontWeight: 600,
                          }}
                        >
                          <Icon name="box" size={18} />
                          3D
                        </span>
                      ) : (
                        <span className={styles.historyExpiredHint}>Tap to open</span>
                      )}
                    </div>
                  ))}
                <div className={styles.historyMeta}>
                  <div className={styles.historyTop}>
                    <span className={styles.historyTitle}>
                      {model?.name ?? item.input.modelId} ·{' '}
                      {operationLabels[item.input.operation] ?? item.input.operation}
                    </span>
                    <span className={`job-status ${item.status}`}>
                      <span className="status-dot" />
                      {item.status.replaceAll('-', ' ')}
                    </span>
                  </div>
                  {promptText && (
                    <p className={`${styles.historyPrompt} og-private-content ph-no-capture`}>
                      {promptText}
                    </p>
                  )}
                  <div className={styles.historySub}>
                    <span>{new Date(item.createdAt).toLocaleString()}</span>
                    <code>{item.id}</code>
                  </div>
                  <div className={styles.historyActions}>
                    {onOpenJob && (
                      <button
                        type="button"
                        className={styles.actionBtn}
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpenJob(item);
                        }}
                      >
                        Open job
                      </button>
                    )}
                    {onReuseJob && (
                      <button
                        type="button"
                        className={styles.actionBtn}
                        onClick={(event) => {
                          event.stopPropagation();
                          onReuseJob(item);
                        }}
                      >
                        Reuse inputs
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {nextCursor && (
        <div>
          <button
            type="button"
            className={styles.actionBtn}
            disabled={loadingMore}
            onClick={() => void loadPage(nextCursor, true)}
          >
            {loadingMore ? 'Loading more…' : 'Load more'}
          </button>
        </div>
      )}
    </div>
  );
}
