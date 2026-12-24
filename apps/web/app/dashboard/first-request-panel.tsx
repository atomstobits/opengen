'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { OutputAsset } from '@media-router/contracts';
import { webEditionClient } from '@opengen/web-edition/client';
import { formatUsdPrice } from '../format-usd';
import { notifyHeaderBalanceChanged } from '../header-session';
import { usePublicOrigin } from '../public-origin';
import { AppLink, CopyButton } from '../ui';
import type { PrivateWorkspaceAuthority } from './activity-view';
import {
  findFirstRequest,
  FirstImageError,
  firstRequestCurl,
  makeFirstImage,
  type FirstRequest,
  type KeyProfile,
} from './first-request';
import styles from './settings-console.module.css';

export type FirstRequestState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; first: FirstRequest | null };

type Picture =
  | { status: 'idle' }
  | { status: 'making' }
  | { status: 'ready'; image: OutputAsset }
  | { status: 'failed'; message: string; ended: boolean };

export interface FirstRequestAnswer {
  state: FirstRequestState;
  /** The same answer for code that cannot wait for a render. Null when the check failed. */
  latest: () => Promise<FirstRequest | null>;
  retry: () => void;
}

/**
 * Asks the live estimate what a key could run, once `wanted`. It keeps the answer when `wanted`
 * ends, because the keys page asks before the first key and shows the answer beside it.
 */
