'use client';

import { useState } from 'react';
import { operationLabel } from '@media-router/contracts/route-helpers';
import { ModelIcon } from './brand-icons';
import type { GalleryExample } from './example-library';
import { ExampleDialog, ExampleThumbnail } from './gallery-media';
import { playgroundHref } from './links';
import { Icon } from './ui';
import styles from './gallery-media.module.css';

function TryExample({ example }: { example: GalleryExample }) {
  return (
    <a
      className={styles.try}
      href={
        playgroundHref(example.modelId, undefined, example.operation) +
        '&example=' +
        encodeURIComponent(example.id)
      }
      rel="nofollow"
    >
      Try in Playground <Icon name="arrow" size={15} />
    </a>
  );
}

export function SeriesExamples({
  examples,
  models,
}: {
  examples: readonly GalleryExample[];
  models: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState<GalleryExample>();
  const [play, setPlay] = useState(false);
  const names = new Map(models.map((m) => [m.id, m.name]));
  return (
    <section id="examples" className={styles.section} aria-labelledby="examples-heading">
      <div className="series-section-heading">
        <h2 id="examples-heading">
          Examples <span>{examples.length}</span>
        </h2>
      </div>
      <div className={styles.grid} data-single={examples.length === 1}>
        {examples.map((example) => (
          <article key={example.id} className={styles.card}>
            <button
              type="button"
              className={styles.cover}
              aria-label={(example.kind === 'image' ? 'View ' : 'Play ') + example.title}
              onClick={() => {
                setPlay(true);
                setOpen(example);
              }}
            >
              <ExampleThumbnail example={example} />
              {example.kind !== 'image' && (
                <span className={styles.play}>
                  <Icon name="play" size={22} />
                </span>
              )}
              <span className={styles.operation}>{operationLabel(example.operation)}</span>
            </button>
            <div className={styles.info}>
              <div className={styles.identity}>
                <ModelIcon modelId={example.modelId} size={17} />
                {names.get(example.modelId)}
              </div>
              <h3>{example.title}</h3>
              {examples.length === 1 && example.prompt && <p>{example.prompt}</p>}
              <div className={styles.links}>
                <button
                  type="button"
                  onClick={() => {
                    setPlay(example.kind === 'audio');
                    setOpen(example);
                  }}
                >
                  {example.kind === 'audio' ? 'Listen' : example.prompt ? 'View prompt' : 'Preview'}
                </button>
                <TryExample example={example} />
              </div>
            </div>
          </article>
        ))}
      </div>
      {open && (
        <ExampleDialog
          example={open}
          autoPlay={play}
          modelName={names.get(open.modelId)!}
          close={() => setOpen(undefined)}
        >
          <TryExample example={open} />
        </ExampleDialog>
      )}
    </section>
  );
}
