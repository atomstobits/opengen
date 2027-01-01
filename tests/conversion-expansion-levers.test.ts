import { describe, expect, it } from 'vitest';
import { buildPostCopySignupState } from '../apps/web/app/post-copy-signup';
import { buildFreeGenerationUpgradeBridge } from '../apps/web/app/playground-free-upgrade';
import { setupInstruction } from '../apps/web/app/agent-setup-content';
import type { WebPromotionBannerSummary } from '../apps/web/app/edition-contract';

const ACTIVE_OFFER: WebPromotionBannerSummary = {
  eyebrow: 'NEW ACCOUNT OFFER',
  headline: '2 free Kling Image 4.0 generations',
  detail: 'Google or GitHub sign-up · official Kling route · no card needed.',
  ctaLabel: 'Sign up for free generations',
  ctaHref: '/auth/login?returnTo=%2Fplayground',
  requiresSignUp: true,
  freeQuotaLimit: 2,
  targets: [],
};

const LABELS = {
  signup: 'Sign up free',
  generationSignup: 'Sign up for free generations',
  apiKey: 'Get free API key',
};

describe('Lever 1 — Post-Copy Signup Intercept (buildPostCopySignupState)', () => {
  it('hides when authenticated or while checking authority', () => {
    for (const flags of [
      { authenticated: true, checkingAuthority: false },
      { authenticated: false, checkingAuthority: true },
    ]) {
      const state = buildPostCopySignupState({
        edition: 'ee',
        ...flags,
        oidcDisabled: false,
        surface: 'home_hero',
        apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
        defaultSignupHref: '/auth/login?returnTo=%2Fplayground',
        promotionOffer: ACTIVE_OFFER,
        labels: LABELS,
      });
      expect(state.visible).toBe(false);
    }
  });

  it('shows active free-generations offer with nofollow and Claude/ChatGPT copy on hosted EE', () => {
    const state = buildPostCopySignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      surface: 'home_hero',
      apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
      defaultSignupHref: '/auth/login?returnTo=%2Fplayground',
      promotionOffer: ACTIVE_OFFER,
      labels: LABELS,
    });
    expect(state.visible).toBe(true);
    expect(state.ctaLabel).toBe('Sign up for free generations');
    expect(state.nofollow).toBe(true);
    expect(state.detail).toContain('Claude (Mobile & Desktop)');
    expect(state.detail).toContain('Google 1-click, no card');
    expect(state.secondaryLabel).toBe('Get free API key');
    expect(state.secondaryNofollow).toBe(true);
  });

  it('tailors skills_prompt copy to intercept Copy free prompt users and preserves explicit returnTo over global offer href', () => {
    const state = buildPostCopySignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      surface: 'skills_prompt',
      apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
      defaultSignupHref: '/auth/login?returnTo=%2Fskills%2Freverse-video',
      explicitSignupHref: '/auth/login?returnTo=%2Fskills%2Freverse-video%23handoff',
      promotionOffer: ACTIVE_OFFER,
      labels: LABELS,
    });
    expect(state.visible).toBe(true);
    expect(state.headline).toContain('Prompt copied');
    expect(state.headline).toContain('connect OpenGen first');
    expect(state.detail).toContain('OpenGen MCP connected before pasting');
    expect(state.detail).toContain('connect your MCP agent');
    expect(state.ctaLabel).toBe('Sign up for free generations');
    expect(state.href).toBe('/auth/login?returnTo=%2Fskills%2Freverse-video%23handoff');
    expect(state.secondaryLabel).toBe('Try in Playground');
    expect(state.secondaryHref).toBe('/playground');
  });

  it('stays honest on OSS and oidcDisabled gateways', () => {
    const oss = buildPostCopySignupState({
      edition: 'oss',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      surface: 'docs_prompt',
      apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
      defaultSignupHref: '/auth/login?returnTo=%2Fplayground',
      labels: LABELS,
    });
    expect(oss.visible).toBe(true);
    expect(oss.ctaLabel).toBe('Get free API key');
    expect(oss.nofollow).toBe(true);

    const noOidc = buildPostCopySignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: true,
      surface: 'docs_prompt',
      apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
      defaultSignupHref: '/auth/login?returnTo=%2Fplayground',
      labels: LABELS,
    });
    expect(noOidc.href).toBe('/app/keys');
    expect(noOidc.nofollow).toBe(false);
  });
});

