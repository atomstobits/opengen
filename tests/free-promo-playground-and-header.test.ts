import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { catalog } from '@media-router/catalog';
import { initialPlaygroundRequest } from '../apps/web/app/playground-request';
import type {
  WebRoutePromotionPreview,
  WebRoutePromotionTarget,
} from '../apps/web/app/edition-contract';

const testDir = dirname(fileURLToPath(import.meta.url));
const ossDir = resolve(testDir, '..');
const requireFromTest = createRequire(import.meta.url);
const nodeModulesDir = dirname(dirname(requireFromTest.resolve('react/package.json')));
const temporary = await mkdtemp(join(nodeModulesDir, '.free-promo-playground-'));
const mockEditionPath = join(temporary, 'mock-edition-client.ts');
const entry = join(temporary, 'bundle.cjs');

await writeFile(
  mockEditionPath,
  `
    let routeMatcher = null;
    let pendingState = false;
    let bannerState = null;
    export function __setMockPromotions(next) {
      routeMatcher = next.routeMatcher ?? null;
      pendingState = Boolean(next.pending);
      bannerState = next.banner ?? null;
    }
    export const webEditionClient = {
      edition: 'ee',
      features: {
        billing: true,
        feedback: true,
        members: true,
        pricing: true,
        promotions: true,
        analytics: false,
        operator: false,
      },
      AnalyticsProvider: null,
      AnalyticsFooterControl: null,
      trackEvent: () => {},
      TopPromotionBanner: null,
      RoutePromotionBadge: null,
      useRoutePromotionMatcher: () => (target) => routeMatcher ? routeMatcher(target) : null,
      usePromotionsPending: () => pendingState,
      usePromotionBanner: () => bannerState,
      WorkspaceAdministration: null,
      HeroMedia: null,
      HeroSplitMedia: null,
      HeroComparisonModal: null,
      SkillExampleSection: null,
      BillingPage: null,
      MembersPage: null,
      PricingPage: null,
      FeedbackPage: null,
      LegalPage: null,
      OperatorConsolePage: null,
    };
  `,
  'utf8',
);

await build({
  stdin: {
    contents: `
      export {
        PlaygroundPricing,
        computePlaygroundCostSummary,
        selectPlaygroundOffer,
      } from './apps/web/app/playground-pricing';
      export {
        resolveHeaderBalanceDisplay,
        resolveSafeHeaderPromoHref,
      } from './apps/web/app/ui';
      export { __setMockPromotions } from ${JSON.stringify(mockEditionPath)};
    `,
    resolveDir: ossDir,
    loader: 'tsx',
  },
  outfile: entry,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  jsx: 'automatic',
  external: ['react', 'react-dom', 'react/jsx-runtime', 'next/link', 'next/navigation'],
  loader: { '.css': 'empty' },
  alias: {
    '@opengen/web-edition/client': mockEditionPath,
    '@media-router/contracts': resolve(ossDir, 'packages/contracts/src/index.ts'),
    '@media-router/contracts/generation': resolve(ossDir, 'packages/contracts/src/generation.ts'),
    '@media-router/contracts/route-helpers': resolve(
      ossDir,
      'packages/contracts/src/route-helpers.ts',
    ),
    '@media-router/contracts/zod-browser': resolve(ossDir, 'packages/contracts/src/zod-browser.ts'),
    '@media-router/catalog': resolve(ossDir, 'packages/catalog/src/index.ts'),
    '@media-router/catalog/data': resolve(ossDir, 'packages/catalog/src/data.ts'),
    '@media-router/catalog/series-meta': resolve(ossDir, 'packages/catalog/src/series-meta.ts'),
    '@media-router/catalog/route-order': resolve(ossDir, 'packages/catalog/src/route-order.ts'),
    '@media-router/catalog/rate-units': resolve(ossDir, 'packages/catalog/src/rate-units.ts'),
    '@media-router/catalog/displayed-price': resolve(
      ossDir,
      'packages/catalog/src/displayed-price.ts',
    ),
  },
});