export function useFirstRequest(
  wanted: boolean,
  { workspaceId, recoveryScope }: PrivateWorkspaceAuthority,
  profile?: KeyProfile,
): FirstRequestAnswer {
  const hosted = webEditionClient.features.billing;
  const [asked, setAsked] = useState(wanted);
  if (wanted && !asked) setAsked(true);
  const [state, setState] = useState<FirstRequestState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const answer = useRef<Promise<FirstRequest | null>>(Promise.resolve(null));

  useEffect(() => {
    if (!asked) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    let current = true;
    setState({ status: 'loading' });
    answer.current = findFirstRequest({
      hosted,
      profile,
      authority: { workspaceId, recoveryScope },
      signal: controller.signal,
    })
      .then(
        (first) => {
          if (current) setState({ status: 'ready', first });
          return first;
        },
        () => {
          if (current) setState({ status: 'error' });
          return null;
        },
      )
      .finally(() => window.clearTimeout(timeout));
    return () => {
      current = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [asked, hosted, profile, workspaceId, recoveryScope, attempt]);

  const latest = useCallback(() => answer.current, []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, latest, retry };
}

export interface FirstRequestPanelProps {
  token: string;
  keyId: string;
  authority: PrivateWorkspaceAuthority;
  profile?: KeyProfile;
  /** The answer the keys page already has. Without it, the panel asks for itself. */
  answer?: FirstRequestAnswer;
  /** The clipboard holds the command. */
  commandCopied: boolean;
  onCopyStart?: () => void;
  onCopied: () => void;
}

/** A command a new key can run at once. The live estimate decides which, and what it costs. */
export function FirstRequestPanel({
  token,
  keyId,
  authority,
  profile,
  answer,
  commandCopied,
  onCopyStart,
  onCopied,
}: FirstRequestPanelProps) {
  const origin = usePublicOrigin();
  const own = useFirstRequest(!answer, authority, profile);
  const { state, retry } = answer ?? own;
  const [picture, setPicture] = useState<Picture>({ status: 'idle' });
  const making = useRef<AbortController | null>(null);
  // Closing the dialog only stops the questions. The image is still made, and lands in Activity.
  useEffect(() => () => making.current?.abort(), []);

  async function makeHere() {
    if (state.status !== 'ready' || state.first?.kind !== 'free') return;
    making.current?.abort();
    const controller = new AbortController();
    making.current = controller;
    setPicture({ status: 'making' });
    try {
      const image = await makeFirstImage({
        request: state.first.request,
        keyId,
        authority,
        signal: controller.signal,
        onAccepted: notifyHeaderBalanceChanged,
      });
      setPicture({ status: 'ready', image });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setPicture({
        status: 'failed',
        message: cause instanceof Error ? cause.message : 'Something went wrong. Try again.',
        ended: cause instanceof FirstImageError && cause.ended,
      });
    }
  }

  return (
    <FirstRequestView
      state={state}
      hosted={webEditionClient.features.billing}
      origin={origin}
      token={token}
      keyId={keyId}
      commandCopied={commandCopied}
      onCopyStart={onCopyStart}
      onCopied={onCopied}
      picture={picture}
      onRetry={retry}
      onMakeHere={() => void makeHere()}
      onImageError={() =>
        setPicture({
          status: 'failed',
          message: 'The image is ready but did not load. Look in Activity.',
          ended: false,
        })
      }
    />
  );
}

/** What to do about missing credit. A self-hosted copy has no billing page. */
export function AddCreditNote({ hosted }: { hosted: boolean }) {
  return (
    <>
      {' '}
      You need more credit first.{' '}
      {hosted ? (
        <AppLink href="/billing" target="_blank">
          Add credit ↗
        </AppLink>
      ) : (
        <>
          Ask whoever runs this gateway, or{' '}
          <AppLink href="/app/providers" target="_blank">
            add a provider key ↗
          </AppLink>
        </>
      )}
    </>
  );
}

export function FirstRequestView({
  state,
  hosted,
  origin,
  token,
  keyId,
  commandCopied,
  onCopyStart,
  onCopied,
  picture,
  onRetry,
  onMakeHere,
  onImageError,
}: {
  state: FirstRequestState;
  hosted: boolean;
  origin: string;
  token: string;
  keyId: string;
  commandCopied: boolean;
  onCopyStart?: () => void;
  onCopied?: () => void;
  picture: Picture;
  onRetry: () => void;
  onMakeHere: () => void;
  onImageError?: () => void;
}) {
  const first = state.status === 'ready' ? state.first : null;
  const command = first && firstRequestCurl({ origin, token, keyId, request: first.request });
  const canRun = first?.kind === 'free' || first?.needsCredit === false;
  return (
    <section
      className={styles.firstRequest}
      aria-labelledby="first-request-title"
      data-loading={state.status === 'loading' ? 'true' : undefined}
    >
      <h3 id="first-request-title">
        {first?.kind === 'free' ? 'Make a free image' : 'Make your first image'}
      </h3>
      <div role="status">
        {state.status === 'loading' ? (
          <p>Checking what this workspace can run…</p>
        ) : state.status === 'error' ? (
          <p>We couldn’t check the price. Your key still works.</p>
        ) : !first ? (
          <p>
            No image model can run with this key yet.{' '}
            <AppLink href="/app/providers" target="_blank">
              Add a provider key ↗
            </AppLink>{' '}
            or{' '}
            <AppLink href="/docs/api" target="_blank">
              see other requests ↗
            </AppLink>
          </p>
        ) : picture.status === 'ready' ? (
          <p>Here is your image. The command saves this same image, and uses no second free one.</p>
        ) : first.kind === 'free' ? (
          <p>
            You have {first.remaining} free {first.remaining === 1 ? 'image' : 'images'} left. This
            uses one. Its spending limit is $0, so it can’t charge you.
          </p>
        ) : (
          <p>
            This makes one image with {first.modelName} for about {formatUsdPrice(first.costMicros)}
            .{first.request.billing === 'byok' && ' Your provider bills you for it.'}
            {first.needsCredit && <AddCreditNote hosted={hosted} />}
          </p>
        )}
      </div>
      {state.status === 'error' && (
        <button type="button" className="button button-outline button-sm" onClick={onRetry}>
          Try again
        </button>
      )}
      {command && (
        <>
          <p className={commandCopied ? styles.copiedHint : undefined} role="status">
            {commandCopied
              ? 'The command is copied. Paste it into a terminal and press Enter.'
              : 'Copy the command, paste it into a terminal and press Enter.'}
          </p>
          <div className={styles.firstRequestRun}>
            <div className={styles.firstRequestCommand}>
              <pre
                className={`${styles.firstRequestCode} og-private-content ph-no-capture`}
                data-og-private="true"
                tabIndex={0}
                aria-label="Command"
              >
                {command}
              </pre>
              <CopyButton
                text={command}
                label="Copy command"
                className={`button ${canRun ? 'button-dark' : 'button-outline'} button-sm`}
                onCopyStart={onCopyStart}
                onCopied={onCopied}
              />
            </div>
            {first.kind === 'free' && (
              <FirstPicture picture={picture} onMakeHere={onMakeHere} onImageError={onImageError} />
            )}
          </div>
          <p>
            The command saves the image in the folder you are in. Running it again gives you the
            same image, not a second one. On Windows, use WSL or Git Bash.
          </p>
          <p>
            It contains your key, so don’t share it. Your image also appears in{' '}
            <AppLink href="/app/activity" target="_blank">
              Activity ↗
            </AppLink>
          </p>
        </>
      )}
    </section>
  );
}

/** The free image on the page, for a person who has no terminal at hand. */
function FirstPicture({
  picture,
  onMakeHere,
  onImageError,
}: {
  picture: Picture;
  onMakeHere: () => void;
  onImageError?: () => void;
}) {
  if (picture.status === 'ready')
    return (
      <div
        className={`${styles.firstPicture} og-private-content ph-no-capture`}
        data-og-private="true"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={picture.image.url}
          alt="Your first image"
          referrerPolicy="no-referrer"
          onError={onImageError}
        />
      </div>
    );
  return (
    <div className={styles.firstPicture}>
      {picture.status === 'making' ? (
        <p role="status">Making your image. This can take a minute.</p>
      ) : (
        <>
          {picture.status === 'failed' && <p role="alert">{picture.message}</p>}
          {picture.status === 'failed' && picture.ended ? (
            <p>
              <AppLink href="/playground" target="_blank">
                Open the Playground ↗
              </AppLink>
            </p>
          ) : (
            <button type="button" className="button button-outline button-sm" onClick={onMakeHere}>
              {picture.status === 'failed' ? 'Try again' : 'Make it here'}
            </button>
          )}
          {picture.status === 'idle' && <p>No terminal? Make the same image on this page.</p>}
        </>
      )}
    </div>
  );
}
