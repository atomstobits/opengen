'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSelectedVariantParam } from './series-query-sync';

export interface SeriesSidebarVariant {
  id: string;
  name: string;
  creator: string;
  routeCount: number;
}

export interface SeriesSidebarProps {
  routeCount: number;
  variants: readonly SeriesSidebarVariant[];
  selectedVariant?: string;
}

const MANUAL_LOCK_MS = 450;

function variantAnchorId(modelId: string): string {
  return `variant-${modelId.replaceAll('/', '-')}`;
}

export function SeriesSidebar({
  routeCount,
  variants,
  selectedVariant: initialSelectedVariant,
}: SeriesSidebarProps) {
  const validModelIds = useMemo(() => variants.map((variant) => variant.id), [variants]);
  const selectedVariant = useSelectedVariantParam(validModelIds, initialSelectedVariant);
  const validTargets = useMemo(() => {
    const variantIds = variants.map((variant) => variantAnchorId(variant.id));
    return ['providers', ...variantIds, 'connect', 'about'];
  }, [variants]);

  const initialActive =
    selectedVariant && variants.some((variant) => variant.id === selectedVariant)
      ? variantAnchorId(selectedVariant)
      : 'providers';

  const [activeId, setActiveId] = useState<string>(initialActive);
  const manualLockUntilRef = useRef<number>(0);
  const lockReconcileTimerRef = useRef<number | null>(null);
  const visibleIdsRef = useRef<Set<string>>(new Set());

  const reconcileFromVisible = useCallback(() => {
    if (Date.now() < manualLockUntilRef.current || visibleIdsRef.current.size === 0) return;
    // Prefer the most specific visible section: variant > connect/about > providers wrapper.
    const specificOrder = [...validTargets.filter((id) => id !== 'providers'), 'providers'];
    const nextActive = specificOrder.find((id) => visibleIdsRef.current.has(id));
    if (nextActive) {
      setActiveId(nextActive);
    }
  }, [validTargets]);

  const lockManualSelection = useCallback(
    (targetId: string) => {
      manualLockUntilRef.current = Date.now() + MANUAL_LOCK_MS;
      setActiveId(targetId);
      if (lockReconcileTimerRef.current !== null) {
        window.clearTimeout(lockReconcileTimerRef.current);
      }
      lockReconcileTimerRef.current = window.setTimeout(() => {
        lockReconcileTimerRef.current = null;
        reconcileFromVisible();
      }, MANUAL_LOCK_MS);
    },
    [reconcileFromVisible],
  );

  useEffect(() => {
    return () => {
      if (lockReconcileTimerRef.current !== null) {
        window.clearTimeout(lockReconcileTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setActiveId(initialActive);
  }, [initialActive]);

  useEffect(() => {
    const syncFromHash = () => {
      const hash = window.location.hash.replace(/^#/, '');
      if (hash && validTargets.includes(hash)) {
        lockManualSelection(hash);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [validTargets, lockManualSelection]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const elements = validTargets
      .map((id) => document.getElementById(id))
      .filter((node): node is HTMLElement => node !== null);
    if (elements.length === 0) return;

    visibleIdsRef.current.clear();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visibleIdsRef.current.add(entry.target.id);
          } else {
            visibleIdsRef.current.delete(entry.target.id);
          }
        }
        reconcileFromVisible();
      },
      { rootMargin: '-18% 0px -62% 0px', threshold: 0 },
    );

    for (const element of elements) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [validTargets, reconcileFromVisible]);

  return (
    <aside className="series-sidebar" aria-label="Series navigation">
      <span className="series-sidebar-heading">On this page</span>
      <nav className="series-sidebar-list" aria-label="Page sections">
        <div className="series-sidebar-branch">
          <a
            className={`series-sidebar-link series-sidebar-top-link${activeId === 'providers' ? ' selected' : ''}`}
            href="#providers"
            aria-current={activeId === 'providers' ? 'location' : undefined}
            onClick={() => lockManualSelection('providers')}
          >
            <span className="series-sidebar-label">Providers &amp; variants</span>
            <span
              className="series-sidebar-count"
              title={`${routeCount} ${routeCount === 1 ? 'regional route' : 'regional routes'}`}
            >
              {routeCount}
            </span>
          </a>
          <div className="series-sidebar-sublist" role="group" aria-label="Variants">
            {variants.map((variant) => {
              const targetId = variantAnchorId(variant.id);
              const isActive = activeId === targetId;
              return (
                <a
                  key={variant.id}
                  href={`#${targetId}`}
                  className={`series-sidebar-link series-sidebar-variant${isActive ? ' selected' : ''}`}
                  aria-current={isActive ? 'location' : undefined}
                  onClick={() => lockManualSelection(targetId)}
                >
                  <span className="series-sidebar-variant-copy">
                    <strong>{variant.name}</strong>
                    <small>by {variant.creator}</small>
                  </span>
                  <span
                    className="series-sidebar-count"
                    title={`${variant.routeCount} ${variant.routeCount === 1 ? 'regional route' : 'regional routes'}`}
                  >
                    {variant.routeCount}
                  </span>
                </a>
              );
            })}
          </div>
        </div>

        <a
          className={`series-sidebar-link series-sidebar-top-link${activeId === 'connect' ? ' selected' : ''}`}
          href="#connect"
          aria-current={activeId === 'connect' ? 'location' : undefined}
          onClick={() => lockManualSelection('connect')}
        >
          <span className="series-sidebar-label">Connect &amp; API</span>
          <span className="series-sidebar-count">5 tabs</span>
        </a>

        <a
          className={`series-sidebar-link series-sidebar-top-link${activeId === 'about' ? ' selected' : ''}`}
          href="#about"
          aria-current={activeId === 'about' ? 'location' : undefined}
          onClick={() => lockManualSelection('about')}
        >
          <span className="series-sidebar-label">About this series</span>
        </a>
      </nav>
    </aside>
  );
}
