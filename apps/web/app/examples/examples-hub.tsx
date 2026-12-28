'use client';

import { useMemo, useState } from 'react';
import type { Operation } from '@media-router/contracts';
import { ModelIcon } from '../brand-icons';
import type { GalleryExample } from '../example-slug';
import { ExampleThumbnail } from '../gallery-media';
import { Icon } from '../ui';
import styles from './examples.module.css';

export interface CuratedExampleCardItem {
  readonly slug: string;
  readonly id: string;
  readonly title: string;
  readonly kind: GalleryExample['kind'];
  readonly modelId: string;
  readonly modelName: string;
  readonly lifecycleLabel?: string;
  readonly seriesId: string | null;
  readonly seriesName: string | null;
  readonly operation: Operation;
  readonly operationLabel: string;
  readonly settings: string;
  readonly src: string;
  readonly thumbnail?: string;
  readonly preview?: string;
  readonly portrait?: boolean;
  readonly waveform?: string;
  readonly license?: string;
  readonly promptExcerpt: string | null;
  readonly playgroundHref: string;
}

const MODALITY_OPTIONS: readonly { value: 'all' | GalleryExample['kind']; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Video' },
  { value: 'image', label: 'Image' },
  { value: 'audio', label: 'Audio' },
  { value: '3d', label: '3D' },
];

