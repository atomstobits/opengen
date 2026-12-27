import { mcpTools } from './.well-known/discovery';
import { shareRedirects } from './share-links';
import { publishedExamples } from './skills/published-examples';
import { galleryPath, watchPath, composerPath, sourceMetric } from './skills/example-paths';
import { publicSetupPrompt } from './agent-setup-prompt';
import {
  catalog,
  generationProfiles,
  getModel,
  getModelProvider,
  getModelProviderModels,
  getModelProviderPreviewSeries,
  getModelProviderSeries,
  getPreviewModelSeries,
  getSeries,
  getSeriesDetail,
  getSeriesForModel,
  isListedSeries,
  listRoutePricing,
  listedModels,
  listedSeries,
  modelProviders,
  previewModelSeries,
  resolvePreviewMediaUrl,
  seriesHref,
  withRoutePrivacyDisclosure,
} from '@media-router/catalog';
import {
  displayedPrices,
  lowestPrice,
  lowestPriceTier,
} from '@media-router/catalog/displayed-price';
import { rateAtEstimate, withExpectedCosts } from '@media-router/catalog/expected-costs';
import {
  blenderVideoPrompt,
  canonicalModelId,
  featureSkillSlugs,
  isRetired,
  lifecycleLabel,
  operationLabel,
  routeClosesAt,
  sortOperations,
  type Model,
  type ModelLifecycle,
  type ModelProvider,
  type ModelSeries,
  type Operation,
  type PreviewModelSeries,
  type Rate,
  type Route,
  type RoutePricing,
} from '@media-router/contracts';
import { generationOperations } from '@media-router/contracts/generation';
import {
  DOC_PAGES,
  PRICE_NOTE,
  buildModelConnectGuide,
  buildOperationGuideLinks,
  buildPreviewModelAgentPrompt,
  getDocBySlug,
  getGuideBySlug,
  listDocsBySection,
  renderDocPageMarkdown,
  renderModelConnectMarkdown,
  renderWhenToUseOpenGenMarkdown,
} from '@media-router/docs';
import { buildBaselineEndpoints } from './docs/api/baseline';
import {
  AGENT_EVIDENCE_DATE,
  AGENT_REVIEW_DATE,
  UNTESTED_APPS_NOTE,
  agentClients,
  findAgentClient,
  type AgentClient,
} from './docs/clients/clients';
import {
  actionsForGuide,
  connectActions,
  otherAppAction,
  renderConnectActionsMarkdown,
} from './docs/clients/connect-actions';
import { buildClientAgentPrompt } from './docs/clients/client-markdown';
import { clientExample, freeImageMarkdown } from './docs/clients/first-image';
import { withModelShutdowns } from './docs/model-shutdowns';
import { relatedArticlesMarkdown, withRelatedArticles } from './docs/related-articles';
import { seriesLifecycleLabel } from './model-groups';
import { webEdition } from '@opengen/web-edition';
import type { SkillShowcaseExample } from './edition-contract';
import { parsePublishedInstantMs, sortByPublishedAtDesc } from './skills/skill-examples-sort';
import {
  curatedExamplesForSeries,
  exampleSlug,
  findCuratedExampleBySlug,
  getCuratedExamplesSync,
  parseExampleSettings,
  type GalleryExample,
} from './example-library';
import { canonicalUrl, siteOrigin } from './origin';
import { previewMediaBaseUrl } from './preview-media-url';
import { formatRouteUnitPrice } from './route-pricing-comparison';
import { isDisclosedRegion } from './route-identity';
import { buildSeriesPricingSummary } from './series-pricing-summary';
import {
  DEFAULT_REVERSE_VIDEO_BRIEF,
  SKILLS_HUB_FAQS,
  SKILLS_HUB_SEO,
  buildReverseVideoPipelineSteps,
  findPublishedMcpSkill,
  listPublishedMcpSkills,
  type McpSkillCatalogCard,
} from './skills/skill-catalog-ui';

const QVALUE_RE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

const BYPASS_PREFIXES = [
  '/v1',
  '/api',
  '/mcp',
  '/mpc',
  '/sse',
  '/oauth',
  '/device',
  '/auth',
  '/media',
  '/.well-known',
  '/webhooks',
  '/_next',
  '/agent-icons',
  '/brand',
  '/licenses',
  '/playground-examples',
] as const;

const STATIC_ASSET_EXT_RE =
  /\.(?:png|jpe?g|webp|svg|ico|gif|avif|woff2?|ttf|otf|eot|css|js|mjs|cjs|map|mp4|webm|ogg|mp3|wav|pdf)$/i;

/** Native App Router `.md` route handlers that serve their own responses directly. */
const NATIVE_APP_ROUTER_MD_ROUTES = new Set<string>([
  '/skill.md',
  '/setup.md',
  '/skills/opengen/SKILL.md',
  ...featureSkillSlugs.map((slug) => `/skills/${slug}/SKILL.md`),
  '/privacy.md',
  '/terms.md',
  '/refunds.md',
  '/data-processing.md',
  '/subprocessors.md',
]);

/** Dedicated `/docs/*` static segments that must never be matched as generic `/docs/[slug]` pages. */
const RESERVED_DOC_SLUGS = new Set<string>([
  'api',
  'clients',
  'guides',
  'llms.txt',
  'search-index.json',
]);

export const KNOWN_STATIC_WEB_ROUTES = new Set<string>([
  '/',
  '/index.md',
  '/about',
  '/about.md',
  '/app',
  '/app/activity',
  '/app/apps',
  ...(webEdition.features.billing ? ['/app/billing', '/billing'] : []),
  '/app/keys',
  ...(webEdition.features.teams ? ['/app/members'] : []),
  '/app/providers',
  ...(webEdition.features.uploadHandoff || webEdition.features.billing ? ['/app/upload'] : []),
  '/app/workspaces',
  '/companies',
  '/contact',
  '/contact.md',
  '/dashboard',
  '/docs',
  '/docs.md',
  '/docs/api',
  '/docs/api.md',
  '/docs/clients',
  '/docs/clients.md',
  '/docs/llms.txt',
  '/docs/search-index.json',
  '/examples',
  '/examples.md',
  ...(webEdition.features.feedback ? ['/feedback'] : []),
  '/feed.xml',
  '/health',
  '/llms-full.txt',
  '/llms.txt',
  '/models',
  '/models.md',
  '/openapi.json',
  '/operator',
  '/playground',
  '/playground/compare',
  '/playground/selection',
  ...(webEdition.features.pricingPage ? ['/pricing', '/pricing.md'] : []),
  '/providers',
  '/providers.md',
  '/robots.txt',
  '/sitemap.xml',
  '/skill.md',
  '/setup.md',
  '/skills',
  '/skills.md',
  ...featureSkillSlugs.map((slug) => `/skills/${slug}`),
  ...featureSkillSlugs.map((slug) => `/skills/${slug}.md`),
  '/skills/opengen/SKILL.md',
  ...featureSkillSlugs.map((slug) => `/skills/${slug}/SKILL.md`),
  '/start',
  ...(webEdition.features.hostedLegal
    ? [
        '/data-processing',
        '/data-processing.md',
        '/legal-publication.json',
        '/privacy',
        '/privacy.md',
        '/refunds',
        '/refunds.md',
        '/subprocessors',
        '/subprocessors.md',
        '/terms',
        '/terms.md',
      ]
    : []),
]);

export const CLI_NPM_PACKAGE_URL = 'https://www.npmjs.com/package/@opengen-dev/cli';

const API_TAG_ORDER = [
  'models',
  'pricing',
  'generations',
  'world-sessions',
  'assets',
  'media',
  'webhooks',
  'account',
] as const;

const API_TAG_LABELS: Record<string, string> = {
  models: 'Models & Catalog',
  pricing: 'Pricing & Cost Estimation',
  generations: 'Generations & Jobs',
  'world-sessions': 'Interactive World Sessions',
  assets: 'Private Workspace Assets',
  media: 'Media Processing',
  webhooks: 'Per-Request Ed25519 Webhooks',
  account: 'Account, Analytics & Health',
};

function escapeMdCell(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim();
}

function normalizeOrigin(origin?: string): string {
  return (origin ?? siteOrigin()).replace(/\/$/, '');
}

function resolveHref(href: string, origin: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('/')) return `${origin}${href}`;
  return `${origin}/${href}`;
}

function inferCodeLanguage(code: string): string {
  const trimmed = code.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (trimmed.startsWith('mcp_servers:')) return 'yaml';
  if (trimmed.startsWith('[mcp_servers.')) return 'toml';
  return 'bash';
}

function parseOptionalOperation(raw: string | null | undefined): Operation | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return (generationOperations as readonly string[]).includes(trimmed)
    ? (trimmed as Operation)
    : undefined;
}

/**
 * Returns true only when the client explicitly requests `text/markdown` with a
 * positive q-value at least as high as its preference for `text/html` (per RFC 9110).
 * Wildcards (`*\/*`, `text/*`), browser HTML defaults, omitted headers, and `q=0` return false.
 */
export function prefersMarkdown(acceptHeader: string | null | undefined): boolean {
  if (!acceptHeader) return false;

  let markdownQ: number | undefined;
  let exactHtmlQ: number | undefined;
  let textWildcardQ: number | undefined;
  let anyWildcardQ: number | undefined;

  for (const rawRange of acceptHeader.split(',')) {
    const parts = rawRange.split(';').map((part) => part.trim());
    const mediaType = parts[0]?.toLowerCase();
    if (!mediaType) continue;

    let q = 1;
    let valid = true;
    for (let i = 1; i < parts.length; i += 1) {
      const param = parts[i];
      if (!param) continue;
      const eq = param.indexOf('=');
      if (eq === -1) continue;
      const key = param.slice(0, eq).trim().toLowerCase();
      if (key !== 'q') continue;
      const rawValue = param.slice(eq + 1).trim();
      if (!QVALUE_RE.test(rawValue)) {
        valid = false;
        break;
      }
      q = Number(rawValue);
      break;
    }
    if (!valid) continue;

    if (mediaType === 'text/markdown') {
      markdownQ = markdownQ === undefined ? q : Math.max(markdownQ, q);
    } else if (mediaType === 'text/html') {
      exactHtmlQ = exactHtmlQ === undefined ? q : Math.max(exactHtmlQ, q);
    } else if (mediaType === 'text/*') {
      textWildcardQ = textWildcardQ === undefined ? q : Math.max(textWildcardQ, q);
    } else if (mediaType === '*/*') {
      anyWildcardQ = anyWildcardQ === undefined ? q : Math.max(anyWildcardQ, q);
    }
  }

  if (markdownQ === undefined || markdownQ <= 0) return false;

  const effectiveHtmlQ = exactHtmlQ ?? textWildcardQ ?? anyWildcardQ ?? 0;
  return markdownQ >= effectiveHtmlQ;
}

export function isBypassedPath(pathname: string): boolean {
  for (const prefix of BYPASS_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return true;
  }
  if (/(?:^|\/)(?:opengraph-image|twitter-image)(?:\/|$)/i.test(pathname)) return true;
  return STATIC_ASSET_EXT_RE.test(pathname);
}

export function appendVaryToken(headers: Headers, token: string): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', token);
    return;
  }
  const tokens = existing
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (tokens.some((entry) => entry.toLowerCase() === token.toLowerCase())) return;
  headers.set('Vary', [...tokens, token].join(', '));
}

export type MarkdownRouteMatch =
  | {
      explicitMd: boolean;
      canonicalPath: string;
      render: () => string;
      respond?: undefined;
    }
  | {
      explicitMd: boolean;
      canonicalPath: string;
      render?: undefined;
      respond: () => Response;
    };

export type EdgeQueryResolution =
  { type: 'pass' } | { type: 'redirect'; destination: string } | { type: 'not-found' };

/**
 * Resolves retired homepage query shortcuts (`/?view=`, `/?model=`, `/?route=`) at the edge
 * so the canonical `/` page can stay statically prerendered and CDN-cached.
 */
export function resolveLegacyHomeQuery(searchParams: URLSearchParams): EdgeQueryResolution {
  if (!searchParams.has('view') && !searchParams.has('model') && !searchParams.has('route')) {
    return { type: 'pass' };
  }
  const views = searchParams.getAll('view');
  const models = searchParams.getAll('model');
  const routes = searchParams.getAll('route');

  if (views.includes('playground') || searchParams.has('route')) {
    if (models.length > 1 || routes.length > 1) return { type: 'not-found' };
    const target = new URLSearchParams();
    const model = models[0];
    const route = routes[0];
    if (model) target.set('model', canonicalModelId(model));
    if (route) target.set('route', route);
    return {
      type: 'redirect',
      destination: `/playground${target.size ? `?${target}` : ''}`,
    };
  }

  if (searchParams.has('model')) {
    if (models.length !== 1) return { type: 'not-found' };
    const modelId = canonicalModelId(models[0]!);
    if (!catalog.models.some((model) => model.id === modelId)) return { type: 'not-found' };
    const canonical = seriesHref(modelId);
    if (!canonical) return { type: 'not-found' };
    return { type: 'redirect', destination: canonical };
  }

  return { type: 'redirect', destination: '/models' };
}

/**
 * Validates and canonicalizes `?variant=` on HTML model series routes at the edge
 * so canonical `/[provider]/[series]` pages stay statically prerendered and CDN-cached.
 */
