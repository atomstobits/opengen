'use client';

import { useState } from 'react';
import type { GenerateInput } from '@media-router/contracts';
import type { PlaygroundExampleMediaKind, PlaygroundExampleEntry } from './playground-example-data';
import styles from './playground-example.module.css';

function ExampleMediaFigure({
  src,
  poster,
  caption,
  alt,
  kind = 'image',
  crossOriginExternal = false,
}: {
  src: string;
  poster?: string;
  caption: string;
  alt: string;
  kind?: PlaygroundExampleMediaKind;
  crossOriginExternal?: boolean;
}) {
  return (
    <figure>
      <figcaption>{caption}</figcaption>
      {kind === 'video' ? (
        <video
          src={src}
          poster={poster}
          controls
          muted
          playsInline
          preload={poster ? 'none' : 'metadata'}
          aria-label={alt}
        />
      ) : kind === 'audio' ? (
        <audio src={src} controls preload="metadata" aria-label={alt} />
      ) : kind === '3d' ? (
        <div className={styles.meshPreview}>
          {poster && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={poster}
              alt={alt}
              width="800"
              height="600"
              loading="lazy"
              className={styles.meshPoster}
            />
          )}
          <a href={src} download className={styles.meshLink}>
            Download verified 3D mesh (.glb)
          </a>
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          width="600"
          height="900"
          loading="lazy"
          referrerPolicy={crossOriginExternal ? 'no-referrer' : undefined}
        />
      )}
    </figure>
  );
}

export function resolvePromptlessExampleFallback(example: PlaygroundExampleEntry): string {
  const isGlbExample =
    example.input.outputFormat === 'glb' || /\bGLB\b|\.glb\b|\b3D\b/i.test(example.settings);
  if (isGlbExample) {
    return example.notes || 'Attach the required reference image or .glb mesh before generating.';
  }
  if (
    /\bbackground|alpha|cutout|transparent\b/i.test(
      `${example.title} ${example.settings} ${example.notes}`,
    )
  ) {
    return 'Visual subject isolation preset — attach an image reference to extract a clean alpha cutout.';
  }
  return example.notes || 'Attach the required input media before generating.';
}

export function ExampleDisclosure({
  example,
  onLoad,
  onTryStarterPrompt,
  disabled,
}: {
  example: PlaygroundExampleEntry;
  onLoad: (input: GenerateInput['input']) => void;
  onTryStarterPrompt?: (prompt: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const badge =
    example.badgeLabel ??
    (example.result ? 'Public example' : example.reference ? 'Input example' : 'Starter example');

  const promptText = typeof example.input.prompt === 'string' ? example.input.prompt : '';
  const promptlessFallback = resolvePromptlessExampleFallback(example);

  return (
    <details className={styles.example} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span>{badge}</span> {example.title}
      </summary>
      {open && (
        <div className={styles.body}>
          {(example.reference || example.result) && (
            <div className={styles.media}>
              {example.reference && (
                <ExampleMediaFigure
                  src={example.reference.src}
                  caption={example.reference.role}
                  alt={example.reference.alt}
                  kind={example.reference.kind}
                  crossOriginExternal
                />
              )}
              {example.result && (
                <ExampleMediaFigure
                  src={example.result.src}
                  poster={example.result.thumbnail}
                  caption={
                    example.badgeLabel === 'Verified preview'
                      ? 'Verified output'
                      : 'Published result'
                  }
                  alt={example.result.description}
                  kind={example.result.kind}
                />
              )}
            </div>
          )}
          <div className={styles.starterCard}>
            <p className={styles.settings}>{example.settings}</p>
            {promptText ? (
              <p className={styles.prompt}>{promptText}</p>
            ) : (
              <p className={styles.prompt}>{promptlessFallback}</p>
            )}
          </div>
          <p className={styles.source}>
            {example.notes}
            {example.license && (
              <>
                {' '}
                <strong data-testid="example-disclosure-license">
                  License: {example.license}.
                </strong>
              </>
            )}
            {example.source && (
              <>
                {' '}
                <a href={example.source.url}>{example.source.label}</a>
              </>
            )}
          </p>
          <div className={styles.action}>
            {promptText && onTryStarterPrompt && (
              <button
                type="button"
                className="button button-outline"
                disabled={disabled}
                onClick={() => onTryStarterPrompt(promptText)}
              >
                Use this prompt
              </button>
            )}
            <button
              type="button"
              className="button button-outline"
              disabled={disabled}
              onClick={() => onLoad(structuredClone(example.input))}
            >
              Load all example inputs
            </button>
            <p>
              Loading all inputs replaces your settings and references. You can undo this before
              editing.
            </p>
          </div>
        </div>
      )}
    </details>
  );
}