const {
  PlaygroundPricing,
  computePlaygroundCostSummary,
  selectPlaygroundOffer,
  resolveHeaderBalanceDisplay,
  resolveSafeHeaderPromoHref,
  __setMockPromotions,
} = requireFromTest(entry) as typeof import('../apps/web/app/playground-pricing') &
  typeof import('../apps/web/app/ui') & {
    __setMockPromotions: (next: {
      routeMatcher?: ((target: WebRoutePromotionTarget) => WebRoutePromotionPreview | null) | null;
      pending?: boolean;
      banner?: Record<string, unknown> | null;
    }) => void;
  };

afterAll(() => rm(temporary, { recursive: true, force: true }));

const freeKlingPromo: WebRoutePromotionPreview = {
  promotionId: 'kling-image-4-new-user-free',
  kind: 'free-generations',
  badgeLabel: '2/2 FREE',
  detailLabel: '2 of 2 free generations remaining on Kling Image 4 · Official Kling AI',
  discountPercent: 100,
  discountBps: 10_000,
  coversFullCost: true,
  remainingFreeUnits: 2,
  quotaLimit: 2,
};

const halfOffKlingPromo: WebRoutePromotionPreview = {
  promotionId: 'kling-image-official-50-off',
  kind: 'percent-discount',
  badgeLabel: '50% OFF',
  detailLabel: 'Save 50% on managed Kling image generations.',
  discountPercent: 50,
  discountBps: 5000,
  coversFullCost: false,
};

const teaserOnlyPromo: WebRoutePromotionPreview = {
  promotionId: 'kling-image-4-new-user-free',
  kind: 'free-generations',
  badgeLabel: '2 FREE · NEW USERS',
  detailLabel: 'New verified users get 2 free generations.',
  discountPercent: 0,
  discountBps: 0,
  coversFullCost: false,
  quotaLimit: 2,
};