export function resolveSeriesVariantQuery(
  pathname: string,
  searchParams: URLSearchParams,
): EdgeQueryResolution {
  if (!searchParams.has('variant')) return { type: 'pass' };
  const normalized =
    pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  const rawSegments = normalized.slice(1).split('/');
  if (rawSegments.length !== 2 || rawSegments.some((segment) => segment.length === 0)) {
    return { type: 'pass' };
  }
  let segments: [string, string];
  try {
    segments = [decodeURIComponent(rawSegments[0]!), decodeURIComponent(rawSegments[1]!)];
  } catch {
    return { type: 'pass' };
  }
  if (segments[1].endsWith('.md')) return { type: 'pass' };
  const series = getSeries(`${segments[0]}/${segments[1]}`);
  if (!series || !getModelProvider(series.providerId)) return { type: 'pass' };

  const variants = searchParams.getAll('variant');
  if (variants.length !== 1) return { type: 'not-found' };
  const rawVariant = variants[0]!;
  const canonicalVariant = canonicalModelId(rawVariant);
  if (!series.modelIds.includes(canonicalVariant)) return { type: 'not-found' };
  if (series.modelIds.length === 1 || rawVariant !== canonicalVariant) {
    const destination = seriesHref(canonicalVariant);
    if (!destination) return { type: 'not-found' };
    const targetUrl = new URL(destination, 'https://opengen.dev');
    for (const [key, value] of searchParams.entries()) {
      if (key === 'variant') continue;
      targetUrl.searchParams.append(key, value);
    }
    return { type: 'redirect', destination: `${targetUrl.pathname}${targetUrl.search}` };
  }
  return { type: 'pass' };
}

/**
 * Returns the canonical permanent redirect destination for share links and retired/duplicate paths
 * (`/index`, `/agents`, `/agents/:client`, `/guides/image-to-video`, and their `.md` twins),
 * or `null` for non-legacy paths and unknown legacy slugs.
 */
export function resolveLegacyRedirect(pathname: string): string | null {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.endsWith('.md/')) {
    return null;
  }
  const normalized =
    pathname.endsWith('/') && pathname.length > 1 ? pathname.slice(0, -1) : pathname;
  const shareTarget = shareRedirects.get(normalized);
  if (shareTarget) return shareTarget;
  if (normalized === '/index') return '/';
  if (normalized === '/agents') return '/docs/clients';
  if (normalized === '/agents.md') return '/docs/clients.md';
  if (normalized === '/guides/image-to-video') return '/docs/guides/image-to-video';
  if (normalized === '/guides/image-to-video.md') return '/docs/guides/image-to-video.md';

  if (normalized.startsWith('/agents/')) {
    const rest = normalized.slice('/agents/'.length);
    if (!rest || rest.includes('/')) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rest);
    } catch {
      return null;
    }
    const isMd = decoded.endsWith('.md');
    const slug = isMd ? decoded.slice(0, -3) : decoded;
    if (slug && findAgentClient(slug)) {
      return isMd ? `/docs/clients/${slug}.md` : `/docs/clients/${slug}`;
    }
  }
  return null;
}

/**
 * Resolves a web pathname to a Markdown-capable route (either an explicit `.md` twin
 * or an HTML route that supports `Accept: text/markdown` negotiation, including `/models`
 * and edition-enabled `/terms` & `/privacy`).
 * Returns `null` for native App Router `.md` route handlers (e.g. `/skill.md`, `/privacy.md`),
 * non-Markdown web routes, retired paths (`/agents*`, `/guides/*`), or unknown paths.
 */
export function resolveMarkdownRoute(
  pathname: string,
  searchParams?: URLSearchParams,
  snapshot?: readonly SkillShowcaseExample[],
): MarkdownRouteMatch | null {
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return null;
  if (pathname === '/') {
    return { explicitMd: false, canonicalPath: '/', render: () => renderHomeMarkdown() };
  }
  if (pathname === '/index.md') {
    return { explicitMd: true, canonicalPath: '/', render: () => renderHomeMarkdown() };
  }
  if (pathname.endsWith('.md/')) return null;

  const normalized = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (NATIVE_APP_ROUTER_MD_ROUTES.has(normalized) || /\.xml$/i.test(normalized)) return null;

  const rawSegments = normalized.slice(1).split('/');
  if (rawSegments.some((segment) => segment.length === 0)) return null;

  let segments: string[];
  try {
    segments = rawSegments.map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }

  const lastSegment = segments[segments.length - 1]!;
  let explicitMd = false;
  if (lastSegment.endsWith('.md')) {
    if (lastSegment.length <= 3) return null;
    explicitMd = true;
    segments = [...segments.slice(0, -1), lastSegment.slice(0, -3)];
  }

  if (segments.length === 1) {
    const [first] = segments as [string];
    if (first === 'docs') {
      return { explicitMd, canonicalPath: '/docs', render: () => renderDocsHubMarkdown() };
    }
    if (first === 'about') {
      return { explicitMd, canonicalPath: '/about', render: () => renderAboutMarkdown() };
    }
    if (first === 'contact') {
      return { explicitMd, canonicalPath: '/contact', render: () => renderContactMarkdown() };
    }
    if (first === 'models') {
      return {
        explicitMd,
        canonicalPath: '/models',
        render: () => renderModelsCatalogMarkdown(),
      };
    }
    if (first === 'examples') {
      return {
        explicitMd,
        canonicalPath: '/examples',
        render: () => renderExamplesHubMarkdown(),
      };
    }
    if (first === 'providers') {
      return {
        explicitMd,
        canonicalPath: '/providers',
        render: () => renderProvidersDirectoryMarkdown(),
      };
    }
    if (first === 'skills') {
      return {
        explicitMd,
        canonicalPath: '/skills',
        render: () => renderSkillsHubMarkdown(undefined, snapshot),
      };
    }
    if (
      !explicitMd &&
      (first === 'terms' ||
        first === 'privacy' ||
        first === 'data-processing' ||
        first === 'subprocessors')
    ) {
      return webEdition.features.hostedLegal
        ? {
            explicitMd: false,
            canonicalPath: `/${first}`,
            respond: () => webEdition.renderLegalMarkdown(first),
          }
        : null;
    }
    if (first === 'pricing') {
      const renderPricing = webEdition.features.pricingPage
        ? webEdition.renderPricingMarkdown
        : undefined;
      return renderPricing
        ? { explicitMd, canonicalPath: '/pricing', render: () => renderPricing() }
        : null;
    }
    const provider = getModelProvider(first);
    if (provider) {
      return {
        explicitMd,
        canonicalPath: `/${provider.id}`,
        render: () => renderProviderMarkdown(provider),
      };
    }
    return null;
  }

  if (segments.length === 2) {
    const [first, second] = segments as [string, string];
    if (first === 'docs') {
      if (second === 'api') {
        return {
          explicitMd,
          canonicalPath: '/docs/api',
          render: () => renderApiReferenceMarkdown(),
        };
      }
      if (second === 'clients') {
        return {
          explicitMd,
          canonicalPath: '/docs/clients',
          render: () => renderClientsIndexMarkdown(),
        };
      }
      if (RESERVED_DOC_SLUGS.has(second)) return null;
      const page = getDocBySlug(second);
      if (page) {
        return {
          explicitMd,
          canonicalPath: page.frontmatter.path,
          render: () =>
            renderDocPageMarkdown(withRelatedArticles(withModelShutdowns(page)), siteOrigin()),
        };
      }
      return null;
    }

    if (first === 'skills') {
      const skill = findPublishedMcpSkill(second);
      if (skill) {
        return {
          explicitMd,
          canonicalPath: `/skills/${skill.slug}`,
          render: () => renderSkillDetailMarkdown(skill, undefined, snapshot),
        };
      }
      return null;
    }

    if (first === 'examples') {
      const example = findCuratedExampleBySlug(second);
      if (example) {
        return {
          explicitMd,
          canonicalPath: `/examples/${exampleSlug(example)}`,
          render: () => renderExampleDetailMarkdown(example),
        };
      }
      return null;
    }

    const id = `${first}/${second}`;
    const series = getSeries(id);
    if (series && getModelProvider(series.providerId)) {
      const rawVariant = searchParams?.get('variant')?.trim();
      const rawOperation = parseOptionalOperation(searchParams?.get('operation'));
      if (rawVariant) {
        const canonicalVariant = canonicalModelId(rawVariant);
        if (!series.modelIds.includes(canonicalVariant)) {
          return null;
        }
        return {
          explicitMd,
          canonicalPath: `/${series.id}`,
          render: () =>
            renderSeriesMarkdown(
              series,
              siteOrigin(),
              canonicalVariant,
              rawVariant !== canonicalVariant ? rawVariant : undefined,
              rawOperation,
            ),
        };
      }
      return {
        explicitMd,
        canonicalPath: `/${series.id}`,
        render: () =>
          renderSeriesMarkdown(series, siteOrigin(), undefined, undefined, rawOperation),
      };
    }
    const preview = getPreviewModelSeries(id);
    if (preview && getModelProvider(preview.providerId)) {
      return {
        explicitMd,
        canonicalPath: `/${preview.id}`,
        render: () => renderPreviewSeriesMarkdown(preview, siteOrigin()),
      };
    }
    const exact = getModel(id);
    if (exact && seriesHref(exact.id)) {
      const parentSeries = getSeriesForModel(exact.id);
      if (parentSeries) {
        const rawOperation = parseOptionalOperation(searchParams?.get('operation'));
        return {
          explicitMd,
          canonicalPath: `/${parentSeries.id}`,
          render: () =>
            renderSeriesMarkdown(
              parentSeries,
              siteOrigin(),
              exact.id,
              id !== exact.id ? id : undefined,
              rawOperation,
            ),
        };
      }
    }
    return null;
  }

  if (
    (segments.length === 3 || segments.length === 4) &&
    segments[0] === 'skills' &&
    segments[1] === 'reverse-video' &&
    segments[2] === 'examples'
  ) {
    const items = publishedExamples('reverse-video', snapshot);
    const example = segments.length === 4 ? items.find((item) => item.id === segments[3]) : null;
    if (!items.length || (segments.length === 4 && !example)) return null;
    const base = siteOrigin();
    const path = example ? watchPath(example.id) : galleryPath;
    return {
      explicitMd,
      canonicalPath: path,
      render: () =>
        [
          '# ' + (example?.title ?? 'Reverse Video examples'),
          '[Watch on OpenGen](' + base + path + ')',
          formatSkillExampleMarkdownSection(
            example ? [example] : items,
            base,
            example ? 'Video comparison' : 'Originals and remixes',
          ),
          example
            ? '[Use in Reverse Video](' + base + composerPath(example.id) + ')'
            : '[Try Reverse Video](' + base + '/skills#composer)',
          '[All examples](' +
            base +
            galleryPath +
            ') · [Skill instructions](' +
            base +
            '/skills/reverse-video/SKILL.md)',
        ].join('\n\n') + '\n',
    };
  }

  if (segments.length === 3) {
    const [first, second, third] = segments as [string, string, string];
    if (first === 'docs' && second === 'guides') {
      const guide = getGuideBySlug(third);
      if (guide) {
        return {
          explicitMd,
          canonicalPath: guide.frontmatter.path,
          render: () => renderDocPageMarkdown(withRelatedArticles(guide), siteOrigin()),
        };
      }
      return null;
    }
    if (first === 'docs' && second === 'clients') {
      const client = findAgentClient(third);
      if (client) {
        return {
          explicitMd,
          canonicalPath: `/docs/clients/${client.slug}`,
          render: () => renderClientDetailMarkdown(client),
        };
      }
      return null;
    }
  }

  if (segments.length >= 3) {
    const id = segments.join('/');
    const exact = getModel(id);
    if (exact && seriesHref(exact.id)) {
      const parentSeries = getSeriesForModel(exact.id);
      if (parentSeries) {
        const rawOperation = parseOptionalOperation(searchParams?.get('operation'));
        return {
          explicitMd,
          canonicalPath: `/${parentSeries.id}`,
          render: () =>
            renderSeriesMarkdown(
              parentSeries,
              siteOrigin(),
              exact.id,
              id !== exact.id ? id : undefined,
              rawOperation,
            ),
        };
      }
    }
  }

  return null;
}

/**
 * Checks whether `pathname` resolves to a valid Next.js web route (static page,
 * route handler, `/app/*` workspace route, `/docs/**` + `.md` twins, `/about` + `.md`,
 * `/contact` + `.md`, `/[provider]` + `.md`, or `/[provider]/[series]` + `.md`
 * including exact model IDs and legacy aliases that resolve to canonical series pages).
 * Retired paths (`/agents*`, `/guides/*`) return `false` so agent requests get clean 404 Markdown.
 */
export function isKnownWebRoute(pathname: string, searchParams?: URLSearchParams): boolean {
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return false;
  if (pathname === '/') return true;
  if (pathname.endsWith('.md/')) return false;

  const normalized = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (KNOWN_STATIC_WEB_ROUTES.has(normalized)) return true;

  return resolveMarkdownRoute(pathname, searchParams) !== null;
}

function collectPositiveRates(pricing: RoutePricing): Array<{
  resolution: string;
  quality?: string;
  operation?: Operation;
  unit: Rate['unit'];
  usdMicros: number;
  approximate: boolean;
}> {
  const collected: Array<{
    resolution: string;
    quality?: string;
    operation?: Operation;
    unit: Rate['unit'];
    usdMicros: number;
    approximate: boolean;
  }> = [];
  const seen = new Set<string>();

  const pushRate = (item: {
    resolution: string;
    quality?: string;
    operation?: Operation;
    unit: Rate['unit'];
    usdMicros: number;
    approximate: boolean;
  }) => {
    if (!Number.isSafeInteger(item.usdMicros) || item.usdMicros <= 0) return;
    const key = [
      item.resolution.toLowerCase(),
      item.quality ?? '',
      item.operation ?? '',
      item.unit,
      item.usdMicros,
      item.approximate ? 'approx' : 'exact',
    ].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(item);
  };

  for (const rate of pricing.rates) {
    pushRate({
      resolution: rate.resolution,
      operation: rate.operation,
      unit: rate.unit,
      usdMicros: rate.usdMicros,
      approximate: false,
    });
  }

  for (const rate of pricing.publishedPricing?.outputRates ?? []) {
    pushRate({
      resolution: rate.resolution,
      quality: rate.quality,
      operation: rate.operation,
      unit: rate.unit,
      usdMicros: rate.usdMicros,
      approximate: Boolean(rate.approximate),
    });
  }

  if (collected.length === 0 && pricing.operationPricing) {
    for (const [op, override] of Object.entries(pricing.operationPricing)) {
      for (const rate of override?.publishedPricing?.outputRates ?? []) {
        pushRate({
          resolution: rate.resolution,
          quality: rate.quality,
          operation: rate.operation ?? (op as Operation),
          unit: rate.unit,
          usdMicros: rate.usdMicros,
          approximate: Boolean(rate.approximate),
        });
      }
    }
  }

  return collected;
}

