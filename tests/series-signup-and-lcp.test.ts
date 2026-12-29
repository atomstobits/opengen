import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalog, getModel, getModelRoutes } from '@media-router/catalog';
import { buildModelConnectGuide } from '@media-router/docs';
import { GET as getModelConnect } from '../apps/web/app/api/model-connect/route';
import { GET as getDocsPriceModels } from '../apps/web/app/docs/price-models.json/route';
import {
  docsInitialPriceModels,
  docsPriceModels,
  seriesPriceModels,
} from '../apps/web/app/home-price-data';
import { sliceCatalogForModels } from '../apps/web/app/catalog-slice';
import { cheapest } from '../apps/web/app/series-estimates';
import {
  buildSeriesHeroSignedInState,
  buildSeriesHeroSignupState,
  isSeriesEstimateFreeOffer,
  resolveSafeSeriesOfferHref,
  resolveSeriesPlaygroundHref,
} from '../apps/web/app/series-signup-cta';
import type { WebPromotionBannerSummary } from '../apps/web/app/edition-contract';

const webAppDir = join(import.meta.dirname, '..', 'apps', 'web', 'app');

const LABELS = {
  signup: 'Sign up free',
  generationSignup: 'Sign up for free generations',
  apiKey: 'Get free API key',
} as const;

const SAMPLE_OFFER: WebPromotionBannerSummary = {
  campaignKey: 'kling-image-4-new-user-free',
  headline: '2 free Kling Image 4.0 generations',
  detail: 'New accounts get 2 free Kling Image 4.0 runs with no card required.',
  ctaLabel: 'Sign up for free generations',
  ctaHref: '/auth/login?returnTo=%2Fplayground',
  requiresSignUp: true,
  freeQuotaLimit: 2,
};

const DEFAULT_HREFS = {
  apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
  defaultSignupHref: '/auth/login?returnTo=%2Fplayground',
} as const;