export function ExamplesHub({ items }: { items: readonly CuratedExampleCardItem[] }) {
  const [modality, setModality] = useState<'all' | GalleryExample['kind']>('all');
  const [operation, setOperation] = useState<string>('all');
  const [modelId, setModelId] = useState<string>('all');

  const countsByModality = useMemo(
    () => ({
      all: items.length,
      video: items.filter((item) => item.kind === 'video').length,
      image: items.filter((item) => item.kind === 'image').length,
      audio: items.filter((item) => item.kind === 'audio').length,
      '3d': items.filter((item) => item.kind === '3d').length,
    }),
    [items],
  );

  const operations = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (!map.has(item.operation)) map.set(item.operation, item.operationLabel);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  const models = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (!map.has(item.modelId)) map.set(item.modelId, item.modelName);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  const filtered = useMemo(
    () =>
      items.filter((item) => {
        if (modality !== 'all' && item.kind !== modality) return false;
        if (operation !== 'all' && item.operation !== operation) return false;
        if (modelId !== 'all' && item.modelId !== modelId) return false;
        return true;
      }),
    [items, modality, operation, modelId],
  );

  const hasActiveFilter = modality !== 'all' || operation !== 'all' || modelId !== 'all';

  if (items.length === 0) {
    return (
      <section className={styles.emptyState} aria-label="Curated examples status">
        <h2>No curated showcase examples are active in this installation</h2>
        <p>
          OpenGen keeps user-generated media private to each workspace. Browse the live model
          catalog or launch the Playground to inspect schemas and test prompts directly.
        </p>
        <div className={styles.emptyLinks}>
          <a className="button button-dark button-sm" href="/models">
            Browse models <Icon name="arrow" size={14} />
          </a>
          <a className="button button-outline button-sm" href="/playground" rel="nofollow">
            Open Playground
          </a>
          <a className="button button-outline button-sm" href="/docs">
            Read documentation
          </a>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className={styles.filters} aria-label="Filter curated examples">
        <div className={styles.pills} role="group" aria-label="Filter by modality" data-early-click>
          {MODALITY_OPTIONS.filter(
            (opt) => opt.value === 'all' || countsByModality[opt.value] > 0,
          ).map((opt) => {
            const active = modality === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={active ? `${styles.pill} ${styles.pillActive}` : styles.pill}
                aria-pressed={active}
                onClick={() => setModality(opt.value)}
              >
                <span>{opt.label}</span>
                <span className={styles.pillCount}>{countsByModality[opt.value]}</span>
              </button>
            );
          })}
        </div>
        <div className={styles.selectGroup}>
          <label className={styles.selectLabel}>
            <span>Operation</span>
            <select
              className={styles.select}
              value={operation}
              onChange={(event) => setOperation(event.target.value)}
            >
              <option value="all">All operations</option>
              {operations.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.selectLabel}>
            <span>Model</span>
            <select
              className={styles.select}
              value={modelId}
              onChange={(event) => setModelId(event.target.value)}
            >
              <option value="all">All models</option>
              {models.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {hasActiveFilter && (
            <button
              type="button"
              className={styles.clearBtn}
              onClick={() => {
                setModality('all');
                setOperation('all');
                setModelId('all');
              }}
            >
              Reset filters
            </button>
          )}
        </div>
      </section>

      <div className={styles.resultsBar} aria-live="polite">
        <span>
          Showing <strong>{filtered.length}</strong> of {items.length} curated first-party{' '}
          {items.length === 1 ? 'example' : 'examples'}
        </span>
        <a href="/examples.md">View Markdown index (.md)</a>
      </div>

      {filtered.length === 0 ? (
        <section className={styles.emptyState}>
          <h2>No curated examples match those filters</h2>
          <p>Reset your modality, operation, or model filters to view all curated examples.</p>
          <button
            type="button"
            className={styles.clearBtn}
            onClick={() => {
              setModality('all');
              setOperation('all');
              setModelId('all');
            }}
          >
            Show all {items.length} examples
          </button>
        </section>
      ) : (
        <div className={styles.grid} data-testid="examples-hub-grid">
          {filtered.map((item) => {
            const detailHref = `/examples/${item.slug}`;
            const previewExample: GalleryExample = {
              id: item.id,
              modelId: item.modelId,
              operation: item.operation,
              title: item.title,
              kind: item.kind,
              src: item.src,
              thumbnail: item.thumbnail,
              preview: item.preview,
              portrait: item.portrait,
              waveform: item.waveform,
              license: item.license,
              settings: item.settings,
            };
            return (
              <article key={item.id} className={styles.card} data-kind={item.kind}>
                <a
                  href={detailHref}
                  className={styles.cardMedia}
                  aria-label={`View example · ${item.title}`}
                >
                  <span className={styles.cardMediaBadge}>{item.operationLabel}</span>
                  <ExampleThumbnail example={previewExample} />
                  {(item.kind === 'video' || item.kind === 'audio') && (
                    <span className={styles.cardPlayMark} aria-hidden="true">
                      <Icon name="play" size={16} />
                    </span>
                  )}
                  {item.kind === '3d' && (
                    <span className={styles.cardPlayMark} aria-hidden="true">
                      <Icon name="box" size={16} />
                    </span>
                  )}
                </a>
                <div className={styles.cardBody}>
                  <div className={styles.cardModelRow}>
                    {item.seriesId ? (
                      <a href={`/${item.seriesId}`} className={styles.cardModelIdentity}>
                        <ModelIcon modelId={item.modelId} size={15} />
                        <span>{item.modelName}</span>
                      </a>
                    ) : (
                      <span className={styles.cardModelIdentity}>
                        <ModelIcon modelId={item.modelId} size={15} />
                        <span>{item.modelName}</span>
                      </span>
                    )}
                    {item.lifecycleLabel && <span>{item.lifecycleLabel}</span>}
                    <span className={styles.cardSettings}>{item.settings}</span>
                  </div>
                  <h2 className={styles.cardTitle}>
                    <a href={detailHref}>{item.title}</a>
                  </h2>
                  {item.promptExcerpt && <p className={styles.cardExcerpt}>{item.promptExcerpt}</p>}
                  <div className={styles.cardActions}>
                    <a href={detailHref} className={styles.cardPrimaryLink}>
                      View prompt &amp; settings <Icon name="arrow" size={14} />
                    </a>
                    <a
                      href={item.playgroundHref}
                      className={styles.cardPlaygroundLink}
                      rel="nofollow"
                    >
                      Try in Playground <Icon name="arrow" size={13} />
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