function formatRoutePricingSummary(route: Route, pricing: RoutePricing): string {
  const rates = collectPositiveRates(pricing).map((rate) => rateAtEstimate(route, rate));
  if (rates.length === 0) {
    if (pricing.publishedPricing?.summary) {
      return `Unknown (${pricing.publishedPricing.summary})`;
    }
    return 'Unknown';
  }

  const formatted = rates.map((rate) => {
    const scopeParts = [
      rate.resolution || null,
      rate.quality ?? null,
      rate.operation && pricing.operations.length > 1 ? rate.operation : null,
    ].filter(Boolean);
    const price = formatRouteUnitPrice(rate.usdMicros, rate.unit, rate.approximate);
    return scopeParts.length > 0 ? `${scopeParts.join(' ')}: ${price}` : price;
  });

  if (formatted.length <= 4) {
    return formatted.join('; ');
  }
  return `${formatted.slice(0, 3).join('; ')} (+${formatted.length - 3} more in /v1/pricing)`;
}

function formatLowestModelPrice(model: Model): string {
  const routes = catalog.routes.filter((route) => route.modelId === model.id);
  const prices = displayedPrices(model, withExpectedCosts(routes));
  const lowest = lowestPrice(prices);
  if (!lowest) return 'Unknown';
  if (prices.some((price) => price.unit !== lowest.unit)) return 'Varies by billing unit';
  const tier = lowestPriceTier(lowest, prices);
  const price = formatRouteUnitPrice(lowest.usdMicros, lowest.unit, lowest.approximate);
  return `From ${price}${tier ? ` (${tier})` : ''}`;
}

function formatPrivacyCell(route: Route): string {
  const { privacyDisclosure: privacy } = withRoutePrivacyDisclosure(route, catalog);
  const processing = privacy.processingRegions.value?.length
    ? privacy.processingRegions.value.join(', ')
    : 'Unknown';
  const storage = privacy.storageRegions.value?.length
    ? privacy.storageRegions.value.join(', ')
    : 'Unknown';
  const zdr =
    privacy.zeroDataRetention.value === null ? 'Unknown' : String(privacy.zeroDataRetention.value);
  const controls: string[] = [];
  if (privacy.controls.payloadHistoryOptOut.value === true) {
    controls.push(
      route.adapter === 'fal' ? 'X-Fal-Store-IO: 0 opt-out' : 'payload history opt-out',
    );
  }
  if (privacy.controls.outputExpiryControl.value === true) {
    controls.push('output expiry control');
  }
  if (privacy.controls.privateOutputAcl.value === true) {
    controls.push('private output ACL');
  }
  const controlText = controls.length > 0 ? `; Controls: ${controls.join(', ')} (not ZDR)` : '';
  return `Processing: ${processing}; Storage: ${storage}; ZDR: ${zdr}${controlText}`;
}

export function renderHomeMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  return `# OpenGen

> Open-source (Apache-2.0), purely pay-as-you-go API and MCP gateway for image, video, and audio generation models (Seedance, GPT Image, Nano Banana, MiniMax, Gemini, Kling, Wan, Muse Video, Seedream, FLUX, ElevenLabs, and more) — no subscription, 0% markup on direct routes. Compare official providers (BytePlus, Google Gemini, OpenAI, Black Forest Labs / BFL, Alibaba Cloud, MiniMax, Kling AI, xAI, ElevenLabs, Meta) and multi-model aggregators (fal, Replicate, Runway, Pika, Atlas Cloud) on source-linked published pricing and observed latency and reliability (keeping unknown rates and unmeasured metrics explicit).

## Agent Prompt

\`\`\`text
Use OpenGen at ${base} (AI index: ${base}/llms.txt, Docs index: ${base}/docs/llms.txt, OpenAPI: ${base}/openapi.json). Start with read-only discovery via ${base}/mcp/readonly (zero auth) or GET ${base}/v1/models and GET ${base}/v1/models/{provider}/{model}. Run POST ${base}/v1/pricing/estimate or MCP estimate_cost, confirm the exact model, regional route, and spend cap with the user, and always persist a unique Idempotency-Key before calling POST ${base}/v1/generations.
\`\`\`

## When to use OpenGen

- **Compare published prices to find the cheapest provider before spending:** inspect exact model variants, available published rates (with unknown or usage-dependent tariffs kept explicit), endpoint regions, inference scopes, storage residency disclosures, billing units, and dated source links across providers in one place.
- **Pay strictly as you go — no subscription or seat fees:** run stateless dry-run estimates with \`POST /v1/pricing/estimate\` or MCP \`estimate_cost\`, ${
    webEdition.features.billing
      ? 'then fund prepaid USD credit (upfront card processing fees shown before checkout) or use BYOK at 0% direct markup.'
      : 'then connect your own provider keys (BYOK) on your self-hosted gateway at 0% direct markup.'
  }
- **Run exact image, video, audio, 3D, and world variants across providers with one schema:** call different serving providers using one canonical \`{ modelId, operation, input }\` contract, durable job IDs, and idempotent resume.
- **Manage private workspace inputs and outputs:** upload, import, reuse, list, and delete workspace-private assets (\`/v1/assets\`) and retrieve outputs via first-party expiring \`/media\` capability URLs (all user generations stay private; there is no public gallery).
- **Track workspace spend and latency:** query spend, job counts, and observed latency cohorts with \`GET /v1/analytics\` or MCP \`analytics\`.

## Public Developer REST API (39 endpoints across 8 tags)

Full OpenAPI 3.1 specification: [${base}/openapi.json](${base}/openapi.json) · Markdown Reference: [${base}/docs/api.md](${base}/docs/api.md) · Health check: [${base}/health](${base}/health)

- **Models:** \`GET /v1/models\` (slim catalog by default; pass \`?expand=schemas\` for full input schemas), \`GET /v1/models/{provider}/{model}\` (single-call schemas, series, regional routes, privacy disclosures, and pricing), \`GET /v1/models/schema\`, \`GET /v1/collections\`, \`GET /v1/collections/{slug}\`, \`GET /v1/routes\`
- **Pricing:** \`GET /v1/pricing\`, \`POST /v1/pricing/estimate\`, \`POST /v1/pricing/estimate/batch\`
- **Generations:** \`POST /v1/generations\` (requires \`Idempotency-Key\`; supports \`Prefer: wait\`), \`GET /v1/generations\`, \`GET /v1/generations/lookup\`, \`GET /v1/generations/{id}\`, \`GET /v1/generations/{id}/status\`, \`GET /v1/generations/{id}/events\` (SSE), \`POST /v1/generations/{id}/cancel\`, \`DELETE /v1/generations/{id}/outputs\`
- **World Sessions:** \`POST /v1/world-sessions\` (requires \`Idempotency-Key\`; deferred upstream start), \`GET /v1/world-sessions\`, \`GET /v1/world-sessions/lookup\`, \`GET /v1/world-sessions/{id}\`, \`POST /v1/world-sessions/{id}/signal\`, \`POST /v1/world-sessions/{id}/heartbeat\`, \`POST /v1/world-sessions/{id}/end\`
- **Assets:** \`POST /v1/assets\` (multipart, base64, HTTPS import, owned output reuse, or presigned PUT <= 100 MiB, including \`.glb\` \`model/gltf-binary\`), \`POST /v1/assets/complete\`, \`GET /v1/assets\` (\`?key=\` to inspect one), \`DELETE /v1/assets?key=\`
- **Media Processing:** \`POST /v1/media/inspect\`, \`POST /v1/media/prepare-clip\`, \`POST /v1/media/render\`, \`POST /v1/media/diff\`, \`POST /v1/media/check-script\` (free try of a Blender script), \`GET /v1/media/tasks/{id}\`
- **Webhooks:** per-request \`webhookUrl\` and \`webhookEvents\` on \`POST /v1/generations\`, verified with Ed25519 keys from \`GET /.well-known/webhook-jwks.json\`
- **Account:** \`GET /v1/balance\`, \`GET /v1/analytics\`, \`GET /health\` (plus internal \`GET /v1/doctor\` for workspace readiness)

## MCP Servers & CLI

- **Zero-auth Read-Only MCP:** [${base}/mcp/readonly](${base}/mcp/readonly) — try read-only model/pricing discovery with zero login (4 public tools when unauthenticated: \`find_models\`, \`get_model\`, \`estimate_cost\`, \`search_docs\`, plus public \`opengen://\` resources); supply a \`read\` token or OAuth grant to unlock all 13 read-only tools (\`balance\`, \`analytics\`, \`job_get\`, \`job_preview\`, \`jobs_list\`, \`assets_list\`, \`media_task_get\`, \`world_session_get\`, \`world_session_list\`; unauthenticated calls to workspace-private tools return HTTP \`401\` with RFC 9728 \`WWW-Authenticate\` metadata).
- **Full MCP (OAuth 2.1 DCR + PKCE or Bearer key):** [${base}/mcp](${base}/mcp) — ${mcpTools().length} focused typed tools adding ${mcpTools()
    .filter((tool) => !tool.endpoints.includes('/mcp/readonly'))
    .map((tool) => `\`${tool.name}\``)
    .join(', ')}.
- **Portable CLI (npm):** [@opengen-dev/cli](${CLI_NPM_PACKAGE_URL}) — Node 22.12+ CLI with browser PKCE login and offline bundle support.

## Key Links

- [AI Index (llms.txt)](${base}/llms.txt)
- [Documentation Index (docs/llms.txt)](${base}/docs/llms.txt)
- [Full Documentation Corpus (llms-full.txt)](${base}/llms-full.txt)
- [Connect an agent and check pricing](${base}/setup.md)
- [Installable Agent Skill (skill.md)](${base}/skill.md)
- [OpenAPI 3.1 Specification](${base}/openapi.json)
- [Documentation Hub](${base}/docs) ([Markdown](${base}/docs.md))
- [Interactive API Reference](${base}/docs/api) ([Markdown](${base}/docs/api.md))
- [API Versioning & Deprecation Policy](${base}/docs/versioning) ([Markdown](${base}/docs/versioning.md))
- [Agent Clients & Setup Evidence](${base}/docs/clients) ([Markdown](${base}/docs/clients.md))
- [Image-to-Video Guide](${base}/docs/guides/image-to-video) ([Markdown](${base}/docs/guides/image-to-video.md))
- [Model Catalog](${base}/models) ([Markdown](${base}/models.md))
- [Curated Examples & Prompts](${base}/examples) ([Markdown](${base}/examples.md))
- [Interactive Playground](${base}/playground)
- [MCP Skills Playground](${base}/skills) ([Markdown](${base}/skills.md)) — MCP-only multi-step workflows including [Reverse Video](${base}/skills/reverse-video) ([Markdown](${base}/skills/reverse-video.md)) and [Blender Video](${base}/skills/blender-video) ([Markdown](${base}/skills/blender-video.md))
- [Self-Serve Sign In](${base}/auth/login) · [Workspace API Keys](${base}/app/keys)
- [Model Providers](${base}/providers) ([Markdown](${base}/providers.md))${
    webEdition.features.pricingPage
      ? `\n- [Pricing & BYOK](${base}/pricing) ([Markdown](${base}/pricing.md))`
      : ''
  }
- [About OpenGen](${base}/about) ([Markdown](${base}/about.md))
- [Contact OpenGen](${base}/contact) ([Markdown](${base}/contact.md))
- [Sitemap](${base}/sitemap.xml)
- [Atom Feed](${base}/feed.xml)

## Evidence & Safety

Documented catalog routes are not claims of configured credentials or live verification; unknown prices and metrics stay unknown, never zero or 100%. Endpoint region, inference scope, and data residency are distinct concepts. Submit paid work once with a saved \`Idempotency-Key\`, persist the returned job ID, and resume read-only if acceptance is uncertain.
`;
}

export function renderDocsHubMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  const gettingStarted = listDocsBySection('getting-started');
  const concepts = listDocsBySection('concepts');
  const guides = listDocsBySection('guides');
  const reference = listDocsBySection('reference');

  const formatDocList = (pages: typeof DOC_PAGES) =>
    pages.length > 0
      ? pages
          .map(
            (page) =>
              `- [${page.frontmatter.h1}](${base}${page.frontmatter.path}.md) ([HTML](${base}${page.frontmatter.path})): ${page.frontmatter.summary}`,
          )
          .join('\n')
      : '- No pages compiled in this section yet.';

  return `# OpenGen Documentation

> Single-source developer documentation for OpenGen’s 39-endpoint Public Developer REST API, MCP server (plus zero-auth \`/mcp/readonly\`), all ${generationOperations.length} catalog media operations, interactive world sessions, Ed25519 webhooks, and self-hosting. Every documentation page has a clean \`.md\` twin and supports \`Accept: text/markdown\`.

## Agent Prompt

\`\`\`text
Read the OpenGen documentation index at ${base}/docs/llms.txt (or the full single-file corpus at ${base}/llms-full.txt) and the OpenAPI 3.1 spec at ${base}/openapi.json. For task workflows, fetch the matching /docs/guides/<operation>.md guide first, inspect the exact model with GET ${base}/v1/models/{provider}/{model} or MCP get_model, verify spend with estimate_cost, and confirm the route and maxCostMicros budget before submitting with a persisted Idempotency-Key.
\`\`\`

## Try a free estimate

Use MCP \`estimate_cost\` at ${base}/mcp/readonly or run this request without an API key. Compare only eligible routes for the same settings. The suggested cap is separate from the estimated cost.

\`\`\`bash
curl -sS ${base}/v1/pricing/estimate -H 'Content-Type: application/json' -d '{"modelId":"openai/gpt-image-2.5-flare","operation":"text-to-image","input":{"prompt":"A blue ceramic mug on a wooden table.","resolution":"1K","aspectRatio":"1:1","quality":"low"},"billing":"managed"}'
\`\`\`

## Machine-Readable Indexes

- [Docs AI Index (docs/llms.txt)](${base}/docs/llms.txt)
- [Full Documentation Corpus (llms-full.txt)](${base}/llms-full.txt)
- [Site AI Index (llms.txt)](${base}/llms.txt)
- [Connect an agent and check pricing](${base}/setup.md)
- [Installable Agent Skill (skill.md)](${base}/skill.md)
- [OpenAPI 3.1 Specification (openapi.json)](${base}/openapi.json)

## Getting Started

${formatDocList(gettingStarted)}

## Core Concepts

${formatDocList(concepts)}

## Operation & Platform Guides

${formatDocList(guides)}

## Agent Clients & Setup Evidence

- [All Agent Clients & Verification Matrix](${base}/docs/clients.md) ([HTML](${base}/docs/clients)): Setup instructions, OAuth/CLI snippets, and dated verification evidence across ${agentClients.length} clients.
${agentClients.map((client) => `- [${client.name}](${base}/docs/clients/${client.slug}.md) ([HTML](${base}/docs/clients/${client.slug})): ${client.summary}`).join('\n')}

## Reference

- [Public Developer API Reference (39 endpoints)](${base}/docs/api.md) ([Interactive HTML](${base}/docs/api)): All 39 OpenAPI 3.1 endpoints across 8 tags with auth, idempotency, rate-limit, and raw-HTTP guidance.
${formatDocList(reference)}
`;
}

