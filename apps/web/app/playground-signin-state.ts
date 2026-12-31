import type { Catalog } from '@media-router/contracts';
import { canonicalModelId } from '@media-router/contracts';
import type { WebPromotionBannerSummary } from './edition-contract';

export type PlaygroundSignInSource =
  | 'playground_cta'
  | 'playground_shortcut'
  | 'playground_gate'
  | 'playground_banner_cta'
  | 'playground_banner_google'
  | 'playground_google_direct'
  | 'playground_modal_google'
  | 'playground_modal_github'
  | 'playground_modal_email_fallback'
  | 'playground_modal_verify_fallback'
  | 'playground_modal_fallback';

export interface PlaygroundSignInAuthProviders {
  readonly oidc: boolean;
  readonly oidcLabel?: string;
  readonly github: boolean;
  readonly emailOtp: boolean;
}

export interface PlaygroundSignInLabels {
  readonly signup: string;
  readonly generationSignup: string;
}

export interface PlaygroundSignInPresentationInput {
  readonly billingEnabled: boolean;
  readonly hasDraft: boolean;
  readonly modelHasFreeOffer: boolean;
  readonly hasTeaser: boolean;
  readonly promotionBanner: WebPromotionBannerSummary | null | undefined;
  readonly authProviders?: PlaygroundSignInAuthProviders;
  readonly labels: PlaygroundSignInLabels;
}

export interface PlaygroundSignInPresentation {
  readonly ctaLabel: string;
  readonly signupOffer: WebPromotionBannerSummary | null;
  readonly secondarySignupPromo: WebPromotionBannerSummary | null;
  readonly draftSavedBadge: string | null;
  readonly reassurancePrefix: string;
  readonly draftLine: string;
  readonly methodsSummary: string | null;
}

export interface PlaygroundFreeOfferTarget {
  readonly href: string;
  readonly modelId: string | null;
  readonly modelName: string | null;
  readonly operation: string | null;
  readonly routeId: string | null;
}

export interface PlaygroundSignedOutBannerPresentation {
  readonly variant: 'free-model' | 'paid-model-hook';
  readonly eyebrow: string;
  readonly headline: string;
  readonly detail: string;
  readonly mobileHeadlineLead: string;
  readonly mobileHeadlineTail: string | null;
  readonly mobileDetail: string;
  readonly tryFreeHref: string | null;
  readonly tryFreeLabel: string | null;
  readonly mobileTryFreeLabel: string | null;
  readonly googleLabel: string | null;
  readonly secondaryAuthLabel: string | null;
  readonly offerModelName: string | null;
}

export interface InlineAuthEmbeddedWebview {
  readonly kind: 'android-webview' | 'ios-webview' | 'desktop-webview';
  readonly openUrl: string;
}

export interface InlineAuthBootstrap {
  readonly inline: true;
  readonly actionToken: string;
  readonly providers: PlaygroundSignInAuthProviders;
  readonly googleHref: string | null;
  readonly githubHref: string | null;
  readonly embeddedWebview: InlineAuthEmbeddedWebview | null;
}

export type InlineAuthStepResult =
  | {
      readonly step: 'verify';
      readonly maskedEmail: string;
      readonly displayEmail: string;
      readonly senderEmail: string | null;
      readonly verifyActionToken: string;
      readonly resent: boolean;
    }
  | {
      readonly step: 'authenticated';
      readonly returnTo: string | null;
    }
  | {
      readonly step: 'redirect';
      readonly redirectTo: string;
    };

function isActiveGenerationOffer(
  banner: WebPromotionBannerSummary | null | undefined,
): banner is WebPromotionBannerSummary & { freeQuotaLimit: number } {
  return Boolean(banner?.requiresSignUp && (banner.freeQuotaLimit ?? 0) > 0);
}

export function isSafeInternalPlaygroundHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (
    !trimmed.startsWith('/playground') ||
    trimmed.startsWith('//') ||
    /[\u0000-\u001f\u007f\\]/.test(trimmed)
  ) {
    return null;
  }
  const nextChar = trimmed.charAt('/playground'.length);
  if (nextChar && nextChar !== '?' && nextChar !== '/' && nextChar !== '#') {
    return null;
  }
  return trimmed;
}

