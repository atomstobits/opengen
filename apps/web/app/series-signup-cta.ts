import type { Operation } from '@media-router/contracts';
import type { PublicSignup, WebPromotionBannerSummary } from './edition-contract';
import { playgroundHref, samplePlaygroundHref } from './links';
import { matchEstimateOffer, playgroundRoute, type Estimate } from './series-estimates';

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

export interface SeriesHeroSignedInInput {
  readonly edition: 'oss' | 'ee';
  readonly authenticated: boolean;
  readonly checkingAuthority: boolean;
  readonly playgroundHref: string;
  readonly currentModelHasFreeOffer: boolean;
  readonly promotionBanner: WebPromotionBannerSummary | null;
  readonly promotionsPending: boolean;
  readonly balanceMicros: number | null;
  readonly balanceStatus: 'idle' | 'loading' | 'ready' | 'unavailable';
}

export type SeriesHeroSignedInNoteKind =
  'free_current' | 'free_other' | 'zero_balance' | 'standard' | 'none';

export interface SeriesHeroSignedInState {
  readonly visible: boolean;
  readonly primaryLabel: string;
  readonly primaryHref: string;
  readonly primaryCtaKey: 'open_playground' | 'open_free_playground';
  readonly showNoteSlot: boolean;
  readonly noteKind: SeriesHeroSignedInNoteKind;
  readonly freeRemainingUnits: number;
  readonly freeOfferHref: string | null;
  readonly freeOfferHeadline: string | null;
  readonly billingHref: string;
}

const BLOCKED_OFFER_HREF_PREFIX = /^\/(?:api|auth|oauth|webhooks|v1|mcp|\.well-known)(?:\/|$)/i;

function isActiveGenerationOffer(
  banner: WebPromotionBannerSummary | null | undefined,
): banner is WebPromotionBannerSummary & { freeQuotaLimit: number } {
  return Boolean(banner?.requiresSignUp && (banner.freeQuotaLimit ?? 0) > 0);
}

/**
 * Validates that a signed-in promotion CTA destination is a safe same-origin relative path
 * outside auth/API prefixes.
 */
export function resolveSafeSeriesOfferHref(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    /[\u0000-\u001f\u007f\\\t\n\r]/.test(trimmed)
  ) {
    return null;
  }
  const pathname = trimmed.split(/[?#]/)[0] ?? '';
  if (/%(?:2f|5c|00|2e)/i.test(pathname)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'https://opengen.invalid');
  } catch {
    return null;
  }
  if (
    parsed.origin !== 'https://opengen.invalid' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== pathname
  ) {
    return null;
  }
  if (BLOCKED_OFFER_HREF_PREFIX.test(parsed.pathname)) return null;
  return trimmed;
}

/**
 * Returns true when the currently selected series model/operation has an active signed-in
 * free-generations promotion with remaining quota.
 */
export function isSeriesEstimateFreeOffer({
  modelId,
  operation,
  quote,
  matchOffer,
}: {
  modelId: string;
  operation?: Operation;
  quote?: Estimate;
  matchOffer?: Parameters<typeof playgroundRoute>[1];
}): boolean {
  const matchingQuote = quote && quote.model.id === modelId ? quote : undefined;
  if (!matchingQuote) return false;
  if (operation && operation !== matchingQuote.model.operation) return false;
  const matched = matchEstimateOffer(matchingQuote, matchOffer);
  return Boolean(matched?.kind === 'free-generations' && (matched.remainingFreeUnits ?? 0) > 0);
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
 * Resolves the above-the-fold signed-in hero CTA state for `/[provider]/[series]` pages so
 * authenticated visitors keep the same visual footprint (preventing Mobile & Desktop CLS when
 * anonymous ISR HTML hydrates into a signed-in session) and get an immediate Playground /
 * free-generations / BYOK path without hitting a bare `$0.00` wall.
 */
export function buildSeriesHeroSignedInState(
  input: SeriesHeroSignedInInput,
): SeriesHeroSignedInState {
  const billingHref = `/billing?topup=1&returnTo=${encodeURIComponent(input.playgroundHref)}`;
  if (input.checkingAuthority || !input.authenticated) {
    return {
      visible: false,
      primaryLabel: '',
      primaryHref: '',
      primaryCtaKey: 'open_playground',
      showNoteSlot: false,
      noteKind: 'none',
      freeRemainingUnits: 0,
      freeOfferHref: null,
      freeOfferHeadline: null,
      billingHref,
    };
  }

  const freeRemainingUnits =
    input.promotionBanner &&
    !input.promotionBanner.requiresSignUp &&
    typeof input.promotionBanner.freeRemainingUnits === 'number' &&
    Number.isFinite(input.promotionBanner.freeRemainingUnits) &&
    input.promotionBanner.freeRemainingUnits > 0
      ? Math.trunc(input.promotionBanner.freeRemainingUnits)
      : 0;
  const freeOfferHref =
    freeRemainingUnits > 0 ? resolveSafeSeriesOfferHref(input.promotionBanner?.ctaHref) : null;
  const freeOfferHeadline =
    freeRemainingUnits > 0 && typeof input.promotionBanner?.headline === 'string'
      ? input.promotionBanner.headline.trim() || null
      : null;

  const isFreeOnCurrentModel = freeRemainingUnits > 0 && input.currentModelHasFreeOffer;
  const showNoteSlot = input.edition === 'ee';
  let noteKind: SeriesHeroSignedInNoteKind = 'none';
  if (showNoteSlot) {
    if (isFreeOnCurrentModel) {
      noteKind = 'free_current';
    } else if (freeRemainingUnits > 0 && freeOfferHref) {
      noteKind = 'free_other';
    } else if (
      input.balanceStatus === 'ready' &&
      input.balanceMicros === 0 &&
      !input.promotionsPending
    ) {
      noteKind = 'zero_balance';
    } else {
      noteKind = 'standard';
    }
  }

  return {
    visible: true,
    primaryLabel: isFreeOnCurrentModel ? 'Generate free in Playground' : 'Open in Playground',
    primaryHref: input.playgroundHref,
    primaryCtaKey: isFreeOnCurrentModel ? 'open_free_playground' : 'open_playground',
    showNoteSlot,
    noteKind,
    freeRemainingUnits,
    freeOfferHref,
    freeOfferHeadline,
    billingHref,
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
