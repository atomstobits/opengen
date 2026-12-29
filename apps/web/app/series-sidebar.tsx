'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { webEditionClient } from '@opengen/web-edition/client';
import { VariantLink, useSeriesQuote } from './series-quote';
import { McpIcon } from './brand-icons';
import { trackClientEvent } from './edition-analytics';
import { buildLoginHref, useHeaderSession } from './header-session';
import {
  buildSeriesHeroSignedInState,
  buildSeriesHeroSignupState,
  isSeriesEstimateFreeOffer,
  resolveSeriesPlaygroundHref,
} from './series-signup-cta';
import { generationSignupLabel, signupLabel, SignupNote, usePublicSignup } from './signup-offer';
import { Icon } from './ui';

const MANUAL_LOCK_MS = 450;

function variantAnchorId(modelId: string): string {
  return `variant-${modelId.replaceAll('/', '-')}`;
}

export function SeriesSidebar({
  variants,
  exampleCount,
}: {
  exampleCount: number;
  variants: readonly { id: string; name: string }[];
}) {
  const { seriesId, modelId, operation, quote, lowest, openAgentSetup } = useSeriesQuote();
  const headerSession = useHeaderSession();
  const initialSignup = usePublicSignup();
  const promotionBanner = webEditionClient.usePromotionBanner?.() ?? null;
  const promotionsPending = webEditionClient.usePromotionsPending?.() ?? false;
  const matchOffer = webEditionClient.useRoutePromotionMatcher?.();
  const checkingAuthority = Boolean(headerSession?.checkingAuthority);
  const authenticated = Boolean(headerSession?.session?.authenticated && !checkingAuthority);
  const oidcDisabled = Boolean(headerSession?.session && !headerSession.session.oidcEnabled);
  const activeModelId = modelId;
  const activePlaygroundHref = resolveSeriesPlaygroundHref({
    modelId,
    operation,
    quote,
    matchOffer,
  });
  const currentModelHasFreeOffer = isSeriesEstimateFreeOffer({
    modelId,
    operation,
    quote,
    matchOffer,
  });
  const signupCta = buildSeriesHeroSignupState({
    edition: webEditionClient.edition,
    authenticated,
    checkingAuthority,
    oidcDisabled,
    apiKeyHref: buildLoginHref({ returnTo: '/app/keys' }),
    defaultSignupHref: buildLoginHref({ returnTo: activePlaygroundHref }),
    initialSignup,
    promotionBanner,
    promotionsPending,
    labels: {
      signup: signupLabel,
      generationSignup: generationSignupLabel,
      apiKey: 'Get free API key',
    },
  });
  const signedInCta = buildSeriesHeroSignedInState({
    edition: webEditionClient.edition,
    authenticated,
    checkingAuthority,
    playgroundHref: activePlaygroundHref,
    currentModelHasFreeOffer,
    promotionBanner,
    promotionsPending,
    balanceMicros: headerSession?.balance?.availableMicros ?? null,
    balanceStatus: headerSession?.balanceStatus ?? 'idle',
  });
  const sidebarSignupKey = signupCta.offer
    ? 'sign_up_free'
    : webEditionClient.edition === 'ee' && !oidcDisabled
      ? 'sign_up'
      : 'get_api_key';
  const validTargets = useMemo(
    () => [
      'estimate',
      ...variants.map((v) => variantAnchorId(v.id)),
      ...(exampleCount ? ['examples'] : []),
      'connect',
      'about',
    ],
    [variants, exampleCount],
  );
  const [activeId, setActiveId] = useState('estimate');
  const manualLockUntilRef = useRef<number>(0);
  const lockReconcileTimerRef = useRef<number | null>(null);
  const visibleIdsRef = useRef<Set<string>>(new Set());

  const reconcileFromVisible = useCallback(() => {
    if (Date.now() < manualLockUntilRef.current || visibleIdsRef.current.size === 0) return;
    const nextActive = validTargets.find((id) => visibleIdsRef.current.has(id));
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

  function jump(id: string, label: string, icon: React.ReactNode) {
    return (
      <a
        href={'#' + id}
        className={'series-sidebar-link' + (activeId === id ? ' selected' : '')}
        aria-current={activeId === id ? 'location' : undefined}
        onClick={() => lockManualSelection(id)}
      >
        {icon}
        {label}
      </a>
    );
  }
  return (
    <aside className="series-sidebar" aria-label="Series navigation">
      <span className="series-sidebar-heading">On this page</span>
      <nav className="series-sidebar-list" aria-label="Page sections">
        {jump(
          'estimate',
          lowest ? 'Quick estimate' : 'Pricing details',
          <Icon name="activity" size={16} />,
        )}
        <a className="series-index-title" href="#providers">
          Variant pricing <small>From</small>
        </a>
        <div className="series-sidebar-sublist" role="group" aria-label="Variants">
          {variants.map((v) => (
            <VariantLink
              key={v.id}
              id={v.id}
              name={v.name}
              active={activeId === variantAnchorId(v.id)}
              onClick={() => lockManualSelection(variantAnchorId(v.id))}
            />
          ))}
        </div>
        {lowest && (
          <p>
            Lowest estimates per variant.{' '}
            {variants.length > 1 ? 'Select a variant to see its providers.' : ''}
          </p>
        )}
        {exampleCount > 0 && jump('examples', 'Examples', <Icon name="grid" size={16} />)}
        {jump('connect', 'MCP & API', <McpIcon size={16} />)}
        {jump('about', 'About', <Icon name="layers" size={16} />)}
      </nav>
      {!checkingAuthority && (
        <div className="series-sidebar-cta" data-testid="series-sidebar-cta">
          {signupCta.visible ? (
            <>
              <a
                className="button button-dark series-sidebar-primary"
                href={signupCta.href}
                rel={signupCta.nofollow ? 'nofollow' : undefined}
                data-testid="series-sidebar-signup"
                onClick={() =>
                  trackClientEvent('series_cta_clicked', {
                    cta: sidebarSignupKey,
                    surface: 'sidebar',
                    series_id: seriesId ?? activeModelId,
                    model_id: activeModelId,
                    signed_in: false,
                  })
                }
              >
                {signupCta.label} <Icon name="arrow" size={14} />
              </a>
              <button
                type="button"
                className="button button-outline series-sidebar-secondary"
                aria-haspopup="dialog"
                data-testid="series-sidebar-connect-mcp"
                onClick={(event) => {
                  trackClientEvent('series_cta_clicked', {
                    cta: 'connect_mcp',
                    surface: 'sidebar',
                    series_id: seriesId ?? activeModelId,
                    model_id: activeModelId,
                    signed_in: false,
                  });
                  openAgentSetup(event.currentTarget, false, 'workspace');
                }}
              >
                <McpIcon size={14} />
                Connect Claude / ChatGPT
              </button>
              {signupCta.showSignupNote && <SignupNote offer={signupCta.offer} />}
            </>
          ) : signedInCta.visible ? (
            <>
              <a
                className="button button-dark series-sidebar-primary"
                href={signedInCta.primaryHref}
                rel="nofollow"
                data-testid="series-sidebar-playground"
                onClick={() =>
                  trackClientEvent('series_cta_clicked', {
                    cta: signedInCta.primaryCtaKey,
                    surface: 'sidebar',
                    series_id: seriesId ?? activeModelId,
                    model_id: activeModelId,
                    signed_in: true,
                  })
                }
              >
                {signedInCta.primaryLabel} <Icon name="arrow" size={14} />
              </a>
              <button
                type="button"
                className="button button-outline series-sidebar-secondary"
                aria-haspopup="dialog"
                data-testid="series-sidebar-connect-mcp"
                onClick={(event) => {
                  trackClientEvent('series_cta_clicked', {
                    cta: 'connect_mcp',
                    surface: 'sidebar',
                    series_id: seriesId ?? activeModelId,
                    model_id: activeModelId,
                    signed_in: true,
                  });
                  openAgentSetup(event.currentTarget, false, 'workspace');
                }}
              >
                <McpIcon size={14} />
                Connect Claude / ChatGPT
              </button>
              {signedInCta.noteKind === 'free_other' && signedInCta.freeOfferHref && (
                <span className="generation-signup-note">
                  <a
                    className="series-hero-note-link"
                    href={signedInCta.freeOfferHref}
                    rel="nofollow"
                    title={signedInCta.freeOfferHeadline ?? undefined}
                    onClick={() =>
                      trackClientEvent('series_cta_clicked', {
                        cta: 'open_free_playground',
                        surface: 'sidebar',
                        series_id: seriesId ?? activeModelId,
                        model_id: activeModelId,
                        signed_in: true,
                      })
                    }
                  >
                    {signedInCta.freeRemainingUnits} free{' '}
                    {signedInCta.freeRemainingUnits === 1 ? 'generation' : 'generations'} ready →
                  </a>
                </span>
              )}
            </>
          ) : null}
        </div>
      )}
    </aside>
  );
}
