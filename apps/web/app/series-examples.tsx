'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import { ModelIcon } from './brand-icons';
import { exampleSlug, type GalleryExample } from './example-slug';
import { ExampleThumbnail } from './example-thumbnail';
import { playgroundHref } from './links';
import type { SeriesExampleDialogProps } from './series-example-dialog';
import { Icon } from './ui';
import styles from './gallery-media.module.css';

const LazySeriesExampleDialog = dynamic<SeriesExampleDialogProps>(
  () => import('./series-example-dialog').then((mod) => mod.SeriesExampleDialog),
  { ssr: false },
);

function TryExample({ example }: { example: GalleryExample }) {
  return (
    <a
      className={styles.try}
      aria-label={'Try in Playground · ' + example.title}
      href={
        playgroundHref(example.modelId, undefined, example.operation) +
        '&example=' +
        encodeURIComponent(example.id)
      }
      rel="nofollow"
    >
      Playground <Icon name="arrow" size={15} />
    </a>
  );
}

function useVisiblePreviews(suspended: boolean, examples: readonly GalleryExample[]) {
  const grid = useRef<HTMLDivElement>(null);
  const [autoplay, setAutoplay] = useState(false);
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    const sync = () => setAutoplay(!motion.matches && !connection?.saveData);
    sync();
    motion.addEventListener('change', sync);
    return () => motion.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    const videos = grid.current!.querySelectorAll('video');
    if (!videos.length || suspended || !('IntersectionObserver' in window)) return;
    const visible = new Set<HTMLVideoElement>();
    let disposed = false;
    function sync(video: HTMLVideoElement) {
      if (!visible.has(video) || document.hidden) {
        video.pause();
        return;
      }
      if (autoplay) {
        video.muted = true;
        void video.play().catch(() => {
          /* The poster remains available if playback is blocked. */
        });
      } else if (!video.previousElementSibling && video.readyState === 0) {
        // Core videos without a separate poster still need a first frame.
        video.preload = 'metadata';
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (disposed) return;
        for (const entry of entries) {
          const video = entry.target as HTMLVideoElement;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.1) visible.add(video);
          else visible.delete(video);
          sync(video);
        }
      },
      { threshold: 0.1 },
    );
    videos.forEach((v) => observer.observe(v));
    const visibility = () => visible.forEach(sync);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      videos.forEach((video) => video.pause());
    };
  }, [autoplay, suspended, examples]);
  return { grid, autoplay, toggle: () => setAutoplay(!autoplay) };
}

function ExampleCard({
  example,
  modelName,
  closed,
  open,
}: {
  example: GalleryExample;
  modelName: string;
  closed: boolean;
  open: () => void;
}) {
  const prompt = example.prompt?.trim();
  const excerpt = prompt?.match(/^.{0,190}/su)?.[0].trimEnd();
  const action =
    example.kind === 'audio'
      ? 'Listen'
      : example.kind === '3d'
        ? 'Inspect 3D'
        : prompt
          ? 'View prompt'
          : 'Preview';
  return (
    <article className={styles.card} data-kind={example.kind} data-portrait={example.portrait}>
      <div className={styles.tile}>
        <button
          type="button"
          className={styles.cover}
          data-early-click="open"
          aria-haspopup="dialog"
          aria-label={action + ' · ' + example.title}
          onClick={open}
        >
          {example.kind === 'video' ? (
            <>
              {example.thumbnail && <ExampleThumbnail example={example} />}
              <video
                src={example.preview ?? example.src}
                muted
                playsInline
                loop
                preload="none"
                aria-hidden="true"
                onPlaying={(e) => {
                  e.currentTarget.dataset.playing = 'true';
                }}
              />
            </>
          ) : (
            <ExampleThumbnail example={example} />
          )}
          {example.kind === 'audio' && (
            <span className={styles.play}>
              <Icon name="play" size={20} />
            </span>
          )}
          {example.kind === '3d' && (
            <span className={styles.play} aria-hidden="true">
              <Icon name="box" size={18} />
            </span>
          )}
          <svg
            className={styles.expand}
            width="18"
            height="18"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5" />
          </svg>
        </button>
        <div className={styles.caption}>
          <div className={styles.identity}>
            <ModelIcon modelId={example.modelId} size={16} />
            <span>{modelName}</span>
          </div>
          <span className={styles.operation}>{operationLabel(example.operation)}</span>
          {excerpt && (
            <p>
              {excerpt}
              {excerpt !== prompt && '…'}
            </p>
          )}
        </div>
        {!closed && <TryExample example={example} />}
      </div>
    </article>
  );
}

