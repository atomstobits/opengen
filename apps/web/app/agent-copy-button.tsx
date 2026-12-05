'use client';

import { useEffect, useRef, useState } from 'react';
import { usePublicOrigin } from './public-origin';
import styles from './agent-copy-button.module.css';

export type CopyForAgentVariant = 'hero' | 'banner' | 'inline' | 'table';

export interface BuildModelAgentPromptOptions {
  origin: string;
  modelId: string;
  operation?: string;
  routeId?: string;
  region?: string | null;
}

export interface CopyForAgentButtonProps {
  modelId?: string;
  operation?: string;
  routeId?: string;
  region?: string | null;
  prompt?: string;
  label?: string;
  ariaLabel?: string;
  variant?: CopyForAgentVariant;
  className?: string;
  onClick?: () => void;
}

function llmsUrlFor(origin: string): string {
  try {
    return new URL('/llms.txt', origin).href;
  } catch {
    return 'https://opengen.dev/llms.txt';
  }
}

export function buildGeneralAgentPrompt(origin: string): string {
  const llmsUrl = llmsUrlFor(origin);
  return `Set up OpenGen - ${llmsUrl}\nDiscover available image, video, and audio models with find_models, inspect exact schemas and published pricing with get_model and estimate_cost, confirm the route and spend cap, and wait for my approval before generating.`;
}

export function buildModelAgentPrompt({
  origin,
  modelId,
  operation,
  routeId,
  region,
}: BuildModelAgentPromptOptions): string {
  const llmsUrl = llmsUrlFor(origin);
  const modelSpec = operation ? `"${modelId}" (${operation})` : `"${modelId}"`;
  const routeSpec = routeId
    ? ` on route "${routeId}"${region ? ` (${region} endpoint)` : ''}`
    : region
      ? ` (${region} endpoint)`
      : '';
  return `Set up OpenGen - ${llmsUrl}\nUse exact model ${modelSpec}${routeSpec}. Inspect its schema and published pricing with get_model and estimate_cost, confirm the route and spend cap, and wait for my approval before generating.`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback if Clipboard API fails.
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function AgentCopyIcon({ copied, size }: { copied: boolean; size: number }) {
  return (
    <svg
      className={styles.icon}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={copied ? '2' : '1.85'}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {copied ? (
        <path d="m5 12 4 4L19 6" />
      ) : (
        <>
          <rect x="8" y="8" width="13" height="13" rx="2.2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          <path
            d="M14.5 10.7 L15.4 13.6 L18.3 14.5 L15.4 15.4 L14.5 18.3 L13.6 15.4 L10.7 14.5 L13.6 13.6 Z"
            fill="currentColor"
            stroke="none"
          />
        </>
      )}
    </svg>
  );
}

const ICON_SIZES: Record<CopyForAgentVariant, number> = {
  hero: 15,
  banner: 14,
  inline: 14,
  table: 13,
};

export function CopyForAgentButton({
  modelId,
  operation,
  routeId,
  region,
  prompt,
  label = 'Agent prompt',
  ariaLabel,
  variant = 'inline',
  className,
  onClick,
}: CopyForAgentButtonProps) {
  const origin = usePublicOrigin();
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [lockedWidth, setLockedWidth] = useState<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const cleanOrigin = origin.replace(/\/$/, '');
  const resolvedPrompt = prompt
    ? prompt.replaceAll('{{ORIGIN}}', cleanOrigin)
    : modelId
      ? buildModelAgentPrompt({ origin, modelId, operation, routeId, region })
      : buildGeneralAgentPrompt(origin);

  const visibleLabel = status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : label;

  const computedAriaLabel = ariaLabel
    ? status === 'copied'
      ? `Copied: ${ariaLabel}`
      : status === 'failed'
        ? `Copy failed: ${ariaLabel}`
        : ariaLabel
    : undefined;

  async function handleCopy() {
    onClick?.();
    if (status === 'idle' && buttonRef.current) {
      const width = buttonRef.current.getBoundingClientRect().width;
      if (width > 0) setLockedWidth(Math.ceil(width));
    }
    const ok = await copyTextToClipboard(resolvedPrompt);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setStatus(ok ? 'copied' : 'failed');
    timerRef.current = window.setTimeout(() => {
      setStatus('idle');
      setLockedWidth(null);
      timerRef.current = null;
    }, 2000);
  }

  const classes = [styles.button, styles[variant], className].filter(Boolean).join(' ');

  return (
    <button
      ref={buttonRef}
      type="button"
      className={classes}
      style={lockedWidth ? { minWidth: `${lockedWidth}px` } : undefined}
      onClick={handleCopy}
      aria-label={computedAriaLabel}
      title={
        status === 'failed'
          ? 'Clipboard unavailable — copy manually'
          : (ariaLabel ?? 'Copy agent prompt')
      }
      data-copied={status === 'copied' ? 'true' : undefined}
      data-variant={variant}
    >
      <AgentCopyIcon copied={status === 'copied'} size={ICON_SIZES[variant]} />
      <span className={styles.label} aria-live="polite">
        {visibleLabel}
      </span>
    </button>
  );
}
