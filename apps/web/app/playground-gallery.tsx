'use client';

import { useEffect, useRef, useState } from 'react';
import type { Model, Operation } from '@media-router/contracts';
import { ModelIcon } from './brand-icons';
import type { GalleryExample, promptIdeas } from './example-library';
import { ExampleMedia, ExampleThumbnail, ExampleDialog } from './gallery-media';
import { Icon } from './ui';
import styles from './playground-studio.module.css';

// The first response carries only the current operation. Keep later selections
// independent so a slow response cannot replace examples for the active task.
export function useOperationExamples(
  initial: readonly GalleryExample[] | undefined,
  operation: Operation,
) {
  const [loaded, setLoaded] = useState<Partial<Record<Operation, GalleryExample[]>>>({});
  const current = loaded[operation];
  const included = initial?.some((example) => example.operation === operation);
  useEffect(() => {
    if (!initial || included || current) return;
    const controller = new AbortController();
    void fetch('/playground/gallery/' + operation, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const entries: GalleryExample[] = await response.json();
        if (
          !controller.signal.aborted &&
          Array.isArray(entries) &&
          entries.every((entry) => entry.operation === operation)
        )
          setLoaded((prev) => ({ ...prev, [operation]: entries }));
      })
      .catch(() => {
        /* A missing public preview must not block the editor. */
      });
    return () => controller.abort();
  }, [initial, operation, included, current]);
  return included ? initial : current;
}

export function PromptIdeas({
  items,
  apply,
  disable,
}: {
  items: ReturnType<typeof promptIdeas>;
  apply: (text: string) => void;
  disable: boolean;
}) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <div className={styles.ideas}>
      <div>
        <strong>{items[0]?.example.kind === 'audio' ? 'More scripts' : 'More prompts'}</strong>
        <small>Other models</small>
        {items.length > 4 && (
          <button type="button" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? 'Show fewer' : 'See all ' + items.length}
          </button>
        )}
      </div>
      <div className={styles.thumbs}>
        {items.slice(0, all ? undefined : 4).map(({ model, text, example }, index) => (
          <button
            type="button"
            key={example.id}
            aria-label={
              'Use prompt from ' +
              model.name +
              (items.findIndex((row) => row.model.id === model.id) === index
                ? ''
                : ' · ' + example.title)
            }
            title={example.title}
            disabled={disable}
            onClick={() => apply(text)}
          >
            <ExampleThumbnail example={example} />
            <span>
              <ModelIcon modelId={model.id} size={15} />
              <span>{model.name}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ExampleGallery({
  example,
  examples,
  onSelect,
  expanded,
  setExpanded,
  model,
  items,
  apply,
  disabled,
}: {
  example: GalleryExample;
  examples: GalleryExample[];
  onSelect: (example: GalleryExample) => void;
  expanded: boolean;
  setExpanded: (open: boolean) => void;
  model: Model;
  items: ReturnType<typeof promptIdeas>;
  apply: (text: string) => void;
  disabled: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (expanded) stage.current?.querySelector<HTMLMediaElement>('video, audio')?.pause();
  }, [expanded]);
  const picker = examples.length > 1 && (
    <div className={styles.picker} role="group" aria-label={'Examples for ' + model.name}>
      {examples.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-pressed={example.id === item.id}
          aria-label={item.title}
          title={item.title}
          onClick={() => onSelect(item)}
        >
          <ExampleThumbnail example={item} />
        </button>
      ))}
    </div>
  );
  const prompt = example.prompt;
  const usePrompt = prompt && (
    <button
      type="button"
      className={styles.apply}
      disabled={disabled}
      onClick={() => {
        setExpanded(false);
        apply(prompt);
      }}
    >
      {example.kind === 'audio' ? 'Use script' : 'Use prompt'} <Icon name="arrow" size={15} />
    </button>
  );
  return (
    <div className={styles.gallery} data-testid="playground-gallery">
      <div className={styles.stage} ref={stage}>
        <ExampleMedia example={example} />
        <span className={styles.exampleLabel}>
          <ModelIcon modelId={model.id} size={16} />
          Example · {model.name}
        </span>
        <button
          className={styles.expand}
          aria-label="Expand example"
          type="button"
          onClick={() => setExpanded(true)}
        >
          <Icon name="external" />
        </button>
      </div>
      <div className={styles.caption}>
        <div>
          <strong>{example.title}</strong>
          <small>{example.settings}</small>
        </div>
        {usePrompt}
      </div>
      {picker}
      <PromptIdeas items={items} apply={apply} disable={disabled} />
      {expanded && (
        <ExampleDialog
          example={example}
          modelName={model.name}
          close={() => setExpanded(false)}
          picker={picker}
        >
          {usePrompt}
        </ExampleDialog>
      )}
    </div>
  );
}

export function PromptDialog({
  items,
  apply,
  close,
}: {
  items: ReturnType<typeof promptIdeas>;
  apply: (text: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.modal}
      aria-label="Prompt ideas"
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <h2>Prompt ideas</h2>
        <button type="button" aria-label="Close prompts" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <div className={styles.body}>
        <p>Choose a prompt. Your current model, settings and files stay in place.</p>
        <PromptIdeas
          items={items}
          apply={(text) => {
            dialog.current?.close();
            close();
            apply(text);
          }}
          disable={false}
        />
      </div>
    </dialog>
  );
}
