'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { CopyButton } from '../ui';
import { useDialogFocus } from './dialog-focus';
import styles from './settings-console.module.css';

export interface CreatedKeyDialogProps {
  token: string;
  workspaceId?: string | null;
  keyName?: string | null;
  onConfirmSaved: () => void;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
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
}: CreatedKeyDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    setCopied(false);
    setConfirmed(false);
  }, [token]);

  useDialogFocus({
    open: true,
    dialogRef,
    canClose: false,
    onClose: () => {},
    fallbackFocusRef,
  });

  return (
    <div className={styles.modalBackdrop} role="presentation">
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

          <div className="command-box">
            <code className={styles.secretCode}>{token}</code>
            <CopyButton text={token} label="Copy key" onCopied={() => setCopied(true)} />
          </div>

          {copied && (
            <p className={styles.copiedHint} role="status">
              Copied to clipboard. Store it in your secret manager before confirming below.
            </p>
          )}

          <label className={styles.confirmCheck}>
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>
              I have copied and saved this API key. I understand it will not be shown again.
            </span>
          </label>

          <div className={styles.modalFooter}>
            <button
              type="button"
              className="button button-dark button-sm"
              disabled={!confirmed}
              onClick={onConfirmSaved}
            >
              I’ve saved this key
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
