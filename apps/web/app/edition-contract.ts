import type { GalleryExample } from './example-library-core';
import type { Metadata } from 'next';
import type { ComponentType, ReactNode } from 'react';
import type { Catalog, Model, Operation } from '@media-router/contracts';
import type { McpToolSummary } from './.well-known/discovery';
import type { LegalSurfacePresentation } from './legal/presentation';

export interface HeroModelPricing {
  readonly modelId: string;
  readonly modelName: string;
  readonly seriesHref: string;
  readonly resolution: string;
  readonly providerName: string | null;
  readonly priceLabel: string | null;
  readonly comparePriceLabel: string | null;
  readonly discountLabel: string | null;
  readonly priceNote: string;
  readonly sourceUrl: string;
}

export interface HeroComparisonMedia {
  readonly heroPosterWebp: string;
  readonly heroPosterAvif?: string;
  readonly heroPosterMobileWebp?: string;
  readonly heroPosterMobileAvif?: string;
  readonly heroVideoAv1?: string;
  readonly heroVideoH264: string;
  readonly inputThumbWebp: string;
  readonly inputImageWebp: string;
  readonly inputImagesWebp: string[];
  readonly modalLeftVideo: string;
  readonly modalRightVideo: string;
  readonly modalLeftPoster: string;
  readonly modalRightPoster: string;
}

export interface HeroComparisonItem {
  readonly id: string;
  readonly resolution: '480p' | '720p' | '1080p';
  readonly operation: Operation;
  readonly durationSec: number;
  readonly heroDurationSec: number;
  readonly shortPrompt: string;
  readonly fullPrompt: string;
  readonly inputRole: string;
  readonly inputCount: number;
  readonly left: HeroModelPricing;
  readonly right: HeroModelPricing;
  readonly media: HeroComparisonMedia;
}

export interface PricingHighlightRow {
  readonly routeId: string;
  readonly modelId: string;
  readonly modelName: string;
  readonly modality: Model['modality'];
  readonly href: string;
  readonly providerName: string;
  readonly official: boolean;
  readonly region: string | null;
  readonly status: 'live-verified' | 'documented';
  readonly scopeLabel: string;
  readonly priceLabel: string;
  readonly priceAvailable: boolean;
  readonly priceNote: string;
  readonly checkedAt: string;
  readonly sourceUrl: string;
}

export interface PricingCatalogSummary {
  readonly stats: {
    readonly modelsCount: number;
    readonly seriesCount: number;
    readonly routesCount: number;
    readonly providersCount: number;
    readonly liveVerifiedCount: number;
    readonly documentedCount: number;
  };
  readonly liveVerifiedHighlights: readonly PricingHighlightRow[];
  readonly documentedHighlights: readonly PricingHighlightRow[];
}

export interface WebEditionFeatures {
  readonly billing: boolean;
  readonly hostedLegal: boolean;
  readonly pricingPage: boolean;
  readonly operatorBilling: boolean;
  readonly teams: boolean;
  readonly feedback: boolean;
  readonly heroVideo: boolean;
  readonly uploadHandoff?: boolean;
}

export interface WebProtocolTarget {
  readonly method: string;
  readonly path: string;
}

export interface WebPrivateWorkspaceAuthority {
  readonly workspaceId: string | null;
  readonly recoveryScope?: string | null;
}

export type WebAnalyticsValue = string | number | boolean | null | undefined;
export type WebAnalyticsProperties = Readonly<Record<string, WebAnalyticsValue>>;

export interface WebRoutePromotionTarget {
  readonly routeId: string;
  readonly modelId: string;
  readonly deploymentId: string;
  readonly providerId: string;
  readonly modality: Model['modality'];
  readonly operation?: Operation;
  readonly official: boolean;
  readonly count?: number;
}

export interface WebPromotionBannerSummary {
  readonly eyebrow: string;
  readonly headline: string;
  readonly detail: string;
  readonly ctaLabel: string;
  readonly ctaHref: string;
  readonly requiresSignUp: boolean;
  readonly freeQuotaLimit?: number;
  readonly freeRemainingUnits?: number;
  readonly discountPercent?: number;
}

/** Public presentation data only, populated while generating a static public page. */
export interface PublicSignup {
  readonly href: string;
  readonly offer: (WebPromotionBannerSummary & { readonly campaignKey: string }) | null;
}

