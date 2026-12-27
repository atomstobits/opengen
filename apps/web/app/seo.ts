import { publishedExamples } from './skills/published-examples';
import { galleryPath, watchPath } from './skills/example-paths';
import { createElement } from 'react';
import type { Metadata } from 'next';
import {
  catalog,
  getModel,
  modelProviders,
  getModelProviderSeries,
  getSeriesDetail,
  getSeriesForModel,
  isListedSeries,
  listedModels,
  listedSeries,
  modelSeries,
  previewModelSeries,
  seriesHref,
} from '@media-router/catalog';
import {
  featureSkillSlugs,
  operationLabel,
  type ModelProvider,
  type ModelSeries,
  type PreviewModelSeries,
} from '@media-router/contracts';
import { DOC_PAGES } from '@media-router/docs';
import { webEdition } from '@opengen/web-edition';
import type { SkillShowcaseExample } from './edition-contract';
import { sortByPublishedAtDesc } from './skills/skill-examples-sort';
import { AGENT_EVIDENCE_DATE, AGENT_REVIEW_DATE, agentClients } from './docs/clients/clients';
import { exampleSlug, getCuratedExamplesSync, type GalleryExample } from './example-library';
import { canonicalUrl, siteOrigin } from './origin';
import {
  buildSeriesPricingSummary,
  buildSeriesSeoDescription,
  buildSeriesSeoTitle,
  latestSeriesSourceCheckDate,
} from './series-pricing-summary';

export { canonicalUrl, siteOrigin };

export const SITE_NAME = 'OpenGen';
export const SITE_DESCRIPTION =
  'Find the cheapest API & MCP route for Seedance, GPT Image, MiniMax & Gemini. Compare BytePlus, Gemini, BFL, fal & Replicate — pay-as-you-go, no subscription.';

const OPENGEN_GITHUB_REPO = 'https://github.com/atomstobits/opengen';

const VERIFIED_ORG_SAME_AS = [
  OPENGEN_GITHUB_REPO,
  'https://www.npmjs.com/package/@opengen-dev/cli',
] as const;

function configuredOrgSameAs(): string[] {
  const extra = (process.env.OPENGEN_ORG_SAME_AS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => {
      if (!item) return false;
      try {
        const parsed = new URL(item);
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
      } catch {
        return false;
      }
    });
  return [...new Set([...VERIFIED_ORG_SAME_AS, ...extra])];
}

export function publicIndexingEnabled(): boolean {
  return process.env.VERCEL_ENV !== 'preview' && process.env.OPENGEN_NOINDEX !== 'true';
}

export function pageMetadata({
  title,
  description,
  path,
  noindex = false,
  image,
  markdownPath,
}: {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
  image?: {
    url: string;
    width?: number;
    height?: number;
    alt: string;
  };
  markdownPath?: string;
}): Metadata {
  const url = canonicalUrl(path);
  const index = publicIndexingEnabled() && !noindex;
  const resolvedImage = {
    url: image?.url ?? canonicalUrl('/opengraph-image.png'),
    width: image?.width ?? 1200,
    height: image?.height ?? 630,
    alt: image?.alt ?? 'OpenGen — image, video, audio, 3D, and world model APIs',
  };
  return {
    title,
    description,
    alternates: {
      canonical: url,
      ...(markdownPath ? { types: { 'text/markdown': canonicalUrl(markdownPath) } } : {}),
    },
    robots: {
      index,
      follow: true,
      googleBot: { index, follow: true, 'max-image-preview': 'large' },
    },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title,
      description,
      url,
      locale: 'en_US',
      images: [resolvedImage],
    },
    twitter: { card: 'summary_large_image', title, description, images: [resolvedImage.url] },
  };
}

export function providerPageTitle(provider: ModelProvider): string {
  return /ai$/i.test(provider.name)
    ? `${provider.name} Models: API & MCP Pricing | OpenGen`
    : `${provider.name} AI Models: API & MCP Pricing | OpenGen`;
}

function selectFeaturedProviderSeriesNames(seriesList: readonly ModelSeries[], max = 3): string[] {
  const picked: string[] = [];
  const seenFamily = new Set<string>();
  for (const item of seriesList) {
    const family = item.name.trim().split(/\s+/)[0]?.toLowerCase() ?? item.id;
    if (seenFamily.has(family)) continue;
    seenFamily.add(family);
    picked.push(item.name);
    if (picked.length >= max) return picked;
  }
  for (const item of seriesList) {
    if (picked.includes(item.name)) continue;
    picked.push(item.name);
    if (picked.length >= max) break;
  }
  return picked;
}

export function providerMetadata(provider: ModelProvider): Metadata {
  const seriesList = getModelProviderSeries(provider.id).filter(isListedSeries);
  const featured = selectFeaturedProviderSeriesNames(seriesList, 3);
  const remaining = seriesList.length - featured.length;
  const featuredClause =
    featured.length > 0
      ? ` (${remaining > 0 ? `${featured.join(', ')} & ${remaining} more` : featured.join(', ')})`
      : '';
  return pageMetadata({
    title: providerPageTitle(provider),
    description: `Compare ${seriesList.length} ${provider.name} model series${featuredClause}. Source-linked API & MCP pricing, variants & BYOK.`,
    path: `/${provider.id}`,
    markdownPath: `/${provider.id}.md`,
  });
}
/** @deprecated Use providerMetadata. */
export const companyMetadata = providerMetadata;

export function seriesPageTitle(series: ModelSeries): string {
  return buildSeriesSeoTitle(series, buildSeriesPricingSummary(series));
}

export function seriesMetadata(series: ModelSeries): Metadata {
  const summary = buildSeriesPricingSummary(series);
  return pageMetadata({
    title: buildSeriesSeoTitle(series, summary),
    description: buildSeriesSeoDescription(series, summary),
    path: `/${series.id}`,
    markdownPath: `/${series.id}.md`,
    image: {
      url: canonicalUrl(`/${series.id}/opengraph-image`),
      width: 1200,
      height: 630,
      alt: summary.retired
        ? `${series.name} is retired — OpenGen`
        : `${series.name} API providers, variants & pricing — OpenGen`,
    },
  });
}

