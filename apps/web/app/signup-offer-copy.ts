import type { WebPromotionBannerSummary } from './edition-contract';

export const signupLabel = 'Sign up free';
export const generationSignupLabel = 'Sign up for free generations';
export const noCardNote = 'No card needed';

export function hasGenerationOffer(
  banner: WebPromotionBannerSummary | null | undefined,
): banner is WebPromotionBannerSummary & { freeQuotaLimit: number } {
  return !!banner?.requiresSignUp && (banner.freeQuotaLimit ?? 0) > 0;
}