export interface WebRoutePromotionPreview {
  readonly promotionId: string;
  readonly kind: 'free-generations' | 'percent-discount';
  readonly badgeLabel: string;
  readonly detailLabel: string;
  readonly discountPercent: number;
  readonly discountBps: number;
  readonly coversFullCost: boolean;
  readonly remainingFreeUnits?: number;
  readonly quotaLimit?: number;
  readonly secondaryBadgeLabel?: string;
  readonly ineligibilityNote?: string;
}

/**
 * Safely applies a route promotion preview to an integer micro-USD list price.
 * Clamps and truncates `discountBps` into `0..10000` so malformed values never throw during render.
 */
export function applyWebPromotionDiscountMicros(
  listMicros: number,
  promotion: Pick<WebRoutePromotionPreview, 'coversFullCost' | 'discountBps'>,
): number {
  if (!Number.isFinite(listMicros) || listMicros <= 0) return listMicros;
  if (promotion.coversFullCost) return 0;
  if (!Number.isFinite(promotion.discountBps)) return listMicros;
  const clampedBps = Math.min(10_000, Math.max(0, Math.trunc(promotion.discountBps)));
  if (clampedBps <= 0) return listMicros;
  if (clampedBps >= 10_000) return 0;
  return Number((BigInt(Math.trunc(listMicros)) * BigInt(10_000 - clampedBps)) / 10_000n);
}

export interface SkillShowcaseExample {
  readonly id: string;
  readonly skillSlug: string;
  /** Verified ISO-8601 publication date (`YYYY-MM-DD`) or RFC-3339 timestamp with explicit timezone. */
  readonly publishedAt: string;
  readonly title: string;
  readonly summary: string;
  readonly mode: 'remix' | 'replicate';
  readonly source: {
    readonly platform: 'tiktok' | 'youtube' | 'instagram' | 'x' | 'linkedin' | 'direct';
    readonly postUrl: string;
    /** Dated count for the attributed original, never for the OpenGen output. */
    readonly metric?: {
      readonly kind: 'views' | 'impressions';
      readonly count: number;
      readonly observedOn: string;
      readonly via: string;
    };
    readonly authorHandle: string;
    readonly caption: string;
    readonly aspectRatio: '9:16' | '16:9' | '1:1';
    readonly durationSeconds: number;
  };
  readonly media: {
    /** Optional silent, synchronized side-by-side clip for inline autoplay only. */
    readonly comparisonPreviewUrl?: string;
    readonly originalVideoUrl: string;
    readonly originalPosterUrl: string;
    readonly replicaVideoUrl: string;
    readonly replicaPosterUrl: string;
    /** Verified duration in seconds of the hosted replica video (`replicaVideoUrl`). */
    readonly replicaDurationSeconds?: number;
  };
  readonly workflow: {
    readonly brief: string;
    readonly models: readonly string[];
    readonly renderMode: 'timeline' | 'composition';
    readonly shotCount: number;
    readonly estimatedCostUsd?: number;
    readonly actualCostUsd?: number;
    readonly wallTimeLabel?: string;
  };
  readonly metrics?: {
    readonly durationDeltaSeconds?: number;
    readonly ssimMean?: number;
    readonly psnrMean?: number;
  };
}

export interface WebEditionFooterLink {
  readonly section: 'product' | 'developers' | 'company';
  readonly label: string;
  readonly href: string;
}

export interface WebEditionSitemapEntry {
  readonly path: string;
  readonly lastModified?: string;
}

export interface WebEditionLlmsLink {
  readonly label: string;
  readonly url: string;
  readonly note?: string;
}

export interface WebEditionLinkItem {
  readonly label: string;
  readonly href: string;
  readonly description?: string;
}

export interface WebEditionDocsLink extends WebEditionLinkItem {
  /** Heading id the link belongs under. Without one it goes at the end of the page. */
  readonly section?: string;
}

export interface WebEditionLlmsSection {
  readonly title: string;
  readonly links: readonly WebEditionLinkItem[];
}

export interface WebQuickTopUpResult {
  readonly ok: boolean;
  readonly redirected?: boolean;
  readonly refreshedBalance?: boolean;
  readonly message?: string;
  readonly fallbackHref?: string;
}

export interface WebQuickTopUpClient {
  readonly minAmountCents: number;
  readonly startCheckout: (input: {
    readonly workspaceId: string;
    readonly recoveryScope: string;
    readonly amountCents: number;
    readonly returnTo: string;
    /** Checked before mutating billing state or navigating so workspace switches abort cleanly. */
    readonly isCurrentWorkspace?: () => boolean;
  }) => Promise<WebQuickTopUpResult>;
}