export function previewSeriesMetadata(
  preview: PreviewModelSeries,
  provider: ModelProvider,
): Metadata {
  const modalityWord =
    preview.modality === 'video'
      ? 'Video'
      : preview.modality === 'audio'
        ? 'Audio'
        : preview.modality === '3d'
          ? '3D'
          : preview.modality === 'world'
            ? 'World'
            : 'Image';
  return pageMetadata({
    title: `${preview.name} — ${modalityWord} Showcase & API Status | OpenGen`,
    description: `${preview.tagline} Watch ${preview.showcase.length} curated showcase clips from ${provider.name} and track OpenGen API launch status.`,
    path: `/${preview.id}`,
    markdownPath: `/${preview.id}.md`,
    image: {
      url: canonicalUrl(`/${preview.id}/opengraph-image`),
      width: 1200,
      height: 630,
      alt: `${preview.name} showcase & API status — OpenGen`,
    },
  });
}

type JsonLdValue = Record<string, unknown>;
export function serializeJsonLd(value: JsonLdValue): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
export function JsonLd({ data }: { data: JsonLdValue }) {
  return createElement('script', {
    type: 'application/ld+json',
    dangerouslySetInnerHTML: { __html: serializeJsonLd(data) },
  });
}

const organizationId = () => `${canonicalUrl('/')}#organization`;
const websiteId = () => `${canonicalUrl('/')}#website`;
const providerEntityId = (id: string) => `${canonicalUrl(`/${id}`)}#provider`;
const seriesId = (id: string) => `${canonicalUrl(`/${id}`)}#series`;
const variantId = (id: string) => `${canonicalUrl('/')}#model-${encodeURIComponent(id)}`;

function providerOrganization(provider: ModelProvider): JsonLdValue {
  return {
    '@type': 'Organization',
    '@id': providerEntityId(provider.id),
    name: provider.name,
    url: provider.website,
    sameAs: [provider.website],
    ...(provider.parentProviderId
      ? { parentOrganization: { '@id': providerEntityId(provider.parentProviderId) } }
      : {}),
  };
}

function breadcrumbs(items: { name: string; path: string }[]) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: canonicalUrl(item.path),
    })),
  };
}

export function docsBreadcrumbJsonLd(
  items: readonly { name: string; path: string }[],
): JsonLdValue {
  return {
    '@context': 'https://schema.org',
    ...breadcrumbs([...items]),
  };
}

export function faqJsonLd(items: readonly { question: string; answer: string }[]): JsonLdValue {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

const PRODUCT_KNOWS_ABOUT = [
  'AI media generation API',
  'image and video generation API',
  'audio generation API',
  '3D model generation API',
  'interactive world model API',
  'MCP server',
  'regional AI model routing',
] as const;

const PRODUCT_KEYWORDS =
  'AI media generation API, image and video generation API, audio generation API, 3D model generation API, interactive world model API, MCP server, OpenGen, regional model routing, BYOK media gateway';

export function siteStructuredData(): JsonLdValue {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organizationId(),
        name: SITE_NAME,
        legalName: 'ATOMSTOBITS LABS INC.',
        alternateName: 'opengen.dev',
        url: canonicalUrl('/'),
        sameAs: configuredOrgSameAs(),
        address: {
          '@type': 'PostalAddress',
          addressRegion: 'DE',
          addressCountry: 'US',
        },
        logo: {
          '@type': 'ImageObject',
          url: canonicalUrl('/brand/opengen-mark-on-light.png'),
          width: 512,
          height: 512,
        },
        knowsAbout: [...PRODUCT_KNOWS_ABOUT],
        contactPoint: [
          {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            email: 'support@opengen.dev',
            url: canonicalUrl('/contact'),
          },
          ...(webEdition.features.hostedLegal
            ? [
                {
                  '@type': 'ContactPoint',
                  contactType: 'legal and privacy',
                  email: 'legal@opengen.dev',
                  url: canonicalUrl('/privacy'),
                },
              ]
            : []),
        ],
      },
      {
        '@type': 'WebSite',
        '@id': websiteId(),
        name: SITE_NAME,
        alternateName: 'opengen.dev',
        url: canonicalUrl('/'),
        description: SITE_DESCRIPTION,
        keywords: PRODUCT_KEYWORDS,
        publisher: { '@id': organizationId() },
        inLanguage: 'en',
      },
      {
        '@type': 'WebAPI',
        '@id': `${canonicalUrl('/')}#software`,
        name: SITE_NAME,
        url: canonicalUrl('/'),
        description:
          'Open-source catalog and gateway for image, video, audio, 3D, and interactive world generation APIs.',
        serviceType: 'AI media generation API and MCP gateway',
        category: PRODUCT_KEYWORDS,
        documentation: canonicalUrl('/docs'),
        ...(webEdition.features.hostedLegal ? { termsOfService: canonicalUrl('/terms') } : {}),
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          description:
            'Free Apache-2.0 open-source software, public model catalog, and free API key; optional pay-as-you-go managed generation credits with no subscription.',
        },
        provider: { '@id': organizationId() },
      },
    ],
  };
}

export function homeStructuredData(): JsonLdValue {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${canonicalUrl('/')}#page`,
    name: 'Cheapest Image, Video, Audio, 3D & World API & MCP | OpenGen',
    url: canonicalUrl('/'),
    description: SITE_DESCRIPTION,
    keywords: PRODUCT_KEYWORDS,
    isPartOf: { '@id': websiteId() },
    mainEntity: { '@id': `${canonicalUrl('/')}#software` },
    relatedLink: [canonicalUrl('/models'), canonicalUrl('/providers'), canonicalUrl('/docs')],
  };
}

export function modelsStructuredData(): JsonLdValue {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${canonicalUrl('/models')}#page`,
    name: 'OpenGen image, video, audio, 3D, and world generation API catalog',
    url: canonicalUrl('/models'),
    description: SITE_DESCRIPTION,
    isPartOf: { '@id': websiteId() },
    breadcrumb: breadcrumbs([
      { name: 'OpenGen', path: '/' },
      { name: 'Models', path: '/models' },
    ]),
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: listedModels().length,
      itemListElement: listedModels().map((model, index) => {
        const series = getSeriesForModel(model.id);
        return {
          '@type': 'ListItem',
          position: index + 1,
          name: model.name,
          url: series
            ? `${canonicalUrl(`/${series.id}`)}#variant-${model.id.replaceAll('/', '-')}`
            : new URL(seriesHref(model.id)!, siteOrigin()).href,
        };
      }),
    },
  };
}

