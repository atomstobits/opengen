import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { WebPromotionBannerSummary } from '../apps/web/app/edition-contract';
import {
  buildPlaygroundSignedOutBanner,
  buildPlaygroundSignInPresentation,
  formatAuthMethodsSummary,
  parseInlineAuthBootstrapResponse,
  parseInlineAuthStepResponse,
  resolveFreeOfferPlaygroundTarget,
  selectionMatchesFreeOfferTarget,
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
  ctaHref:
    '/auth/login?returnTo=%2Fplayground%3Fmodel%3Dkling%252Fkling-image-4.0%26operation%3Dtext-to-image%26route%3Dkling-ap-southeast-1%252Fkling-kling-image-4.0',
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

describe('resolveFreeOfferPlaygroundTarget and buildPlaygroundSignedOutBanner', () => {
  it('unwraps safe /auth/login?returnTo=/playground?... offer URLs and rejects unsafe external hosts', () => {
    const target = resolveFreeOfferPlaygroundTarget(SAMPLE_OFFER, catalog);
    expect(target).toEqual({
      href: '/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4.0',
      modelId: 'kling/kling-image-4.0',
      modelName: 'Kling Image 4.0',
      operation: 'text-to-image',
      routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
    });

    expect(
      selectionMatchesFreeOfferTarget(target, {
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
      }),
    ).toBe(true);
    expect(
      selectionMatchesFreeOfferTarget(target, {
        modelId: 'kling/kling-image-4.0',
        operation: 'image-edit',
      }),
    ).toBe(false);
    expect(
      selectionMatchesFreeOfferTarget(target, {
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        routeId: 'atlascloud/kling/kling-image-4.0',
      }),
    ).toBe(false);
    expect(
      selectionMatchesFreeOfferTarget(target, {
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        direct: true,
      }),
    ).toBe(false);

    const unsafe = resolveFreeOfferPlaygroundTarget(
      { ...SAMPLE_OFFER, ctaHref: 'https://evil.example/playground?model=kling/kling-image-4.0' },
      catalog,
    );
    expect(unsafe).toBeNull();

    const unsafeReturnTo = resolveFreeOfferPlaygroundTarget(
      { ...SAMPLE_OFFER, ctaHref: '/auth/login?returnTo=https%3A%2F%2Fevil.example%2Fsteal' },
      catalog,
    );
    expect(unsafeReturnTo).toBeNull();
  });

  it('renders prominent above-the-fold Free + Pay-as-you-go hook on deep-linked paid models', () => {
    const banner = buildPlaygroundSignedOutBanner({
      modelId: 'bytedance/seedance-2.5',
      modelName: 'Seedance 2.5',
      billingEnabled: true,
      modelHasFreeOffer: false,
      promotionBanner: SAMPLE_OFFER,
      authProviders: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      catalog,
    });
    expect(banner).toEqual({
      variant: 'paid-model-hook',
      eyebrow: 'FREE STARTER OFFER',
      headline: 'Sign up free — includes 2 free Kling Image 4.0 runs + pay-as-you-go Seedance 2.5',
      detail:
        'No subscription · 0% markup · Your Seedance 2.5 prompt & settings stay loaded in this tab',
      mobileHeadlineLead: '2 free Kling Image 4.0 runs',
      mobileHeadlineTail: '+ pay-as-you-go Seedance 2.5',
      mobileDetail: 'Sign up free · No card · Draft saved here',
      tryFreeHref:
        '/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4.0',
      tryFreeLabel: 'Try Kling Image 4.0 free',
      mobileTryFreeLabel: 'Try free',
      googleLabel: 'Continue with Google',
      secondaryAuthLabel: 'GitHub · Email',
      offerModelName: 'Kling Image 4.0',
    });
  });

  it('renders direct 2 FREE GENERATIONS strip on the free-eligible model itself and hides when no offer is active', () => {
    const freeBanner = buildPlaygroundSignedOutBanner({
      modelId: 'kling/kling-image-4.0',
      modelName: 'Kling Image 4.0',
      operation: 'text-to-image',
      billingEnabled: true,
      modelHasFreeOffer: false,
      promotionBanner: SAMPLE_OFFER,
      authProviders: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      catalog,
    });
    expect(freeBanner?.variant).toBe('free-model');
    expect(freeBanner?.eyebrow).toBe('2 FREE GENERATIONS');
    expect(freeBanner?.headline).toBe('Try Kling Image 4.0 free — no card needed');
    expect(freeBanner?.tryFreeHref).toBeNull();
    expect(freeBanner?.googleLabel).toBe('Continue with Google');
    expect(freeBanner?.secondaryAuthLabel).toBe('GitHub · Email');

    // Uncovered operation or pinned paid route on the same model must NOT claim free runs
    // and must keep the link back to the covered free route.
    const uncoveredOp = buildPlaygroundSignedOutBanner({
      modelId: 'kling/kling-image-4.0',
      modelName: 'Kling Image 4.0',
      operation: 'image-edit',
      billingEnabled: true,
      modelHasFreeOffer: false,
      promotionBanner: SAMPLE_OFFER,
      authProviders: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      catalog,
    });
    expect(uncoveredOp?.variant).toBe('paid-model-hook');
    expect(uncoveredOp?.tryFreeHref).toContain('operation=text-to-image');

    const uncoveredRoute = buildPlaygroundSignedOutBanner({
      modelId: 'kling/kling-image-4.0',
      modelName: 'Kling Image 4.0',
      operation: 'text-to-image',
      routeId: 'atlascloud/kling/kling-image-4.0',
      billingEnabled: true,
      modelHasFreeOffer: false,
      promotionBanner: SAMPLE_OFFER,
      authProviders: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      catalog,
    });
    expect(uncoveredRoute?.variant).toBe('paid-model-hook');
    expect(uncoveredRoute?.tryFreeHref).toContain('kling-ap-southeast-1');

    // Regression checks for modal scrollability, focus restore, webview escape action, and Google button contrast.
    const modalCss = readFileSync(
      join(webAppDir, 'playground-inline-auth-modal.module.css'),
      'utf8',
    );
    const modalTsx = readFileSync(join(webAppDir, 'playground-inline-auth-modal.tsx'), 'utf8');
    const pricingCss = readFileSync(join(webAppDir, 'playground-pricing.module.css'), 'utf8');
    expect(modalCss).toContain('overflow-y: auto');
    expect(modalTsx).toContain('previouslyFocused');
    expect(modalTsx).toContain('bootstrap.embeddedWebview.openUrl');
    expect(pricingCss).toContain('.actionRow button.googleQuickAction');

    expect(
      buildPlaygroundSignedOutBanner({
        modelId: 'bytedance/seedance-2.5',
        modelName: 'Seedance 2.5',
        billingEnabled: true,
        modelHasFreeOffer: false,
        promotionBanner: null,
        catalog,
      }),
    ).toBeNull();
  });
});

describe('inline auth JSON protocol parsers', () => {
  it('parses valid bootstrap payloads and rejects non-inline or external redirect targets', () => {
    const parsed = parseInlineAuthBootstrapResponse({
      inline: true,
      actionToken: 'tok_123',
      providers: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      googleHref: '/auth/start/google?t=tok_123',
      githubHref: '/auth/start/github?t=tok_123',
      embeddedWebview: {
        kind: 'ios-webview',
        openUrl: 'https://opengen.dev/auth/login?returnTo=%2Fplayground',
      },
    });
    expect(parsed).toEqual({
      inline: true,
      actionToken: 'tok_123',
      providers: { oidc: true, oidcLabel: 'Google', github: true, emailOtp: true },
      googleHref: '/auth/start/google?t=tok_123',
      githubHref: '/auth/start/github?t=tok_123',
      embeddedWebview: {
        kind: 'ios-webview',
        openUrl: 'https://opengen.dev/auth/login?returnTo=%2Fplayground',
      },
    });

    const unsafeOAuth = parseInlineAuthBootstrapResponse({
      inline: true,
      actionToken: 'tok_123',
      providers: { oidc: true, github: false, emailOtp: false },
      googleHref: 'https://evil.example/auth/start/google?t=1',
      githubHref: '//evil.example/auth/start/github',
    });
    expect(unsafeOAuth?.googleHref).toBeNull();
    expect(unsafeOAuth?.githubHref).toBeNull();

    expect(parseInlineAuthBootstrapResponse({ inline: false })).toBeNull();
  });

  it('parses verify, authenticated, and safe internal redirect step responses', () => {
    expect(
      parseInlineAuthStepResponse({
        step: 'verify',
        maskedEmail: 'a***@example.com',
        displayEmail: 'alice@example.com',
        senderEmail: 'noreply@opengen.dev',
        verifyActionToken: 'vtok_456',
        resent: true,
      }),
    ).toEqual({
      step: 'verify',
      maskedEmail: 'a***@example.com',
      displayEmail: 'alice@example.com',
      senderEmail: 'noreply@opengen.dev',
      verifyActionToken: 'vtok_456',
      resent: true,
    });

    expect(
      parseInlineAuthStepResponse({
        step: 'authenticated',
        returnTo: '/playground?model=bytedance%2Fseedance-2.5',
      }),
    ).toEqual({
      step: 'authenticated',
      returnTo: '/playground?model=bytedance%2Fseedance-2.5',
    });

    expect(
      parseInlineAuthStepResponse({
        step: 'redirect',
        redirectTo: 'https://evil.example/phish',
      }),
    ).toBeNull();
  });
});