export interface WebEditionClient {
  readonly SkillPublisher?: ComponentType;
  readonly edition: 'oss' | 'ee';
  readonly features: WebEditionFeatures;
  readonly quickTopUp?: WebQuickTopUpClient;
  readonly extraFooterLinks?: readonly WebEditionFooterLink[];
  readonly AnalyticsProvider: ComponentType<{ children: ReactNode }> | null;
  readonly AnalyticsFooterControl: ComponentType | null;
  /** Only opt-in analytics may correlate a browser action with a login. */
  readonly canTrackEvents?: () => boolean;
  readonly trackEvent: (name: string, properties?: WebAnalyticsProperties) => void;
  readonly TopPromotionBanner: ComponentType<{ overlay?: boolean }> | null;
  readonly RoutePromotionBadge: ComponentType<{
    target: WebRoutePromotionTarget;
    compact?: boolean;
  }> | null;
  readonly useRoutePromotionMatcher?: () => (
    target: WebRoutePromotionTarget,
  ) => WebRoutePromotionPreview | null;
  readonly usePromotionsPending?: () => boolean;
  readonly usePromotionBanner?: () => WebPromotionBannerSummary | null;
  readonly WorkspaceAdministration: ComponentType<{
    section?: 'all' | 'account' | 'members';
    includeSettings?: boolean;
    expectedAuthority?: WebPrivateWorkspaceAuthority;
    onActiveWorkspaceName?: (name: string | null) => void;
  }> | null;
  readonly HeroMedia: ComponentType<{
    videoUrl?: string;
    posterUrl?: string;
  }> | null;
  readonly HeroSplitMedia: ComponentType<{
    clip: HeroComparisonItem;
    nextClip?: HeroComparisonItem;
    paused: boolean;
    loopSingle: boolean;
    onEnded: () => void;
    onProgress: (percent: number) => void;
  }> | null;
  readonly HeroComparisonModal: ComponentType<{
    clip: HeroComparisonItem;
    agentPrompt: string;
    agentGuides: readonly { readonly slug: string; readonly name: string }[];
    onClose: () => void;
  }> | null;
}

export type WebLegalSlug = 'terms' | 'privacy' | 'data-processing' | 'subprocessors';

export interface WebProxyHooks {
  readonly useRawBody?: (pathname: string, method: string) => boolean;
  readonly preflightRequest?: (params: {
    request: Request;
    path: string;
    pathname: string;
    env: Readonly<Record<string, string | undefined>>;
    unavailable: () => Response;
  }) => Response | undefined;
  readonly requestHeaders?: (params: {
    path: string;
    pathname: string;
  }) => readonly string[] | undefined;
  readonly responsePolicy?: (params: {
    path: string;
    pathname: string;
  }) => { forwardSetCookie: boolean; headers?: readonly string[] } | undefined;
  readonly decorateHeaders?: (params: {
    request: Request;
    headers: Headers;
    path: string;
    pathname: string;
    env: Readonly<Record<string, string | undefined>>;
    nowMs: number;
    extractClientIp: (
      request: Request,
      env: Readonly<Record<string, string | undefined>>,
    ) => string | null;
    signClientIpProof: (params: {
      secret: string;
      ip: string;
      method: string;
      pathname: string;
      nowMs: number;
    }) => string;
    clientIpProofHeader: string;
  }) => void;
  readonly requiresTransportIdentity?: (pathname: string) => boolean;
  readonly isTransportStatusFailure?: (pathname: string, status: number) => boolean;
}

export interface WebEditionPages {
  readonly BillingPage: ComponentType;
  readonly PricingPage: ComponentType;
  readonly FeedbackPage: ComponentType;
  readonly UploadPage: ComponentType;
  readonly renderLegalPage: (slug: WebLegalSlug) => ReactNode;
  readonly renderRefundsPage: () => never;
}

export interface WebLegacyPrefixRedirect {
  /** Normalized source path prefix without trailing slash (e.g. `'/blog'`). */
  readonly from: string;
  /** Normalized destination path prefix without trailing slash (e.g. `'/resources/blog'`). */
  readonly to: string;
  /** Whether redirected child paths should end with a trailing slash (e.g. `'/resources/blog/slug/'`). */
  readonly trailingSlash?: boolean;
}