export function latestCatalogReviewDate(): string | undefined {
  return latestIsoDate(modelSeries.map((series) => seriesReviewDate(series)));
}

export function modelsDatasetStructuredData(): JsonLdValue {
  const modified = latestCatalogReviewDate();
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    '@id': `${canonicalUrl('/models')}#dataset`,
    name: 'OpenGen AI Image, Video, Audio, 3D & World Model Catalog',
    description: `Structured catalog of ${listedModels().length} exact AI image, video, audio, 3D, and interactive world model variants across ${listedSeries().length} series, ${modelProviders.length} model providers, and ${catalog.routes.filter((route) => route.status !== 'retired').length} documented regional API routes with source-linked metadata and privacy disclosures.`,
    url: canonicalUrl('/models'),
    license: 'https://www.apache.org/licenses/LICENSE-2.0',
    isAccessibleForFree: true,
    inLanguage: 'en',
    ...(modified ? { dateModified: modified } : {}),
    creator: { '@id': organizationId() },
    publisher: { '@id': organizationId() },
    keywords: [
      'AI image generation API',
      'AI video generation API',
      'AI audio generation API',
      'AI 3D model generation API',
      'AI world model generation API',
      'exact model variants',
      'regional API deployments',
    ],
    distribution: [
      {
        '@type': 'DataDownload',
        encodingFormat: 'application/json',
        contentUrl: canonicalUrl('/v1/models'),
      },
      {
        '@type': 'DataDownload',
        encodingFormat: 'application/json',
        contentUrl: canonicalUrl('/v1/routes'),
      },
      {
        '@type': 'DataDownload',
        encodingFormat: 'text/markdown',
        contentUrl: canonicalUrl('/models.md'),
      },
    ],
  };
}

export function providerDirectoryStructuredData(): JsonLdValue {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${canonicalUrl('/providers')}#page`,
    name: 'AI model providers on OpenGen',
    url: canonicalUrl('/providers'),
    isPartOf: { '@id': websiteId() },
    breadcrumb: breadcrumbs([
      { name: 'OpenGen', path: '/' },
      { name: 'Providers', path: '/providers' },
    ]),
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: modelProviders.length,
      itemListElement: modelProviders.map((provider, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: provider.name,
        url: canonicalUrl(`/${provider.id}`),
      })),
    },
  };
}
/** @deprecated Use providerDirectoryStructuredData. */
export const companyDirectoryStructuredData = providerDirectoryStructuredData;

export function providerStructuredData(provider: ModelProvider): JsonLdValue {
  const series = getModelProviderSeries(provider.id).filter(isListedSeries);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      providerOrganization(provider),
      {
        '@type': 'CollectionPage',
        '@id': `${canonicalUrl(`/${provider.id}`)}#page`,
        name: /ai$/i.test(provider.name)
          ? `${provider.name} model series`
          : `${provider.name} AI model series`,
        description: provider.description,
        url: canonicalUrl(`/${provider.id}`),
        about: { '@id': providerEntityId(provider.id) },
        isPartOf: { '@id': websiteId() },
        breadcrumb: breadcrumbs([
          { name: 'OpenGen', path: '/' },
          { name: 'Models', path: '/models' },
          { name: provider.name, path: `/${provider.id}` },
        ]),
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: series.length,
          itemListElement: series.map((item, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: item.name,
            url: canonicalUrl(`/${item.id}`),
          })),
        },
      },
    ],
  };
}
/** @deprecated Use providerStructuredData. */
export const companyStructuredData = providerStructuredData;

export const EXAMPLES_HUB_TITLE = 'AI Video, Image, Audio & 3D Model Examples & Prompts | OpenGen';
export const EXAMPLES_HUB_DESCRIPTION =
  'Curated first-party AI video, image, audio & 3D examples with full prompts, exact settings, interactive meshes, and direct links to API & MCP pricing across OpenGen models.';

const ISO_CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_WITH_TZ_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

function isValidCalendarDateParts(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Normalizes a verified ISO-8601 date (`YYYY-MM-DD`) or RFC-3339 date-time with explicit timezone
 * into a canonical UTC ISO-8601 timestamp (`YYYY-MM-DDTHH:mm:ssZ`) suitable for Schema.org
 * `VideoObject.uploadDate`. Rejects invalid calendar dates and timezone-less timestamps.
 */
export function normalizeIsoUploadDate(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;

  const dateOnly = ISO_CALENDAR_DATE_RE.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (!isValidCalendarDateParts(year, month, day)) return undefined;
    return `${trimmed}T00:00:00Z`;
  }

  const dt = ISO_DATETIME_WITH_TZ_RE.exec(trimmed);
  if (!dt) return undefined;
  const year = Number(dt[1]);
  const month = Number(dt[2]);
  const day = Number(dt[3]);
  const hour = Number(dt[4]);
  const minute = Number(dt[5]);
  const second = Number(dt[6]);
  if (!isValidCalendarDateParts(year, month, day)) return undefined;
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  if (dt[7] !== 'Z') {
    const tzHour = Number(dt[9]);
    const tzMinute = Number(dt[10]);
    if (tzHour > 23 || tzMinute > 59) return undefined;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Resolves a truthful, deterministic `uploadDate` (ISO-8601 with UTC timezone) for a curated
 * example strictly from verified item-level media publication metadata (`example.publishedAt`).
 * Never falls back to catalog pricing/source review dates or fabricates timestamps; videos
 * lacking verified publication evidence omit `VideoObject`.
 */
export function resolveExampleUploadDate(example: GalleryExample): string | undefined {
  return normalizeIsoUploadDate(example.publishedAt);
}

const NON_IMAGE_MEDIA_EXT_RE = /\.(?:mp4|webm|mov|m4v|mp3|wav|ogg|m4a|glb|gltf)$/i;

function resolveValidPublicMediaUrl(
  src: string | undefined,
  options?: { requireHttpsUnlessSameOrigin?: boolean; requireImagePath?: boolean },
): string | undefined {
  const trimmed = src?.trim();
  if (!trimmed) return undefined;
  let resolved: string;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) return undefined;
      if (
        options?.requireHttpsUnlessSameOrigin &&
        parsed.protocol !== 'https:' &&
        parsed.origin !== siteOrigin()
      ) {
        return undefined;
      }
      if (options?.requireImagePath && NON_IMAGE_MEDIA_EXT_RE.test(parsed.pathname)) {
        return undefined;
      }
      resolved = parsed.toString();
    } catch {
      return undefined;
    }
  } else {
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return undefined;
    resolved = canonicalUrl(trimmed);
    if (options?.requireImagePath && NON_IMAGE_MEDIA_EXT_RE.test(new URL(resolved).pathname)) {
      return undefined;
    }
  }
  return resolved;
}

