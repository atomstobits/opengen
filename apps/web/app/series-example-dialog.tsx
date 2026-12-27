'use client';

import type { ReactNode } from 'react';
import { exampleSlug, type GalleryExample } from './example-slug';
import { ExampleDialog } from './gallery-media';
import { PlaygroundVideo } from './playground-video';
import { Icon } from './ui';
import styles from './gallery-media.module.css';

export interface SeriesExampleDialogProps {
  example: GalleryExample;
  modelName: string;
  step?: (direction: -1 | 1) => void;
  close: () => void;
  tryAction: ReactNode;
}

export function SeriesExampleDialog({
  example,
  modelName,
  step,
  close,
  tryAction,
}: SeriesExampleDialogProps) {
  return (
    <ExampleDialog
      example={example}
      step={step}
      autoPlay={example.kind === 'audio'}
      media={
        example.kind === 'video' ? (
          <PlaygroundVideo
            key={example.id}
            src={example.src}
            poster={example.thumbnail}
            label={example.title}
          />
        ) : undefined
      }
      modelName={modelName}
      close={close}
    >
      <a href={`/examples/${exampleSlug(example)}`} className={styles.detailLink}>
        Example page <Icon name="arrow" size={14} />
      </a>
      {tryAction}
    </ExampleDialog>
  );
}