export interface WebEdition {
  /** Supply stable, globally unique IDs. Core reserves the modelId:operation IDs of starter results. */
  readonly getPublicSignup?: () => Promise<PublicSignup>;
  readonly publicPromotionPreview?: (request: Request) => Promise<Response | null>;
  /** Backwards-compatible async curated gallery hook consumed by async pages/routes when `getGalleryExamplesSync` is absent. */
  readonly getGalleryExamples?: () => Promise<readonly GalleryExample[]>;
  /**
   * Preferred single curated gallery hook: consumed by both synchronous discovery (`sitemap()`,
   * `proxy()` Markdown twins) and async pages/routes (`/examples`, `/examples/[slug]`, `/feed.xml`,
   * `/[provider]/[series]`, `/playground`). Required for synchronous sitemap and `.md` twin discovery.
   */
  readonly getGalleryExamplesSync?: () => readonly GalleryExample[];
  /**
   * Synchronous curated side-by-side showcase examples for an MCP skill slug (e.g. `'reverse-video'`).
   * Rendered above the brief composer and emitted into JSON-LD, Markdown twins, and sitemap freshness.
   */
  readonly loadSkillExamples?: () => Promise<readonly SkillShowcaseExample[]>;
  readonly getSkillExamplesSync?: (skillSlug: string) => readonly SkillShowcaseExample[];
  readonly edition: 'oss' | 'ee';
  readonly features: WebEditionFeatures;
  readonly extraProtocolTargets: readonly WebProtocolTarget[];
  readonly extraOperationTargets: Readonly<Record<string, WebProtocolTarget>>;
  readonly hiddenOperationIds: readonly string[];
  readonly extraSitemapPaths?: readonly string[];
  /** Exact normalized legacy/alias path redirects owned by this edition (e.g. `'/blog' -> '/resources/blog/'`), served by `proxy()` as HTTP 308 preserving query parameters. */
  readonly extraLegacyRedirects?: ReadonlyMap<string, string>;
  /** Prefix-based legacy/alias path redirects owned by this edition (e.g. `'/blog/<slug>' -> '/resources/blog/<slug>/'`), served by `proxy()` as HTTP 308 preserving query parameters. */
  readonly extraLegacyPrefixRedirects?: readonly WebLegacyPrefixRedirect[];
  readonly extraSitemapEntries?: () => readonly WebEditionSitemapEntry[];
  /** Tools this edition's server adds to `/mcp`, so pages and the server card count them too. */
  readonly extraMcpTools?: readonly McpToolSummary[];
  readonly extraLlmsCoreLinks?: (origin: string) => readonly WebEditionLlmsLink[];
  readonly extraLlmsSections?: readonly WebEditionLlmsSection[];
  readonly getSeriesEditorialGuides?: (seriesId: string) => readonly WebEditionLinkItem[];
  /** Articles for a docs page, such as `/docs/faq` or `/docs/clients/claude`. */
  readonly getDocsEditorialGuides?: (path: string) => readonly WebEditionDocsLink[];
  readonly paymentWebhookPath?: string;
  readonly resolveWebhookPath?: (provider: string) => string | undefined;
  readonly isExactRegisteredPath?: (
    matchedPath: string,
    requestPath: string,
    method: string,
  ) => boolean | undefined;
  readonly createBackendTransport?: (options: {
    env?: Readonly<Record<string, string | undefined>>;
    request?: typeof fetch;
  }) => (backendUrl: string) => Promise<string | undefined>;
  readonly proxyHooks?: WebProxyHooks;
  readonly handleAnalyticsProxy?: (
    request: Request,
    segments: readonly string[],
  ) => Promise<Response> | Response;
  readonly handleAnalyticsConfig?: (request: Request) => Promise<Response> | Response;
  readonly readLegalPresentation: (
    env?: Readonly<Record<string, string | undefined>>,
    now?: number,
  ) => LegalSurfacePresentation;
  readonly getHeroComparisonsSafe: () => HeroComparisonItem[];
  readonly renderPricingMarkdown?: (origin?: string) => string;
  readonly pricingDatasetStructuredData?: (sourceCatalog?: Catalog) => Record<string, unknown>;
  readonly buildPricingCatalogSummary?: (sourceCatalog?: Catalog) => PricingCatalogSummary;
  readonly billingMetadata: Metadata;
  readonly membersMetadata: Metadata;
  readonly pricingMetadata: Metadata;
  readonly feedbackMetadata: Metadata;
  readonly uploadMetadata: Metadata;
  readonly legalPageMetadata: (slug: WebLegalSlug) => Metadata;
  readonly renderLegalMarkdown: (slug: WebLegalSlug) => Response;
  readonly renderLegalPublicationManifest: () => Response;
  readonly renderRefundsMarkdown: () => Response;
}