function resolvePublicMediaUrl(src: string): string {
  return resolveValidPublicMediaUrl(src) ?? canonicalUrl(src.startsWith('/') ? src : `/${src}`);
}

function inferMediaEncodingFormat(src: string): string | undefined {
  const cleanPath = src.split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (cleanPath.endsWith('.mp4')) return 'video/mp4';
  if (cleanPath.endsWith('.webm')) return 'video/webm';
  if (cleanPath.endsWith('.webp')) return 'image/webp';
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.mp3')) return 'audio/mpeg';
  if (cleanPath.endsWith('.wav')) return 'audio/wav';
  if (cleanPath.endsWith('.ogg')) return 'audio/ogg';
  if (cleanPath.endsWith('.m4a')) return 'audio/mp4';
  if (cleanPath.endsWith('.glb')) return 'model/gltf-binary';
  if (cleanPath.endsWith('.gltf')) return 'model/gltf+json';
  return undefined;
}

function truncateText(text: string, maxLength: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxLength) return collapsed;
  const candidate = collapsed.slice(0, maxLength - 1);
  const boundary = candidate.lastIndexOf(' ');
  const cut = boundary >= Math.floor(maxLength * 0.6) ? candidate.slice(0, boundary) : candidate;
  const cleaned = cut.replace(/[.,;:\s]+$/, '');
  return `${cleaned || cut.trimEnd()}…`;
}

const EXAMPLE_DESCRIPTION_MAX_LENGTH = 160;
const EXAMPLE_DESCRIPTION_SUFFIX = ' Compare API & MCP pricing on OpenGen.';
const EXAMPLE_DESCRIPTION_SHORT_SUFFIX = ' Compare pricing on OpenGen.';
const MIN_EXAMPLE_PROMPT_SNIPPET_LENGTH = 24;

function buildExampleMetaDescription(
  example: GalleryExample,
  modelName: string,
  opLabel: string,
): string {
  const titleText = example.title.replace(/\s+/g, ' ').trim();
  const settingsText = example.settings.replace(/\s+/g, ' ').trim();
  const settingsClause = settingsText ? ` (${settingsText})` : '';
  const contextClause = `${modelName} ${opLabel.toLowerCase()} example${settingsClause}.`;
  const lead = titleText ? `${titleText} — ${contextClause}` : contextClause;
  const rawPrompt = example.prompt?.replace(/\s+/g, ' ').trim();

  if (rawPrompt) {
    const promptPrefix = ' Prompt: ';
    const promptBudget =
      EXAMPLE_DESCRIPTION_MAX_LENGTH -
      lead.length -
      promptPrefix.length -
      EXAMPLE_DESCRIPTION_SUFFIX.length;
    if (promptBudget >= MIN_EXAMPLE_PROMPT_SNIPPET_LENGTH) {
      const needsPeriod = !/[.!?…]$/.test(rawPrompt);
      const excerpt =
        rawPrompt.length + (needsPeriod ? 1 : 0) <= promptBudget
          ? `${rawPrompt}${needsPeriod ? '.' : ''}`
          : truncateText(rawPrompt, promptBudget);
      return `${lead}${promptPrefix}${excerpt}${EXAMPLE_DESCRIPTION_SUFFIX}`;
    }
  }

  if (lead.length + EXAMPLE_DESCRIPTION_SUFFIX.length <= EXAMPLE_DESCRIPTION_MAX_LENGTH) {
    return `${lead}${EXAMPLE_DESCRIPTION_SUFFIX}`;
  }
  if (lead.length + EXAMPLE_DESCRIPTION_SHORT_SUFFIX.length <= EXAMPLE_DESCRIPTION_MAX_LENGTH) {
    return `${lead}${EXAMPLE_DESCRIPTION_SHORT_SUFFIX}`;
  }
  if (lead.length <= EXAMPLE_DESCRIPTION_MAX_LENGTH) {
    return lead;
  }
  return truncateText(lead, EXAMPLE_DESCRIPTION_MAX_LENGTH);
}

export function examplesHubMetadata(): Metadata {
  return pageMetadata({
    title: EXAMPLES_HUB_TITLE,
    description: EXAMPLES_HUB_DESCRIPTION,
    path: '/examples',
    markdownPath: '/examples.md',
  });
}

export function exampleMetadata(
  example: GalleryExample,
  options?: { hasMarkdownTwin?: boolean },
): Metadata {
  const slug = exampleSlug(example);
  const model = getModel(example.modelId);
  const modelName = model?.name ?? example.modelId;
  const opLabel = operationLabel(example.operation);
  const fullTitle = `${example.title} — ${modelName} Prompt Example | OpenGen`;
  const title = fullTitle.length <= 70 ? fullTitle : `${example.title} — ${modelName} | OpenGen`;
  const description = buildExampleMetaDescription(example, modelName, opLabel);
  const previewSrc = example.thumbnail ?? (example.kind === 'image' ? example.src : undefined);
  const hasMarkdownTwin = options?.hasMarkdownTwin ?? true;
  return pageMetadata({
    title,
    description,
    path: `/examples/${slug}`,
    ...(hasMarkdownTwin ? { markdownPath: `/examples/${slug}.md` } : {}),
    ...(previewSrc
      ? {
          image: {
            url: resolvePublicMediaUrl(previewSrc),
            alt: `${example.title} — ${modelName} curated example`,
          },
        }
      : {}),
  });
}

function buildExampleMediaDescription(
  example: GalleryExample,
  options?: { maxDescriptionLength?: number },
): string {
  const opLabel = operationLabel(example.operation);
  const rawPrompt = example.prompt?.trim();
  if (rawPrompt) {
    return options?.maxDescriptionLength
      ? truncateText(rawPrompt, options.maxDescriptionLength)
      : rawPrompt;
  }
  return `${example.title} — curated ${opLabel.toLowerCase()} example (${example.settings}).`;
}

