'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePublicOrigin } from '../public-origin';
import { PostCopySignupBanner } from '../post-copy-signup-banner';
import { CopyButton, Icon } from '../ui';
import styles from './agent-prompt-box.module.css';

export interface AgentPromptBoxProps {
  prompt: string;
  markdownUrl: string;
  pageMarkdown?: string;
  label?: string;
}

export function resolveOriginPlaceholders(text: string, origin: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  return text.replaceAll('{{ORIGIN}}', cleanOrigin);
}

export function CopyRemoteMarkdownButton({
  markdownUrl,
  className,
  onCopied,
}: {
  markdownUrl: string;
  className?: string;
  onCopied?: () => void;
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
      onCopied?.();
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
}: AgentPromptBoxProps) {
  const origin = usePublicOrigin();
  const resolvedPrompt = resolveOriginPlaceholders(prompt, origin).trim();
  const resolvedMarkdown =
    pageMarkdown !== undefined ? resolveOriginPlaceholders(pageMarkdown, origin) : undefined;
  const [promptCopied, setPromptCopied] = useState(false);
  const [postCopyVisible, setPostCopyVisible] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const latestPromptRef = useRef(resolvedPrompt);

  useEffect(() => {
    latestPromptRef.current = resolvedPrompt;
    setPromptCopied(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [resolvedPrompt]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handlePromptClick = useCallback(async () => {
    const copiedPrompt = resolvedPrompt;
    if (!copiedPrompt) return;
    if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
    try {
      await navigator.clipboard.writeText(copiedPrompt);
      if (!mountedRef.current || latestPromptRef.current !== copiedPrompt) return;
      setPromptCopied(true);
      setPostCopyVisible(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setPromptCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      /* Clipboard API unavailable; users can still select text manually. */
    }
  }, [resolvedPrompt]);

  return (
    <section className={styles.box} data-testid="agent-prompt-box" aria-label={label}>
      <div className={styles.header}>
        <span className={styles.eyebrowRow}>
          <span className={styles.dot} aria-hidden="true" />
          <span className={styles.eyebrow}>AGENT PROMPT · PASTE INTO YOUR AGENT OR AUTO-READ</span>
        </span>
      </div>
      <div className={styles.body}>
        <pre
          className={`${styles.prompt} ${styles.promptCopyable}`}
          data-copied={promptCopied ? 'true' : 'false'}
          title={promptCopied ? 'Copied prompt' : 'Click to copy prompt'}
          onClick={() => void handlePromptClick()}
        >
          <code>{resolvedPrompt}</code>
        </pre>
        <div className={styles.actions}>
          <CopyButton
            text={resolvedPrompt}
            label="Copy prompt"
            copiedExternal={promptCopied}
            onCopied={() => setPostCopyVisible(true)}
            className={styles.primaryAction}
          />
          <div className={styles.utilities}>
            {resolvedMarkdown !== undefined ? (
              <CopyButton
                text={resolvedMarkdown}
                label="Copy page as Markdown"
                className={styles.utilityCopy}
              />
            ) : (
              <CopyRemoteMarkdownButton markdownUrl={markdownUrl} className={styles.utilityCopy} />
            )}
            <a href={markdownUrl} className={styles.rawLink}>
              View raw .md ↗
            </a>
          </div>
        </div>
        <PostCopySignupBanner
          surface="docs_prompt"
          compact
          visible={postCopyVisible}
          onDismiss={() => setPostCopyVisible(false)}
        />
      </div>
    </section>
  );
}
