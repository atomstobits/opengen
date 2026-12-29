import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

// Keep in sync with `app/discovery-cache.ts` (asserted in tests/web-cwv-csp-bfcache.test.ts).
// Avoid runtime local `.ts` imports in next.config.ts because Next.js transpiles it to CJS
// (`next.config.compiled.js`) and `next start <dir>` from a parent workspace cannot require `.ts`.
const DISCOVERY_STATIC_CDN_CACHE_CONTROL =
  'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400';
const DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL =
  'public, max-age=300, s-maxage=300, stale-while-revalidate=86400';

const eeWebBase = existsSync(path.resolve(__dirname, '../../ee/web/src/index.ts'))
  ? '../../ee/web/src'
  : '../../../ee/web/src';
const eeWebEntry = path.resolve(__dirname, `${eeWebBase}/index.ts`);
const eeWebClientEntry = path.resolve(__dirname, `${eeWebBase}/client.ts`);
const eeWebPagesEntry = path.resolve(__dirname, `${eeWebBase}/pages.ts`);
const eeWebPricingPageEntry = path.resolve(__dirname, `${eeWebBase}/pricing-page.ts`);
const eeWebLegalPagesEntry = path.resolve(__dirname, `${eeWebBase}/legal-pages.ts`);
const isEeEdition = () => process.env.OPENGEN_EDITION === 'ee' && existsSync(eeWebEntry);
const isEe = isEeEdition();
const parentWorkspaceRoot = path.resolve(__dirname, '../../..');
const usesParentWorkspaceRoot =
  (isEe && eeWebBase.startsWith('../../../')) ||
  (!existsSync(path.resolve(__dirname, '../../node_modules')) &&
    existsSync(path.resolve(parentWorkspaceRoot, 'node_modules')));

const NEGOTIATED_VARY_HEADER =
  'Accept, rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch';

// Non-catalog top-level prefixes excluded from provider/series Vary header rules.
const EXCLUDED_CATALOG_PREFIXES = [
  'v1',
  'api',
  'mcp',
  'mpc',
  'sse',
  'oauth',
  'device',
  'auth',
  'media',
  'webhooks',
  '_next',
  'app',
  'dashboard',
  'billing',
  'playground',
  'docs',
  'examples',
  'about',
  'contact',
  'models',
  'pricing',
  'providers',
  'skills',
  'start',
  'privacy',
  'terms',
  'refunds',
  'data-processing',
  'subprocessors',
  'resources',
  'blog',
  'feedback',
  'health',
  'index',
  'agents',
  'guides',
  'companies',
  'governance',
  'legal',
  'onboarding',
  'operator',
  'settings',
  'curated-examples',
  'agent-icons',
  'provider-icons',
  'brand',
  'licenses',
  'playground-examples',
].join('|');

const NEGOTIATED_HTML_SOURCES = [
  '/',
  '/models',
  '/examples',
  '/examples/:slug((?!.*\\.md$)[^/]+)',
  '/providers',
  '/pricing',
  '/terms',
  '/privacy',
  '/refunds',
  '/data-processing',
  '/subprocessors',
  '/docs',
  '/docs/:slug((?!llms\\.txt$)(?!.*\\.md$)[^/]+)',
  '/docs/guides/:slug((?!.*\\.md$)[^/]+)',
  '/docs/clients/:client((?!.*\\.md$)[^/]+)',
  '/skills',
  '/skills/:slug((?!.*\\.md$)[^/]+)',
  '/skills/:slug/examples',
  '/skills/:slug/examples/:id((?!.*\\.md$)[^/]+)',
  '/about',
  '/contact',
  `/:provider((?!(?:${EXCLUDED_CATALOG_PREFIXES})$)[a-z0-9-]+)`,
  `/:provider((?!(?:${EXCLUDED_CATALOG_PREFIXES})/)[a-z0-9-]+)/:series((?!.*\\.md$)[^/]+)`,
];