export function exampleMediaStructuredData(
  example: GalleryExample,
  options?: { maxDescriptionLength?: number },
): JsonLdValue | null {
  const name = example.title.trim();
  const contentUrl = resolveValidPublicMediaUrl(example.src, {
    requireHttpsUnlessSameOrigin: true,
  });
  if (!name || !contentUrl) return null;

  const slug = exampleSlug(example);
  const pageUrl = canonicalUrl(`/examples/${slug}`);
  const mediaType =
    example.kind === 'video'
      ? 'VideoObject'
      : example.kind === 'audio'
        ? 'AudioObject'
        : example.kind === '3d'
          ? '3DModel'
          : 'ImageObject';
  const description = buildExampleMediaDescription(example, options);
  const encodingFormat =
    inferMediaEncodingFormat(example.src) ??
    (example.kind === '3d' ? 'model/gltf-binary' : undefined);
  const thumbnailUrl = resolveValidPublicMediaUrl(example.thumbnail, {
    requireHttpsUnlessSameOrigin: true,
    requireImagePath: true,
  });
  const sourceUrl = resolveValidPublicMediaUrl(example.source?.url);
  const licenseFields = example.license
    ? {
        conditionsOfAccess: example.license,
        ...(/CC\s+BY-NC-SA\s+4\.0/i.test(example.license)
          ? { license: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' }
          : {}),
      }
    : {};

  if (mediaType === 'VideoObject') {
    const uploadDate = resolveExampleUploadDate(example);
    // Schema.org and Google Video rich results require thumbnailUrl and ISO-8601 uploadDate
    // with timezone; omit VideoObject rather than emitting an invalid node.
    if (!thumbnailUrl || !uploadDate) return null;
    return {
      '@type': 'VideoObject',
      '@id': `${pageUrl}#media`,
      name,
      description,
      url: pageUrl,
      contentUrl,
      thumbnailUrl,
      uploadDate,
      ...(encodingFormat ? { encodingFormat } : {}),
      about: { '@id': variantId(example.modelId) },
      publisher: { '@id': organizationId() },
      ...licenseFields,
      ...(example.source && sourceUrl
        ? { creditText: example.source.label, isBasedOn: sourceUrl }
        : {}),
    };
  }

  return {
    '@type': mediaType,
    '@id': `${pageUrl}#media`,
    name,
    description,
    url: pageUrl,
    contentUrl,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(encodingFormat ? { encodingFormat } : {}),
    about: { '@id': variantId(example.modelId) },
    publisher: { '@id': organizationId() },
    ...licenseFields,
    ...(example.source && sourceUrl
      ? { creditText: example.source.label, isBasedOn: sourceUrl }
      : {}),
  };
}

export function examplesHubStructuredData(examples: readonly GalleryExample[]): JsonLdValue {
  const pageUrl = canonicalUrl('/examples');
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbs([
        { name: 'Home', path: '/' },
        { name: 'Examples', path: '/examples' },
      ]),
      {
        '@type': 'CollectionPage',
        '@id': `${pageUrl}#page`,
        name: EXAMPLES_HUB_TITLE,
        description: EXAMPLES_HUB_DESCRIPTION,
        url: pageUrl,
        inLanguage: 'en',
        isPartOf: { '@id': websiteId() },
        publisher: { '@id': organizationId() },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: examples.length,
          itemListElement: examples.map((example, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: example.title,
            url: canonicalUrl(`/examples/${exampleSlug(example)}`),
          })),
        },
      },
    ],
  };
}

export function exampleDetailStructuredData(example: GalleryExample): JsonLdValue {
  const slug = exampleSlug(example);
  const pageUrl = canonicalUrl(`/examples/${slug}`);
  const model = getModel(example.modelId);
  const series = getSeriesForModel(example.modelId);
  const modelName = model?.name ?? example.modelId;
  const mediaNode = exampleMediaStructuredData(example);
  const description = mediaNode
    ? String(mediaNode.description)
    : buildExampleMediaDescription(example);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbs([
        { name: 'Home', path: '/' },
        { name: 'Examples', path: '/examples' },
        { name: example.title, path: `/examples/${slug}` },
      ]),
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#page`,
        name: `${example.title} — ${modelName} Prompt Example`,
        description,
        url: pageUrl,
        inLanguage: 'en',
        isPartOf: { '@id': websiteId() },
        publisher: { '@id': organizationId() },
        ...(series ? { relatedLink: [canonicalUrl(`/${series.id}`)] } : {}),
        ...(mediaNode ? { mainEntity: mediaNode } : {}),
      },
    ],
  };
}

export function seriesStructuredData(
  series: ModelSeries,
  examples: readonly GalleryExample[] = [],
): JsonLdValue {
  const detail = getSeriesDetail(series.id)!;
  const summary = buildSeriesPricingSummary(series);
  const pageUrl = canonicalUrl(`/${series.id}`);
  const reviewed = seriesReviewDate(series);
  const mediaNodes = examples.flatMap((example) => {
    const node = exampleMediaStructuredData(example, { maxDescriptionLength: 800 });
    return node ? [node] : [];
  });
  return {
    '@context': 'https://schema.org',
    '@graph': [
      providerOrganization(detail.modelProvider),
      {
        '@type': 'CreativeWorkSeries',
        '@id': seriesId(series.id),
        name: series.name,
        description: series.description,
        creator: { '@id': providerEntityId(series.providerId) },
        url: pageUrl,
      },
      {
        '@type': 'CollectionPage',
        '@id': `${pageUrl}#page`,
        name: `${series.name} API & MCP${summary.retired ? ': Retired' : ' Pricing & Providers'}`,
        url: pageUrl,
        description: buildSeriesSeoDescription(series, summary),
        isPartOf: { '@id': websiteId() },
        about: { '@id': seriesId(series.id) },
        ...(reviewed ? { lastReviewed: reviewed } : {}),
        breadcrumb: breadcrumbs([
          { name: 'OpenGen', path: '/' },
          { name: 'Models', path: '/models' },
          { name: detail.modelProvider.name, path: `/${detail.modelProvider.id}` },
          { name: series.name, path: `/${series.id}` },
        ]),
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: detail.models.length,
          itemListElement: detail.models.map((model, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            item: { '@id': variantId(model.id) },
          })),
        },
        ...(mediaNodes.length > 0
          ? { hasPart: mediaNodes.map((node) => ({ '@id': node['@id'] })) }
          : {}),
        mentions: detail.providers.map((provider) => ({
          '@type': 'Organization',
          name: provider.name,
          url: provider.website,
        })),
      },
      ...detail.models.map((model) => ({
        '@type': 'CreativeWork',
        additionalType: 'https://schema.org/WebAPI',
        '@id': variantId(model.id),
        name: model.name,
        identifier: model.id,
        description: model.description,
        genre: `${model.modality === 'video' ? 'Video' : model.modality === 'audio' ? 'Audio' : model.modality === '3d' ? '3D' : model.modality === 'world' ? 'Interactive world' : 'Image'} generation model`,
        url: `${pageUrl}#variant-${model.id.replaceAll('/', '-')}`,
        creator: { '@type': 'Organization', name: model.creator },
        isPartOf: { '@id': seriesId(series.id) },
        conditionsOfAccess: model.license,
        sameAs: model.source.url,
      })),
      ...mediaNodes,
    ],
  };
}

