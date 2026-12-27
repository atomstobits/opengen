import type { WebPromotionBannerSummary } from './edition-contract';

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

function isActiveGenerationOffer(
  banner: WebPromotionBannerSummary | null | undefined,
): banner is WebPromotionBannerSummary & { freeQuotaLimit: number } {
  return Boolean(banner?.requiresSignUp && (banner.freeQuotaLimit ?? 0) > 0);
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