describe('Series hero free sign-up CTA state', () => {
  it('hides while authority is being checked or when signed in', () => {
    expect(
      buildSeriesHeroSignupState({
        edition: 'ee',
        authenticated: false,
        checkingAuthority: true,
        oidcDisabled: false,
        ...DEFAULT_HREFS,
        promotionBanner: SAMPLE_OFFER,
        promotionsPending: false,
        labels: LABELS,
      }).visible,
    ).toBe(false);

    expect(
      buildSeriesHeroSignupState({
        edition: 'ee',
        authenticated: true,
        checkingAuthority: false,
        oidcDisabled: false,
        ...DEFAULT_HREFS,
        promotionBanner: SAMPLE_OFFER,
        promotionsPending: false,
        labels: LABELS,
      }).visible,
    ).toBe(false);
  });

  it('keeps OSS and OIDC-disabled deployments on Get free API key without SignupNote', () => {
    const oss = buildSeriesHeroSignupState({
      edition: 'oss',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      ...DEFAULT_HREFS,
      promotionBanner: SAMPLE_OFFER,
      promotionsPending: false,
      labels: LABELS,
    });
    expect(oss).toEqual({
      visible: true,
      label: 'Get free API key',
      href: '/auth/login?returnTo=%2Fapp%2Fkeys',
      nofollow: true,
      offer: null,
      showSignupNote: false,
    });

    const eeNoOidc = buildSeriesHeroSignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: true,
      ...DEFAULT_HREFS,
      promotionBanner: SAMPLE_OFFER,
      promotionsPending: false,
      labels: LABELS,
    });
    expect(eeNoOidc).toEqual({
      visible: true,
      label: 'Get free API key',
      href: '/app/keys',
      nofollow: false,
      offer: null,
      showSignupNote: false,
    });
  });

  it('renders the free generation offer from SSR snapshot while promotions are pending, then trusts live banner state', () => {
    const ssrPending = buildSeriesHeroSignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      ...DEFAULT_HREFS,
      initialSignup: {
        href: '/auth/login?returnTo=%2Fplayground',
        offer: SAMPLE_OFFER,
      },
      promotionBanner: null,
      promotionsPending: true,
      labels: LABELS,
    });
    expect(ssrPending).toEqual({
      visible: true,
      label: 'Sign up for free generations',
      href: '/auth/login?returnTo=%2Fplayground',
      nofollow: true,
      offer: SAMPLE_OFFER,
      showSignupNote: true,
    });

    const liveEnded = buildSeriesHeroSignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      ...DEFAULT_HREFS,
      initialSignup: {
        href: '/auth/login?returnTo=%2Fplayground',
        offer: SAMPLE_OFFER,
      },
      promotionBanner: null,
      promotionsPending: false,
      labels: LABELS,
    });
    expect(liveEnded).toEqual({
      visible: true,
      label: 'Sign up free',
      href: '/auth/login?returnTo=%2Fplayground',
      nofollow: true,
      offer: null,
      showSignupNote: true,
    });

    const modelTargeted = buildSeriesHeroSignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
      defaultSignupHref: '/auth/login?returnTo=%2Fplayground%3Fmodel%3Dbytedance%252Fseedance-2.5',
      initialSignup: {
        href: '/auth/login?returnTo=%2Fplayground',
        offer: null,
      },
      promotionBanner: null,
      promotionsPending: false,
      labels: LABELS,
    });
    expect(modelTargeted.href).toBe(
      '/auth/login?returnTo=%2Fplayground%3Fmodel%3Dbytedance%252Fseedance-2.5',
    );

    const previewOriginFallback = buildSeriesHeroSignupState({
      edition: 'ee',
      authenticated: false,
      checkingAuthority: false,
      oidcDisabled: false,
      apiKeyHref: '/auth/login?returnTo=%2Fapp%2Fkeys',
      defaultSignupHref: '/auth/login?returnTo=%2Fplayground%3Fmodel%3Dbytedance%252Fseedance-2.5',
      initialSignup: {
        href: 'https://opengen.dev/auth/login?returnTo=%2Fplayground',
        offer: null,
      },
      promotionBanner: null,
      promotionsPending: false,
      labels: LABELS,
    });
    expect(previewOriginFallback.href).toBe(
      'https://opengen.dev/auth/login?returnTo=%2Fplayground',
    );
  });

  it('preserves a non-default selected operation in Playground/signup URLs instead of falling back to the text sample', () => {
    const [seedance] = seriesPriceModels(['bytedance/seedance-2.5']);
    expect(seedance).toBeDefined();
    const quote = cheapest(seedance!)!;
    expect(quote.model.operation).toBe('text-to-video');

    const mismatched = resolveSeriesPlaygroundHref({
      modelId: 'bytedance/seedance-2.5',
      operation: 'image-to-video',
      quote,
    });
    expect(mismatched).toBe('/playground?model=bytedance%2Fseedance-2.5&operation=image-to-video');

    const matching = resolveSeriesPlaygroundHref({
      modelId: 'bytedance/seedance-2.5',
      operation: 'text-to-video',
      quote,
    });
    expect(matching).toContain('operation=text-to-video');
    expect(matching).toContain('route=');
    expect(matching).toContain('sample=');

    // When a selected variant has no text-only sample quote (or quote belongs to another variant),
    // never substitute another variant's quote.
    expect(
      resolveSeriesPlaygroundHref({
        modelId: 'xai/grok-imagine-video',
        quote: undefined,
      }),
    ).toBe('/playground?model=xai%2Fgrok-imagine-video');
    expect(
      resolveSeriesPlaygroundHref({
        modelId: 'xai/grok-imagine-video',
        quote,
      }),
    ).toBe('/playground?model=xai%2Fgrok-imagine-video');
  });

  it('builds zero-CLS signed-in hero CTA states covering free-current, free-other, zero-balance BYOK/credit, funded, and OSS', () => {
    const playgroundTarget =
      '/playground?model=google%2Fgemini-omni-1.2-flash&operation=text-to-video';
    const freePlaygroundHref =
      '/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4.0';
    const signedInFreeBanner: WebPromotionBannerSummary = {
      eyebrow: '2/2 FREE LEFT',
      headline: '2 free Kling Image 4 generations ready',
      detail: 'Auto-applied at $0 across Playground, API & MCP.',
      ctaLabel: 'Generate free',
      ctaHref: freePlaygroundHref,
      requiresSignUp: false,
      freeRemainingUnits: 2,
      freeQuotaLimit: 2,
    };

    // Hidden while signed out or checking authority.
    expect(
      buildSeriesHeroSignedInState({
        edition: 'ee',
        authenticated: false,
        checkingAuthority: false,
        playgroundHref: playgroundTarget,
        currentModelHasFreeOffer: false,
        promotionBanner: signedInFreeBanner,
        promotionsPending: false,
        balanceMicros: 0,
        balanceStatus: 'ready',
      }).visible,
    ).toBe(false);
    expect(
      buildSeriesHeroSignedInState({
        edition: 'ee',
        authenticated: true,
        checkingAuthority: true,
        playgroundHref: playgroundTarget,
        currentModelHasFreeOffer: false,
        promotionBanner: signedInFreeBanner,
        promotionsPending: false,
        balanceMicros: 0,
        balanceStatus: 'ready',
      }).visible,
    ).toBe(false);

    // Signed-in Google/GitHub user on a non-free model (e.g. /google/gemini-omni-1.2-flash):
    // keeps Open in Playground for this model + surfaces 1-tap Try free link to Kling Image 4.
    expect(
      buildSeriesHeroSignedInState({
        edition: 'ee',
        authenticated: true,
        checkingAuthority: false,
        playgroundHref: playgroundTarget,
        currentModelHasFreeOffer: false,
        promotionBanner: signedInFreeBanner,
        promotionsPending: false,
        balanceMicros: 0,
        balanceStatus: 'ready',
      }),
    ).toEqual({
      visible: true,
      primaryLabel: 'Open in Playground',
      primaryHref: playgroundTarget,
      primaryCtaKey: 'open_playground',
      showNoteSlot: true,
      noteKind: 'free_other',
      freeRemainingUnits: 2,
      freeOfferHref: freePlaygroundHref,
      freeOfferHeadline: '2 free Kling Image 4 generations ready',
      billingHref: `/billing?topup=1&returnTo=${encodeURIComponent(playgroundTarget)}`,
    });

    // Signed-in Google/GitHub user on the free-eligible model itself: upgrades primary CTA to Generate free.
    const freeCurrent = buildSeriesHeroSignedInState({
      edition: 'ee',
      authenticated: true,
      checkingAuthority: false,
      playgroundHref: freePlaygroundHref,
      currentModelHasFreeOffer: true,
      promotionBanner: signedInFreeBanner,
      promotionsPending: false,
      balanceMicros: 0,
      balanceStatus: 'ready',
    });
    expect(freeCurrent.primaryLabel).toBe('Generate free in Playground');
    expect(freeCurrent.primaryCtaKey).toBe('open_free_playground');
    expect(freeCurrent.noteKind).toBe('free_current');

    // Signed-in Email OTP or exhausted-quota user at $0 balance: surfaces BYOK + Add credit (returning to Playground).
    const zeroBalance = buildSeriesHeroSignedInState({
      edition: 'ee',
      authenticated: true,
      checkingAuthority: false,
      playgroundHref: playgroundTarget,
      currentModelHasFreeOffer: false,
      promotionBanner: {
        eyebrow: '50% OFF',
        headline: '50% off Kling image generation active on your account',
        detail: 'Automatically applied on official Kling image routes.',
        ctaLabel: 'View model',
        ctaHref: '/kling/kling-image-4',
        requiresSignUp: false,
        discountPercent: 50,
      },
      promotionsPending: false,
      balanceMicros: 0,
      balanceStatus: 'ready',
    });
    expect(zeroBalance.primaryLabel).toBe('Open in Playground');
    expect(zeroBalance.noteKind).toBe('zero_balance');
    expect(zeroBalance.billingHref).toBe(
      `/billing?topup=1&returnTo=${encodeURIComponent(playgroundTarget)}`,
    );

    // Funded EE user keeps single-line standard note; OSS hides note slot to match OSS SSR height.
    expect(
      buildSeriesHeroSignedInState({
        edition: 'ee',
        authenticated: true,
        checkingAuthority: false,
        playgroundHref: playgroundTarget,
        currentModelHasFreeOffer: false,
        promotionBanner: null,
        promotionsPending: false,
        balanceMicros: 5_000_000,
        balanceStatus: 'ready',
      }).noteKind,
    ).toBe('standard');
    const ossSignedIn = buildSeriesHeroSignedInState({
      edition: 'oss',
      authenticated: true,
      checkingAuthority: false,
      playgroundHref: playgroundTarget,
      currentModelHasFreeOffer: false,
      promotionBanner: null,
      promotionsPending: false,
      balanceMicros: null,
      balanceStatus: 'idle',
    });
    expect(ossSignedIn.visible).toBe(true);
    expect(ossSignedIn.showNoteSlot).toBe(false);
    expect(ossSignedIn.noteKind).toBe('none');

    // Offer href sanitizer blocks external/auth/API destinations and dot-segment traversal.
    expect(resolveSafeSeriesOfferHref('https://evil.example/playground')).toBeNull();
    expect(resolveSafeSeriesOfferHref('//evil.example/playground')).toBeNull();
    expect(resolveSafeSeriesOfferHref('/auth/login?returnTo=%2Fplayground')).toBeNull();
    expect(resolveSafeSeriesOfferHref('/api/promotions')).toBeNull();
    expect(resolveSafeSeriesOfferHref('/playground/../auth/login')).toBeNull();
    expect(resolveSafeSeriesOfferHref('/playground/./../api/keys')).toBeNull();
    expect(resolveSafeSeriesOfferHref('/playground/%2e%2e/auth/login')).toBeNull();
    expect(resolveSafeSeriesOfferHref(freePlaygroundHref)).toBe(freePlaygroundHref);

    // isSeriesEstimateFreeOffer checks operation match and remaining quota.
    const [klingImage4] = seriesPriceModels(['kling/kling-image-4.0']);
    const klingQuote = cheapest(klingImage4!)!;
    expect(
      isSeriesEstimateFreeOffer({
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        quote: klingQuote,
        matchOffer: () => ({
          promotionId: 'kling-image-4-new-user-free',
          kind: 'free-generations',
          badgeLabel: '2 FREE',
          detailLabel: '2 free left',
          discountPercent: 100,
          discountBps: 10000,
          coversFullCost: true,
          remainingFreeUnits: 2,
          quotaLimit: 2,
        }),
      }),
    ).toBe(true);
    expect(
      isSeriesEstimateFreeOffer({
        modelId: 'kling/kling-image-4.0',
        operation: 'image-edit',
        quote: klingQuote,
        matchOffer: () => ({
          promotionId: 'kling-image-4-new-user-free',
          kind: 'free-generations',
          badgeLabel: '2 FREE',
          detailLabel: '2 free left',
          discountPercent: 100,
          discountBps: 10000,
          coversFullCost: true,
          remainingFreeUnits: 2,
          quotaLimit: 2,
        }),
      }),
    ).toBe(false);
  });
});

