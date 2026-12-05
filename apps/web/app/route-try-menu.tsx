'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AgentCopyIcon, buildModelAgentPrompt, copyTextToClipboard } from './agent-copy-button';
import { usePublicOrigin } from './public-origin';
import styles from './route-try-menu.module.css';

export interface RouteTryMenuProps {
  routeLabel: string;
  triggerAriaLabel: string;
  modelId: string;
  operation?: string;
  routeId: string;
  region?: string | null;
  playgroundHref?: string;
  onPlayground?: () => void;
  open: boolean;
  onOpenChange: (nextOpen: boolean) => void;
}

const MENU_WIDTH = 244;
const ESTIMATED_MENU_HEIGHT = 152;
const VIEWPORT_MARGIN = 12;

function PlayTriangleIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 5 12 7-12 7V5z" />
    </svg>
  );
}

function RightArrowIcon({ className, size = 14 }: { className?: string; size?: number }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12h16M14 6l6 6-6 6" />
    </svg>
  );
}

export function RouteTryMenu({
  routeLabel,
  triggerAriaLabel,
  modelId,
  operation,
  routeId,
  region,
  playgroundHref,
  onPlayground,
  open,
  onOpenChange,
}: RouteTryMenuProps) {
  const origin = usePublicOrigin();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const agentItemRef = useRef<HTMLButtonElement | null>(null);
  const playgroundItemRef = useRef<HTMLAnchorElement | HTMLButtonElement | null>(null);
  const pendingFocusTargetRef = useRef<'first' | 'last' | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) {
      pendingFocusTargetRef.current = null;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      if (resetTimerRef.current !== null) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setCoords(null);
      return;
    }

    let seenInViewport = false;
    const updatePosition = (closeIfScrolledOut: boolean) => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        onOpenChangeRef.current(false);
        return;
      }
      const inViewport = rect.bottom > 0 && rect.top < window.innerHeight;
      if (inViewport) {
        seenInViewport = true;
      } else if (closeIfScrolledOut && seenInViewport) {
        onOpenChangeRef.current(false);
        return;
      }
      const menuHeight = menuRef.current?.offsetHeight || ESTIMATED_MENU_HEIGHT;
      const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
      const openUp = spaceBelow < menuHeight && rect.top - VIEWPORT_MARGIN >= menuHeight;
      const rawTop = openUp ? rect.top - menuHeight - 6 : rect.bottom + 6;
      const top = Math.min(
        Math.max(VIEWPORT_MARGIN, rawTop),
        Math.max(VIEWPORT_MARGIN, window.innerHeight - menuHeight - VIEWPORT_MARGIN),
      );
      const rawLeft = rect.right - MENU_WIDTH;
      const left = Math.min(
        Math.max(VIEWPORT_MARGIN, rawLeft),
        Math.max(VIEWPORT_MARGIN, window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN),
      );
      setCoords({ top, left });
    };

    const handleScroll = () => updatePosition(true);
    const handleResize = () => updatePosition(false);

    updatePosition(false);
    const raf = window.requestAnimationFrame(() => updatePosition(false));
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    const container = triggerRef.current.closest('.route-table-wrap');
    let resizeObserver: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updatePosition(false));
      resizeObserver.observe(container);
    }
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
      resizeObserver?.disconnect();
    };
  }, [open]);

  useEffect(() => {
    if (!open || !coords || !pendingFocusTargetRef.current) return;
    const target = pendingFocusTargetRef.current;
    pendingFocusTargetRef.current = null;
    if (target === 'last') {
      playgroundItemRef.current?.focus({ preventScroll: true });
    } else {
      agentItemRef.current?.focus({ preventScroll: true });
    }
  }, [open, coords]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onOpenChangeRef.current(false);
    };
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      onOpenChangeRef.current(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onOpenChangeRef.current(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  function closeRestoringTriggerFocusIfInsideMenu() {
    const activeEl = document.activeElement;
    const focusInMenu = activeEl !== null && Boolean(menuRef.current?.contains(activeEl));
    onOpenChange(false);
    if (focusInMenu) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  async function handleCopyAgentPrompt(closeMenuAfterCopy: boolean) {
    const prompt = buildModelAgentPrompt({ origin, modelId, operation, routeId, region });
    const ok = await copyTextToClipboard(prompt);
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    setCopyStatus(ok ? 'copied' : 'failed');
    if (ok && closeMenuAfterCopy) {
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        closeRestoringTriggerFocusIfInsideMenu();
      }, 650);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setCopyStatus('idle');
      resetTimerRef.current = null;
    }, 2000);
  }

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      onOpenChange(false);
      // Move focus back to the trigger synchronously before native Tab runs so traversal
      // continues in DOM order from the table row instead of wrapping from the body portal.
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (document.activeElement === agentItemRef.current) {
        playgroundItemRef.current?.focus({ preventScroll: true });
      } else {
        agentItemRef.current?.focus({ preventScroll: true });
      }
    } else if (event.key === 'Home') {
      event.preventDefault();
      agentItemRef.current?.focus({ preventScroll: true });
    } else if (event.key === 'End') {
      event.preventDefault();
      playgroundItemRef.current?.focus({ preventScroll: true });
    }
  }

  function handleTriggerClick(event: React.MouseEvent<HTMLButtonElement>) {
    if (!open) {
      // Keyboard activation via Enter or Space dispatches a click with detail === 0.
      pendingFocusTargetRef.current = event.detail === 0 ? 'first' : null;
      onOpenChange(true);
      return;
    }
    onOpenChange(false);
  }

  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (open) {
        agentItemRef.current?.focus({ preventScroll: true });
      } else {
        pendingFocusTargetRef.current = 'first';
        onOpenChange(true);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (open) {
        playgroundItemRef.current?.focus({ preventScroll: true });
      } else {
        pendingFocusTargetRef.current = 'last';
        onOpenChange(true);
      }
    }
  }

  const copied = copyStatus === 'copied';
  const copyLabel = copied ? 'Copied' : copyStatus === 'failed' ? 'Copy failed' : 'Agent prompt';
  const expandedAgentAriaLabel = copied
    ? `Copied agent prompt for ${routeLabel}`
    : copyStatus === 'failed'
      ? `Copy failed for ${routeLabel}`
      : `Agent prompt for ${routeLabel}`;
  const expandedPlaygroundAriaLabel = `Playground for ${routeLabel}`;

  return (
    <div className={styles.wrap}>
      <div className={styles.expanded} role="group" aria-label={triggerAriaLabel}>
        <span className={styles.expandedHeader} aria-hidden="true">
          Try this route
        </span>
        <div className={styles.expandedActions}>
          <button
            type="button"
            className={`${styles.childAction} ${styles.childAgent}`}
            aria-label={expandedAgentAriaLabel}
            data-copied={copied ? 'true' : undefined}
            onClick={() => handleCopyAgentPrompt(false)}
          >
            <span className={styles.childAgentIcon} aria-hidden="true">
              <AgentCopyIcon copied={copied} size={13} />
            </span>
            <span className={styles.childLabelStack}>
              <span className={styles.childLabelSizer} aria-hidden="true">
                Agent prompt
              </span>
              <span className={styles.childLabelLive} aria-live="polite">
                {copyLabel}
              </span>
            </span>
          </button>
          {playgroundHref ? (
            <a
              className={`${styles.childAction} ${styles.childPlayground}`}
              href={playgroundHref}
              aria-label={expandedPlaygroundAriaLabel}
            >
              <span className={styles.childPlaygroundIcon} aria-hidden="true">
                <PlayTriangleIcon size={12} />
              </span>
              <span>Playground</span>
              <RightArrowIcon className={styles.childArrow} size={12} />
            </a>
          ) : (
            <button
              type="button"
              className={`${styles.childAction} ${styles.childPlayground}`}
              aria-label={expandedPlaygroundAriaLabel}
              onClick={() => onPlayground?.()}
            >
              <span className={styles.childPlaygroundIcon} aria-hidden="true">
                <PlayTriangleIcon size={12} />
              </span>
              <span>Playground</span>
              <RightArrowIcon className={styles.childArrow} size={12} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.compact}>
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          aria-label={copied ? `Copied agent prompt for ${routeLabel}` : triggerAriaLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          data-copied={copied ? 'true' : undefined}
          onClick={handleTriggerClick}
          onKeyDown={handleTriggerKeyDown}
        >
          {copied && !open ? (
            <>
              <svg
                className={styles.triggerCheck}
                width={13}
                height={13}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m5 12 4 4L19 6" />
              </svg>
              <span>Copied</span>
            </>
          ) : (
            <>
              <span>Try</span>
              <span className={styles.chevron} aria-hidden="true">
                <svg
                  width={13}
                  height={13}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>
            </>
          )}
        </button>
      </div>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={`Try ${routeLabel}`}
            className={styles.menu}
            style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            onKeyDown={handleMenuKeyDown}
          >
            <div className={styles.menuHeader} title={routeLabel}>
              Try · {routeLabel}
            </div>
            <button
              ref={agentItemRef}
              type="button"
              role="menuitem"
              className={styles.item}
              data-copied={copied ? 'true' : undefined}
              onClick={() => handleCopyAgentPrompt(true)}
            >
              <span className={`${styles.itemIcon} ${styles.itemIconAgent}`} aria-hidden="true">
                <AgentCopyIcon copied={copied} size={15} />
              </span>
              <span className={styles.itemBody}>
                <span className={styles.itemTitle} aria-live="polite">
                  {copyLabel}
                </span>
                <span className={styles.itemDesc}>
                  {copied ? 'Ready to paste into your agent' : 'Copy exact route prompt'}
                </span>
              </span>
            </button>

            {playgroundHref ? (
              <a
                ref={(node) => {
                  playgroundItemRef.current = node;
                }}
                role="menuitem"
                className={styles.item}
                href={playgroundHref}
                onClick={() => onOpenChange(false)}
              >
                <span
                  className={`${styles.itemIcon} ${styles.itemIconPlayground}`}
                  aria-hidden="true"
                >
                  <PlayTriangleIcon size={14} />
                </span>
                <span className={styles.itemBody}>
                  <span className={styles.itemTitle}>Playground</span>
                  <span className={styles.itemDesc}>Try this route in browser</span>
                </span>
                <RightArrowIcon className={styles.itemArrow} size={14} />
              </a>
            ) : (
              <button
                ref={(node) => {
                  playgroundItemRef.current = node;
                }}
                type="button"
                role="menuitem"
                className={styles.item}
                onClick={() => {
                  closeRestoringTriggerFocusIfInsideMenu();
                  onPlayground?.();
                }}
              >
                <span
                  className={`${styles.itemIcon} ${styles.itemIconPlayground}`}
                  aria-hidden="true"
                >
                  <PlayTriangleIcon size={14} />
                </span>
                <span className={styles.itemBody}>
                  <span className={styles.itemTitle}>Playground</span>
                  <span className={styles.itemDesc}>Try this route in browser</span>
                </span>
                <RightArrowIcon className={styles.itemArrow} size={14} />
              </button>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