export function previewSeriesStructuredData(
  preview: PreviewModelSeries,
  provider: ModelProvider,
): JsonLdValue {
  const pageUrl = canonicalUrl(`/${preview.id}`);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      providerOrganization(provider),
      {
        '@type': 'CollectionPage',
        '@id': `${pageUrl}#page`,
        name: `${preview.name} showcase and API status`,
        url: pageUrl,
        description: preview.description,
        isPartOf: { '@id': websiteId() },
        ...(preview.source.checkedAt ? { lastReviewed: preview.source.checkedAt } : {}),
        breadcrumb: breadcrumbs([
          { name: 'OpenGen', path: '/' },
          { name: 'Models', path: '/models' },
          { name: provider.name, path: `/${provider.id}` },
          { name: preview.name, path: `/${preview.id}` },
        ]),
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: preview.showcase.length,
          itemListElement: preview.showcase.map((clip, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: clip.title,
            description: clip.summary,
          })),
        },
      },
    ],
  };
}

function normalizeIsoDateOnly(raw: string | undefined): string | undefined {
  const normalized = normalizeIsoUploadDate(raw);
  return normalized ? normalized.slice(0, 10) : undefined;
}

function formatIsoVideoDuration(seconds: number | undefined): string | undefined {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return `PT${Math.max(1, Math.round(seconds))}S`;
}

export function skillExampleVideoStructuredData(
  example: SkillShowcaseExample,
  pageUrl: string,
): JsonLdValue | null {
  const name = example.title.trim();
  const contentUrl = resolveValidPublicMediaUrl(example.media.replicaVideoUrl, {
    requireHttpsUnlessSameOrigin: true,
  });
  const thumbnailUrl = resolveValidPublicMediaUrl(example.media.replicaPosterUrl, {
    requireHttpsUnlessSameOrigin: true,
    requireImagePath: true,
  });
  const uploadDate = normalizeIsoUploadDate(example.publishedAt);
  const duration = formatIsoVideoDuration(example.media.replicaDurationSeconds);
  const isBasedOn = resolveValidPublicMediaUrl(example.source.postUrl, {
    requireHttpsUnlessSameOrigin: true,
  });
  if (!name || !contentUrl || !thumbnailUrl || !uploadDate || !duration || !isBasedOn) return null;

  const encodingFormat = inferMediaEncodingFormat(example.media.replicaVideoUrl);
  const description = truncateText(
    example.summary.trim() ||
      example.workflow.brief.trim() ||
      `${name} — OpenGen Reverse Video side-by-side example.`,
    300,
  );

  return {
    '@type': 'VideoObject',
    '@id': `${pageUrl}#example-${example.id}`,
    name,
    description,
    url: canonicalUrl(watchPath(example.id)),
    contentUrl,
    thumbnailUrl,
    uploadDate,
    duration,
    ...(encodingFormat ? { encodingFormat } : {}),
    publisher: { '@id': organizationId() },
    isBasedOn,
  };
}