// Apply public web HTML security headers without overriding stricter route-owned policies
// on /auth/*, /media/*, or JSON/MCP API endpoints.
const PUBLIC_HTML_SECURITY_SOURCE =
  '/((?!_next/static/|_next/image|auth(?:/|$)|media(?:/|$)|v1(?:/|$)|api(?:/|$)|oauth(?:/|$)|mcp(?:/|$)|mpc(?:/|$)|sse(?:/|$)|webhooks(?:/|$)|\\.well-known(?:/|$)|openapi\\.json$|health$).*)';

const STATIC_PUBLIC_MEDIA_SOURCES = [
  '/curated-examples/:path*',
  '/playground-examples/:path*',
  '/provider-icons/:path*',
  '/agent-icons/:path*',
  '/brand/:path*',
];

function wsOriginFromUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return `wss://${parsed.host}`;
    if (parsed.protocol === 'http:') return `ws://${parsed.host}`;
    if (parsed.protocol === 'wss:' || parsed.protocol === 'ws:') return parsed.origin;
  } catch {
    return null;
  }
  return null;
}

function buildPublicWebCsp(options: { allowGoogleWorldWs?: boolean } = {}): string {
  const isDevelopment = process.env.NODE_ENV === 'development';
  const isVercel = process.env.VERCEL === '1';
  const isVercelPreview = process.env.VERCEL_ENV === 'preview';
  const includeHostedBillingCsp = isEeEdition();
  const localLoopback = isVercel ? '' : ' http://127.0.0.1:* http://localhost:*';
  const localWs = isVercel ? '' : ' ws://127.0.0.1:* ws://localhost:*';
  const relayWsOrigins = options.allowGoogleWorldWs
    ? Array.from(
        new Set(
          [
            'wss://generativelanguage.googleapis.com',
            wsOriginFromUrl(process.env.OPENGEN_API_PUBLIC_URL),
            wsOriginFromUrl(process.env.OPENGEN_WS_PUBLIC_URL),
            wsOriginFromUrl(process.env.MEDIA_ROUTER_API_URL),
            wsOriginFromUrl(process.env.OPENGEN_PUBLIC_URL),
          ].filter((origin): origin is string => Boolean(origin)),
        ),
      )
    : [];
  const googleWorldWs = relayWsOrigins.length ? ` ${relayWsOrigins.join(' ')}` : '';

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ''}${includeHostedBillingCsp ? ' https://js.stripe.com https://static.cloudflareinsights.com' : ''}${isVercelPreview ? ' https://vercel.live' : ''}`,
    `style-src 'self' 'unsafe-inline'${isVercelPreview ? ' https://vercel.live' : ''}`,
    `font-src 'self' data:${isVercelPreview ? ' https://vercel.live https://assets.vercel.com' : ''}`,
    `img-src 'self' data: blob: https:${localLoopback}`,
    `media-src 'self' blob: https:${localLoopback}`,
    `connect-src 'self' blob: https:${googleWorldWs}${isVercelPreview ? ' wss://ws-us3.pusher.com' : ''}${localLoopback}${localWs}`,
    `frame-src 'self'${includeHostedBillingCsp ? ' https://js.stripe.com https://hooks.stripe.com' : ''}${isVercelPreview ? ' https://vercel.live' : ''}`,
    `form-action 'self'${includeHostedBillingCsp ? ' https://checkout.stripe.com' : ''}`,
    ...(isVercel ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}

/** The page that takes a sign-in code loads nothing from another site and sends nothing to one. */
function buildDeviceCodeCsp(): string {
  const isDevelopment = process.env.NODE_ENV === 'development';
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
  ].join('; ');
}

const nextConfig: NextConfig = {
  transpilePackages: isEe
    ? [
        '@media-router/catalog',
        '@media-router/contracts',
        '@media-router/docs',
        '@opengen/ee-web',
        '@opengen/ee-catalog',
        '@opengen/ee-contracts',
        '@opengen/ee-engine',
      ]
    : ['@media-router/catalog', '@media-router/contracts', '@media-router/docs'],
  poweredByHeader: false,
  experimental: {
    agentUpgrade: 'security',
    ...(process.env.TURBOPACK
      ? {
          cssChunking: {
            type: 'graph' as const,
            requestCost: 8000,
            weightDistribution: 1,
          },
        }
      : {}),
  },
  turbopack: {
    ...(usesParentWorkspaceRoot ? { root: parentWorkspaceRoot } : {}),
    resolveAlias: {
      '@opengen/web-edition/client': isEe
        ? `${eeWebBase}/client.ts`
        : './app/edition-client-oss.ts',
      '@opengen/web-edition/pages': isEe ? `${eeWebBase}/pages.ts` : './app/edition-pages-oss.ts',
      '@opengen/web-edition/pricing-page': isEe
        ? `${eeWebBase}/pricing-page.ts`
        : './app/edition-pricing-page-oss.ts',
      '@opengen/web-edition/legal-pages': isEe
        ? `${eeWebBase}/legal-pages.ts`
        : './app/edition-legal-pages-oss.ts',
      '@opengen/web-edition': isEe ? `${eeWebBase}/index.ts` : './app/edition-oss.ts',
    },
  },
  webpack(config) {
    config.resolve.alias['@opengen/web-edition/client'] = isEe
      ? eeWebClientEntry
      : path.resolve(__dirname, 'app/edition-client-oss.ts');
    config.resolve.alias['@opengen/web-edition/pages'] = isEe
      ? eeWebPagesEntry
      : path.resolve(__dirname, 'app/edition-pages-oss.ts');
    config.resolve.alias['@opengen/web-edition/pricing-page'] = isEe
      ? eeWebPricingPageEntry
      : path.resolve(__dirname, 'app/edition-pricing-page-oss.ts');
    config.resolve.alias['@opengen/web-edition/legal-pages'] = isEe
      ? eeWebLegalPagesEntry
      : path.resolve(__dirname, 'app/edition-legal-pages-oss.ts');
    config.resolve.alias['@opengen/web-edition'] = isEe
      ? eeWebEntry
      : path.resolve(__dirname, 'app/edition-oss.ts');
    return config;
  },
  async headers() {
    return [
      {
        source: PUBLIC_HTML_SECURITY_SOURCE,
        headers: [
          { key: 'Content-Security-Policy', value: buildPublicWebCsp() },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        source: '/app/upload',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      {
        source: '/oauth/device',
        headers: [
          { key: 'Content-Security-Policy', value: buildDeviceCodeCsp() },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        // Narrowly allow same-origin microphone access (AudioRecorderControl) and Google Genie 4
        // WebRTC/WebSocket signaling strictly on /playground while keeping global CSP strict.
        source: '/playground',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: buildPublicWebCsp({ allowGoogleWorldWs: true }),
          },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
        ],
      },
      // Rewritten model and operation links render the same recording and world-session UI.
      {
        source: '/playground/selection/:selection*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: buildPublicWebCsp({ allowGoogleWorldWs: true }),
          },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
        ],
      },
      {
        source: '/robots.txt',
        headers: [
          { key: 'CDN-Cache-Control', value: DISCOVERY_STATIC_CDN_CACHE_CONTROL },
          { key: 'Vercel-CDN-Cache-Control', value: DISCOVERY_STATIC_CDN_CACHE_CONTROL },
        ],
      },
      {
        source: '/sitemap.xml',
        headers: [
          { key: 'CDN-Cache-Control', value: DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL },
          { key: 'Vercel-CDN-Cache-Control', value: DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL },
        ],
      },
      ...STATIC_PUBLIC_MEDIA_SOURCES.map((source) => ({
        source,
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      })),
      ...NEGOTIATED_HTML_SOURCES.map((source) => ({
        source,
        headers: [
          {
            key: 'Vary',
            value: NEGOTIATED_VARY_HEADER,
          },
        ],
      })),
    ];
  },
  async redirects() {
    return [
      { source: '/agents', destination: '/docs/clients', permanent: true },
      { source: '/agents.md', destination: '/docs/clients.md', permanent: true },
      { source: '/agents/:client', destination: '/docs/clients/:client', permanent: true },
      {
        source: '/guides/image-to-video',
        destination: '/docs/guides/image-to-video',
        permanent: true,
      },
      {
        source: '/guides/image-to-video.md',
        destination: '/docs/guides/image-to-video.md',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
