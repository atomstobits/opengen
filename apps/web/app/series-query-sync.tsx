'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { canonicalModelId, operationOrder } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import { useAgentSetup } from './agent-setup';
import { McpIcon } from './brand-icons';
import { buildLoginHref, useHeaderSession } from './header-session';
import { buildSeriesHeroSignupState } from './series-signup-cta';
import { generationSignupLabel, signupLabel, SignupNote, usePublicSignup } from './signup-offer';
import { Icon } from './ui';
import { webEditionClient } from '@opengen/web-edition/client';

// Undefined means the page is showing the automatic family default.
export const SelectedVariantContext = createContext<string | undefined>(undefined);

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
    let lastSearch: string | undefined;
    const sync = (event?: Event) => {
      const { hash, search } = window.location;
      // Existing links in the operation guides use a section anchor.
      const anchored = validModelIds.find((id) => hash === '#variant-' + id.replaceAll('/', '-'));
      // Going back from a variant anchor to the original URL restores the
      // query pin. Ordinary section jumps such as #connect keep the live choice.
      if (!anchored && lastSearch === search && (hash || event?.type !== 'popstate')) return;
      lastSearch = search;
      const raw = new URLSearchParams(search).get('variant')?.trim();
      const canonical = raw ? canonicalModelId(raw) : undefined;
      setSelectedVariant(
        anchored ?? (canonical && validModelIds.includes(canonical) ? canonical : undefined),
      );
    };
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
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
  const initialSignup = usePublicSignup();
  const setup = useAgentSetup();
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const authenticated = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const cta = buildSeriesHeroSignupState({
    edition: webEditionClient.edition,
    authenticated,
    checkingAuthority,
    oidcDisabled,
    apiKeyHref: buildLoginHref({ returnTo: '/app/keys' }),
    defaultSignupHref: buildLoginHref({ returnTo: '/playground' }),
    initialSignup,
    promotionBanner,
    promotionsPending,
    labels: {
      signup: signupLabel,
      generationSignup: generationSignupLabel,
      apiKey: 'Get free API key',
    },
  });
  return (
    <div className="series-hero-cta" aria-hidden={!cta.visible || undefined}>
      {cta.visible && (
        <>
          <a
            className="button button-dark series-signup-cta"
            href={cta.href}
            rel={cta.nofollow ? 'nofollow' : undefined}
            data-testid="series-hero-reassurance"
          >
            {cta.label} <Icon name="arrow" size={16} />
          </a>
          <button
            type="button"
            className="button button-outline series-connect-cta"
            aria-haspopup="dialog"
            data-testid="series-hero-connect-mcp"
            onClick={(event) => setup.open(event.currentTarget, false, 'workspace')}
          >
            <McpIcon size={15} />
            Connect Claude / ChatGPT
          </button>
          {cta.showSignupNote && <SignupNote offer={cta.offer} />}
        </>
      )}
      {setup.dialog}
    </div>
  );
}

export function SeriesWalkthroughCallout({
  firstFrameModelIds,
  selectedVariant: initialVariant,
}: {
  firstFrameModelIds: readonly string[];
  selectedVariant?: string;
}) {
  const liveSelection = useContext(SelectedVariantContext);
  const selectedVariant = liveSelection ?? initialVariant;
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