export function skillsHubStructuredData({
  name,
  description,
  reviewedAt,
  skills,
  faqs = [],
  examples = [],
}: {
  name: string;
  description: string;
  reviewedAt?: string;
  skills: readonly { slug: string; title: string; tagline: string }[];
  faqs?: readonly { question: string; answer: string }[];
  examples?: readonly SkillShowcaseExample[];
}): JsonLdValue {
  const pageUrl = canonicalUrl('/skills');
  const sortedExamples = sortByPublishedAtDesc(examples);
  const videoNodes = sortedExamples.flatMap((example) => {
    const node = skillExampleVideoStructuredData(example, pageUrl);
    return node ? [node] : [];
  });
  const effectiveModified = latestIsoDate([
    reviewedAt,
    ...sortedExamples.map((example) => normalizeIsoDateOnly(example.publishedAt)),
  ]);
  const graph: JsonLdValue[] = [
    breadcrumbs([
      { name: 'OpenGen', path: '/' },
      { name: 'MCP Skills Playground', path: '/skills' },
    ]),
    {
      '@type': 'CollectionPage',
      '@id': `${pageUrl}#page`,
      name,
      description,
      url: pageUrl,
      inLanguage: 'en',
      ...(effectiveModified ? { dateModified: effectiveModified } : {}),
      isPartOf: { '@id': websiteId() },
      publisher: { '@id': organizationId() },
      relatedLink: [
        canonicalUrl('/docs/media-processing'),
        canonicalUrl('/docs/mcp'),
        canonicalUrl('/playground'),
      ],
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: skills.length,
        itemListElement: skills.map((skill, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: skill.title,
          description: skill.tagline,
          url: canonicalUrl(`/skills/${skill.slug}`),
        })),
      },
      ...(videoNodes.length > 0
        ? { hasPart: videoNodes.map((node) => ({ '@id': node['@id'] })) }
        : {}),
    },
    ...videoNodes,
  ];

  if (faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      url: pageUrl,
      isPartOf: { '@id': `${pageUrl}#page` },
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

export function skillDetailStructuredData({
  slug,
  title,
  description,
  skillDocPath,
  reviewedAt,
  tools,
  faqs = [],
  examples = [],
}: {
  slug: string;
  title: string;
  description: string;
  skillDocPath: string;
  reviewedAt?: string;
  tools: readonly string[];
  faqs?: readonly { question: string; answer: string }[];
  examples?: readonly SkillShowcaseExample[];
}): JsonLdValue {
  const pageUrl = canonicalUrl(`/skills/${slug}`);
  const skillId = `${pageUrl}#skill`;
  const sortedExamples = sortByPublishedAtDesc(examples);
  const videoNodes = sortedExamples.flatMap((example) => {
    const node = skillExampleVideoStructuredData(example, pageUrl);
    return node ? [node] : [];
  });
  const effectiveModified = latestIsoDate([
    reviewedAt,
    ...sortedExamples.map((example) => normalizeIsoDateOnly(example.publishedAt)),
  ]);
  const graph: JsonLdValue[] = [
    breadcrumbs([
      { name: 'OpenGen', path: '/' },
      { name: 'MCP Skills Playground', path: '/skills' },
      { name: title, path: `/skills/${slug}` },
    ]),
    {
      '@type': 'SoftwareSourceCode',
      '@id': skillId,
      name: `${title} MCP Skill`,
      description,
      url: pageUrl,
      sameAs: canonicalUrl(skillDocPath),
      codeRepository: OPENGEN_GITHUB_REPO,
      programmingLanguage: 'Markdown',
      runtimePlatform: 'Model Context Protocol (MCP)',
      license: 'https://www.apache.org/licenses/LICENSE-2.0',
      isAccessibleForFree: true,
      ...(effectiveModified ? { dateModified: effectiveModified } : {}),
      author: { '@id': organizationId() },
      creator: { '@id': organizationId() },
      publisher: { '@id': organizationId() },
      keywords: [...tools],
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
        description:
          'Free Apache-2.0 open-source MCP skill workflow; underlying model generation runs via BYOK or optional pay-as-you-go credits.',
      },
    },
    {
      '@type': 'WebPage',
      '@id': `${pageUrl}#page`,
      name: `${title} — MCP Skills Playground`,
      description,
      url: pageUrl,
      inLanguage: 'en',
      ...(effectiveModified ? { dateModified: effectiveModified } : {}),
      isPartOf: { '@id': websiteId() },
      about: { '@id': skillId },
      relatedLink: [
        canonicalUrl(skillDocPath),
        canonicalUrl('/docs/media-processing'),
        canonicalUrl('/docs/mcp'),
      ],
      ...(videoNodes.length > 0
        ? { hasPart: videoNodes.map((node) => ({ '@id': node['@id'] })) }
        : {}),
    },
    ...videoNodes,
  ];

  if (faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      url: pageUrl,
      isPartOf: { '@id': `${pageUrl}#page` },
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

export function seriesReviewDate(series: ModelSeries): string | undefined {
  const detail = getSeriesDetail(series.id)!;
  return latestSeriesSourceCheckDate(detail.models, detail.routes);
}

function latestIsoDate(dates: Iterable<string | undefined>): string | undefined {
  let latest: string | undefined;
  for (const value of dates) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) continue;
    if (!latest || value > latest) latest = value;
  }
  return latest;
}

export function providerReviewDate(providerId: string): string | undefined {
  return latestIsoDate(
    getModelProviderSeries(providerId).map((series) => seriesReviewDate(series)),
  );
}

export interface SitemapEntry {
  path: string;
  lastModified?: string;
}

/**
 * Canonical public pages; variants, aliases and operational URLs stay excluded. A page gets a date
 * only from its own content. Google ignores a sitemap's dates once it finds they are not accurate,
 * so a page without a date of its own is listed without one.
 */
export function sitemapEntries(snapshot?: readonly SkillShowcaseExample[]): SitemapEntry[] {
  const latestCatalogDate = latestIsoDate(modelSeries.map((series) => seriesReviewDate(series)));
  const curatedExamples = getCuratedExamplesSync();
  const latestExampleDate = latestIsoDate(
    curatedExamples.map((example) => normalizeIsoDateOnly(example.publishedAt)),
  );
  const skillExampleDateBySlug = new Map<string, string | undefined>();
  const skillPages: SitemapEntry[] = [];
  const allSkillExampleDates: (string | undefined)[] = [];
  for (const slug of featureSkillSlugs) {
    const skillExamples = publishedExamples(slug, snapshot);
    const dates = skillExamples.map((example) => normalizeIsoDateOnly(example.publishedAt));
    allSkillExampleDates.push(...dates);
    if (slug === 'reverse-video' && skillExamples.length) {
      skillPages.push({ path: galleryPath, lastModified: latestIsoDate(dates) });
      for (const ex of skillExamples)
        skillPages.push({
          path: watchPath(ex.id),
          lastModified: normalizeIsoDateOnly(ex.publishedAt),
        });
    }
    skillExampleDateBySlug.set(slug, latestIsoDate(dates));
  }
  const skillsHubLastModified = latestIsoDate(allSkillExampleDates);

  const rawEntries: SitemapEntry[] = [
    { path: '/', ...(latestCatalogDate ? { lastModified: latestCatalogDate } : {}) },
    { path: '/models', ...(latestCatalogDate ? { lastModified: latestCatalogDate } : {}) },
    ...(curatedExamples.length > 0
      ? [{ path: '/examples', ...(latestExampleDate ? { lastModified: latestExampleDate } : {}) }]
      : []),
    { path: '/providers', ...(latestCatalogDate ? { lastModified: latestCatalogDate } : {}) },
    ...(webEdition.features.pricingPage
      ? [{ path: '/pricing', ...(latestCatalogDate ? { lastModified: latestCatalogDate } : {}) }]
      : []),
    { path: '/about' },
    { path: '/contact' },
    ...modelProviders.map((provider) => {
      const reviewed = providerReviewDate(provider.id);
      return { path: `/${provider.id}`, ...(reviewed ? { lastModified: reviewed } : {}) };
    }),
    ...modelSeries.map((series) => {
      const reviewed = seriesReviewDate(series);
      return { path: `/${series.id}`, ...(reviewed ? { lastModified: reviewed } : {}) };
    }),
    ...previewModelSeries.map((preview) => ({
      path: `/${preview.id}`,
      ...(preview.source.checkedAt ? { lastModified: preview.source.checkedAt } : {}),
    })),
    { path: '/docs' },
    { path: '/docs/api' },
    ...DOC_PAGES.map((page) => ({
      path: page.frontmatter.path,
      ...(page.frontmatter.reviewedAt ? { lastModified: page.frontmatter.reviewedAt } : {}),
    })),
    {
      path: '/docs/clients',
      lastModified:
        AGENT_REVIEW_DATE > AGENT_EVIDENCE_DATE ? AGENT_REVIEW_DATE : AGENT_EVIDENCE_DATE,
    },
    ...agentClients.map((client) => ({
      path: `/docs/clients/${client.slug}`,
      lastModified: client.reviewedAt ?? AGENT_REVIEW_DATE,
    })),
    ...(webEdition.extraSitemapEntries?.() ?? []).map((entry) => ({
      path: entry.path,
      ...(entry.lastModified ? { lastModified: entry.lastModified } : {}),
    })),
    {
      path: '/skills',
      ...(skillsHubLastModified ? { lastModified: skillsHubLastModified } : {}),
    },
    ...skillPages,
    ...featureSkillSlugs.map((slug) => {
      const lastModified = skillExampleDateBySlug.get(slug);
      return {
        path: `/skills/${slug}`,
        ...(lastModified ? { lastModified } : {}),
      };
    }),
    // An example keeps its page when its model retires.
    ...getCuratedExamplesSync(undefined, { includeRetired: true }).map((example) => {
      const published = normalizeIsoDateOnly(example.publishedAt);
      return {
        path: `/examples/${exampleSlug(example)}`,
        ...(published ? { lastModified: published } : {}),
      };
    }),
  ];

  const seen = new Set<string>();
  const deduped: SitemapEntry[] = [];
  for (const entry of rawEntries) {
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    deduped.push(entry);
  }
  return deduped;
}

