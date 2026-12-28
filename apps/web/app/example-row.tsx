'use client';

import type { Model } from '@media-router/contracts';
import { ModelIcon } from './brand-icons';
import type { promptIdeas } from './example-library-core';
import { parseExampleSettings, type GalleryExample } from './example-slug';
import { ExampleThumbnail } from './example-thumbnail';
import styles from './example-row.module.css';

const maxIdeas = 6;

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
}: {
  example: GalleryExample;
  /** The model that made it, when it is not the selected one. */
  source?: Model;
  preview: (example: GalleryExample) => void;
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
          <ExampleThumbnail example={example} />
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
export function ExampleRow({
  model,
  examples,
  ideas,
  preview,
  seeAll,
}: {
  model: Model;
  examples: readonly GalleryExample[];
  ideas: ReturnType<typeof promptIdeas>;
  preview: (example: GalleryExample) => void;
  seeAll: () => void;
}) {
  if (!examples.length && !ideas.length) return null;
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
            {examples.map((example) => (
              <ExampleCard key={example.id} example={example} preview={preview} />
            ))}
          </ul>
        </div>
      )}
      {ideas.length > 0 && (
        <div className={styles.group}>
          <h3>Ideas from other models</h3>
          <ul>
            {ideas.slice(0, maxIdeas).map(({ model: source, example }) => (
              <ExampleCard key={example.id} example={example} source={source} preview={preview} />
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
}
