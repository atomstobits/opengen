'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import { canonicalModelId, operationOrder } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import { buildLoginHref, useHeaderSession } from './header-session';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Resolves an optional `?variant=` query parameter from `window.location.search`
 * after hydration without forcing the Next.js route out of static/ISR caching.
 */
export function useSelectedVariantParam(
  validModelIds: readonly string[],
  initialVariant?: string,
): string | undefined {
  const [selectedVariant, setSelectedVariant] = useState<string | undefined>(initialVariant);

  useIsomorphicLayoutEffect(() => {
    if (initialVariant !== undefined || typeof window === 'undefined') return;
    const sync = () => {
      const raw = new URLSearchParams(window.location.search).get('variant')?.trim();
      if (!raw) {
        setSelectedVariant(undefined);
        return;
      }
      const canonical = canonicalModelId(raw);
      setSelectedVariant(validModelIds.includes(canonical) ? canonical : undefined);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [initialVariant, validModelIds]);

  return selectedVariant;
}

/**
 * Resolves an optional `?operation=` query parameter from `window.location.search`
 * after hydration without forcing the Next.js route out of static/ISR caching.
 */
export function useSelectedOperationParam(initialOperation?: Operation): Operation | undefined {
  const [selectedOperation, setSelectedOperation] = useState<Operation | undefined>(
    initialOperation,
  );

  useIsomorphicLayoutEffect(() => {
    if (initialOperation !== undefined || typeof window === 'undefined') return;
    const sync = () => {
      const raw = new URLSearchParams(window.location.search).get('operation')?.trim();
      if (raw && (operationOrder as readonly string[]).includes(raw)) {
        setSelectedOperation(raw as Operation);
      } else {
        setSelectedOperation(undefined);
      }
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [initialOperation]);

  return selectedOperation;
}

export function SeriesSignup() {
  const headerSession = useHeaderSession();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const signedIn = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const showSignupIngress = !signedIn && !checkingAuthority;
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const apiKeyHref = oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });
  if (!showSignupIngress) return null;
  return (
    <a
      href={apiKeyHref}
      rel={apiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined}
      data-testid="series-hero-reassurance"
    >
      Get free API key ↗
    </a>
  );
}

export function SeriesWalkthroughCallout({
  validModelIds,
  firstFrameModelIds,
  selectedVariant: initialVariant,
}: {
  validModelIds: readonly string[];
  firstFrameModelIds: readonly string[];
  selectedVariant?: string;
}) {
  const selectedVariant = useSelectedVariantParam(validModelIds, initialVariant);
  const visible = selectedVariant
    ? firstFrameModelIds.includes(selectedVariant)
    : firstFrameModelIds.length > 0;
  if (!visible) return null;
  return (
    <p>
      Working with a reference image?{' '}
      <a href="/docs/guides/image-to-video">Follow the image-to-video walkthrough</a> for private
      uploads, model inspection, generation and retrieval.
    </p>
  );
}
