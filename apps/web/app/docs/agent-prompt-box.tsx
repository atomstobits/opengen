'use client';

import { useEffect, useRef, useState } from 'react';
import { usePublicOrigin } from '../public-origin';
import { CopyButton, Icon } from '../ui';
import styles from './agent-prompt-box.module.css';

export interface AgentPromptBoxProps {
  prompt: string;
  markdownUrl: string;
  pageMarkdown?: string;
  label?: string;
  /** Render flush inside a parent ingress card (e.g. DocsConnectBridge) without outer box chrome. */
  embedded?: boolean;
  /** Optional step numeral (e.g. "03") shown in embedded mode to match sibling ingress tracks. */
  stepNumber?: string;
}

function resolveOriginPlaceholders(text: string, origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  return text.replaceAll('{{ORIGIN}}', cleanOrigin);
}

function CopyRemoteMarkdownButton({
  markdownUrl,
  className,
}: {
  markdownUrl: string;
  className?: string;
}) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'copied' | 'error'>('idle');
  const mountedRef = useRef(true);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  function scheduleReset(delayMs: number) {
    if (!mountedRef.current) return;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      if (mountedRef.current) setStatus('idle');
    }, delayMs);
  }

  async function handleCopy() {
    if (status === 'loading') return;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setStatus('loading');
    const fetchMarkdown = async (): Promise<string> => {
      const response = await fetch(markdownUrl, {
        headers: { Accept: 'text/markdown' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    };
    try {
      // Initiate clipboard.write synchronously inside the click gesture with a promise-backed
      // ClipboardItem so WebKit/Safari preserves user activation while the Markdown response loads.
      if (
        typeof ClipboardItem !== 'undefined' &&
        typeof navigator.clipboard?.write === 'function'
      ) {
        const blobPromise = fetchMarkdown().then(
          (markdown) => new Blob([markdown], { type: 'text/plain' }),
        );
        // Prevent an unhandled rejection if clipboard.write rejects before fetchMarkdown settles.
        void blobPromise.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blobPromise })]);
      } else {
        const markdown = await fetchMarkdown();
        await navigator.clipboard.writeText(markdown);
      }
      if (!mountedRef.current) return;
      setStatus('copied');
      scheduleReset(1600);
    } catch {
      if (!mountedRef.current) return;
      setStatus('error');
      scheduleReset(2000);
    }
  }

  const label =
    status === 'copied'
      ? 'Copied'
      : status === 'loading'
        ? 'Copying…'
        : status === 'error'
          ? 'Copy failed'
          : 'Copy page as Markdown';

  return (
    <button
      type="button"
      className={className ? `copy-btn ${className}` : 'copy-btn'}
      onClick={() => void handleCopy()}
      disabled={status === 'loading'}
    >
      <Icon name={status === 'copied' ? 'check' : 'copy'} size={14} />
      <span>{label}</span>
    </button>
  );
}

export function AgentPromptBox({
  prompt,
  markdownUrl,
  pageMarkdown,
  label = 'Agent prompt',
  embedded = false,
  stepNumber,
}: AgentPromptBoxProps) {
  const origin = usePublicOrigin();
  const resolvedPrompt = resolveOriginPlaceholders(prompt, origin).trim();
  const resolvedMarkdown =
    pageMarkdown !== undefined ? resolveOriginPlaceholders(pageMarkdown, origin) : undefined;

  const actionsContent = (
    <>
      <CopyButton
        text={resolvedPrompt}
        label="Copy prompt"
        className={embedded ? styles.primaryActionCompact : styles.primaryAction}
      />
      <div className={styles.utilities}>
        {resolvedMarkdown !== undefined ? (
          <CopyButton
            text={resolvedMarkdown}
            label="Copy page as Markdown"
            className={embedded ? styles.utilityCopyCompact : styles.utilityCopy}
          />
        ) : (
          <CopyRemoteMarkdownButton
            markdownUrl={markdownUrl}
            className={embedded ? styles.utilityCopyCompact : styles.utilityCopy}
          />
        )}
        <a href={markdownUrl} className={styles.rawLink}>
          View raw .md ↗
        </a>
      </div>
    </>
  );

  if (embedded) {
    return (
      <section className={styles.embeddedBox} data-testid="agent-prompt-box" aria-label={label}>
        <div className={styles.embeddedHeader}>
          <span className={styles.eyebrowRow}>
            {stepNumber && (
              <span className={styles.stepNum} aria-hidden="true">
                {stepNumber}
              </span>
            )}
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.eyebrow}>
              AGENT PROMPT · PASTE INTO YOUR AGENT OR AUTO-READ
            </span>
          </span>
          <div className={styles.embeddedActions}>{actionsContent}</div>
        </div>
        <div className={styles.embeddedBody}>
          <pre className={styles.embeddedPrompt}>
            <code>{resolvedPrompt}</code>
          </pre>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.box} data-testid="agent-prompt-box" aria-label={label}>
      <div className={styles.header}>
        <span className={styles.eyebrowRow}>
          <span className={styles.dot} aria-hidden="true" />
          <span className={styles.eyebrow}>AGENT PROMPT · PASTE INTO YOUR AGENT OR AUTO-READ</span>
        </span>
      </div>
      <div className={styles.body}>
        <pre className={styles.prompt}>
          <code>{resolvedPrompt}</code>
        </pre>
        <div className={styles.actions}>{actionsContent}</div>
      </div>
    </section>
  );
}