export function renderClientsIndexMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  const matrixRows = agentClients
    .map((client) => {
      const status = client.verification ? client.verification.badge : 'Documented only';
      const evidence = client.verification
        ? client.verification.matrixEvidence
        : `Documentation reviewed ${client.reviewedAt ?? AGENT_REVIEW_DATE}; live connection not yet verified`;
      return `| [${escapeMdCell(client.name)}](${base}/docs/clients/${client.slug}.md) | ${escapeMdCell(client.kind)} | ${escapeMdCell(client.approach)} | ${escapeMdCell(status)} | ${escapeMdCell(evidence)} |`;
    })
    .join('\n');

  const articles = relatedArticlesMarkdown('/docs/clients', base);

  return `# Agent Clients & Setup Evidence

> Connect hosted assistants, local coding agents, and shell runtimes to OpenGen via remote HTTP MCP (OAuth 2.1 DCR + PKCE), zero-auth read-only MCP (\`/mcp/readonly\`), or \`@opengen-dev/cli\`. Latest live verification evidence recorded ${AGENT_EVIDENCE_DATE}; primary client documentation reviewed ${AGENT_REVIEW_DATE}. Documentation is not a live interoperability guarantee.

## Add OpenGen to your assistant

${renderConnectActionsMarkdown([...connectActions(base), otherAppAction(base)])}

${renderWhenToUseOpenGenMarkdown(base)}

## Agent Prompt

\`\`\`text
${publicSetupPrompt(base)}
\`\`\`${freeImageMarkdown(base)
    .map((line) => `\n${line}`)
    .join('')}

## Support & Verification Matrix

| Client | Kind | Integration Approach | Verification Status | Dated Evidence |
| --- | --- | --- | --- | --- |
${matrixRows}

${UNTESTED_APPS_NOTE}

## Individual Client Setup Guides

${agentClients
  .map(
    (client) =>
      `- [${client.name}](${base}/docs/clients/${client.slug}.md) ([HTML](${base}/docs/clients/${client.slug})) — ${client.summary}`,
  )
  .join('\n')}

${articles && `${articles}\n\n`}## Related Links

- [MCP Integration Guide](${base}/docs/mcp.md)
- [Quickstart Guide](${base}/docs/quickstart.md)
- [Installable Skill (skill.md)](${base}/skill.md)
- [OpenGen CLI on npm](${CLI_NPM_PACKAGE_URL})
`;
}

export function renderClientDetailMarkdown(client: AgentClient, origin?: string): string {
  const base = normalizeOrigin(origin);
  const reviewedAt = client.reviewedAt ?? AGENT_REVIEW_DATE;
  const verificationStatus = client.verification
    ? client.verification.badge
    : 'DOCUMENTED ONLY (LIVE INTEROPERABILITY UNVERIFIED)';
  const actions = actionsForGuide(client.slug, base);
  const primarySnippet = client.snippet?.(base);
  const secondarySnippet = clientExample(client, base);
  const sourceHref = resolveHref(client.source.url, base);

  const snippetSections: string[] = [];
  if (primarySnippet && !actions.some((action) => action.copy?.text === primarySnippet.code)) {
    snippetSections.push(
      `### ${primarySnippet.label}\n\n\`\`\`${inferCodeLanguage(primarySnippet.code)}\n${primarySnippet.code}\n\`\`\``,
    );
  }
  if (secondarySnippet) {
    snippetSections.push(
      `### ${secondarySnippet.label}\n\n\`\`\`${inferCodeLanguage(secondarySnippet.code)}\n${secondarySnippet.code}\n\`\`\``,
    );
  }

  const lines: string[] = [
    `# ${client.name} — OpenGen Setup`,
    '',
    `> ${client.summary}`,
    '',
    `- **Client kind:** ${client.kind}`,
    `- **Integration approach:** ${client.approach}`,
    `- **Verification status:** ${verificationStatus}`,
    `- **Reviewed:** ${reviewedAt}`,
    `- **Canonical HTML:** ${base}/docs/clients/${client.slug}`,
    `- **Source reference:** [${client.source.label}](${sourceHref})`,
    '',
    renderConnectActionsMarkdown(actions, '##'),
    '',
    '## Agent Prompt',
    '',
    '```text',
    buildClientAgentPrompt(client).replaceAll('{{ORIGIN}}', base),
    '```',
    ...(client.publicDiscoveryOnly ? [] : freeImageMarkdown(base)),
    '',
    '## Setup Steps',
    '',
    ...client.steps.map((step, index) => `${index + 1}. ${step}`),
  ];

  if (snippetSections.length > 0) {
    lines.push('', '## Configuration & Commands', '', snippetSections.join('\n\n'));
  }

  lines.push('', '## Verification Evidence & Cautions', '');
  if (client.verification) {
    lines.push(`**Recorded evidence:** ${client.verification.detailEvidence}`, '');
  }
  const articles = relatedArticlesMarkdown(`/docs/clients/${client.slug}`, base);
  lines.push(
    `**Important boundaries:** ${client.caution}`,
    '',
    ...(articles ? [articles, ''] : []),
    '## Related Links',
    '',
    `- [All Agent Clients & Support Matrix](${base}/docs/clients.md)`,
    `- [MCP Integration Guide](${base}/docs/mcp.md)`,
    `- [Quickstart Guide](${base}/docs/quickstart.md)`,
    `- [Installable Skill (skill.md)](${base}/skill.md)`,
    `- [AI Index (llms.txt)](${base}/llms.txt)`,
    '',
  );

  return lines.join('\n');
}

export function renderApiReferenceMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  const endpoints = buildBaselineEndpoints();
  const grouped = new Map<string, ReturnType<typeof buildBaselineEndpoints>>();

  for (const tag of API_TAG_ORDER) {
    grouped.set(tag, []);
  }
  for (const endpoint of endpoints) {
    const primaryTag = endpoint.tags[0] ?? 'account';
    const bucket = grouped.get(primaryTag) ?? [];
    bucket.push(endpoint);
    grouped.set(primaryTag, bucket);
  }

  const tagSections: string[] = [];
  for (const [tag, groupEndpoints] of grouped) {
    if (groupEndpoints.length === 0) continue;
    const title = API_TAG_LABELS[tag] ?? tag;
    const rows = groupEndpoints
      .map((ep) => {
        const auth = ep.publicAccess ? 'Public (no auth)' : 'Bearer token / session';
        const idempParam = ep.parameters.find((p) => p.name.toLowerCase() === 'idempotency-key');
        const idempotency = ep.requiresIdempotencyKey
          ? 'Required'
          : idempParam
            ? 'Optional (required for url/job_output)'
            : '—';
        return `| \`${ep.method}\` | \`${ep.path}\` | \`${ep.operationId ?? ep.id}\` | ${auth} | ${idempotency} | ${escapeMdCell(ep.summary)} |`;
      })
      .join('\n');
    tagSections.push(
      `### ${title} (\`${tag}\`)\n\n| Method | Path | Operation ID | Auth | Idempotency-Key | Summary |\n| --- | --- | --- | --- | --- | --- |\n${rows}`,
    );
  }

  return `# OpenGen Public Developer API Reference

> Machine-readable OpenAPI 3.1 reference covering all ${endpoints.length} Public Developer REST API endpoints across ${API_TAG_ORDER.length} tags. Full JSON specification: [${base}/openapi.json](${base}/openapi.json) · Interactive explorer: [${base}/docs/api](${base}/docs/api).

## Agent Prompt

\`\`\`text
Fetch the live OpenAPI 3.1 specification at ${base}/openapi.json (summarized at ${base}/docs/api.md). Start with unauthenticated read-only discovery (GET ${base}/v1/models, GET ${base}/v1/models/{provider}/{model}, GET ${base}/v1/pricing, POST ${base}/v1/pricing/estimate). Confirm the exact modelId, routeId, and maxCostMicros budget with the user before sending Authorization: Bearer $OPENGEN_API_KEY and a persisted Idempotency-Key to POST ${base}/v1/generations. Honor RateLimit, RateLimit-Policy, and Retry-After headers on all /v1/* calls.
\`\`\`

## Base URL, Authentication, Caching & Rate Limits

- **Base URL:** ${base} (override via \`OPENGEN_API_URL\` for self-hosted gateways)
- **OpenAPI 3.1 JSON:** [${base}/openapi.json](${base}/openapi.json)
- **Authentication:** Send \`Authorization: Bearer <token>\` using a scoped workspace API key (\`/app/keys\`) or OAuth 2.1 DCR + PKCE token. Never send raw upstream provider keys as OpenGen bearer tokens. Public catalog, pricing, schema, JWKS, and health endpoints require no authentication.
- **Caching & CORS:** Unauthenticated \`200 OK\` \`GET\`/\`HEAD\` catalog and \`/openapi.json\` responses return \`Cache-Control: public, max-age=60, s-maxage=300\` and \`Access-Control-Allow-Origin: *\`. Authenticated, cookie-bearing, private, and error responses always return \`Cache-Control: no-store\`.
- **Rate Limits:** Non-\`OPTIONS\` responses on \`/v1\`, \`/v1/*\`, \`/openapi.json\`, and \`/health\` include standard RFC \`RateLimit-Policy\` and \`RateLimit\` headers so agents and clients can self-throttle, plus \`Retry-After\` on \`429 Too Many Requests\`.
- **Versioning & Deprecation:** Breaking contract changes move to a new major URL prefix (\`/v2\`). Scheduled retirements follow RFC 8594 / RFC 9745 (\`Deprecation\`, \`Sunset\`, and \`Link rel="successor-version"\` headers with a minimum 30-day advance notice window for non-security breaking removals); see [Versioning, Deprecation & HTTP Contracts](${base}/docs/versioning.md).
- **Idempotency & Safety:** Persist a unique \`Idempotency-Key\` (1–200 chars) alongside the exact request before calling \`POST /v1/generations\`. Never invent a new key after a timeout or uncertain acceptance; recover read-only via \`GET /v1/generations/lookup?idempotencyKey=...\`.

## Endpoints by Tag (${endpoints.length} endpoints)

${tagSections.join('\n\n')}

## Quick Raw-HTTP Example

\`\`\`bash
# 1. Inspect one exact model (schema, regional routes, privacy disclosures, pricing)
curl -fsS "${base}/v1/models/openai/gpt-image-2.5-flare"

# 2. Stateless dry-run cost estimate (no auth required for public catalog estimation)
curl -fsS -X POST "${base}/v1/pricing/estimate" \\
  -H "Content-Type: application/json" \\
  -d '{"modelId":"openai/gpt-image-2.5-flare","operation":"text-to-image","input":{"prompt":"A matte ceramic teapot on dark slate","resolution":"1K","quality":"low"},"billing":"managed"}'
\`\`\`

## Related Documentation

- [Quickstart](${base}/docs/quickstart.md)
- [Authentication & Scopes](${base}/docs/authentication.md)
- [Generations & Safe Resume](${base}/docs/generations.md)
- [Private Workspace Assets](${base}/docs/assets.md)
- [Ed25519 Webhooks](${base}/docs/webhooks.md)
- [Errors & Recovery](${base}/docs/errors.md)
- [Versioning, Deprecation & HTTP Contracts](${base}/docs/versioning.md)
`;
}

const openRoutes = <T extends { status: Route['status'] }>(routes: readonly T[]): T[] =>
  routes.filter((route) => route.status !== 'retired');

const modelNameCell = ({ name, lifecycle }: Model) =>
  escapeMdCell(lifecycle ? `${name} (${lifecycleLabel(lifecycle)})` : name);

function seriesNameCell(series: ModelSeries, base: string): string {
  const label = seriesLifecycleLabel(series);
  return `[${escapeMdCell(series.name)}](${base}/${series.id}.md) ([HTML](${base}/${series.id}))${label ? ` (${label})` : ''}`;
}

