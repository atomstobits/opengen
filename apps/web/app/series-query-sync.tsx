'use client';

import { useEffect, useLayoutEffect, useState } from 'react';
import { canonicalModelId, operationOrder } from '@media-router/contracts/route-helpers';
import type { Operation } from '@media-router/contracts';
import { buildLoginHref, useHeaderSession } from './header-session';
import { playgroundHref } from './links';
import { TryActionGroup } from './route-try-menu';
import { Icon } from './ui';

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

export function SeriesHeroActions({
  defaultModelId,
  validModelIds,
  defaultOperationByModel,
  agentPromptByModel,
  modelNamesById,
  selectedVariant: initialVariant,
}: {
  defaultModelId: string;
  validModelIds: readonly string[];
  defaultOperationByModel: Readonly<Record<string, Operation>>;
  agentPromptByModel: Readonly<Record<string, string>>;
  modelNamesById?: Readonly<Record<string, string>>;
  selectedVariant?: string;
}) {
  const headerSession = useHeaderSession();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const signedIn = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const showSignupIngress = !signedIn && !checkingAuthority;
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const apiKeyHref = oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });
  const selectedVariant = useSelectedVariantParam(validModelIds, initialVariant);
  const heroModelId = selectedVariant ?? defaultModelId;
  const heroOperation = defaultOperationByModel[heroModelId];
  const heroModelName = modelNamesById?.[heroModelId] ?? heroModelId.split('/')[1] ?? heroModelId;

  return (
    <div className="series-hero-conversion">
      <div className="series-hero-actions">
        {showSignupIngress && (
          <a
            className="button button-dark series-api-key-action"
            href={apiKeyHref}
            rel={apiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined}
          >
            <Icon name="key" size={14} />
            <span>Get free API key</span>
            <Icon name="arrow" size={14} />
          </a>
        )}
        <TryActionGroup
          alwaysVisible
          layout="inline"
          size="hero"
          playgroundTone={showSignupIngress ? 'default' : 'primary'}
          headerLabel="Try"
          groupAriaLabel={`Try ${heroModelName}`}
          modelId={heroModelId}
          operation={heroOperation}
          agentPrompt={agentPromptByModel[heroModelId]}
          playgroundHref={playgroundHref(heroModelId)}
          playgroundLabel="Playground"
          playgroundAriaLabel="Open playground"
        />
        <a className="series-connect-anchor" href="#connect">
          <Icon name="code" size={15} />
          <span>Connect &amp; API</span>
          <span aria-hidden="true">↓</span>
        </a>
      </div>
      {showSignupIngress && (
        <p className="series-hero-reassurance" data-testid="series-hero-reassurance">
          Free account · 0% OpenGen markup · Pay as you go or free BYOK
        </p>
      )}
    </div>
  );
}

export function SeriesPricingCta({
  defaultModelId,
  providerCount,
  lowestPriceLabel,
  savingsPercentOff,
}: {
  defaultModelId: string;
  providerCount: number;
  lowestPriceLabel?: string | null;
  savingsPercentOff?: number | null;
}) {
  const headerSession = useHeaderSession();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const signedIn = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  if (signedIn || checkingAuthority) return null;

  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const apiKeyHref = oidcDisabled ? '/app/keys' : buildLoginHref({ returnTo: '/app/keys' });
  const providerCopy =
    providerCount === 1
      ? 'One API key for direct provider access'
      : `One API key for all ${providerCount} providers`;

  return (
    <div className="series-pricing-cta-bar" data-testid="series-pricing-cta">
      <div className="series-pricing-cta-copy">
        {lowestPriceLabel && (
          <div className="series-pricing-cta-headline">
            <span className="series-pricing-cta-label">Lowest published rate</span>
            <strong className="series-pricing-cta-rate">{lowestPriceLabel}</strong>
            {typeof savingsPercentOff === 'number' && savingsPercentOff > 0 && (
              <span className="cheapest-tag">Up to {savingsPercentOff}% off</span>
            )}
          </div>
        )}
        <p className="series-pricing-cta-sub">
          {providerCopy} · 0% OpenGen markup · No subscription
        </p>
      </div>
      <div className="series-pricing-cta-actions">
        <a
          className="button button-dark button-sm"
          href={apiKeyHref}
          rel={apiKeyHref.startsWith('/auth/login') ? 'nofollow' : undefined}
        >
          Get free API key <Icon name="arrow" size={14} />
        </a>
        <a className="button button-outline button-sm" href={playgroundHref(defaultModelId)}>
          <Icon name="play" size={12} />
          <span>Playground</span>
        </a>
      </div>
    </div>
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
