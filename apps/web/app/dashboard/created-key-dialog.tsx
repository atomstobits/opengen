'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { CopyButton } from '../ui';
import { useDialogFocus } from './dialog-focus';
import type { FirstCopy } from './first-key';
import { FirstRequestPanel, type FirstRequestPanelProps } from './first-request-panel';
import styles from './settings-console.module.css';

export interface CreatedKeyDialogProps {
  token: string;
  workspaceId?: string | null;
  keyName?: string | null;
  onConfirmSaved: () => void;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /** Set for a new key that can generate. A rotated key belongs to something already running. */
  firstRequest?: Pick<FirstRequestPanelProps, 'keyId' | 'authority' | 'profile' | 'answer'> | null;
  /** The press that made the key may still be copying the command. */
  copying?: FirstCopy;
}

/**
 * Blocking one-time secret reveal dialog. Prevents accidental dismissal via Escape
 * or backdrop clicks and requires explicit confirmation before clearing the secret.
 */
export function CreatedKeyDialog({
  token,
  workspaceId,
  keyName,
  onConfirmSaved,
  fallbackFocusRef,
  firstRequest,
  copying,
}: CreatedKeyDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const confirmCheckboxRef = useRef<HTMLInputElement | null>(null);
  /** What the clipboard holds, as far as this page knows. */
  const [copied, setCopied] = useState<'key' | 'command' | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [dismissAttempted, setDismissAttempted] = useState(false);

  useEffect(() => {
    setCopied(null);
    setConfirmed(false);
    setDismissAttempted(false);
  }, [token]);

  useEffect(() => {
    let open = true;
    void copying?.done.then((done) => {
      if (open && done) setCopied('command');
    });
    const stop = () => copying?.stop();
    const copiedByHand = () => {
      stop();
      setCopied(null);
    };
    document.addEventListener('copy', copiedByHand);
    // In another window the person may copy something else.
    window.addEventListener('blur', stop);
    return () => {
      open = false;
      document.removeEventListener('copy', copiedByHand);
      window.removeEventListener('blur', stop);
    };
  }, [copying]);

  const handleBlockedDismiss = useCallback(() => {
    setDismissAttempted(true);
    confirmCheckboxRef.current?.focus();
  }, []);

  useDialogFocus({
    open: true,
    dialogRef,
    canClose: confirmed,
    onClose: onConfirmSaved,
    onBlockedClose: handleBlockedDismiss,
    fallbackFocusRef,
  });

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        if (confirmed) onConfirmSaved();
        else handleBlockedDismiss();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`${styles.modalDialog} ${styles.modalDialogWide}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="created-key-title"
        aria-describedby="created-key-warning"
      >
        <div className={styles.modalHeader}>
          <div>
            <h2 id="created-key-title">API key created</h2>
            <p id="created-key-warning">
              This secret is shown once and cannot be retrieved again. Copy and save it before
              closing.
            </p>
          </div>
        </div>
        <div className={styles.modalBody}>
          <dl className={styles.keySecretMeta}>
            {keyName && (
              <div>
                <dt>Key name</dt>
                <dd>{keyName}</dd>
              </div>
            )}
            <div>
              <dt>Workspace</dt>
              <dd>
                <code>{workspaceId ?? 'current authenticated workspace'}</code>
              </dd>
            </div>
          </dl>

          <div className={`command-box ${styles.createdKey}`}>
            <code
              className={`${styles.secretCode} og-private-content ph-no-capture`}
              data-og-private="true"
            >
              {token}
            </code>
            <CopyButton
              text={token}
              label="Copy key"
              onCopyStart={copying?.stop}
              onCopied={() => setCopied('key')}
            />
          </div>

          {copied === 'key' && (
            <p className={styles.copiedHint} role="status">
              Copied to clipboard. Store it in your secret manager before confirming below.
            </p>
          )}

          {firstRequest && (
            <FirstRequestPanel
              token={token}
              {...firstRequest}
              commandCopied={copied === 'command'}
              onCopyStart={copying?.stop}
              onCopied={() => setCopied('command')}
            />
          )}

          <label
            className={styles.confirmCheck}
            data-attention={dismissAttempted && !confirmed ? 'true' : undefined}
          >
            <input
              ref={confirmCheckboxRef}
              type="checkbox"
              checked={confirmed}
              onChange={(event) => {
                setConfirmed(event.target.checked);
                if (event.target.checked) setDismissAttempted(false);
              }}
            />
            <span>
              I have copied and saved this API key. I understand it will not be shown again.
            </span>
          </label>

          {dismissAttempted && !confirmed && (
            <p className={styles.confirmRequiredHint} role="alert">
              Confirm that you have saved this one-time key using the checkbox above before closing.
            </p>
          )}

          <div className={styles.modalFooter}>
            <span
              className={styles.confirmActionWrap}
              data-disabled={!confirmed ? 'true' : undefined}
              onClick={() => {
                if (!confirmed) handleBlockedDismiss();
              }}
            >
              <button
                type="button"
                className="button button-dark button-sm"
                disabled={!confirmed}
                onClick={onConfirmSaved}
              >
                I’ve saved this key
              </button>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