export function renderModelsCatalogMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  const listed = listedModels();
  const seriesList = listedSeries();
  const seriesRows = seriesList
    .map((series) => {
      const detail = getSeriesDetail(series.id)!;
      const models = detail.models.filter((model) => !isRetired(model));
      const modalities = [...new Set(models.map((m) => m.modality))].join(', ');
      return `| ${seriesNameCell(series, base)} | [${escapeMdCell(detail.modelProvider.name)}](${base}/${detail.modelProvider.id}.md) | ${escapeMdCell(modalities)} | ${models.length} | ${openRoutes(detail.routes).length} | ${escapeMdCell(series.description)} |`;
    })
    .join('\n');

  const modelRows = listed
    .map((model) => {
      const series = getSeriesForModel(model.id);
      const routes = openRoutes(listRoutePricing({ modelId: model.id }, catalog));
      const ops = sortOperations(routes.flatMap((r) => r.operations));
      const lowest = formatLowestModelPrice(model);
      const seriesLink = series ? `[${escapeMdCell(series.name)}](${base}/${series.id}.md)` : '—';
      return `| \`${model.id}\` | ${modelNameCell(model)} | ${seriesLink} | ${model.modality} | ${escapeMdCell(ops.join(', '))} | ${routes.length} | ${escapeMdCell(lowest)} | ${model.openness === 'open-weights' ? 'Open weights' : 'Hosted'} |`;
    })
    .join('\n');

  return `# OpenGen AI Model Catalog

> Structured catalog of ${listed.length} exact AI image, video, and audio model variants across ${seriesList.length} model series, ${modelProviders.length} model providers, and ${openRoutes(catalog.routes).length} documented regional API routes.

- **Canonical HTML:** ${base}/models
- **Markdown Twin:** ${base}/models.md
- **Model Providers Directory:** [${base}/providers.md](${base}/providers.md) ([HTML](${base}/providers))
- **Live REST Catalog:** [\`GET /v1/models\`](${base}/v1/models) (slim catalog by default; pass \`?expand=schemas\` for full input schemas — e.g. [\`GET /v1/models?expand=schemas\`](${base}/v1/models?expand=schemas) — or inspect one variant via \`GET /v1/models/{provider}/{model}\`)
- **Zero-Auth Read-Only MCP:** [${base}/mcp/readonly](${base}/mcp/readonly) (\`find_models\`, \`get_model\`, \`estimate_cost\`, \`search_docs\`)

## Agent Prompt

\`\`\`text
Browse OpenGen's ${seriesList.length} canonical model series and ${listed.length} exact variants via ${base}/models.md, then open any series page (${base}/<provider>/<series>.md) for regional routes, privacy disclosures, and source-linked micro-USD tariffs. For live filtering or input schemas, call GET ${base}/v1/models?q=<query> or MCP find_models on ${base}/mcp/readonly (zero auth), inspect one variant with GET ${base}/v1/models/{provider}/{model} or MCP get_model, estimate spend via POST ${base}/v1/pricing/estimate, and confirm the exact modelId, route, and maxCostMicros budget before submitting with a persisted Idempotency-Key.
\`\`\`

## Model Series (${seriesList.length})

| Series | Provider | Modalities | Exact Variants | Documented Routes | Summary |
| --- | --- | --- | --- | --- | --- |
${seriesRows}

## Exact Model Variants (${listed.length})

${PRICE_NOTE}

| Exact Model ID | Name | Series | Modality | Operations | Routes | Lowest Price | Access |
| --- | --- | --- | --- | --- | --- | --- | --- |
${modelRows}
${
  previewModelSeries.length > 0
    ? `\n## Preview Models (${previewModelSeries.length})\n\n| Preview Model | Provider | Modality | API Status | Showcase Clips | Summary |\n| --- | --- | --- | --- | --- | --- |\n${previewModelSeries
        .map((preview) => {
          const provider = getModelProvider(preview.providerId);
          const providerLabel = provider
            ? `[${escapeMdCell(provider.name)}](${base}/${provider.id}.md)`
            : escapeMdCell(preview.providerId);
          return `| [${escapeMdCell(preview.name)}](${base}/${preview.id}.md) ([HTML](${base}/${preview.id})) | ${providerLabel} | ${preview.modality} | Preview — API coming soon (Pricing TBA) | ${preview.showcase.length} | ${escapeMdCell(preview.tagline)} |`;
        })
        .join('\n')}\n`
    : ''
}
## Evidence & Pricing Boundaries

Every variant retains its exact execution identity; OpenGen never merges derivatives by name or substitutes variants during routing. Documented routes are not claims of configured credentials or live verification; unknown prices and measurements stay \`Unknown\`, never \`$0\` or free. Endpoint region, inference scope, and data residency are distinct concepts.
`;
}

export function renderProvidersDirectoryMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  const rows = modelProviders
    .map((provider) => {
      const seriesList = getModelProviderSeries(provider.id).filter(isListedSeries);
      const models = getModelProviderModels(provider.id).filter((model) => !isRetired(model));
      return `| [${escapeMdCell(provider.name)}](${base}/${provider.id}.md) ([HTML](${base}/${provider.id})) | ${seriesList.length} | ${models.length} | [${escapeMdCell(provider.website)}](${provider.website}) | ${escapeMdCell(provider.description)} |`;
    })
    .join('\n');

  return `# AI Model Providers on OpenGen

> Directory of ${modelProviders.length} AI image, video, and audio model providers across ${listedSeries().length} model series, ${listedModels().length} exact model variants, and ${openRoutes(catalog.routes).length} documented regional API routes.

- **Canonical HTML:** ${base}/providers
- **Markdown Twin:** ${base}/providers.md
- **Live REST Catalog:** [\`GET /v1/models\`](${base}/v1/models)

## Agent Prompt

\`\`\`text
Browse OpenGen model creators via ${base}/providers.md, then inspect a creator's canonical series and exact variants via ${base}/<creator>.md or search live catalog entries via GET ${base}/v1/models?q=<query> (or MCP find_models({ query: "<query>" }) on ${base}/mcp/readonly with zero auth). Use ?providerId=<servingProviderId> only for serving deployment providers (such as byteplus, alibaba, fal, or openai), which can differ from model creator slugs. Inspect exact route schemas, privacy disclosures, and source-linked tariffs with GET ${base}/v1/models/{provider}/{model} and estimate spend via POST ${base}/v1/pricing/estimate before submitting any billable generation with a persisted Idempotency-Key.
\`\`\`

## Model Providers (${modelProviders.length})

| Provider | Model Series | Exact Variants | Official Website | Summary |
| --- | --- | --- | --- | --- |
${rows}

## Evidence Boundaries

Each provider directory page lists canonical model series and exact variants attributed to that creator, alongside independent regional serving routes and dated source links. Documented routes are not claims of configured credentials or live verification; unknown prices and measurements stay \`Unknown\`.
`;
}

export function renderPricingMarkdown(origin?: string): string {
  return webEdition.renderPricingMarkdown?.(origin) ?? '';
}

export function renderProviderMarkdown(provider: ModelProvider, origin?: string): string {
  const base = normalizeOrigin(origin);
  const seriesList = getModelProviderSeries(provider.id).filter(isListedSeries);
  const models = getModelProviderModels(provider.id).filter((model) => !isRetired(model));
  const parent = provider.parentProviderId
    ? getModelProvider(provider.parentProviderId)
    : undefined;

  const seriesRows = seriesList
    .map((series) => {
      const detail = getSeriesDetail(series.id)!;
      const variants = detail.models.filter((model) => !isRetired(model));
      const modalities = [...new Set(variants.map((m) => m.modality))].join(', ');
      return `| ${seriesNameCell(series, base)} | ${variants.length} | ${openRoutes(detail.routes).length} | ${escapeMdCell(modalities)} | ${escapeMdCell(series.description)} |`;
    })
    .join('\n');

  const modelRows = models
    .map((model) => {
      const series = getSeriesForModel(model.id);
      const routes = openRoutes(listRoutePricing({ modelId: model.id }, catalog));
      const ops = sortOperations(routes.flatMap((r) => r.operations));
      const lowest = formatLowestModelPrice(model);
      const seriesLink = series ? `[${escapeMdCell(series.name)}](${base}/${series.id}.md)` : '—';
      return `| \`${model.id}\` | ${modelNameCell(model)} | ${seriesLink} | ${model.modality} | ${escapeMdCell(ops.join(', '))} | ${routes.length} | ${escapeMdCell(lowest)} | ${model.openness === 'open-weights' ? 'Open weights' : 'Hosted'} |`;
    })
    .join('\n');

  const servingProviders = [
    ...new Set(
      models
        .flatMap((model) =>
          openRoutes(listRoutePricing({ modelId: model.id }, catalog)).map(
            (route) => route.providerId,
          ),
        )
        .filter(Boolean),
    ),
  ].sort();
  const servingProviderList = servingProviders.map((id) => `\`${id}\``).join(', ');
  const servingProviderPlain = servingProviders.join(', ');

  return `# ${provider.name} AI Models on OpenGen

> ${provider.description} Explore ${seriesList.length} ${provider.name} model ${seriesList.length === 1 ? 'series' : 'series'} and ${models.length} exact variants with source-linked regional routes, privacy disclosures, and micro-USD pricing.

- **Official website:** [${provider.website}](${provider.website})
${parent ? `- **Parent provider:** [${parent.name}](${base}/${parent.id}.md)\n` : ''}- **Canonical HTML:** ${base}/${provider.id}
- **Markdown Twin:** ${base}/${provider.id}.md
- **Live REST Discovery:** [\`GET /v1/models?q=${encodeURIComponent(provider.id)}\`](${base}/v1/models?q=${encodeURIComponent(provider.id)}) (creator search${servingProviders.length ? `; serving-provider filter \`?providerId=<servingProviderId>\` uses deployment providers such as ${servingProviderList}` : ''})

## Agent Prompt

\`\`\`text
Inspect ${provider.name}'s canonical series and exact variants via ${base}/${provider.id}.md, or search live catalog entries via GET ${base}/v1/models?q=${encodeURIComponent(provider.id)} or MCP find_models({ query: "${provider.id}" }) on ${base}/mcp/readonly${servingProviders.length ? ` (note: providerId filters serving deployments such as ${servingProviderPlain}, not creator directory slugs)` : ''}. Inspect each exact variant's schema, regional routes, privacy disclosures, and published pricing with GET ${base}/v1/models/{provider}/{model} or MCP get_model, estimate spend with estimate_cost, and obtain explicit user approval before submitting any billable generation with a persisted Idempotency-Key.
\`\`\`

## Model Series (${seriesList.length})

| Series | Exact Variants | Documented Routes | Modalities | Description |
| --- | --- | --- | --- | --- |
${seriesRows}

## Exact Model Variants (${models.length})

${PRICE_NOTE}

| Exact Model ID | Name | Series | Modality | Operations | Routes | Lowest Price | Access |
| --- | --- | --- | --- | --- | --- | --- | --- |
${modelRows}
${(() => {
  const previews = getModelProviderPreviewSeries(provider.id);
  if (!previews.length) return '';
  const rows = previews
    .map(
      (preview) =>
        `| [${escapeMdCell(preview.name)}](${base}/${preview.id}.md) ([HTML](${base}/${preview.id})) | ${preview.modality} | Preview — API coming soon (Pricing TBA) | ${preview.showcase.length} | ${escapeMdCell(preview.tagline)} |`,
    )
    .join('\n');
  return `\n## Preview Models (${previews.length})\n\n| Preview Model | Modality | API Status | Showcase Clips | Summary |\n| --- | --- | --- | --- | --- |\n${rows}\n`;
})()}
## Evidence & Pricing Boundaries

Every variant retains its exact execution identity; OpenGen never merges derivatives by name or substitutes variants during routing. Documented routes are not claims of configured credentials or live verification. Unknown prices remain \`Unknown\`, never \`$0\` or free. Endpoint region, inference scope, and data residency are distinct concepts.
`;
}

export interface SeriesMarkdownShell {
  headerLines: string;
  priceAnswerSection: string;
  pricingSection: string;
  variantsSection: string;
  extraSeriesGuideLinksByKey: Record<string, string>;
  footerSection: string;
  reviewDate?: string;
}

function lifecycleNote(
  { status, shutdownOn, closesAt, recommendation, replacements = [], source }: ModelLifecycle,
  base: string,
): string {
  const retired = status === 'retired';
  const links = replacements.map(
    (id) => `[\`${id}\`](${base}${seriesHref(id)?.replace(/(?=\?|$)/, '.md')})`,
  );
  return [
    `> **${retired ? 'Retired' : 'Deprecated'}${shutdownOn ? `. ${retired ? 'Shut' : 'Shuts'} down ${shutdownOn}` : ''}.** ${recommendation}`,
    ...(links.length
      ? [`On OpenGen, use ${new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(links)}.`]
      : []),
    ...(closesAt
      ? [
          `OpenGen ${retired ? 'has taken no new jobs on it since' : 'takes no new jobs on it from'} ${routeClosesAt({ closesAt })}.`,
        ]
      : []),
    `[Provider notice (${source.checkedAt})](${source.url})`,
  ].join(' ');
}

