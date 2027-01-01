'use client';

import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { preload } from 'react-dom';
import type { Model, Operation } from '@media-router/contracts';
import { ModelIcon } from './brand-icons';
import type { GalleryExample, promptIdeas } from './example-library-core';
import { ExampleMedia, ExampleThumbnail, ExampleDialog } from './gallery-media';
import { Model3dViewerLoading } from './model-3d-viewer-lazy';
import { PlaygroundVideo } from './playground-video';
import { Icon } from './ui';
import styles from './playground-studio.module.css';

// The first response carries only the current operation. Keep later selections
// independent so a slow response cannot replace examples for the active task.
export function useOperationExamplesState(
  initial: readonly GalleryExample[] | undefined,
  operation: Operation,
): { examples: readonly GalleryExample[] | undefined; pending: boolean } {
  const [loaded, setLoaded] = useState<Partial<Record<Operation, GalleryExample[]>>>({});
  const [failedOperation, setFailedOperation] = useState<Operation | null>(null);
  const current = loaded[operation];
  const included = initial?.some((example) => example.operation === operation);
  const needsFetch = Boolean(
    initial && !included && current === undefined && failedOperation !== operation,
  );
  useEffect(() => {
    if (failedOperation !== null && failedOperation !== operation) {
      setFailedOperation(null);
    }
  }, [failedOperation, operation]);
  useEffect(() => {
    if (!needsFetch) return;
    const controller = new AbortController();
    void fetch('/playground/gallery/' + operation, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          if (!controller.signal.aborted) setFailedOperation(operation);
          return;
        }
        const entries: GalleryExample[] = await response.json();
        if (controller.signal.aborted) return;
        if (Array.isArray(entries) && entries.every((entry) => entry.operation === operation)) {
          setLoaded((prev) => ({ ...prev, [operation]: entries }));
        } else {
          setFailedOperation(operation);
        }
      })
      .catch(() => {
        /* A missing public preview must not block the editor. */
        if (!controller.signal.aborted) setFailedOperation(operation);
      });
    return () => controller.abort();
  }, [needsFetch, operation]);
  return {
    examples: included ? initial : current,
    pending: needsFetch,
  };
}

export function useOperationExamples(
  initial: readonly GalleryExample[] | undefined,
  operation: Operation,
) {
  return useOperationExamplesState(initial, operation).examples;
}

type Ideas = ReturnType<typeof promptIdeas>;
type Preview = (example: GalleryExample) => void;

