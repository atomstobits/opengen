'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { CopyButton, Icon } from './ui';
import s from './example-viewer.module.css';

export function ExampleText({
  text,
  kind,
  heading = false,
  code = false,
}: {
  text: string;
  kind: 'prompt' | 'script' | 'brief';
  heading?: boolean;
  /** A script that a program runs, not one that a voice reads. */
  code?: boolean;
}) {
  const Label = heading ? 'h2' : 'strong';
  return (
    <div className={code ? s.text + ' ' + s.code : s.text}>
      <div className={s.line}>
        <Label>
          {kind === 'brief' ? 'Creative direction' : kind === 'script' ? 'Script' : 'Prompt'}
        </Label>
        <CopyButton
          key={text}
          text={text}
          label={'Copy ' + kind}
          manualCopyLabel={'Select ' + kind}
        />
      </div>
      <p data-testid={kind === 'brief' ? undefined : 'example-full-prompt'} tabIndex={0}>
        {text}
      </p>
    </div>
  );
}

export function ExampleViewer({
  title,
  identity,
  close,
  step,
  children,
  actions,
  wide = false,
}: {
  title: string;
  identity: ReactNode;
  close: () => void;
  step?: (direction: -1 | 1) => void;
  children: ReactNode;
  actions: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const outside = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [title]);
  return (
    <dialog
      ref={ref}
      className={s.viewer}
      aria-label={title}
      data-wide={wide}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        outside.current = e.target === ref.current;
      }}
      onClick={(e) => {
        if (outside.current && e.target === ref.current) close();
        outside.current = false;
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
        if (
          !step ||
          !(e.target instanceof HTMLElement) ||
          e.target.closest('input,select,textarea,video,audio,[role="slider"]')
        )
          return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          step(e.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      <div className={s.shell}>
        <header>
          <div className={s.head}>
            <div className={s.identity}>{identity}</div>
            <h2>{title}</h2>
          </div>
          <div className={s.tools}>
            {step && (
              <>
                <button type="button" aria-label="Previous example" onClick={() => step(-1)}>
                  <Icon name="arrow" size={16} />
                </button>
                <button type="button" aria-label="Next example" onClick={() => step(1)}>
                  <Icon name="arrow" size={16} />
                </button>
              </>
            )}
            <button type="button" aria-label="Close example" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        <div className={s.scroll} ref={body}>
          {children}
        </div>
        <div className={s.actions}>{actions}</div>
      </div>
    </dialog>
  );
}