export function renderSeriesMarkdownShell(
  series: ModelSeries,
  origin?: string,
): SeriesMarkdownShell {
  const base = normalizeOrigin(origin);
  const detail = getSeriesDetail(series.id)!;
  const pricingSummary = buildSeriesPricingSummary(series);
  const reviewDate = pricingSummary.reviewDate;
  const pricingSummaryRows = pricingSummary.rows
    .map((row) => {
      const providerLabel = `${row.providerName}${row.official ? ' (Official)' : ''}${row.scopeLabel ? ` — ${row.scopeLabel}` : ''}`;
      return `| ${escapeMdCell(providerLabel)} | ${escapeMdCell(row.unitPriceLabel)} | ${escapeMdCell(row.costPer1kLabel)} | ${escapeMdCell(row.regionLabel)} |`;
    })
    .join('\n');
  const [priceAnswer, ...priceComparison] = pricingSummary.proseSentences;
  const { retired } = pricingSummary;
  const priceAnswerSection = `## ${retired ? `${series.name} is retired` : `How much does ${series.name} cost?`}\n\n${priceAnswer}`;
  const pricingTable = [
    '## Pricing at a Glance',
    '',
    priceComparison.join(' '),
    '',
    `| Provider | Unit Price | ${escapeMdCell(pricingSummary.costPer1kColumnHeader)} | Region |`,
    '| --- | --- | --- | --- |',
    pricingSummaryRows,
  ].join('\n');

  const variantBlocks: string[] = [];
  const retiredBlocks: string[] = [];
  for (const model of detail.models) {
    const profiles = generationProfiles(model.id);
    const modelPricing = listRoutePricing({ modelId: model.id }, catalog);
    const pricingByRouteId = new Map(modelPricing.map((entry) => [entry.routeId, entry]));
    const routes = detail.routes.filter((route) => route.modelId === model.id);
    const modelOps = sortOperations(openRoutes(routes).flatMap((route) => route.operations));

    const opsLinks = modelOps
      .map((op) => `[${operationLabel(op)}](${base}/docs/guides/${op}.md)`)
      .join(', ');

    const routeRows = routes
      .map((route) => {
        const pricing = pricingByRouteId.get(route.id);
        const deployment = detail.deployments.find((d) => d.id === route.deploymentId);
        const servingProvider = detail.providers.find((p) => p.id === deployment?.providerId);
        const providerLabel = servingProvider
          ? `${servingProvider.name}${pricing?.official ? ' (Official)' : ''}`
          : route.deploymentId;
        const region = isDisclosedRegion(deployment?.endpointRegion)
          ? deployment.endpointRegion
          : '';
        const scope = isDisclosedRegion(deployment?.scope) ? deployment.scope : '';
        const verifiedOps = route.liveVerification
          ? (route.liveVerification.operations ?? [route.liveVerification.operation])
          : [];
        const status =
          route.status === 'live-verified'
            ? route.liveVerification
              ? `live-verified (${verifiedOps.join(', ')}, ${route.liveVerification.checkedAt})`
              : 'live-verified'
            : route.status;
        const removal = route.retirement
          ? `; removed ${route.retirement.removedOn}, closes ${routeClosesAt(route.retirement)}`
          : '';
        const tariff = pricing ? formatRoutePricingSummary(route, pricing) : 'Unknown';
        const source = pricing?.pricingSource ?? route.source;
        const sourceLink = `[Source (${source.checkedAt})](${source.url})`;
        const privacyCell = formatPrivacyCell(route);
        return `| \`${route.id}\` | ${escapeMdCell(providerLabel)} | ${escapeMdCell(region)} | ${escapeMdCell(scope)} | ${escapeMdCell(status + removal)} | ${escapeMdCell(route.operations.join(', '))} | ${escapeMdCell(tariff)} · ${sourceLink} | ${escapeMdCell(privacyCell)} |`;
      })
      .join('\n');

    const profileNotes = profiles
      .map((profile) => {
        const args = [...profile.commonArguments, ...profile.modelSpecificArguments];
        return `- **\`${profile.operation}\`** ([Guide](${base}/docs/guides/${profile.operation}.md) · [Schema](${base}/v1/models/schema?modelId=${encodeURIComponent(model.id)}&operation=${encodeURIComponent(profile.operation)})): accepted inputs \`${args.join('`, `')}\``;
      })
      .join('\n');

    const aliasLine =
      model.aliases.length > 0
        ? `- **Legacy / discovery aliases:** ${model.aliases.map((a) => `\`${a}\``).join(', ')}\n`
        : '';

    const isOver = isRetired(model);
    (isOver ? retiredBlocks : variantBlocks).push(
      [
        `### ${model.name} (\`${model.id}\`)`,
        '',
        model.description,
        '',
        ...(model.lifecycle ? [lifecycleNote(model.lifecycle, base), ''] : []),
        `- **Exact model ID:** \`${model.id}\``,
        `- **Creator:** ${model.creator}`,
        `- **Modality:** ${model.modality}`,
        `- **Access / License:** ${model.openness === 'open-weights' ? 'Open weights' : 'Hosted model'} (${model.license})`,
        ...(isOver
          ? []
          : [
              `- **Operations:** ${opsLinks || '—'}`,
              `- **Lowest price:** ${formatLowestModelPrice(model)}`,
            ]),
        `- **Single-call API inspection:** [\`GET /v1/models/${model.id}\`](${base}/v1/models/${model.id})`,
        `- **Primary source:** [${model.source.url}](${model.source.url}) (checked ${model.source.checkedAt})`,
        ...(aliasLine ? [aliasLine.trimEnd()] : []),
        ...(isOver
          ? []
          : [
              ...(profileNotes ? ['', '#### Effective Operation Schemas', '', profileNotes] : []),
              '',
              `#### Regional Routes, Tariffs & Privacy Disclosures (${routes.length})`,
              '',
              '| Route ID | Serving Provider | Endpoint Region | Inference Scope | Status | Operations | Published Tariff & Source | Privacy Disclosure |',
              '| --- | --- | --- | --- | --- | --- | --- | --- |',
              routeRows,
            ]),
      ].join('\n'),
    );
  }

  const allOperations = sortOperations(
    openRoutes(detail.routes).flatMap((route) => route.operations),
  );
  const seriesGuideLinks = buildOperationGuideLinks(allOperations);
  const extraSeriesGuideLinksByKey: Record<string, string> = {};
  for (const model of detail.models) {
    const defaultGuide = buildModelConnectGuide({
      modelId: model.id,
      origin: base,
      catalog,
    });
    const extra = seriesGuideLinks
      .filter((link) => link.operation && !defaultGuide.operations.includes(link.operation))
      .map(
        (link) =>
          `- [${link.label}](${base}${link.path}) ([Markdown](${base}${link.markdownPath})): Additional operation documented across routes in series \`${series.id}\``,
      )
      .join('\n');
    extraSeriesGuideLinksByKey[model.id] = extra;
  }

  return {
    headerLines: [
      `# ${series.name} API & MCP${retired ? ': Retired' : ' Pricing'} (${detail.modelProvider.name})`,
      '',
      `> ${series.description}${retired ? '' : ` Compare ${variantBlocks.length} exact ${variantBlocks.length === 1 ? 'variant' : 'variants'} across ${openRoutes(detail.routes).length} documented regional provider routes with source-linked micro-USD tariffs and privacy disclosures.`}`,
      '',
      `- **Model Provider:** [${detail.modelProvider.name}](${base}/${detail.modelProvider.id}.md)`,
      `- **Canonical HTML:** ${base}/${series.id}`,
      `- **Markdown Twin:** ${base}/${series.id}.md`,
    ].join('\n'),
    priceAnswerSection,
    pricingSection: retired ? '' : pricingTable,
    variantsSection: [
      ...(variantBlocks.length
        ? [`## Exact Model Variants (${variantBlocks.length})`, PRICE_NOTE, ...variantBlocks]
        : []),
      ...(retiredBlocks.length
        ? [`## Retired Variants (${retiredBlocks.length})`, ...retiredBlocks]
        : []),
    ].join('\n\n'),
    extraSeriesGuideLinksByKey,
    footerSection:
      '## Evidence & Safety\n\nDocumented catalog routes are not claims of configured credentials or live verification. Unknown prices and measurements stay `Unknown`, never `$0` or 100%. Endpoint region, inference scope, and data residency are distinct concepts. All user generations remain private to the owning workspace.\n',
    ...(reviewDate ? { reviewDate } : {}),
  };
}

