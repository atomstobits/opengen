'use client';

import { memo } from 'react';
import { preload } from 'react-dom';
import type { Model } from '@media-router/contracts';
import { ModelIcon } from './brand-icons';
import type { promptIdeas } from './example-library-core';
import { parseExampleSettings, type GalleryExample } from './example-slug';
import { ExampleThumbnail } from './example-thumbnail';
import styles from './example-row.module.css';

const maxIdeas = 6;
const narrowScreen = '(max-width: 960px)';
const wideScreen = '(min-width: 961px)';

export function exampleBadge(example: GalleryExample): string | null {
  if (example.kind === '3d') return '3D';
  if (example.kind === 'image') return null;
  const seconds = parseExampleSettings(example.settings).duration?.match(/^\d+(?:\.\d+)?/)?.[0];
  return seconds ? `${seconds}s` : null;
}

function ExampleCard({
  example,
  source,
  preview,
  priority = false,
}: {
  example: GalleryExample;
  /** The model that made it, when it is not the selected one. */
  source?: Model;
  preview: (example: GalleryExample) => void;
  priority?: boolean;
}) {
  const badge = exampleBadge(example);
  const name = source
    ? `Preview example from ${source.name} · ${example.title}`
    : `Preview example: ${example.title}`;
  return (
    <li>
      <button
        type="button"
        className={styles.card}
        aria-haspopup="dialog"
        aria-label={badge ? `${name}, ${badge}` : name}
        onClick={() => preview(example)}
      >
        <span className={styles.picture}>
          <ExampleThumbnail example={example} priority={priority} hideOnMedia={wideScreen} />
          {badge && <span className={styles.badge}>{badge}</span>}
        </span>
        <span className={styles.name}>
          {source && <ModelIcon modelId={source.id} size={14} />}
          <span>{source ? source.name : example.title}</span>
        </span>
      </button>
    </li>
  );
}

/** Whole examples in one side-scrolling row. Wide screens use the gallery beside the form. */
export const ExampleRow = memo(function ExampleRow({
  model,
  examples,
  ideas,
  pending = false,
  preview,
  seeAll,
}: {
  model: Model;
  examples: readonly GalleryExample[];
  ideas: ReturnType<typeof promptIdeas>;
  pending?: boolean;
  preview: (example: GalleryExample) => void;
  seeAll: () => void;
}) {
  if (!examples.length && !ideas.length) {
    if (!pending) return null;
    return (
      <section
        className={styles.row}
        aria-label="Loading examples"
        aria-busy="true"
        data-testid="playground-example-row-loading"
      >
        <div className={styles.group}>
          <h3>Examples</h3>
          <ul>
            {[0, 1, 2].map((index) => (
              <li key={index}>
                <div className={styles.skeletonCard} aria-hidden="true">
                  <span className={styles.picture} />
                  <span className={styles.name}>&nbsp;</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }
  const firstVisible = examples[0] ?? ideas[0]?.example;
  const firstPreloadSrc =
    firstVisible && firstVisible.kind !== 'audio'
      ? firstVisible.kind === 'image'
        ? (firstVisible.thumbnail ?? firstVisible.src)
        : firstVisible.thumbnail
      : undefined;
  if (firstPreloadSrc) {
    preload(firstPreloadSrc, { as: 'image', fetchPriority: 'high', media: narrowScreen });
  }
  return (
    <section
      className={styles.row}
      aria-label="Examples"
      data-testid="playground-example-row"
      data-early-click="open"
    >
      {examples.length > 0 && (
        <div className={styles.group}>
          <h3>Made with {model.name}</h3>
          <ul>
            {examples.map((example, index) => (
              <ExampleCard
                key={example.id}
                example={example}
                preview={preview}
                priority={index === 0}
              />
            ))}
          </ul>
        </div>
      )}
      {ideas.length > 0 && (
        <div className={styles.group}>
          <h3>Ideas from other models</h3>
          <ul>
            {ideas.slice(0, maxIdeas).map(({ model: source, example }, index) => (
              <ExampleCard
                key={example.id}
                example={example}
                source={source}
                preview={preview}
                priority={examples.length === 0 && index === 0}
              />
            ))}
            {ideas.length > maxIdeas && (
              <li>
                <button
                  type="button"
                  className={styles.all}
                  aria-haspopup="dialog"
                  onClick={seeAll}
                >
                  See all {ideas.length}
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </section>
  );
});
