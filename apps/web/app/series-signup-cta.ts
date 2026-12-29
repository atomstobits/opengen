import type { Operation } from '@media-router/contracts';
import type { PublicSignup, WebPromotionBannerSummary } from './edition-contract';
import { playgroundHref, samplePlaygroundHref } from './links';
import { playgroundRoute, type Estimate } from './series-estimates';

export interface SeriesHeroSignupLabels {
  readonly signup: string;
  readonly generationSignup: string;
  readonly apiKey: string;
}

export interface SeriesHeroSignupInput {
  readonly edition: 'oss' | 'ee';
  readonly authenticated: boolean;
  readonly checkingAuthority: boolean;
  readonly oidcDisabled: boolean;
  readonly apiKeyHref: string;
  readonly defaultSignupHref: string;
  readonly initialSignup?: PublicSignup;
  readonly promotionBanner: WebPromotionBannerSummary | null;
  readonly promotionsPending: boolean;
  readonly labels: SeriesHeroSignupLabels;
}

export interface SeriesHeroSignupState {
  readonly visible: boolean;
  readonly label: string;
  readonly href: string;
  readonly nofollow: boolean;
  readonly offer: WebPromotionBannerSummary | null;
  readonly showSignupNote: boolean;
}

function isActiveGenerationOffer(
  banner: WebPromotionBannerSummary | null | undefined,
): banner is WebPromotionBannerSummary & { freeQuotaLimit: number } {
  return Boolean(banner?.requiresSignUp && (banner.freeQuotaLimit ?? 0) > 0);
}

/**
 * Resolves the above-the-fold free sign-up CTA state for `/[provider]/[series]` pages.
 * Keeps OSS on `Get free API key`, upgrades hosted EE to the active free-generations offer
 * with `No card needed` note (zero-CLS via SSR `PublicSignupBoundary`), and hides once signed in.
 */
export function buildSeriesHeroSignupState(input: SeriesHeroSignupInput): SeriesHeroSignupState {
  if (input.checkingAuthority || input.authenticated) {
    return {
      visible: false,
      label: '',
      href: '',
      nofollow: false,
      offer: null,
      showSignupNote: false,
    };
  }

  if (input.edition !== 'ee' || input.oidcDisabled) {
    const href = input.oidcDisabled ? '/app/keys' : input.apiKeyHref;
    return {
      visible: true,
      label: input.labels.apiKey,
      href,
      nofollow: href.startsWith('/auth/login'),
      offer: null,
      showSignupNote: false,
    };
  }

  // Match HomeSignup / PricingHeroActions: only the initial lookup may use the anonymous
  // SSR snapshot; an explicit negative result from live `/api/promotions` must win.
  const candidate = input.promotionsPending ? input.initialSignup?.offer : input.promotionBanner;
  const offer = isActiveGenerationOffer(candidate) ? candidate : null;
  const previewFallbackHref = input.initialSignup?.href?.startsWith('https://')
    ? input.initialSignup.href
    : undefined;
  const href =
    offer?.ctaHref ?? previewFallbackHref ?? input.defaultSignupHref ?? input.initialSignup?.href;
  return {
    visible: true,
    label: offer ? input.labels.generationSignup : input.labels.signup,
    href,
    nofollow: href.startsWith('/auth/login'),
    offer,
    showSignupNote: true,
  };
}

/**
 * Resolves the Playground target URL for series CTAs, honoring a non-default selected
 * `operation` (such as `?operation=image-to-video`) instead of silently falling back
 * to the default text-only sample quote.
 */
export function resolveSeriesPlaygroundHref({
  modelId,
  operation,
  quote,
  matchOffer,
}: {
  modelId: string;
  operation?: Operation;
  quote?: Estimate;
  matchOffer?: Parameters<typeof playgroundRoute>[1];
}): string {
  const matchingQuote = quote && quote.model.id === modelId ? quote : undefined;
  if (operation && (!matchingQuote || operation !== matchingQuote.model.operation)) {
    return playgroundHref(modelId, undefined, operation);
  }
  if (matchingQuote) {
    return samplePlaygroundHref(
      matchingQuote.model.id,
      playgroundRoute(matchingQuote, matchOffer).id,
      matchingQuote.model.operation,
      matchingQuote.preset,
    );
  }
  return playgroundHref(modelId, undefined, operation);
}
