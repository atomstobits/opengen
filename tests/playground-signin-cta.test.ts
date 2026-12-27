import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WebPromotionBannerSummary } from '../apps/web/app/edition-contract';
import {
  buildPlaygroundSignInPresentation,
  formatAuthMethodsSummary,
} from '../apps/web/app/playground-signin-state';

const webAppDir = join(import.meta.dirname, '..', 'apps', 'web', 'app');

const LABELS = {
  signup: 'Sign up free',
  generationSignup: 'Sign up for free generations',
} as const;

const SAMPLE_OFFER: WebPromotionBannerSummary = {
  campaignKey: 'kling-image-4-new-user-free',
  headline: '2 free Kling Image 4.0 generations',
  detail: 'New accounts receive 2 free Kling Image 4.0 runs with no card required.',
  ctaLabel: 'Sign up for free generations',
  ctaHref: '/auth/login?returnTo=%2Fplayground',
  requiresSignUp: true,
  freeQuotaLimit: 2,
};

describe('formatAuthMethodsSummary', () => {
  it('formats 1, 2, or 3 enabled sign-in methods cleanly without advertising disabled providers', () => {
    expect(formatAuthMethodsSummary(undefined)).toBeNull();
    expect(formatAuthMethodsSummary({ oidc: false, github: false, emailOtp: false })).toBeNull();
    expect(
      formatAuthMethodsSummary({ oidc: true, oidcLabel: 'Google', github: false, emailOtp: false }),
    ).toBe('Google');
    expect(
      formatAuthMethodsSummary({ oidc: true, oidcLabel: 'Google', github: true, emailOtp: false }),
    ).toBe('Google or GitHub');
    expect(
      formatAuthMethodsSummary({ oidc: true, oidcLabel: 'Google', github: true, emailOtp: true }),
    ).toBe('Google, GitHub, or Email');
    expect(
      formatAuthMethodsSummary({ oidc: true, oidcLabel: '   ', github: false, emailOtp: true }),
    ).toBe('SSO or Email');
  });
});

describe('buildPlaygroundSignInPresentation', () => {
  it('surfaces active starter offer in signupOffer and secondarySignupPromo on non-promo models while keeping CTA label honest', () => {
    const state = buildPlaygroundSignInPresentation({
      billingEnabled: true,
      hasDraft: true,
      modelHasFreeOffer: false,
      hasTeaser: false,
      promotionBanner: SAMPLE_OFFER,
      authProviders: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      labels: LABELS,
    });
    expect(state).toEqual({
      ctaLabel: 'Sign up free',
      signupOffer: SAMPLE_OFFER,
      secondarySignupPromo: SAMPLE_OFFER,
      draftSavedBadge: 'Draft saved',
      reassurancePrefix: 'No subscription · Pay as you go',
      draftLine: 'Your current draft is saved through sign-in.',
      methodsSummary: 'Google, GitHub, or Email',
    });
  });

  it('uses Sign up for free generations on free-eligible models and omits duplicate secondary promo when teaser is active', () => {
    const state = buildPlaygroundSignInPresentation({
      billingEnabled: true,
      hasDraft: false,
      modelHasFreeOffer: true,
      hasTeaser: true,
      promotionBanner: SAMPLE_OFFER,
      authProviders: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: false },
      labels: LABELS,
    });
    expect(state).toEqual({
      ctaLabel: 'Sign up for free generations',
      signupOffer: SAMPLE_OFFER,
      secondarySignupPromo: null,
      draftSavedBadge: null,
      reassurancePrefix: 'No subscription · Pay as you go',
      draftLine: 'Keep your draft through sign-in.',
      methodsSummary: 'Google or GitHub',
    });
  });

  it('preserves OSS and no-promotion fallback labels and null signupOffer', () => {
    const oss = buildPlaygroundSignInPresentation({
      billingEnabled: false,
      hasDraft: false,
      modelHasFreeOffer: false,
      hasTeaser: false,
      promotionBanner: null,
      labels: LABELS,
    });
    expect(oss).toEqual({
      ctaLabel: 'Sign up to generate',
      signupOffer: null,
      secondarySignupPromo: null,
      draftSavedBadge: null,
      reassurancePrefix: '0% markup on official routes',
      draftLine: 'Keep your draft through sign-in.',
      methodsSummary: null,
    });

    const eeNoPromo = buildPlaygroundSignInPresentation({
      billingEnabled: true,
      hasDraft: true,
      modelHasFreeOffer: false,
      hasTeaser: false,
      promotionBanner: null,
      labels: LABELS,
    });
    expect(eeNoPromo.ctaLabel).toBe('Sign up free');
    expect(eeNoPromo.signupOffer).toBeNull();
    expect(eeNoPromo.secondarySignupPromo).toBeNull();
    expect(eeNoPromo.draftSavedBadge).toBe('Draft saved');
  });

  it('keeps playground-signin-callout below actionDock and preserves SignupNote & draft-saved badge contracts', () => {
    const pricingTsx = readFileSync(join(webAppDir, 'playground-pricing.tsx'), 'utf8');
    const actionDockIdx = pricingTsx.indexOf('<div className={styles.actionDock}>');
    const signInIdx = pricingTsx.indexOf('data-testid="playground-signin-callout"');
    expect(actionDockIdx).toBeGreaterThan(-1);
    expect(signInIdx).toBeGreaterThan(actionDockIdx);
    expect(pricingTsx).toContain('<SignupNote offer={signupOffer} />');
    expect(pricingTsx).toContain('data-testid="playground-draft-saved-badge"');
    expect(pricingTsx).toContain('data-testid="playground-signin-promo"');
  });
});
