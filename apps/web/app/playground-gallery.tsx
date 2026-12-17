'use client';

import { useEffect, useRef, useState } from 'react';
import type { Catalog, Model, Operation } from '@media-router/contracts';
import { ModelIcon } from './brand-icons';
import { playgroundExamples, type PlaygroundExampleEntry } from './playground-example';
import { Icon } from './ui';
import styles from './playground-studio.module.css';

export function exactMedia(modelId: string, operation: Operation) {
  const item = playgroundExamples[`${modelId}:${operation}`];
  return item?.result ? item : undefined;
}

function Media({ example }: { example: PlaygroundExampleEntry }) {
  const media = example.result!;
  if (media.kind === 'video')
    return (
      <video
        key={media.src}
        aria-label={media.description}
        src={media.src}
        controls
        playsInline
        preload="metadata"
      />
    );
  if (media.kind === 'audio')
    return (
      <audio
        key={media.src}
        aria-label={media.description}
        src={media.src}
        controls
        preload="metadata"
      />
    );
  return <img src={media.src} alt={media.description} />;
}

export function promptIdeas(catalog: Catalog, modelId: string, operation: Operation) {
  return catalog.models.flatMap((model) => {
    if (
      model.id === modelId ||
      !catalog.routes.some(
        (r) => r.modelId === model.id && r.status !== 'retired' && r.operations.includes(operation),
      )
    )
      return [];
    const sample = exactMedia(model.id, operation);
    const text = sample?.input.prompt;
    return text && sample?.result ? [{ model, text, item: sample.result }] : [];
  });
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
        <strong>Use a prompt</strong>
        <small>Other models</small>
        {items.length > 4 && (
          <button type="button" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? 'Show fewer' : 'See all ' + items.length}
          </button>
        )}
      </div>
      <div className={styles.thumbs}>
        {items.slice(0, all ? undefined : 4).map(({ model, text, item }) => (
          <button
            type="button"
            key={model.id}
            aria-label={'Use prompt from ' + model.name}
            title={text}
            disabled={disable}
            onClick={() => apply(text)}
          >
            {item.kind === 'video' ? (
              <video src={item.src} preload="metadata" muted playsInline aria-hidden="true" />
            ) : (
              <img src={item.src} loading="lazy" alt="" />
            )}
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
  model,
  items,
  apply,
  disabled,
}: {
  example: PlaygroundExampleEntry;
  model: Model;
  items: ReturnType<typeof promptIdeas>;
  apply: (text: string) => void;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState(false);
  return (
    <div className={styles.gallery} data-testid="playground-gallery">
      <div className={styles.stage} ref={stage}>
        <Media example={example} />
        <span className={styles.exampleLabel}>
          <ModelIcon modelId={model.id} size={16} />
          Example · {model.name}
        </span>
        <button
          className={styles.expand}
          aria-label="Expand example"
          type="button"
          onClick={() => {
            stage.current?.querySelector('video')?.pause();
            expand(true);
            dialog.current?.showModal();
          }}
        >
          <Icon name="external" />
        </button>
      </div>
      <PromptIdeas items={items} apply={apply} disable={disabled} />
      <dialog
        ref={dialog}
        className={styles.modal}
        aria-label={example.title}
        onClose={() => expand(false)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <header>
          <h2>{example.title}</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close example">
            <Icon name="close" />
          </button>
        </header>
        {expanded && (
          <div className={styles.body}>
            <Media example={example} />
            <p>{example.input.prompt}</p>
            <p>{example.settings}</p>
            <small>{example.notes}</small>
            {example.source && (
              <p>
                <a href={example.source.url} target="_blank" rel="noreferrer">
                  {example.source.label} ↗
                </a>
              </p>
            )}
            {example.input.prompt && (
              <button
                type="button"
                className="button button-outline"
                disabled={disabled}
                onClick={() => {
                  dialog.current?.close();
                  apply(example.input.prompt!);
                }}
              >
                Use this prompt
              </button>
            )}
          </div>
        )}
      </dialog>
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