describe('Lever 2 — Claude Mobile/Desktop/Web & ChatGPT web instructions', () => {
  it('qualifies ChatGPT custom MCP as web-only while calling out Claude Mobile, Desktop & Web', () => {
    const claude = setupInstruction('https://opengen.dev', {
      client: 'claude',
      mode: 'workspace',
      step: 'manual',
    });
    expect(claude.next).toContain('Claude Mobile, Desktop & Web');
    const chatgpt = setupInstruction('https://opengen.dev', {
      client: 'chatgpt',
      mode: 'workspace',
      step: 'manual',
    });
    expect(chatgpt.next).toContain('ChatGPT web');
    expect(chatgpt.next).toContain('web-only');
  });
});

describe('Lever 3 — Playground Free-Starter Upgrade Bridge (buildFreeGenerationUpgradeBridge)', () => {
  const freeSucceededJob = {
    status: 'succeeded' as const,
    settledMicros: 0,
    input: {
      modelId: 'kling/kling-image-4.0',
      operation: 'text-to-image' as const,
      billing: 'managed' as const,
      input: { prompt: 'A sunlit pond' },
    },
  };

  it('shows right after a free starter generation succeeds on an unfunded billing-enabled workspace', () => {
    const oneLeft = buildFreeGenerationUpgradeBridge({
      job: freeSucceededJob,
      billingEnabled: true,
      availableMicros: 0,
      remainingFreeUnits: 1,
      billingHref: '/billing?topup=1&returnTo=%2Fplayground',
    });
    expect(oneLeft.visible).toBe(true);
    expect(oneLeft.badge).toBe('Free starter · 1 free generation left');
    expect(oneLeft.headline).toContain('Your free generation succeeded');
    expect(oneLeft.detail).toContain('Seedance 2.6');
    expect(oneLeft.detail).toContain('Kling 4.0');
    expect(oneLeft.detail).toContain('Nano Banana 3');
    expect(oneLeft.detail).toContain('GPT Image 2.5 Flare');
    expect(oneLeft.primaryHref).toBe('/billing?topup=1&returnTo=%2Fplayground');

    const zeroLeft = buildFreeGenerationUpgradeBridge({
      job: freeSucceededJob,
      billingEnabled: true,
      availableMicros: 0,
      remainingFreeUnits: 0,
      billingHref: '/billing?topup=1&returnTo=%2Fplayground',
    });
    expect(zeroLeft.visible).toBe(true);
    expect(zeroLeft.badge).toBe('Free starter complete');
    expect(zeroLeft.headline).toContain('free starter images are complete');
    expect(zeroLeft.headline).toContain('video & image editing');

    const unknownLeft = buildFreeGenerationUpgradeBridge({
      job: freeSucceededJob,
      billingEnabled: true,
      availableMicros: 0,
      remainingFreeUnits: undefined,
      billingHref: '/billing?topup=1&returnTo=%2Fplayground',
    });
    expect(unknownLeft.visible).toBe(true);
    expect(unknownLeft.badge).toBe('Free starter');
  });

  it('hides for funded workspaces, paid jobs, BYOK jobs, non-succeeded jobs, or OSS without billing', () => {
    expect(
      buildFreeGenerationUpgradeBridge({
        job: freeSucceededJob,
        billingEnabled: true,
        availableMicros: 500_000,
        billingHref: '/billing?topup=1',
      }).visible,
    ).toBe(false);

    expect(
      buildFreeGenerationUpgradeBridge({
        job: { ...freeSucceededJob, settledMicros: 31_500 },
        billingEnabled: true,
        availableMicros: 0,
        billingHref: '/billing?topup=1',
      }).visible,
    ).toBe(false);

    expect(
      buildFreeGenerationUpgradeBridge({
        job: {
          ...freeSucceededJob,
          input: { ...freeSucceededJob.input, billing: 'byok' },
        },
        billingEnabled: true,
        availableMicros: 0,
        billingHref: '/billing?topup=1',
      }).visible,
    ).toBe(false);

    expect(
      buildFreeGenerationUpgradeBridge({
        job: { ...freeSucceededJob, status: 'running', settledMicros: null },
        billingEnabled: true,
        availableMicros: 0,
        billingHref: '/billing?topup=1',
      }).visible,
    ).toBe(false);

    expect(
      buildFreeGenerationUpgradeBridge({
        job: freeSucceededJob,
        billingEnabled: false,
        availableMicros: 0,
        billingHref: undefined,
      }).visible,
    ).toBe(false);
  });
});