function markdownCodeBlock(content: string, lang = 'text'): string {
  const longestBacktickRun = Math.max(
    0,
    ...Array.from(content.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = '`'.repeat(Math.max(3, longestBacktickRun + 1));
  return `${fence}${lang}\n${content}\n${fence}`;
}

function compactPromptExcerpt(prompt: string, maxLength = 360): string {
  const normalized = prompt.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  const candidate = normalized.slice(0, maxLength - 1);
  const boundary = candidate.lastIndexOf(' ');
  const cut = boundary >= Math.floor(maxLength * 0.6) ? candidate.slice(0, boundary) : candidate;
  return `${cut.trimEnd()}…`;
}

function renderSeriesExamplesSection(
  seriesId: string,
  base: string,
  examplesOverride?: readonly GalleryExample[],
): string {
  const examples = examplesOverride ?? curatedExamplesForSeries(seriesId);
  if (examples.length === 0) return '';
  const blocks = examples.map((example) => {
    const slug = exampleSlug(example);
    const detailUrl = `${base}/examples/${slug}`;
    const detailMdUrl = `${base}/examples/${slug}.md`;
    const mediaUrl = resolveHref(example.src, base);
    const prompt = example.prompt?.trim();
    const lines = [
      `### ${example.title}`,
      '',
      `- **Model:** \`${example.modelId}\` · **Operation:** \`${example.operation}\` · **Settings:** ${example.settings}`,
      `- **Example Page:** [${detailUrl}](${detailUrl}) ([Markdown](${detailMdUrl}))`,
      `- **Output Media (${example.kind}):** [${mediaUrl}](${mediaUrl})`,
      ...(example.source
        ? [
            `- **Source Attribution:** [${example.source.label}](${resolveHref(example.source.url, base)})`,
          ]
        : []),
    ];
    if (prompt) {
      const excerpt = compactPromptExcerpt(prompt, 360);
      lines.push('', markdownCodeBlock(excerpt, 'text'));
      if (excerpt !== prompt.replace(/\s+/g, ' ').trim()) {
        lines.push('', `Full prompt: [${detailMdUrl}](${detailMdUrl})`);
      }
    }
    return lines.join('\n');
  });

  return [
    `## Curated Prompt Examples (${examples.length})`,
    '',
    `Curated first-party examples for this series. Browse the full library at [${base}/examples](${base}/examples) ([Markdown](${base}/examples.md)).`,
    '',
    blocks.join('\n\n'),
  ].join('\n');
}

export function renderSeriesMarkdown(
  series: ModelSeries,
  origin?: string,
  selectedModelId?: string,
  requestedAlias?: string,
  selectedOperation?: Operation,
  examplesOverride?: readonly GalleryExample[],
): string {
  const base = normalizeOrigin(origin);
  const detail = getSeriesDetail(series.id)!;
  const primaryModel =
    (selectedModelId ? detail.models.find((m) => m.id === selectedModelId) : undefined) ??
    detail.models.find((m) => !isRetired(m)) ??
    detail.models[0]!;
  const connectGuide = buildModelConnectGuide({
    modelId: primaryModel.id,
    operation: selectedOperation,
    origin: base,
    catalog,
  });
  const shell = renderSeriesMarkdownShell(series, base);
  const extraLinks = shell.extraSeriesGuideLinksByKey[primaryModel.id] ?? '';
  const connectMarkdown = renderModelConnectMarkdown(connectGuide, base);
  const fullConnectMarkdown = extraLinks ? `${connectMarkdown}\n${extraLinks}` : connectMarkdown;
  const examplesSection = renderSeriesExamplesSection(series.id, base, examplesOverride);

  const aliasBanner = requestedAlias
    ? `> Note: \`${requestedAlias}\` resolves to canonical variant \`${primaryModel.id}\` in series [${series.name}](${base}/${series.id}.md).\n\n`
    : selectedModelId && selectedModelId !== series.id
      ? `> Selected exact variant: \`${selectedModelId}\` in canonical series [${series.name}](${base}/${series.id}.md).\n\n`
      : '';

  const editorialGuides = webEdition.getSeriesEditorialGuides?.(series.id) ?? [];
  const dynamicMeta = [
    `- **Single-call REST Inspection:** [\`GET ${connectGuide.apiDetailPath}\`](${base}${connectGuide.apiDetailPath})`,
    ...(isRetired(primaryModel)
      ? []
      : [
          `- **Primary Operation Guide:** [${connectGuide.guideTitle}](${base}${connectGuide.guidePath}) ([Markdown](${base}${connectGuide.guidePath}.md))`,
        ]),
    ...(editorialGuides.length
      ? [
          `- **Pricing Comparison Guides:** ${editorialGuides
            .map(({ label, href }) => `[${label}](${href.startsWith('http') ? href : base + href})`)
            .join(', ')}`,
        ]
      : []),
    ...(shell.reviewDate ? [`- **Latest catalog source check:** ${shell.reviewDate}`] : []),
  ].join('\n');

  return [
    shell.headerLines,
    dynamicMeta,
    '',
    ...(aliasBanner ? [aliasBanner.trimEnd(), ''] : []),
    shell.priceAnswerSection,
    '',
    '## Agent Prompt',
    '',
    '```text',
    connectGuide.agentPrompt,
    '```',
    '',
    ...(shell.pricingSection ? [shell.pricingSection, ''] : []),
    shell.variantsSection,
    ...(examplesSection ? ['', examplesSection] : []),
    '',
    fullConnectMarkdown,
    '',
    shell.footerSection,
  ].join('\n');
}

export function renderExamplesHubMarkdown(
  origin?: string,
  examplesOverride?: readonly GalleryExample[],
): string {
  const base = normalizeOrigin(origin);
  const examples = examplesOverride ?? getCuratedExamplesSync();
  const byKind = {
    video: examples.filter((item) => item.kind === 'video'),
    image: examples.filter((item) => item.kind === 'image'),
    audio: examples.filter((item) => item.kind === 'audio'),
    threeD: examples.filter((item) => item.kind === '3d'),
  };

  const renderTable = (items: readonly GalleryExample[]) =>
    items
      .map((item) => {
        const slug = exampleSlug(item);
        const model = getModel(item.modelId);
        const series = getSeriesForModel(item.modelId);
        const modelCell = series
          ? `[${escapeMdCell(model?.name ?? item.modelId)}](${base}/${series.id}.md)`
          : `\`${item.modelId}\``;
        const promptPreview = item.prompt?.trim()
          ? escapeMdCell(compactPromptExcerpt(item.prompt, 140))
          : '—';
        return `| [${escapeMdCell(item.title)}](${base}/examples/${slug}.md) ([HTML](${base}/examples/${slug})) | ${modelCell} | ${escapeMdCell(operationLabel(item.operation))} | ${escapeMdCell(item.settings)} | ${promptPreview} |`;
      })
      .join('\n');

  const sections: string[] = [];
  for (const [label, items] of [
    ['Video Examples', byKind.video],
    ['Image Examples', byKind.image],
    ['Audio Examples', byKind.audio],
    ['3D Examples', byKind.threeD],
  ] as const) {
    if (items.length === 0) continue;
    sections.push(
      [
        `## ${label} (${items.length})`,
        '',
        '| Example | Model | Operation | Settings | Prompt Excerpt |',
        '| --- | --- | --- | --- | --- |',
        renderTable(items),
      ].join('\n'),
    );
  }

  return `# AI Video, Image, Audio & 3D Model Examples & Prompts

> Curated first-party examples across ${examples.length} verified outputs (${byKind.video.length} video, ${byKind.image.length} image, ${byKind.audio.length} audio, ${byKind.threeD.length} 3D) with exact settings, full prompts, and direct links to source-linked API & MCP pricing.

- **Canonical HTML:** ${base}/examples
- **Markdown Twin:** ${base}/examples.md
- **Model Catalog:** [${base}/models](${base}/models) ([Markdown](${base}/models.md))
- **Privacy Boundary:** Curated first-party showcase outputs only — all user generations remain private to their owning workspace.

## Agent Prompt

\`\`\`text
Browse curated first-party model examples at ${base}/examples.md and open any item at ${base}/examples/<slug>.md to inspect its exact modelId, operation, settings, and full prompt. Before submitting a paid generation, inspect the target series (${base}/<provider>/<series>.md) or call POST ${base}/v1/pricing/estimate (or MCP estimate_cost on ${base}/mcp/readonly) and confirm route and spend cap with the user.
\`\`\`

${
  sections.length > 0
    ? sections.join('\n\n')
    : 'No curated first-party examples are currently configured in this edition. Explore the live catalog at ' +
      `[${base}/models](${base}/models) ([Markdown](${base}/models.md)).`
}
`;
}

export function renderExampleDetailMarkdown(example: GalleryExample, origin?: string): string {
  const base = normalizeOrigin(origin);
  const slug = exampleSlug(example);
  const model = getModel(example.modelId);
  const series = getSeriesForModel(example.modelId);
  const provider = series ? getModelProvider(series.providerId) : undefined;
  const parsed = parseExampleSettings(example.settings);
  const mediaUrl = resolveHref(example.src, base);
  const thumbUrl = example.thumbnail ? resolveHref(example.thumbnail, base) : undefined;
  const prompt = (example.prompt ?? example.script)?.trim();
  const modelName = model?.name ?? example.modelId;

  const specLines = [
    `- **Exact Model ID:** \`${example.modelId}\` (${modelName})`,
    ...(series
      ? [
          `- **Model Series & Pricing:** [${series.name}](${base}/${series.id}) ([Markdown](${base}/${series.id}.md))`,
        ]
      : []),
    ...(provider
      ? [
          `- **Model Provider:** [${provider.name}](${base}/${provider.id}) ([Markdown](${base}/${provider.id}.md))`,
        ]
      : []),
    `- **Operation:** ${operationLabel(example.operation)} (\`${example.operation}\`) — [Guide](${base}/docs/guides/${example.operation}.md)`,
    `- **Modality:** ${example.kind}`,
    `- **Settings:** ${example.settings}`,
    ...(parsed.resolution ? [`- **Resolution:** ${parsed.resolution}`] : []),
    ...(parsed.aspectRatio ? [`- **Aspect Ratio:** ${parsed.aspectRatio}`] : []),
    ...(parsed.duration ? [`- **Duration:** ${parsed.duration}`] : []),
    ...(parsed.audio ? [`- **Audio:** ${parsed.audio}`] : []),
    `- **Output Media:** [${mediaUrl}](${mediaUrl})`,
    ...(thumbUrl ? [`- **Thumbnail:** [${thumbUrl}](${thumbUrl})`] : []),
    ...(example.license ? [`- **License / Usage Terms:** ${example.license}`] : []),
    ...(example.source
      ? [
          `- **Source Attribution:** [${example.source.label}](${resolveHref(example.source.url, base)})`,
        ]
      : []),
  ];

  const lines = [
    `# ${example.title} — ${modelName} Example`,
    '',
    `> Curated first-party ${example.kind} example generated with ${modelName} (\`${example.modelId}\`) using ${operationLabel(example.operation)} (${example.settings}).`,
    '',
    `- **Canonical HTML:** ${base}/examples/${slug}`,
    `- **Markdown Twin:** ${base}/examples/${slug}.md`,
    `- **All Curated Examples:** [${base}/examples](${base}/examples) ([Markdown](${base}/examples.md))`,
    '',
    ...(model?.lifecycle ? [lifecycleNote(model.lifecycle, base), ''] : []),
    '## Agent Prompt',
    '',
    '```text',
    model && isRetired(model)
      ? buildModelConnectGuide({ modelId: model.id, origin: base, catalog }).agentPrompt
      : `Inspect ${modelName} (${example.modelId}) for ${example.operation} via GET ${base}/v1/models/${example.modelId} (or MCP get_model on ${base}/mcp/readonly), run POST ${base}/v1/pricing/estimate with the settings from ${base}/examples/${slug}.md, and confirm exact route and maxCostMicros budget with the user before submitting with a persisted Idempotency-Key.`,
    '```',
    '',
    '## Exact Settings & Model Specifications',
    '',
    ...specLines,
    '',
    example.kind === 'audio'
      ? '## Full Script / Prompt'
      : example.script
        ? '## Full Script'
        : '## Full Prompt',
    '',
    prompt
      ? markdownCodeBlock(prompt, example.script ? 'python' : 'text')
      : 'This curated example demonstrates a prompt-free visual operation using the exact settings listed above.',
    '',
    '## Next Steps',
    '',
    ...(series
      ? [
          `- [Compare ${series.name} API & MCP Pricing](${base}/${series.id}) ([Markdown](${base}/${series.id}.md))`,
        ]
      : []),
    `- [Browse All Curated Examples](${base}/examples) ([Markdown](${base}/examples.md))`,
    `- [${operationLabel(example.operation)} API Guide](${base}/docs/guides/${example.operation}) ([Markdown](${base}/docs/guides/${example.operation}.md))`,
    '',
    '## Privacy & Evidence Boundary',
    '',
    'This page presents a curated first-party example only. All user-generated outputs remain private to their owning OpenGen workspace.',
    '',
  ];

  return lines.join('\n');
}

export function renderAboutMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  return `# About OpenGen

> OpenGen is an independent open-source (Apache-2.0), purely pay-as-you-go catalog and gateway for image, video, and audio generation APIs (Seedance, Nano Banana, GPT Image, MiniMax, Kling, Wan, Seedream, FLUX, and more) — no subscription, 0% markup on direct routes. It helps developers and AI agents compare available published prices to find the cheapest provider across regional deployments (keeping unknown or usage-dependent rates explicit).

## Agent Prompt

\`\`\`text
Summarize OpenGen's architecture, license (Apache-2.0), privacy model (private workspace outputs, no public gallery), and discovery endpoints (${base}/llms.txt, ${base}/docs/llms.txt, ${base}/openapi.json, ${base}/mcp/readonly) using ${base}/about.md. Direct users who need support or legal contact details to ${base}/contact.md.
\`\`\`

## Mission & Core Principles

- **Exact variant identity:** OpenGen never merges model derivatives by marketing name or silently substitutes another variant at execution time. Every variant keeps its exact model ID, creator attribution, license, and dated primary source.
- **First-class regional routing & privacy disclosures:** Endpoint region, inference processing scope, storage residency, and Zero Data Retention (ZDR) are modeled separately. Unknown residency, retention, and ZDR facts remain \`null\` / \`Unknown\`, never inferred from an endpoint name or opt-out header.
- **Single-source, source-linked pricing:** Published tariffs live strictly in \`@media-router/catalog\` with positive integer micro-USD rates and dated HTTPS provider sources. Unknown prices remain \`Unknown\`, never \`$0\` or free.
- **Transactional execution & money safety:** Every paid generation requires an explicit \`Idempotency-Key\`. Durable job IDs, upstream task IDs, and micro-USD ledger holds are persisted transactionally so timeouts trigger read-only recovery instead of blind duplicate paid retries.
- **Private by default:** All user prompts, uploaded inputs, generated outputs, and receipts remain private to the owning workspace and authorized scopes. There is no public generation gallery, public share toggle, or private-content SEO.
- **Agent-native open standards:** OpenGen ships a 31-endpoint OpenAPI 3.1 REST API, an OAuth 2.1 MCP server (\`/mcp\`) plus zero-auth read-only MCP (\`/mcp/readonly\`), portable \`@opengen-dev/cli\`, Markdown twins (\`.md\` and \`Accept: text/markdown\`), and \`/llms.txt\` / \`/docs/llms.txt\` / \`/llms-full.txt\`.

## Key Links

- [Documentation Hub](${base}/docs) ([Markdown](${base}/docs.md))
- [Interactive API Reference](${base}/docs/api) ([Markdown](${base}/docs/api.md))
- [Model Catalog](${base}/models) ([Markdown](${base}/models.md))
- [Model Providers](${base}/providers) ([Markdown](${base}/providers.md))${
    webEdition.features.pricingPage
      ? `\n- [Pricing & BYOK](${base}/pricing) ([Markdown](${base}/pricing.md))`
      : ''
  }
- [Contact OpenGen](${base}/contact) ([Markdown](${base}/contact.md))${
    webEdition.features.hostedLegal
      ? `\n- [Privacy Policy](${base}/privacy) ([Markdown](${base}/privacy.md))\n- [Terms of Service](${base}/terms) ([Markdown](${base}/terms.md))`
      : ''
  }
`;
}

export function renderContactMarkdown(origin?: string): string {
  const base = normalizeOrigin(origin);
  const { billing, hostedLegal, feedback } = webEdition.features;
  const isHosted = billing || hostedLegal || feedback;

  if (!isHosted) {
    return `# Contact OpenGen

> Self-hosting resources, issue tracking, and documentation for the Apache-2.0 OpenGen gateway (${base}).

## Agent Prompt

\`\`\`text
Direct users running self-hosted Apache-2.0 OpenGen to https://github.com/atomstobits/opengen for bug reports or catalog source corrections, and to ${base}/docs/guides/self-hosting.md and ${base}/docs/errors.md for deployment and recovery guidance. Never instruct users to share API keys, private prompts, or signed media URLs in public issue trackers.
\`\`\`

## Project & Operator Channels

| Topic | Channel | Notes |
| --- | --- | --- |
| Open-source issues & PRs | [github.com/atomstobits/opengen](https://github.com/atomstobits/opengen) | Report bugs, contribute adapters, or submit dated catalog pricing corrections. |
| Self-hosted operations | [${base}/docs/guides/self-hosting](${base}/docs/guides/self-hosting) | Deployment configuration, PostgreSQL migrations, and operator recovery. |

## Self-Service Documentation

- [Documentation Hub](${base}/docs) ([Markdown](${base}/docs.md))
- [FAQ](${base}/docs/faq) ([Markdown](${base}/docs/faq.md))
- [Errors & Recovery Guide](${base}/docs/errors) ([Markdown](${base}/docs/errors.md))
`;
  }

  return `# Contact OpenGen

> Official support, billing, legal, privacy, and workspace feedback channels for OpenGen (${base}).

## Agent Prompt

\`\`\`text
Give the user the exact official OpenGen contact channel from ${base}/contact.md: support@opengen.dev for technical support, billing@opengen.dev for billing inquiries, legal@opengen.dev (or privacy@opengen.dev / dmca@opengen.dev) for legal/privacy requests, or ${base}/feedback for workspace-scoped catalog/route requests. Never instruct users to send API keys, private prompts, or signed media URLs in email or public issue trackers.
\`\`\`

## Official Contact Channels

| Topic | Channel | Notes |
| --- | --- | --- |
| Customer & technical support | \`support@opengen.dev\` | Gateway setup, OAuth/MCP integration, API troubleshooting, and reconciliation help (include job ID only, never secrets or raw media). |
| Billing & workspace credit | \`billing@opengen.dev\` | Prepaid workspace credit, receipts, refund eligibility, and billing holds. |
| Legal, privacy & DMCA | \`legal@opengen.dev\` (also \`privacy@opengen.dev\`, \`dmca@opengen.dev\`) | Data-processing inquiries, privacy rights requests, subprocessor questions, and copyright notices. |
| Private workspace feedback | [${base}/feedback](${base}/feedback) | Submit sanitized bug reports or missing model/route requests scoped to your workspace. |

## Self-Service Documentation & Policies

- [Documentation Hub](${base}/docs) ([Markdown](${base}/docs.md))
- [FAQ](${base}/docs/faq) ([Markdown](${base}/docs/faq.md))
- [Errors & Recovery Guide](${base}/docs/errors) ([Markdown](${base}/docs/errors.md))
- [Privacy Policy](${base}/privacy) ([Markdown](${base}/privacy.md))
- [Terms of Service](${base}/terms) ([Markdown](${base}/terms.md))
- [Refund Policy](${base}/refunds) ([Markdown](${base}/refunds.md))
- [Data Processing](${base}/data-processing) ([Markdown](${base}/data-processing.md))
- [Subprocessors](${base}/subprocessors) ([Markdown](${base}/subprocessors.md))
`;
}

export function renderPreviewSeriesMarkdown(preview: PreviewModelSeries, origin?: string): string {
  const base = normalizeOrigin(origin);
  const provider = getModelProvider(preview.providerId);
  const mediaBase = previewMediaBaseUrl();
  const categoryById = new Map(preview.categories.map((cat) => [cat.id, cat.label]));
  const agentPrompt = buildPreviewModelAgentPrompt(preview, base);

  const capabilityRows = preview.observedCapabilities
    .map(
      (spec) =>
        `| ${escapeMdCell(spec.label)} | ${escapeMdCell(spec.value)} | ${escapeMdCell(spec.note ?? '—')} |`,
    )
    .join('\n');

  const showcaseRows = preview.showcase
    .map((clip) => {
      const category = categoryById.get(clip.categoryId) ?? clip.categoryId;
      const credit = clip.creator.handles?.length
        ? `${clip.creator.name} (${clip.creator.handles.map((h) => `${h.platform}: ${h.label}`).join(', ')})`
        : clip.creator.name;
      const mediaUrl = resolvePreviewMediaUrl(clip.videoPath, mediaBase);
      return `| ${escapeMdCell(clip.title)} | ${escapeMdCell(category)} | ${escapeMdCell(operationLabel(clip.operation))} | ${clip.durationSec}s | ${escapeMdCell(`${clip.width}×${clip.height} (${clip.aspectRatioLabel}, ${clip.resolutionLabel} source)`)} | ${escapeMdCell(credit)} | [MP4](${mediaUrl}) |`;
    })
    .join('\n');

  const relatedLines = preview.relatedSeriesIds
    .map((relatedId) => {
      const series = getSeries(relatedId);
      if (!series) return `- \`${relatedId}\`: ${base}/${relatedId}.md`;
      return `- [${series.name}](${base}/${series.id}.md) ([HTML](${base}/${series.id})): ${series.description}`;
    })
    .join('\n');

  return `# ${preview.name} — Preview Model Showcase

> ${preview.tagline}

- **Preview ID:** \`${preview.id}\`
- **Model Provider:** ${provider ? `[${provider.name}](${base}/${provider.id}.md)` : preview.providerId}
- **Status:** Preview only — API coming soon (NOT executable via OpenGen REST/MCP yet)
- **Published API Pricing:** TBA (not announced)
- **Modality:** ${preview.modality}
- **Source Checked:** ${preview.source.checkedAt} ([${preview.source.url}](${preview.source.url}))
- **Canonical HTML:** ${base}/${preview.id}
- **Markdown Twin:** ${base}/${preview.id}.md

## Agent Prompt

\`\`\`text
${agentPrompt}
\`\`\`

## API Availability

${preview.availabilityNote}

## Observed Preview Capabilities

| Capability | Observed Value | Notes |
| --- | --- | --- |
${capabilityRows}

## Curated Showcase (${preview.showcase.length} clips)

| Clip | Category | Observed Mode | Duration | Stream | Attribution | Media |
| --- | --- | --- | --- | --- | --- | --- |
${showcaseRows}
${
  preview.watermarkNotice
    ? `\n## Watermark & Attribution Notice\n\n${preview.watermarkNotice}\n`
    : ''
}${relatedLines ? `\n## Live Executable Alternatives Today\n\n${relatedLines}\n` : ''}
## Evidence Boundaries

Preview pages document curated pre-launch showcase outputs only. They are excluded from \`GET /v1/models\`, MCP \`find_models\` / \`get_model\`, and Playground generation until official API endpoints, parameter schemas, and published pricing are released.
`;
}

