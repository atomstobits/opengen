'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ComparisonPreview, PreviewMotionButton, usePreviewMotion } from './comparison-preview';
import { Icon } from '../ui';
import type { SkillShowcaseExample as Example } from '../edition-contract';
import {
  watchPath,
  composerPath,
  sourceMetric,
  lengthLabel,
  platform,
  modeLabel,
  exampleModelName,
} from './example-paths';
import g from './skill-rail.module.css';

const Pair = lazy(() =>
  import('./comparison-dialog').then((m) => ({ default: m.ComparisonDetailDialog })),
);

export function SkillGallery({ examples }: { examples: readonly Example[] }) {
  const { ready: loaded, autoplay, toggleMotion } = usePreviewMotion();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [active, setActive] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const needle = query.trim().toLowerCase();
  const shown = examples.filter(
    (e) =>
      (filter === 'all' || e.mode === filter) &&
      [
        e.title,
        e.summary,
        e.source.authorHandle,
        platform(e),
        ...e.workflow.models,
        ...e.workflow.models.map(exampleModelName),
      ]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  );
  const index = shown.findIndex((e) => e.id === active);
  const selected = shown[index];
  const count = shown.length;
  function close() {
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <section className={g.gallery} id="examples" aria-label="Reverse Video examples">
      <div className={g.search}>
        <label>
          <Icon name="search" size={17} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, creators or models"
            aria-label="Search examples"
          />
        </label>
        <div className={g.controls}>
          <div className={g.filter} role="group" aria-label="Example type">
            {(
              [
                ['all', 'All'],
                ['remix', 'Remixes'],
                ['replicate', 'Replicas'],
              ] as const
            ).map(([v, t]) => (
              <button key={v} aria-pressed={filter === v} onClick={() => setFilter(v)}>
                {t}
              </button>
            ))}
          </div>
          <PreviewMotionButton autoplay={autoplay} onToggle={toggleMotion} />
        </div>
      </div>
      <div className={g.grid}>
        {shown.map((ex, i) => {
          const metric = sourceMetric(ex);
          return (
            <article key={ex.id} id={'example-' + ex.id} className={g.card}>
              <button
                type="button"
                disabled={!ready}
                className={g.preview}
                data-aspect={ex.source.aspectRatio}
                aria-label={'Play original and ' + ex.title}
                aria-haspopup="dialog"
                onClick={(e) => {
                  trigger.current = e.currentTarget;
                  setActive(ex.id);
                }}
              >
                <span>
                  <img
                    src={ex.media.originalPosterUrl}
                    alt={'Original by ' + ex.source.authorHandle}
                    width={310}
                    height={340}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    fetchPriority={i === 0 ? 'high' : 'low'}
                    decoding="async"
                  />
                  <b>Original · {platform(ex)}</b>
                </span>
                <span>
                  <img
                    src={ex.media.replicaPosterUrl}
                    alt={ex.title}
                    width={310}
                    height={340}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    fetchPriority={i === 0 ? 'high' : 'low'}
                    decoding="async"
                  />
                  <b>OpenGen {modeLabel(ex).toLowerCase()}</b>
                </span>
                {loaded && autoplay && !active && <ComparisonPreview example={ex} />}
                <i>
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path
                      d="M4 2.5Q4 1.5 5 2L14 7.2Q15 8 14 8.8L5 14Q4 14.5 4 13.5Z"
                      fill="currentColor"
                    />
                  </svg>
                </i>
              </button>
              <div className={g.info}>
                <h3>
                  <a href={watchPath(ex.id)}>
                    {ex.title}
                    <Icon name="external" size={14} />
                  </a>
                </h3>
                <div className={g.bottom}>
                  <span>
                    {lengthLabel(ex)} · {ex.workflow.shotCount} shots{' '}
                  </span>
                  <a href={composerPath(ex.id)} className={g.use}>
                    Use example <Icon name="arrow" size={13} />
                  </a>
                </div>
              </div>
              <p className={g.credit}>
                Source ·{' '}
                <a href={ex.source.postUrl} target="_blank" rel="noreferrer">
                  {ex.source.authorHandle} ↗
                </a>
                {metric && <strong title={metric.description}> · {metric.short}</strong>}
              </p>
            </article>
          );
        })}
      </div>
      {!count && (
        <p className={g.empty}>
          No examples matched.{' '}
          <button
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
          >
            Clear filters
          </button>
        </p>
      )}
      {selected && (
        <Suspense fallback={<span role="status">Opening comparison…</span>}>
          <Pair
            example={selected}
            examplesCount={count}
            onStep={(d) => setActive(shown[(index + d + count) % count]!.id)}
            onClose={close}
            onUseBrief={(example) => window.location.assign(composerPath(example.id))}
          />
        </Suspense>
      )}
    </section>
  );
}