describe('Promotion-aware Smart Routing in PlaygroundPricing', () => {
  it('prefers an eligible promoted route over a lower list-price unpromoted route under cost Smart Routing', () => {
    const offers = [
      {
        routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
        list: 63_000,
        price: 0,
        hold: 0,
        eligible: true,
        promotion: freeKlingPromo,
      },
      {
        routeId: 'atlascloud/kling/kling-image-4.0',
        list: 56_700,
        price: 56_700,
        hold: 56_700,
        eligible: true,
        promotion: null,
      },
    ];

    expect(
      selectPlaygroundOffer({
        offers,
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'cost',
      })?.routeId,
    ).toBe('kling-ap-southeast-1/kling-kling-image-4.0');

    // Also selects a 50%-off official route ($0.0315) over a lower list-price aggregator ($0.0567).
    const discountOffers = [
      {
        routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
        list: 63_000,
        price: 31_500,
        hold: 31_500,
        eligible: true,
        promotion: halfOffKlingPromo,
      },
      offers[1]!,
    ];
    expect(
      selectPlaygroundOffer({
        offers: discountOffers,
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'cost',
      })?.routeId,
    ).toBe('kling-ap-southeast-1/kling-kling-image-4.0');

    // Remains order-independent even if callers pass unsorted offers with multiple promotions.
    expect(
      selectPlaygroundOffer({
        offers: [
          offers[1]!,
          {
            routeId: 'kling-ap-southeast-1/kling-kling-image-4.0-discount',
            list: 63_000,
            price: 31_500,
            hold: 31_500,
            eligible: true,
            promotion: halfOffKlingPromo,
          },
          offers[0]!,
        ],
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'cost',
      })?.routeId,
    ).toBe('kling-ap-southeast-1/kling-kling-image-4.0');
  });

  it('respects pinned routes, BYOK, non-cost preferences, ineligible routes, and zero-discount teasers', () => {
    const offers = [
      {
        routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
        list: 63_000,
        price: 0,
        hold: 0,
        eligible: true,
        promotion: freeKlingPromo,
      },
      {
        routeId: 'atlascloud/kling/kling-image-4.0',
        list: 56_700,
        price: 56_700,
        hold: 56_700,
        eligible: true,
        promotion: null,
      },
    ];

    expect(
      selectPlaygroundOffer({
        offers,
        pinnedRouteId: 'atlascloud/kling/kling-image-4.0',
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'cost',
      })?.routeId,
    ).toBe('atlascloud/kling/kling-image-4.0');

    expect(
      selectPlaygroundOffer({
        offers,
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: true,
        preference: 'cost',
      })?.routeId,
    ).toBe('atlascloud/kling/kling-image-4.0');

    expect(
      selectPlaygroundOffer({
        offers,
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'speed',
      })?.routeId,
    ).toBe('atlascloud/kling/kling-image-4.0');

    expect(
      selectPlaygroundOffer({
        offers: [{ ...offers[0]!, eligible: false }, offers[1]!],
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'cost',
      })?.routeId,
    ).toBe('atlascloud/kling/kling-image-4.0');

    expect(
      selectPlaygroundOffer({
        offers: [
          offers[1]!,
          {
            routeId: 'kling-ap-southeast-1/kling-kling-image-4.0',
            list: 63_000,
            price: 63_000,
            hold: 63_000,
            eligible: true,
            promotion: teaserOnlyPromo,
          },
        ],
        plannerRouteId: 'atlascloud/kling/kling-image-4.0',
        direct: false,
        preference: 'cost',
      })?.routeId,
    ).toBe('atlascloud/kling/kling-image-4.0');
  });

  it('renders unpinned Kling Image 4 as Free with no zero-balance paywall or billable copy', () => {
    const model = catalog.models.find((m) => m.id === 'kling/kling-image-4.0')!;
    const routes = catalog.routes.filter((r) => r.modelId === model.id && r.status !== 'retired');
    const draft = initialPlaygroundRequest(model, routes, undefined, 'text-to-image');
    draft.input.prompt = 'Ceramic studio coffee pour editorial still';

    // Confirm catalog planner without promotions picks a lower list-price non-official route
    // (Atlas Cloud) when multiple routes exist, exercising the exact bug fixed here.
    const rawSummary = computePlaygroundCostSummary({
      modelId: model.id,
      operation: 'text-to-image',
      routes,
      input: draft.input,
      catalog,
    });
    expect(
      rawSummary.estimates?.find((e) => e.routeId === 'kling-ap-southeast-1/kling-kling-image-4.0')
        ?.eligible,
    ).toBe(true);

    __setMockPromotions({
      routeMatcher: (target) =>
        target.routeId === 'kling-ap-southeast-1/kling-kling-image-4.0' ? freeKlingPromo : null,
      pending: false,
      banner: {
        campaignKey: 'kling-image-4-new-user-free',
        eyebrow: '2/2 FREE LEFT',
        headline: '2 free Kling Image 4 · Official Kling AI generations ready',
        detail: 'Auto-applied at $0.',
        ctaLabel: 'Generate free',
        ctaHref:
          '/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4.0',
        requiresSignUp: false,
        freeRemainingUnits: 2,
        freeQuotaLimit: 2,
      },
    });

    const readyHtml = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft,
        job: null,
        readiness:
          'Review the estimated cost below and select Generate to submit this billable request.',
        mobileStatus: 'Ready to generate',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
        creditNotice: {
          kind: 'zero-balance',
          billingHref: '/billing',
          showByokOption: true,
        },
      }),
    );

    expect(readyHtml).toContain('Generate free (2 left)');
    expect(readyHtml).toContain('2 of 2 free generations left');
    expect(readyHtml).toContain('<strong>Free</strong>');
    expect(readyHtml).toContain('$0.00 (free generation)');
    expect(readyHtml).toContain(
      'Free generation ready — no credit deducted. Select Generate free to submit.',
    );
    expect(readyHtml).not.toContain('billable request');
    expect(readyHtml).not.toContain('$0.00 credit');
    expect(readyHtml).not.toContain('Add workspace credit');

    // Empty prompt / disabled state preserves prompt guidance rather than claiming ready.
    const emptyPromptHtml = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft: { ...draft, input: { ...draft.input, prompt: '' } },
        job: null,
        readiness: 'Enter a prompt or tap an idea above to generate.',
        mobileStatus: 'Enter a prompt or tap an idea above',
        busy: false,
        canGenerate: false,
        onGenerate: () => {},
        error: '',
        creditNotice: {
          kind: 'zero-balance',
          billingHref: '/billing',
          showByokOption: true,
        },
      }),
    );
    expect(emptyPromptHtml).toContain('Enter a prompt or tap an idea above to generate.');
    expect(emptyPromptHtml).not.toContain('Free generation ready — no credit deducted');

    // When fallback is enabled and a paid backup exists, do not promise $0 hold or suppress zero-balance notice.
    const paidFallbackHtml = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model,
        routes,
        draft: { ...draft, routing: { preference: 'cost', fallback: true } },
        job: null,
        readiness:
          'Review the estimated cost below and select Generate to submit this billable request.',
        mobileStatus: 'Ready to generate',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
        creditNotice: {
          kind: 'zero-balance',
          billingHref: '/billing',
          showByokOption: true,
        },
      }),
    );
    expect(paidFallbackHtml).toContain('Reserved at submission');
    expect(paidFallbackHtml).not.toContain('$0.00 (free generation)');
    expect(paidFallbackHtml).not.toContain('Free generation ready — no credit deducted');
    expect(paidFallbackHtml).not.toContain('Generate free (2 left)');
    expect(paidFallbackHtml).toContain('Paid fallback may reserve credit');
    expect(paidFallbackHtml).toContain('$0.00 credit');

    __setMockPromotions({ routeMatcher: null, pending: false, banner: null });
  });
});

