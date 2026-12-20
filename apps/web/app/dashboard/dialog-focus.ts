'use client';

import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isVisibleAndFocusable(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.hasAttribute('disabled') &&
    element.getAttribute('aria-hidden') !== 'true' &&
    element.tabIndex >= 0 &&
    element.getClientRects().length > 0
  );
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isVisibleAndFocusable,
  );
}

function restoreFocusTarget(previous: HTMLElement | null, fallback?: HTMLElement | null): void {
  if (previous && isVisibleAndFocusable(previous)) {
    previous.focus();
    return;
  }
  if (fallback && isVisibleAndFocusable(fallback)) {
    fallback.focus();
  }
}

/**
 * Provides WAI-ARIA modal dialog focus entry, Tab / Shift+Tab containment,
 * Escape handling, and focus restoration with optional fallback target.
 */
export function useDialogFocus({
  open,
  dialogRef,
  onClose,
  canClose = true,
  onBlockedClose,
  fallbackFocusRef,
}: {
  open: boolean;
  dialogRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  canClose?: boolean;
  onBlockedClose?: () => void;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;
  const onBlockedCloseRef = useRef(onBlockedClose);
  onBlockedCloseRef.current = onBlockedClose;
  const fallbackRef = useRef(fallbackFocusRef);
  fallbackRef.current = fallbackFocusRef;

  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      if (!wasOpenRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        wasOpenRef.current = true;
      }

      const container = dialogRef.current;
      if (container && !container.contains(document.activeElement)) {
        const focusables = getFocusableElements(container);
        (focusables[0] ?? container).focus();
      }
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      restoreFocusTarget(previous, fallbackRef.current?.current);
    }
  }, [open, dialogRef]);

  useEffect(() => {
    return () => {
      if (!wasOpenRef.current) return;
      wasOpenRef.current = false;
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      restoreFocusTarget(previous, fallbackRef.current?.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const container = dialogRef.current;
      if (!container) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (canCloseRef.current) onCloseRef.current();
        else onBlockedCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;

      if (!active || !container.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey) {
        if (active === first || active === container) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, dialogRef]);
}

/**
 * Returns true if an ISO timestamp string represents a time at or before `nowMs`
 * (or is unparseable when `treatInvalidAsExpired` is true).
 */
export function isTimestampExpired(
  iso: string | null | undefined,
  nowMs: number,
  treatInvalidAsExpired = false,
): boolean {
  if (!iso) return false;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return treatInvalidAsExpired;
  return parsed <= nowMs;
}