describe('GET /api/model-connect on-demand guide endpoint', () => {
  it('returns the exact single-source ModelConnectGuide with public CDN caching headers', async () => {
    const res = await getModelConnect(
      new Request(
        'https://opengen.invalid/api/model-connect?modelId=bytedance%2Fseedance-2.5&operation=image-to-video',
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('public');
    expect(res.headers.get('cache-control')).toContain('s-maxage=3600');
    const body = (await res.json()) as { data: ReturnType<typeof buildModelConnectGuide> };

    const model = getModel('bytedance/seedance-2.5')!;
    const expected = buildModelConnectGuide({
      modelId: model.id,
      operation: 'image-to-video',
      origin: '{{ORIGIN}}',
      catalog: sliceCatalogForModels(catalog, [model], getModelRoutes(model.id, catalog)),
    });
    expect(body.data).toEqual(expected);
  });

  it('rejects missing, unknown, or unsupported model/operation queries with no-store', async () => {
    const missing = await getModelConnect(new Request('https://opengen.invalid/api/model-connect'));
    expect(missing.status).toBe(400);
    expect(missing.headers.get('cache-control')).toBe('no-store');

    const unknownModel = await getModelConnect(
      new Request('https://opengen.invalid/api/model-connect?modelId=unknown%2Fmodel'),
    );
    expect(unknownModel.status).toBe(404);
    expect(unknownModel.headers.get('cache-control')).toBe('no-store');

    const badOp = await getModelConnect(
      new Request(
        'https://opengen.invalid/api/model-connect?modelId=bytedance%2Fseedance-2.5&operation=not-an-op',
      ),
    );
    expect(badOp.status).toBe(400);
    expect(badOp.headers.get('cache-control')).toBe('no-store');

    const unsupportedOp = await getModelConnect(
      new Request(
        'https://opengen.invalid/api/model-connect?modelId=openai%2Fgpt-image-2&operation=text-to-speech',
      ),
    );
    expect(unsupportedOp.status).toBe(400);
    expect(unsupportedOp.headers.get('cache-control')).toBe('no-store');
  });
});

describe('Series page Desktop LCP, CSS, and RSC payload hygiene', () => {
  it('keeps model-3d-viewer CSS out of LazyModel3dViewer and lazy-loads the example modal from SeriesExamples', () => {
    const lazy3dSrc = readFileSync(join(webAppDir, 'model-3d-viewer-lazy.tsx'), 'utf8');
    expect(lazy3dSrc).not.toContain('model-3d-viewer.module.css');

    const seriesExamplesSrc = readFileSync(join(webAppDir, 'series-examples.tsx'), 'utf8');
    expect(seriesExamplesSrc).toContain("from './example-thumbnail'");
    expect(seriesExamplesSrc).not.toMatch(/from\s+['"]\.\/gallery-media['"]/);
    expect(seriesExamplesSrc).not.toMatch(/from\s+['"]\.\/playground-video['"]/);
    expect(seriesExamplesSrc).toContain("import('./series-example-dialog')");
  });

  it('serializes only the default initial connect guide into SSR HTML and elevates SeriesSignup above series-meta', () => {
    const seriesPageSrc = readFileSync(join(webAppDir, '[provider]/[series]/page.tsx'), 'utf8');
    expect(seriesPageSrc).toContain('if (model.id === defaultConnectModelId)');
    expect(seriesPageSrc).toContain('loading="eager"');
    const highlightsIdx = seriesPageSrc.indexOf('<SeriesHighlights');
    const signupIdx = seriesPageSrc.indexOf('<SeriesSignup />');
    const metaIdx = seriesPageSrc.indexOf("'series-meta'");
    expect(highlightsIdx).toBeGreaterThan(-1);
    expect(signupIdx).toBeGreaterThan(highlightsIdx);
    expect(metaIdx).toBeGreaterThan(signupIdx);

    const globalsCss = readFileSync(join(webAppDir, 'globals.css'), 'utf8');
    expect(globalsCss).toMatch(/\.series-hero-cta\s*\{[^}]*min-height:\s*44px;/s);
    expect(globalsCss).toMatch(
      /\.series-hero-cta\s+\.generation-signup-note\s*\{[^}]*flex-basis:\s*100%;[^}]*min-height:\s*30px;/s,
    );
    expect(globalsCss).toMatch(/\.generation-signup-details\s*\{[^}]*white-space:\s*normal;/s);
    expect(globalsCss).toMatch(
      /\.series-pricing\s+#examples,\s*\.series-pricing\s+#connect,\s*\.series-pricing\s+\.series-about\s*\{[^}]*content-visibility:\s*auto;/s,
    );

    const seriesConnectSrc = readFileSync(join(webAppDir, 'series-connect.tsx'), 'utf8');
    expect(seriesConnectSrc).not.toContain('lastGuideRef');
    expect(seriesConnectSrc).toContain('{!activeGuide ? (');
    expect(seriesConnectSrc).toContain('{activeGuide && selectedCode && (');
    expect(seriesConnectSrc).toContain("trackClientEvent('series_cta_clicked'");

    const seriesSidebarSrc = readFileSync(join(webAppDir, 'series-sidebar.tsx'), 'utf8');
    expect(seriesSidebarSrc).toContain('data-testid="series-sidebar-cta"');
    expect(seriesSidebarSrc).toContain('data-testid="series-sidebar-signup"');
    expect(seriesSidebarSrc).toContain('data-testid="series-sidebar-connect-mcp"');
    expect(seriesSidebarSrc).toContain("trackClientEvent('series_cta_clicked'");
    expect(seriesSidebarSrc).not.toContain('quote ?? lowest');
    expect(globalsCss).toMatch(/\.series-sidebar-list\s*\{[^}]*overflow-y:\s*auto;/s);
    expect(globalsCss).toMatch(/\.series-sidebar-cta\s*\{[^}]*flex-shrink:\s*0;/s);
  });

  it('keeps /docs SSR payloads lean by lazily loading full PriceLab catalog and fetching remote page Markdown on demand', async () => {
    const initial = docsInitialPriceModels();
    const full = docsPriceModels();
    expect(new Set(initial.map((m) => m.operation))).toEqual(
      new Set([
        'text-to-image',
        'text-to-video',
        'text-to-audio',
        'text-to-speech',
        'text-to-3d',
        'world-session',
      ]),
    );
    expect(initial.length).toBe(6);
    const initialBytes = Buffer.byteLength(JSON.stringify(initial), 'utf8');
    const fullBytes = Buffer.byteLength(JSON.stringify(full), 'utf8');
    expect(initialBytes).toBeLessThan(fullBytes * 0.2);

    const res = getDocsPriceModels();
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('cache-control')).toContain('public');
    expect(await res.json()).toEqual(full);

    const docsPages = [
      join(webAppDir, 'docs', 'page.tsx'),
      join(webAppDir, 'docs', 'doc-page-view.tsx'),
      join(webAppDir, 'docs', 'api', 'page.tsx'),
      join(webAppDir, 'docs', 'clients', 'page.tsx'),
      join(webAppDir, 'docs', 'clients', '[client]', 'page.tsx'),
    ];
    for (const filePath of docsPages) {
      const src = readFileSync(filePath, 'utf8');
      expect(src, filePath).not.toContain('pageMarkdown=');
      expect(src, filePath).not.toMatch(/pageMarkdown,/);
    }

    const docsHubSrc = readFileSync(join(webAppDir, 'docs', 'page.tsx'), 'utf8');
    const docViewSrc = readFileSync(join(webAppDir, 'docs', 'doc-page-view.tsx'), 'utf8');
    expect(docsHubSrc).toContain('docsInitialPriceModels()');
    expect(docsHubSrc).toContain('fullCatalogUrl="/docs/price-models.json"');
    expect(docViewSrc).toContain('docsInitialPriceModels()');
    expect(docViewSrc).toContain('fullCatalogUrl="/docs/price-models.json"');
  });
});