/** Canonical public pages only: variants, aliases and operational playground URLs are not sitemap entries. */
export function sitemapPaths(): string[] {
  return sitemapEntries().map((entry) => entry.path);
}

export function HomeOverview() {
  return createElement(
    'section',
    {
      className: 'page-width series-about home-overview',
      id: 'about-opengen',
      'aria-labelledby': 'about-opengen-title',
    },
    createElement('span', { className: 'eyebrow' }, 'ABOUT OPENGEN'),
    createElement('h2', { id: 'about-opengen-title' }, 'What is OpenGen?'),
    createElement(
      'div',
      { className: 'home-overview-grid' },
      createElement(
        'article',
        { className: 'home-overview-card' },
        createElement('h3', null, 'One API & MCP for flagship media models'),
        createElement(
          'p',
          null,
          'OpenGen is an open-source, purely pay-as-you-go API and MCP gateway built to help developers and AI agents find the cheapest, fastest, and most reliable provider for image, video, audio, 3D, and interactive world generation APIs — including Seedance, GPT Image, Nano Banana, MiniMax, Gemini, Kling, Wan, Seedream, FLUX, Tripo, and Genie — with no subscription and 0% markup on direct routes.',
        ),
      ),
      createElement(
        'article',
        { className: 'home-overview-card' },
        createElement('h3', null, 'How does OpenGen compare official providers and aggregators?'),
        createElement(
          'p',
          null,
          'For each exact model variant, OpenGen compares documented provider routes across official direct APIs (BytePlus, Google Gemini, OpenAI, Black Forest Labs / BFL, Alibaba Cloud, MiniMax, Kling AI, xAI, ElevenLabs, and Meta) alongside multi-model hosts and aggregators (fal, Replicate, Runway, Pika, and Atlas Cloud) using source-linked published pricing, regional endpoint and privacy disclosures, and observed latency and reliability metrics where measured. Unknown pricing, latency, and success rates remain unknown.',
        ),
      ),
      createElement(
        'article',
        { className: 'home-overview-card' },
        createElement('h3', null, 'How does pay-as-you-go pricing work?'),
        createElement(
          'p',
          null,
          webEdition.features.billing
            ? 'There are no subscriptions, no monthly minimums, and no seat fees. Browse models, compare published provider rates, and run stateless cost estimates with zero login via /mcp/readonly or REST. When you generate, fund prepaid USD credit (with upfront card processing fees shown before checkout) or connect your own provider API keys (BYOK) at $0 OpenGen platform fee.'
            : 'There are no subscriptions, no monthly minimums, and no seat fees. Browse models, compare published provider rates, and run stateless cost estimates with zero login via /mcp/readonly or REST. When you generate, connect your own provider API keys (BYOK) or configure workspace balance on your self-hosted gateway at $0 OpenGen platform fee.',
        ),
      ),
      createElement(
        'article',
        { className: 'home-overview-card' },
        createElement('h3', null, 'Can I generate through every listed provider?'),
        createElement(
          'p',
          null,
          webEdition.features.billing
            ? 'Not always. A listing shows what a provider documents, not that OpenGen has tested it. On opengen.dev there is nothing to install: run a cost estimate to see which routes can take your request, then generate with prepaid credit or your own provider key. Estimates are not guaranteed final charges; set a spending limit and keep the job ID.'
            : 'Catalogued offerings are documented, not live-verification claims. Generation requires an installed gateway, matching provider credentials and a supported executable route. Estimates are not guaranteed final charges; use a spending ceiling and retain the job ID.',
        ),
      ),
    ),
    createElement('h3', null, 'Explore the model series'),
    createElement(
      'ul',
      { className: 'operation-tags' },
      ...[...listedSeries(), ...previewModelSeries].map((series) =>
        createElement(
          'li',
          { key: series.id },
          createElement('a', { href: `/${series.id}` }, series.name),
        ),
      ),
    ),
    createElement('h3', null, 'Set up your assistant'),
    createElement(
      'ul',
      { className: 'operation-tags' },
      ...agentClients.map((client) =>
        createElement(
          'li',
          { key: client.slug },
          createElement('a', { href: `/docs/clients/${client.slug}` }, client.name),
        ),
      ),
    ),
    createElement(
      'p',
      null,
      createElement('a', { href: '/models' }, 'Browse the model catalog'),
      ' · ',
      createElement('a', { href: '/examples' }, 'Explore curated examples & prompts'),
      ' · ',
      createElement('a', { href: '/docs' }, 'Read the API and self-hosting documentation'),
    ),
  );
}