function PromptIdeas({
  items,
  preview,
  complete = false,
}: {
  items: Ideas;
  preview: Preview;
  /** Always show the whole list. */
  complete?: boolean;
}) {
  const [all, setAll] = useState(complete);
  if (!items.length) return null;
  return (
    <div className={styles.ideas}>
      <div>
        <strong>
          {items[0]?.example.operation === 'text-to-speech' ? 'More scripts' : 'More prompts'}
        </strong>
        <small>Other models</small>
        {!complete && items.length > 4 && (
          <button type="button" onClick={() => setAll(!all)} aria-expanded={all} data-early-click>
            {all ? 'Show fewer' : 'See all ' + items.length}
          </button>
        )}
      </div>
      <div className={styles.thumbs} data-early-click="open">
        {items.slice(0, all ? undefined : 4).map(({ model, example }) => (
          <button
            type="button"
            key={example.id}
            aria-haspopup="dialog"
            aria-label={'Preview example from ' + model.name + ' · ' + example.title}
            title={example.title}
            onClick={() => preview(example)}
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

type GalleryProps = {
  example: GalleryExample;
  examples: GalleryExample[];
  model: Model;
  preview: Preview;
  apply: (text: string, field?: 'prompt' | 'script') => void;
  disabled: boolean;
};

function ExamplePicker({
  example,
  examples,
  preview,
  model,
  inDialog = false,
}: Omit<GalleryProps, 'apply' | 'disabled'> & { inDialog?: boolean }) {
  if (examples.length < 2) return null;
  return (
    <div
      className={styles.picker}
      role="group"
      aria-label={'Examples for ' + model.name}
      data-early-click="open"
    >
      {examples.map((item) => (
        <button
          type="button"
          key={item.id}
          className={inDialog && example.id === item.id ? 'ph-no-deadclick' : undefined}
          aria-pressed={example.id === item.id}
          aria-haspopup={inDialog ? undefined : 'dialog'}
          aria-label={item.title}
          title={item.title}
          onClick={() => preview(item)}
        >
          <ExampleThumbnail example={item} />
        </button>
      ))}
    </div>
  );
}

function UsePrompt({
  example,
  disabled,
  apply,
}: Pick<GalleryProps, 'example' | 'disabled' | 'apply'>) {
  const field = example.prompt ? 'prompt' : 'script';
  const text = example[field];
  if (!text) return null;
  return (
    <button
      type="button"
      className={styles.apply}
      data-early-click="text"
      disabled={disabled}
      onClick={() => apply(text, field)}
    >
      {example.operation === 'text-to-speech' || field === 'script' ? 'Use script' : 'Use prompt'}{' '}
      <Icon name="arrow" size={15} />
    </button>
  );
}

// Narrow screens show the example row instead of this gallery, as in playground-studio.module.css.
const narrowScreen = '(max-width: 960px)';
const wideScreen = '(min-width: 961px)';
const EMPTY_IMAGE_DATA_URI =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function watchWideScreen(changed: () => void) {
  const query = window.matchMedia(wideScreen);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/** Browsers also load hidden media, so nothing large starts until the screen is known to be wide. */
function StageMedia({ example, suspended }: { example: GalleryExample; suspended: boolean }) {
  const wide = useSyncExternalStore(
    watchWideScreen,
    () => window.matchMedia(wideScreen).matches,
    () => false,
  );
  if (example.kind === 'video')
    return (
      <PlaygroundVideo
        key={example.src}
        src={example.src}
        poster={example.thumbnail}
        label={example.title}
        suspended={suspended}
      />
    );
  if (example.kind === '3d' && !wide) return <Model3dViewerLoading />;
  if (example.kind !== 'image') return <ExampleMedia example={example} preload={wide} />;
  preload(example.src, { as: 'image', fetchPriority: 'high', media: wideScreen });
  return (
    <picture>
      <source media={narrowScreen} srcSet={example.thumbnail ?? EMPTY_IMAGE_DATA_URI} />
      <ExampleMedia example={example} />
    </picture>
  );
}

export function ExampleGallerySkeleton({ model }: { model: Model }) {
  return (
    <div
      className={styles.gallery}
      data-testid="playground-gallery-loading"
      role="status"
      aria-live="polite"
    >
      <div
        className={`${styles.stage} ${styles.stagePending}`}
        data-kind={model.modality === '3d' ? '3d' : undefined}
      >
        Loading example for {model.name}…
      </div>
      <div className={`${styles.caption} ${styles.captionPending}`} aria-hidden="true" />
    </div>
  );
}

export const ExampleGallery = memo(function ExampleGallery({
  example,
  examples,
  preview,
  model,
  items,
  apply,
  disabled,
  suspended,
}: GalleryProps & { items: Ideas; suspended: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (suspended) stage.current?.querySelector('audio')?.pause();
  }, [suspended]);

  return (
    <div className={styles.gallery} data-testid="playground-gallery">
      <div className={styles.stage} data-kind={example.kind} ref={stage}>
        <StageMedia example={example} suspended={suspended} />
        <span className={styles.exampleLabel}>
          <ModelIcon modelId={model.id} size={16} />
          Example · {model.name}
        </span>
        <button
          className={styles.expand}
          data-early-click="open"
          aria-label="Expand example"
          aria-haspopup="dialog"
          type="button"
          onClick={() => preview(example)}
        >
          <Icon name="external" />
        </button>
      </div>
      <div className={styles.caption}>
        <div>
          <strong>{example.title}</strong>
          <small>
            {example.settings}
            {example.license ? ` · ${example.license}` : ''}
          </small>
        </div>
        <UsePrompt example={example} disabled={disabled} apply={apply} />
      </div>
      <ExamplePicker example={example} examples={examples} preview={preview} model={model} />
      <PromptIdeas items={items} preview={preview} />
    </div>
  );
});

export function PlaygroundExampleDialog({
  example,
  examples,
  model,
  preview,
  close,
  apply,
  disabled,
}: GalleryProps & { close: () => void }) {
  return (
    <ExampleDialog
      example={example}
      modelName={model.name}
      close={close}
      step={
        examples.length > 1 && examples.some((item) => item.id === example.id)
          ? (d) => {
              const i = examples.findIndex((item) => item.id === example.id);
              preview(examples[(i + d + examples.length) % examples.length]!);
            }
          : undefined
      }
      media={
        example.kind === 'video' ? (
          <PlaygroundVideo
            key={example.src}
            src={example.src}
            poster={example.thumbnail}
            label={example.title}
          />
        ) : example.kind === '3d' ? (
          <ExampleMedia example={example} viewerVariant="expanded" />
        ) : undefined
      }
      picker={
        <ExamplePicker
          example={example}
          examples={examples}
          preview={preview}
          model={model}
          inDialog
        />
      }
    >
      <UsePrompt example={example} disabled={disabled} apply={apply} />
    </ExampleDialog>
  );
}

export function PromptDialog({
  items,
  preview,
  close,
}: {
  items: Ideas;
  preview: Preview;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pointerDownOutside = useRef(false);
  const isOutsideDialog = (clientX: number, clientY: number) => {
    const rect = dialog.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return false;
    return (
      clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom
    );
  };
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
      onPointerDown={(event) => {
        pointerDownOutside.current =
          event.target === dialog.current && isOutsideDialog(event.clientX, event.clientY);
      }}
      onClick={(event) => {
        const startedOutside = pointerDownOutside.current;
        pointerDownOutside.current = false;
        if (
          startedOutside &&
          event.target === dialog.current &&
          isOutsideDialog(event.clientX, event.clientY)
        ) {
          close();
        }
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <h2>Prompt ideas</h2>
        <button type="button" aria-label="Close prompts" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <div className={styles.body}>
        <p>Open an example to preview the result and copy or use its prompt.</p>
        <PromptIdeas items={items} preview={preview} complete />
      </div>
    </dialog>
  );
}