export function SeriesExamples({
  examples,
  closedIds = [],
  models,
}: {
  examples: readonly GalleryExample[];
  /** Examples that can no longer be run. They keep their page, without a Playground link. */
  closedIds?: readonly string[];
  models: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState<GalleryExample>();
  const { grid, autoplay, toggle } = useVisiblePreviews(!!open, examples);
  const names = new Map(models.map((m) => [m.id, m.name]));
  return (
    <section id="examples" className={styles.section} aria-labelledby="examples-heading">
      <div className="series-section-heading">
        <h2 id="examples-heading">
          Examples <span>{examples.length}</span>
        </h2>
        <div className={styles.headingTools}>
          <a href="/examples" className={styles.hubLink}>
            All examples <Icon name="arrow" size={14} />
          </a>
          {examples.some((item) => item.kind === 'video') && (
            <button
              type="button"
              role="switch"
              aria-checked={autoplay}
              className={styles.motion}
              data-early-click
              onClick={toggle}
            >
              Autoplay <span aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className={styles.grid} data-count={Math.min(3, examples.length)} ref={grid}>
        {examples.map((example) => (
          <ExampleCard
            key={example.id}
            example={example}
            modelName={names.get(example.modelId) ?? example.modelId}
            closed={closedIds.includes(example.id)}
            open={() => setOpen(example)}
          />
        ))}
      </div>
      <div className={styles.promptList} data-testid="series-example-prompts">
        {examples.map((example) => {
          const prompt = example.prompt?.trim();
          const excerpt = prompt?.match(/^.{0,190}/su)?.[0].trimEnd();
          const modelName = names.get(example.modelId) ?? example.modelId;
          const slug = exampleSlug(example);
          const detailHref = `/examples/${slug}`;
          return (
            <div key={example.id} className={styles.promptRow}>
              <div className={styles.promptRowHead}>
                <a href={detailHref} className={styles.promptTitleLink}>
                  {example.title}
                </a>
                <span className={styles.promptMeta}>
                  {modelName} · {operationLabel(example.operation)} · {example.settings}
                </span>
              </div>
              {excerpt && (
                <p className={styles.promptExcerpt}>
                  {excerpt}
                  {excerpt !== prompt && '…'}
                </p>
              )}
              <details className={styles.promptDetails}>
                <summary>Prompt &amp; settings</summary>
                <div className={styles.promptDetailsBody}>
                  <p className={styles.promptDetailsMeta}>
                    {modelName} · {operationLabel(example.operation)} · {example.settings}
                    {example.license ? ` · License: ${example.license}` : ''}
                  </p>
                  {prompt && <p className={styles.promptFull}>{prompt}</p>}
                  <div className={styles.promptDetailsLinks}>
                    <a href={detailHref}>Open example page</a>
                    {example.source && (
                      <a href={example.source.url} target="_blank" rel="noreferrer">
                        Source · {example.source.label}
                      </a>
                    )}
                  </div>
                </div>
              </details>
            </div>
          );
        })}
      </div>
      {open && (
        <LazySeriesExampleDialog
          example={open}
          step={
            examples.length > 1
              ? (d) => {
                  const index = examples.findIndex((item) => item.id === open.id);
                  setOpen(examples[(index + d + examples.length) % examples.length]);
                }
              : undefined
          }
          modelName={names.get(open.modelId) ?? open.modelId}
          close={() => setOpen(undefined)}
          tryAction={closedIds.includes(open.id) ? undefined : <TryExample example={open} />}
        />
      )}
    </section>
  );
}