function formatSkillExampleMarkdownSection(
  examples: readonly SkillShowcaseExample[],
  base: string,
  heading: string,
): string {
  if (examples.length === 0) return '';
  const sorted = sortByPublishedAtDesc(examples);
  const safeHref = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return `${base}${trimmed}`;
    }
    try {
      const parsed = new URL(trimmed);
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        !parsed.username &&
        !parsed.password
        ? parsed.toString()
        : null;
    } catch {
      return null;
    }
  };
  const rows = sorted
    .map((ex) => {
      const modeText = ex.mode === 'replicate' ? 'Faithful replica' : 'Theme remix';
      const metric = sourceMetric(ex);
      const models = ex.workflow.models.map((id) => `\`${id}\``).join(', ');
      const qaBits: string[] = [];
      if (ex.metrics?.durationDeltaSeconds !== undefined) {
        qaBits.push(`Δ ${ex.metrics.durationDeltaSeconds.toFixed(3)}s`);
      }
      if (ex.metrics?.ssimMean !== undefined) {
        qaBits.push(`SSIM ${ex.metrics.ssimMean.toFixed(2)}`);
      }
      const qaText =
        qaBits.length > 0 ? qaBits.join(', ') : `${ex.source.durationSeconds.toFixed(1)}s`;
      const handle = ex.source.authorHandle.startsWith('@')
        ? ex.source.authorHandle
        : `@${ex.source.authorHandle}`;
      const postUrl = safeHref(ex.source.postUrl);
      const origMp4 = safeHref(ex.media.originalVideoUrl);
      const repMp4 = safeHref(ex.media.replicaVideoUrl);
      const origCell = [
        postUrl ? `[${escapeMdCell(handle)}](${postUrl})` : escapeMdCell(handle),
        origMp4 ? `([Original MP4](${origMp4}))` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const repCell = repMp4 ? `[OpenGen MP4](${repMp4})` : '—';
      return `| [${escapeMdCell(ex.title)}](${base}${watchPath(ex.id)}) | ${modeText} | ${escapeMdCell(ex.publishedAt.slice(0, 10))} | ${origCell} | ${repCell} | ${models} | ${metric ? escapeMdCell(metric.exact + ' · ' + metric.date + ' · ' + metric.source) : '—'} | ${escapeMdCell(qaText)} |`;
    })
    .join('\n');

  const briefs = sorted
    .map((ex) => {
      const oneLineSummary = ex.summary.replace(/\s+/g, ' ').trim();
      const oneLineBrief = ex.workflow.brief.replace(/\s+/g, ' ').trim();
      return `- **${ex.title}** (${ex.publishedAt.slice(0, 10)}, [compare videos](${base}${watchPath(ex.id)})): ${oneLineSummary} Brief: "${oneLineBrief}"`;
    })
    .join('\n');

  return `\n## ${heading} (${sorted.length})

| Example | Mode | Published | Original Post | Replicated Output | Models | Original post metric | Diff QA |
| --- | --- | --- | --- | --- | --- | --- | --- |
${rows}

${briefs}
`;
}

function latestSkillDate(baseDate: string, examples: readonly SkillShowcaseExample[]): string {
  let latest = baseDate;
  for (const ex of examples) {
    const ms = parsePublishedInstantMs(ex.publishedAt);
    if (ms === null) continue;
    const iso = new Date(ms).toISOString().slice(0, 10);
    if (iso > latest) latest = iso;
  }
  return latest;
}

export function renderSkillsHubMarkdown(
  origin?: string,
  snapshot?: readonly SkillShowcaseExample[],
): string {
  const base = normalizeOrigin(origin);
  const skills = listPublishedMcpSkills();
  const examples = skills.flatMap((skill) => publishedExamples(skill.slug, snapshot));
  const updatedAt = latestSkillDate(SKILLS_HUB_SEO.reviewedAt, examples);
  const skillLines = skills
    .map(
      (skill) =>
        `- [${skill.title}](${base}/skills/${skill.slug}.md) ([HTML](${base}/skills/${skill.slug}) · [SKILL.md](${base}${skill.skillDocPath})) — ${skill.tagline}`,
    )
    .join('\n');
  const examplesBlock = formatSkillExampleMarkdownSection(
    examples,
    base,
    'Featured Side-by-Side Examples',
  );
  const faqBlocks = SKILLS_HUB_FAQS.map((item) => `### ${item.question}\n\n${item.answer}`).join(
    '\n\n',
  );

  return `# OpenGen MCP Skills Playground

> ${SKILLS_HUB_SEO.description}

- **Canonical HTML:** ${base}/skills
- **Markdown Twin:** ${base}/skills.md
- **Reviewed:** ${updatedAt}
- **MCP Endpoint (OAuth / Bearer):** ${base}/mcp
- **Zero-Auth Discovery MCP:** ${base}/mcp/readonly

## Agent Prompt

\`\`\`text
Use OpenGen MCP (${base}/mcp) for multi-step workflow skills listed at ${base}/skills.md. For Reverse Video, load ${base}/skills/reverse-video/SKILL.md (or MCP resource opengen://skills/reverse-video), inspect the reference video server-side with inspect_video, quote every planned generation in one batch via estimate_cost, and wait for explicit user approval before submitting any paid generate call. For Blender Video, load ${base}/skills/blender-video/SKILL.md (or MCP resource opengen://skills/blender-video), write the script, check it for free with check_blender_script, then follow the same price approval.
\`\`\`

## Published MCP Skills (${skills.length})

${skillLines}

${examples.length ? '[Browse Reverse Video examples](' + base + galleryPath + ')' : ''}
${examplesBlock}
## Two Playgrounds, Two Workflows

- **MCP Skills Playground ([${base}/skills](${base}/skills)):** MCP-only workbench for multi-step agent skills orchestrated by Claude, ChatGPT, Cursor, Claude Code, or Codex ($0 OpenGen LLM markup, zero local FFmpeg/Chromium installs).
- **Model Playground ([${base}/playground](${base}/playground)):** Browser-direct single-model studio for running one exact image, video, or audio variant immediately without an MCP assistant.

## Frequently Asked Questions

${faqBlocks}

## Related Links

- [Media Processing & Reverse-Video Utilities API](${base}/docs/media-processing.md) ([HTML](${base}/docs/media-processing))
- [MCP Integration & Tools](${base}/docs/mcp.md) ([HTML](${base}/docs/mcp))
- [Connect an Agent Client](${base}/docs/clients.md) ([HTML](${base}/docs/clients))
- [AI Index (llms.txt)](${base}/llms.txt)
`;
}

export function renderSkillDetailMarkdown(
  skill: McpSkillCatalogCard,
  origin?: string,
  snapshot?: readonly SkillShowcaseExample[],
): string {
  const base = normalizeOrigin(origin);
  const examples = publishedExamples(skill.slug, snapshot);
  const updatedAt = latestSkillDate(skill.reviewedAt, examples);
  const rows = skill.steps
    ? skill.steps.map((step, index) => ({
        ...step,
        index: String(index + 1).padStart(2, '0'),
      }))
    : buildReverseVideoPipelineSteps(DEFAULT_REVERSE_VIDEO_BRIEF).map((step) => ({
        ...step,
        billing: step.billingLabel,
        detail: step.summary,
      }));
  const code = (text: string | undefined, absent: string) => (text ? `\`${text}\`` : absent);
  const pipelineRows = rows
    .map(
      (step) =>
        `| ${step.index} | ${code(step.tool, 'Your agent')} | ${code(step.restEndpoint, '—')} | ${escapeMdCell(step.billing)} | ${escapeMdCell(step.detail)} |`,
    )
    .join('\n');
  const agentPrompt =
    skill.slug === 'blender-video'
      ? blenderVideoPrompt({}, base)
      : `Use OpenGen MCP (${base}/mcp) and follow the ${skill.slug} skill at ${base}${skill.skillDocPath} (MCP resource ${skill.resourceUri} or prompt "${skill.mcpPromptName}"). Keep all media inspection, clip prep, timeline or HTML/CSS/SVG composition, and visual diff QA server-side on OpenGen. Run batch estimate_cost and obtain explicit user approval before calling generate.`;
  const related =
    skill.slug === 'blender-video'
      ? `- [Code to Video Guide](${base}/docs/guides/code-to-video.md) ([HTML](${base}/docs/guides/code-to-video))`
      : `- [Media Processing & Reverse-Video Utilities API](${base}/docs/media-processing.md) ([HTML](${base}/docs/media-processing))`;
  const examplesBlock = formatSkillExampleMarkdownSection(examples, base, 'Side-by-Side Examples');
  const faqBlocks = skill.faqs.map((item) => `### ${item.question}\n\n${item.answer}`).join('\n\n');

  return `# ${skill.title} — OpenGen MCP Skill

> ${skill.seoDescription}

- **Canonical HTML:** ${base}/skills/${skill.slug}
- **Markdown Twin:** ${base}/skills/${skill.slug}.md
- **Executable Skill Instructions:** [${base}${skill.skillDocPath}](${base}${skill.skillDocPath})
- **MCP Resource URI:** \`${skill.resourceUri}\`
- **MCP Prompt Name:** \`${skill.mcpPromptName}\`
- **Reviewed:** ${updatedAt}
- **Execution Model:** MCP-only · Zero local installs · $0 OpenGen LLM markup

## Agent Prompt

\`\`\`text
${agentPrompt}
\`\`\`
${examplesBlock}
## ${rows.length}-Step MCP Execution Pipeline

| Step | MCP Tool | REST Endpoint | Billing | What It Does |
| --- | --- | --- | --- | --- |
${pipelineRows}

## Frequently Asked Questions

${faqBlocks}

## Related Links

- [All MCP Skills](${base}/skills.md) ([HTML](${base}/skills))
- [Bundled ${skill.slug}/SKILL.md](${base}${skill.skillDocPath})
${related}
- [MCP Integration Guide](${base}/docs/mcp.md) ([HTML](${base}/docs/mcp))
- [Connect Claude, ChatGPT, Cursor, Claude Code, or Codex](${base}/docs/clients.md) ([HTML](${base}/docs/clients))
`;
}

export function sanitizeNotFoundPath(pathname: string): string {
  const cleaned = pathname
    .replace(/[\r\n\t\u0000-\u001f\u007f]/g, '')
    .replaceAll('`', '')
    .trim();
  const bounded = cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
  return bounded || '/';
}

export function renderNotFoundMarkdown(pathname: string): string {
  const safePath = sanitizeNotFoundPath(pathname);
  return `# 404 — Page Not Found

The requested path \`${safePath}\` was not found on OpenGen.

## Where to go next

- [Reverse Video](${canonicalUrl('/skills/reverse-video')}) — inspect or remix a clip using an MCP agent
- [Skills](${canonicalUrl('/skills')}) — browse agent workflows and prepare a prompt
- [Playground](${canonicalUrl('/playground')}) — try a model in the browser
- [AI Index (llms.txt)](${canonicalUrl('/llms.txt')}) — concise overview, discovery endpoints, and full model directory
- [Documentation Index (docs/llms.txt)](${canonicalUrl('/docs/llms.txt')}) — Markdown links for every guide, concept, API reference, and client setup page
- [Full Documentation Corpus (llms-full.txt)](${canonicalUrl('/llms-full.txt')}) — complete single-file developer documentation
- [Documentation Hub](${canonicalUrl('/docs')}) — quickstart, REST/MCP guides, client setup, and workflows
- [OpenAPI 3.1 Specification](${canonicalUrl('/openapi.json')}) — 39 public Developer API endpoints across 8 tags
- [Model Catalog](${canonicalUrl('/models')}) — browse all ${listedModels().length} exact image, video, audio, 3D, and world variants
- [Sitemap](${canonicalUrl('/sitemap.xml')}) — canonical list of all public pages
`;
}
