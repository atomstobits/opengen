'use client';

import { useEffect, useState } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { formatUsdPrice } from '../format-usd';
import { usePublicOrigin } from '../public-origin';
import { AppLink, CopyButton } from '../ui';
import type { PrivateWorkspaceAuthority } from './activity-view';
import {
  findFirstRequest,
  firstRequestCurl,
  type FirstRequest,
  type KeyProfile,
} from './first-request';
import styles from './settings-console.module.css';

type FirstRequestState =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; first: FirstRequest | null };

export interface FirstRequestPanelProps {
  token: string;
  keyId: string;
  authority: PrivateWorkspaceAuthority;
  profile?: KeyProfile;
}

/** A command a new key can run at once. The live estimate decides which, and what it costs. */
export function FirstRequestPanel({ token, keyId, authority, profile }: FirstRequestPanelProps) {
  const origin = usePublicOrigin();
  const hosted = webEditionClient.features.billing;
  const [state, setState] = useState<FirstRequestState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const { workspaceId, recoveryScope } = authority;

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    let current = true;
    setState({ status: 'loading' });
    findFirstRequest({
      hosted,
      profile,
      authority: { workspaceId, recoveryScope },
      signal: controller.signal,
    })
      .then(
        (first) => current && setState({ status: 'ready', first }),
        () => current && setState({ status: 'error' }),
      )
      .finally(() => window.clearTimeout(timeout));
    return () => {
      current = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [hosted, profile, workspaceId, recoveryScope, keyId, attempt]);

  return (
    <FirstRequestView
      state={state}
      hosted={hosted}
      origin={origin}
      token={token}
      keyId={keyId}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

export function FirstRequestView({
  state,
  hosted,
  origin,
  token,
  keyId,
  onRetry,
}: {
  state: FirstRequestState;
  hosted: boolean;
  origin: string;
  token: string;
  keyId: string;
  onRetry: () => void;
}) {
  const first = state.status === 'ready' ? state.first : null;
  const command = first && firstRequestCurl({ origin, token, keyId, request: first.request });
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
        ) : first.kind === 'free' ? (
          <p>
            You have {first.remaining} free {first.remaining === 1 ? 'image' : 'images'} left. Paste
            this into a terminal to use one. Its spending limit is $0, so it can’t charge you.
          </p>
        ) : (
          <p>
            {first.needsCredit ? 'This' : 'Paste this into a terminal. It'} makes one image with{' '}
            {first.modelName} for about {formatUsdPrice(first.costMicros)}.
            {first.request.billing === 'byok' && ' Your provider bills you for it.'}
            {first.needsCredit && (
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
            )}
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
            className="button button-dark button-sm"
          />
          <p>
            The reply has a link to your image. If that takes over 20 seconds, look in{' '}
            <AppLink href="/app/activity" target="_blank">
              Activity ↗
            </AppLink>
          </p>
          <p>
            Running it again returns the same image, not a second one. The command contains your
            key, so don’t share it.
          </p>
        </>
      )}
    </section>
  );
}