export function isSafeInternalAuthPath(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    /[\u0000-\u001f\u007f\\]/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Resolves the safe internal `/playground?...` URL and canonical target model referenced by
 * an active promotion banner (handling both direct `/playground?...` and wrapped
 * `/auth/login?returnTo=%2Fplayground%3F...` hrefs without trusting external hosts).
 */
export function resolveFreeOfferPlaygroundTarget(
  offer: WebPromotionBannerSummary | null | undefined,
  catalog?: Pick<Catalog, 'models'>,
): PlaygroundFreeOfferTarget | null {
  if (!offer?.ctaHref) return null;
  let playgroundPath: string | null = isSafeInternalPlaygroundHref(offer.ctaHref);
  if (!playgroundPath) {
    try {
      const parsed = new URL(offer.ctaHref, 'https://opengen.invalid');
      if (parsed.pathname === '/auth/login') {
        playgroundPath = isSafeInternalPlaygroundHref(parsed.searchParams.get('returnTo'));
      } else if (parsed.origin === 'https://opengen.invalid') {
        playgroundPath = isSafeInternalPlaygroundHref(`${parsed.pathname}${parsed.search}`);
      }
    } catch {
      playgroundPath = null;
    }
  }
  if (!playgroundPath) return null;

  let modelId: string | null = null;
  let modelName: string | null = null;
  let operation: string | null = null;
  let routeId: string | null = null;
  try {
    const parsed = new URL(playgroundPath, 'https://opengen.invalid');
    const rawModel = parsed.searchParams.get('model');
    if (rawModel) {
      modelId = canonicalModelId(rawModel);
      modelName = catalog?.models.find((entry) => entry.id === modelId)?.name ?? null;
    }
    const rawOp = parsed.searchParams.get('operation')?.trim();
    if (rawOp) operation = rawOp;
    const rawRoute = parsed.searchParams.get('route')?.trim();
    if (rawRoute) routeId = rawRoute;
  } catch {
    modelId = null;
    modelName = null;
    operation = null;
    routeId = null;
  }
  return { href: playgroundPath, modelId, modelName, operation, routeId };
}

/**
 * Checks whether the currently selected Playground model, operation, and route are covered
 * by an active free-offer target (preventing free-generation copy on uncovered operations,
 * BYOK/direct billing, or pinned non-promoted provider routes).
 */
export function selectionMatchesFreeOfferTarget(
  target: PlaygroundFreeOfferTarget | null | undefined,
  selection: {
    readonly modelId: string;
    readonly operation?: string;
    readonly routeId?: string;
    readonly direct?: boolean;
  },
): boolean {
  if (!target?.modelId || selection.direct) return false;
  if (target.modelId !== selection.modelId) return false;
  if (target.operation && selection.operation && target.operation !== selection.operation) {
    return false;
  }
  if (target.routeId && selection.routeId && target.routeId !== selection.routeId) {
    return false;
  }
  return true;
}

function inferOfferModelName(
  offer: WebPromotionBannerSummary,
  target: PlaygroundFreeOfferTarget | null,
): string | null {
  if (target?.modelName) return target.modelName;
  const match = offer.headline.match(/free\s+(.+?)\s+(?:generations?|runs?)/i);
  const extracted = match?.[1]?.replace(/\s*·\s*Official.*$/i, '').trim();
  return extracted || null;
}

/**
 * Formats enabled sign-in providers into a concise human-readable trust line
 * (e.g. "Google, GitHub, or Email") while never advertising disabled methods.
 */
export function formatAuthMethodsSummary(
  authProviders?: PlaygroundSignInAuthProviders,
): string | null {
  if (!authProviders) return null;
  const methods: string[] = [];
  if (authProviders.oidc) {
    const label = authProviders.oidcLabel?.trim();
    methods.push(label || 'SSO');
  }
  if (authProviders.github) methods.push('GitHub');
  if (authProviders.emailOtp) methods.push('Email');
  if (methods.length === 0) return null;
  if (methods.length === 1) return methods[0]!;
  if (methods.length === 2) return `${methods[0]} or ${methods[1]}`;
  return `${methods.slice(0, -1).join(', ')}, or ${methods.at(-1)}`;
}

/**
 * Resolves the signed-out Playground CTA, offer note, and reassurance card copy.
 * Keeps the primary CTA honest about whether the currently selected model itself is free,
 * while surfacing active new-account starter offers in SignupNote & callout across all models.
 */
export function buildPlaygroundSignInPresentation(
  input: PlaygroundSignInPresentationInput,
): PlaygroundSignInPresentation {
  const activeOffer = isActiveGenerationOffer(input.promotionBanner) ? input.promotionBanner : null;
  const ctaLabel = input.modelHasFreeOffer
    ? activeOffer
      ? input.labels.generationSignup
      : 'Generate free'
    : input.billingEnabled
      ? input.labels.signup
      : 'Sign up to generate';

  return {
    ctaLabel,
    signupOffer: activeOffer,
    secondarySignupPromo: !input.hasTeaser && activeOffer ? activeOffer : null,
    draftSavedBadge: input.hasDraft ? 'Draft saved' : null,
    reassurancePrefix: input.billingEnabled
      ? 'No subscription · Pay as you go'
      : '0% markup on official routes',
    draftLine: input.hasDraft
      ? 'Your current draft is saved through sign-in.'
      : 'Keep your draft through sign-in.',
    methodsSummary: formatAuthMethodsSummary(input.authProviders),
  };
}

/**
 * Builds the above-the-fold signed-out Playground conversion banner so both bare `/playground`
 * (free starter model) and deep-linked paid models surface the free starter offer immediately
 * without waiting below the sticky pricing footer.
 */
export function buildPlaygroundSignedOutBanner(input: {
  readonly modelId: string;
  readonly modelName: string;
  readonly operation?: string;
  readonly routeId?: string;
  readonly direct?: boolean;
  readonly billingEnabled: boolean;
  readonly modelHasFreeOffer: boolean;
  readonly promotionBanner: WebPromotionBannerSummary | null | undefined;
  readonly authProviders?: PlaygroundSignInAuthProviders;
  readonly catalog?: Pick<Catalog, 'models'>;
}): PlaygroundSignedOutBannerPresentation | null {
  const activeOffer = isActiveGenerationOffer(input.promotionBanner) ? input.promotionBanner : null;
  if (!activeOffer) return null;

  const target = resolveFreeOfferPlaygroundTarget(activeOffer, input.catalog);
  const offerModelName = inferOfferModelName(activeOffer, target);
  const count = activeOffer.freeQuotaLimit;
  const runNoun = count === 1 ? 'run' : 'runs';
  const genNoun = count === 1 ? 'GENERATION' : 'GENERATIONS';
  const onFreeModel =
    input.modelHasFreeOffer ||
    selectionMatchesFreeOfferTarget(target, {
      modelId: input.modelId,
      ...(input.operation !== undefined ? { operation: input.operation } : {}),
      ...(input.routeId !== undefined ? { routeId: input.routeId } : {}),
      ...(input.direct !== undefined ? { direct: input.direct } : {}),
    });

  const hasOidc = Boolean(input.authProviders?.oidc);
  const oidcLabel = input.authProviders?.oidcLabel?.trim() || 'SSO';
  const googleLabel = hasOidc ? `Continue with ${oidcLabel}` : null;
  const otherMethods: string[] = [];
  if (input.authProviders?.github) otherMethods.push('GitHub');
  if (input.authProviders?.emailOtp) otherMethods.push('Email');
  const secondaryAuthLabel = otherMethods.length > 0 ? otherMethods.join(' · ') : null;
  const methodsSummary = formatAuthMethodsSummary(input.authProviders);

  if (onFreeModel) {
    const methodPart = methodsSummary ? `1-click ${methodsSummary} sign-up` : 'Free account';
    return {
      variant: 'free-model',
      eyebrow: `${count} FREE ${genNoun}`,
      headline: `Try ${input.modelName} free — no card needed`,
      detail: `${methodPart} · Your prompt stays loaded · ${input.billingEnabled ? 'Pay as you go after free quota' : '0% markup on official routes'}`,
      mobileHeadlineLead: `${count} free ${input.modelName} ${runNoun}`,
      mobileHeadlineTail: '— no card needed',
      mobileDetail: 'Sign up free · Draft saved here',
      tryFreeHref: null,
      tryFreeLabel: null,
      mobileTryFreeLabel: null,
      googleLabel,
      secondaryAuthLabel,
      offerModelName: input.modelName,
    };
  }

  const freeHookName = offerModelName ?? 'starter';
  const freeHookPhrase = `${count} free ${freeHookName} ${runNoun}`;
  return {
    variant: 'paid-model-hook',
    eyebrow: 'FREE STARTER OFFER',
    headline: `Sign up free — includes ${freeHookPhrase} + pay-as-you-go ${input.modelName}`,
    detail: `No subscription · 0% markup · Your ${input.modelName} prompt & settings stay loaded in this tab`,
    mobileHeadlineLead: freeHookPhrase,
    mobileHeadlineTail: `+ pay-as-you-go ${input.modelName}`,
    mobileDetail: 'Sign up free · No card · Draft saved here',
    tryFreeHref: target?.href ?? null,
    tryFreeLabel: offerModelName ? `Try ${offerModelName} free` : 'Try free model',
    mobileTryFreeLabel: 'Try free',
    googleLabel,
    secondaryAuthLabel,
    offerModelName,
  };
}

export function parseInlineAuthBootstrapResponse(payload: unknown): InlineAuthBootstrap | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as Record<string, unknown>;
  if (raw.inline !== true || typeof raw.actionToken !== 'string' || !raw.actionToken) return null;
  const providersRaw = raw.providers;
  if (!providersRaw || typeof providersRaw !== 'object') return null;
  const p = providersRaw as Record<string, unknown>;
  const providers: PlaygroundSignInAuthProviders = {
    oidc: p.oidc === true,
    ...(typeof p.oidcLabel === 'string' && p.oidcLabel.trim()
      ? { oidcLabel: p.oidcLabel.trim() }
      : {}),
    github: p.github === true,
    emailOtp: p.emailOtp === true,
  };
  const googleHref =
    typeof raw.googleHref === 'string' && raw.googleHref.startsWith('/auth/start/')
      ? isSafeInternalAuthPath(raw.googleHref)
      : null;
  const githubHref =
    typeof raw.githubHref === 'string' && raw.githubHref.startsWith('/auth/start/')
      ? isSafeInternalAuthPath(raw.githubHref)
      : null;

  let embeddedWebview: InlineAuthEmbeddedWebview | null = null;
  if (raw.embeddedWebview && typeof raw.embeddedWebview === 'object') {
    const wv = raw.embeddedWebview as Record<string, unknown>;
    if (
      (wv.kind === 'android-webview' ||
        wv.kind === 'ios-webview' ||
        wv.kind === 'desktop-webview') &&
      typeof wv.openUrl === 'string' &&
      wv.openUrl.startsWith('https://')
    ) {
      embeddedWebview = { kind: wv.kind, openUrl: wv.openUrl };
    }
  }

  return {
    inline: true,
    actionToken: raw.actionToken,
    providers,
    googleHref,
    githubHref,
    embeddedWebview,
  };
}

export function parseInlineAuthStepResponse(payload: unknown): InlineAuthStepResult | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as Record<string, unknown>;
  if (raw.step === 'verify') {
    if (
      typeof raw.maskedEmail !== 'string' ||
      typeof raw.displayEmail !== 'string' ||
      typeof raw.verifyActionToken !== 'string' ||
      !raw.verifyActionToken
    ) {
      return null;
    }
    return {
      step: 'verify',
      maskedEmail: raw.maskedEmail,
      displayEmail: raw.displayEmail,
      senderEmail: typeof raw.senderEmail === 'string' ? raw.senderEmail : null,
      verifyActionToken: raw.verifyActionToken,
      resent: raw.resent === true,
    };
  }
  if (raw.step === 'authenticated') {
    return {
      step: 'authenticated',
      returnTo: isSafeInternalAuthPath(typeof raw.returnTo === 'string' ? raw.returnTo : null),
    };
  }
  if (raw.step === 'redirect') {
    const redirectTo = isSafeInternalAuthPath(
      typeof raw.redirectTo === 'string' ? raw.redirectTo : null,
    );
    if (!redirectTo) return null;
    return { step: 'redirect', redirectTo };
  }
  return null;
}