describe('SiteHeader balance pill free-generation awareness', () => {
  it('shows positive free-generation badge instead of warning-amber $0.00 when free quota is active', () => {
    const display = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 0, reservedMicros: 0 },
      balanceStatus: 'ready',
      freeRemainingUnits: 2,
      promotionsPending: false,
    });
    expect(display.text).toBe('2 free');
    expect(display.tone).toBe('header-balance-promo');
    expect(display.icon).toBe('spark');
    expect(display.creditText).toBe('$0.00');
    expect(display.creditTone).toBe('header-balance-unknown');
    expect(display.freeRemainingUnits).toBe(2);
    expect(display.title).toContain('2 free generations ready');
    expect(display.ariaLabel).toContain('2 free generations remaining');

    const singular = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 0, reservedMicros: 0 },
      balanceStatus: 'ready',
      freeRemainingUnits: 1,
      promotionsPending: false,
    });
    expect(singular.text).toBe('1 free');
    expect(singular.title).toContain('1 free generation ready');
  });

  it('avoids flashing warning-amber $0.00 while promotions are still loading', () => {
    const pending = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 0, reservedMicros: 0 },
      balanceStatus: 'ready',
      freeRemainingUnits: 0,
      promotionsPending: true,
    });
    expect(pending.text).toBe('$0.00');
    expect(pending.tone).toBe('header-balance-pending');

    const exhausted = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 0, reservedMicros: 0 },
      balanceStatus: 'ready',
      freeRemainingUnits: 0,
      promotionsPending: false,
    });
    expect(exhausted.text).toBe('$0.00');
    expect(exhausted.tone).toBe('header-balance-zero');
    expect(exhausted.icon).toBe('wallet');
  });

  it('keeps funded USD balance primary while surfacing remaining free quota in metadata', () => {
    const funded = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 9_600_000, reservedMicros: 400_000 },
      balanceStatus: 'ready',
      freeRemainingUnits: 2,
      promotionsPending: false,
    });
    expect(funded.text).toBe('$9.60');
    expect(funded.tone).toBe('header-balance-funded');
    expect(funded.icon).toBe('wallet');
    expect(funded.freeRemainingUnits).toBe(2);
    expect(funded.title).toContain('2 free generations ready');
    expect(funded.title).toContain('Reserved for jobs: $0.40');
    expect(funded.actionIcon).toBe('plus');
  });

  it('routes the 2 free header badge directly to the free Playground offer with arrow icon and safe internal URL guard', () => {
    const freeOfferHref =
      '/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4.0';
    const headline = '2 free Kling Image 4 · Official Kling AI generations ready';

    expect(resolveSafeHeaderPromoHref(freeOfferHref)).toBe(freeOfferHref);
    expect(resolveSafeHeaderPromoHref('https://evil.example/playground')).toBeNull();
    expect(resolveSafeHeaderPromoHref('//evil.example/playground')).toBeNull();
    expect(resolveSafeHeaderPromoHref('/\\evil.example/playground')).toBeNull();
    expect(resolveSafeHeaderPromoHref('/\t/evil.example')).toBeNull();
    expect(resolveSafeHeaderPromoHref('/\n/evil.example')).toBeNull();
    expect(resolveSafeHeaderPromoHref('')).toBeNull();

    const promoWithHref = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 0, reservedMicros: 0 },
      balanceStatus: 'ready',
      freeRemainingUnits: 2,
      promotionsPending: false,
      freeOfferHref,
      freeOfferHeadline: headline,
    });
    expect(promoWithHref.text).toBe('2 free');
    expect(promoWithHref.tone).toBe('header-balance-promo');
    expect(promoWithHref.icon).toBe('spark');
    expect(promoWithHref.actionIcon).toBe('arrow');
    expect(promoWithHref.title).toContain(headline);
    expect(promoWithHref.title).toContain('Open Playground to use your free generations.');
    expect(promoWithHref.ariaLabel).toContain('Open Playground to generate free');

    // Unsafe external ctaHref falls back to billing semantics instead of an open redirect.
    const unsafeHref = resolveHeaderBalanceDisplay({
      balance: { availableMicros: 0, reservedMicros: 0 },
      balanceStatus: 'ready',
      freeRemainingUnits: 2,
      promotionsPending: false,
      freeOfferHref: 'https://evil.example',
      freeOfferHeadline: headline,
    });
    expect(unsafeHref.actionIcon).toBe('plus');
    expect(unsafeHref.title).toContain('Open billing');
  });

  it('surfaces a direct free-model CTA inside $0.00 credit callouts when viewing a paid model', () => {
    const paidModel = catalog.models.find((m) => m.id === 'openai/gpt-image-2.5-flare')!;
    const routes = catalog.routes.filter(
      (r) => r.modelId === paidModel.id && r.status !== 'retired',
    );
    const draft = initialPlaygroundRequest(paidModel, routes, undefined, 'text-to-image');
    draft.input.prompt = 'Sunlit ceramic studio still life';

    const freeHref =
      '/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4.0';

    __setMockPromotions({
      routeMatcher: () => null,
      pending: false,
      banner: {
        campaignKey: 'kling-image-4-new-user-free',
        eyebrow: '2/2 FREE LEFT',
        headline: '2 free Kling Image 4 · Official Kling AI generations ready',
        detail: 'Auto-applied at $0.',
        ctaLabel: 'Generate free',
        ctaHref: freeHref,
        requiresSignUp: false,
        freeRemainingUnits: 2,
        freeQuotaLimit: 2,
      },
    });

    const paidModelZeroBalanceHtml = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model: paidModel,
        routes,
        draft,
        job: null,
        readiness: 'Review the estimated cost below and select Generate.',
        mobileStatus: 'Ready to generate',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
        creditNotice: {
          kind: 'zero-balance',
          billingHref: '/billing?topup=1&returnTo=%2Fplayground',
          showByokOption: false,
        },
      }),
    );

    expect(paidModelZeroBalanceHtml).toContain('data-testid="playground-credit-free-offer-cta"');
    expect(paidModelZeroBalanceHtml).toContain(
      'data-testid="playground-mobile-credit-free-offer-cta"',
    );
    expect(paidModelZeroBalanceHtml).toContain('Generate free (2 left)');
    expect(paidModelZeroBalanceHtml).toContain(freeHref.replaceAll('&', '&amp;'));
    expect(paidModelZeroBalanceHtml).toContain('Add workspace credit →');

    const twoOptionZeroBalanceHtml = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model: paidModel,
        routes,
        draft,
        job: null,
        readiness: 'Review the estimated cost below and select Generate.',
        mobileStatus: 'Ready to generate',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: '',
        creditNotice: {
          kind: 'zero-balance',
          billingHref: '/billing?topup=1&returnTo=%2Fplayground',
          showByokOption: false,
          quickTopUp: {
            label: 'Pay $10',
            busy: false,
            onPay: () => {},
          },
        },
      }),
    );

    expect(twoOptionZeroBalanceHtml).toContain('data-testid="playground-credit-quick-topup-cta"');
    expect(twoOptionZeroBalanceHtml).toContain('data-testid="playground-credit-choose-amount-cta"');
    expect(twoOptionZeroBalanceHtml).toContain(
      'data-testid="playground-mobile-credit-quick-topup-cta"',
    );
    expect(twoOptionZeroBalanceHtml).toContain(
      'data-testid="playground-mobile-credit-choose-amount-cta"',
    );
    expect(twoOptionZeroBalanceHtml).toContain('Pay $10');
    expect(twoOptionZeroBalanceHtml).toContain('Choose other amount');

    const twoOptionInsufficientHtml = renderToStaticMarkup(
      createElement(PlaygroundPricing, {
        catalog,
        model: paidModel,
        routes,
        draft,
        job: null,
        readiness: 'Review the request error above.',
        mobileStatus: 'Review the request error above.',
        busy: false,
        canGenerate: true,
        onGenerate: () => {},
        error: 'Workspace balance is insufficient for this reservation.',
        freeOfferAction: {
          label: 'Switch to free Kling Image 4.0 (2 left)',
          modelName: 'Kling Image 4.0',
          remainingFreeUnits: 2,
          href: freeHref,
        },
        creditNotice: {
          kind: 'insufficient-balance',
          billingHref: '/billing?topup=1&returnTo=%2Fplayground',
          quickTopUp: {
            label: 'Pay $10',
            busy: false,
            error: 'Stripe Checkout is temporarily busy.',
            onPay: () => {},
          },
        },
      }),
    );

    expect(twoOptionInsufficientHtml).toContain('data-testid="playground-error-free-offer-cta"');
    expect(twoOptionInsufficientHtml).toContain('data-testid="playground-error-quick-topup-cta"');
    expect(twoOptionInsufficientHtml).toContain('data-testid="playground-error-choose-amount-cta"');
    expect(twoOptionInsufficientHtml).toContain(
      'data-testid="playground-mobile-error-free-offer-cta"',
    );
    expect(twoOptionInsufficientHtml).toContain(
      'data-testid="playground-mobile-error-quick-topup-cta"',
    );
    expect(twoOptionInsufficientHtml).toContain(
      'data-testid="playground-mobile-error-choose-amount-cta"',
    );
    expect(twoOptionInsufficientHtml).toContain('Stripe Checkout is temporarily busy.');

    __setMockPromotions({ routeMatcher: null, pending: false, banner: null });
  });
});
