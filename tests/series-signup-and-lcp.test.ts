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
  buildSeriesHeroSignupState,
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
