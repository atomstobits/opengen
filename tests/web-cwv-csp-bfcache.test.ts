import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeBroadcastChannel } from '../apps/web/app/session-broadcast';

describe('bfcache-safe BroadcastChannel subscription', () => {
  const originalWindow = globalThis.window;
  const originalBroadcastChannel = globalThis.BroadcastChannel;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: originalBroadcastChannel,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  it('closes BroadcastChannel on pagehide, reopens on pageshow, and calls onRestore only when persisted', () => {
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const fakeWindow = {
      addEventListener(type: string, fn: (event: unknown) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: (event: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    const emit = (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    };

    const instances: Array<{
      name: string;
      closed: boolean;
      onmessage: ((event: MessageEvent) => void) | null;
      close: () => void;
    }> = [];

    class FakeBroadcastChannel {
      name: string;
      closed = false;
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        instances.push(this);
      }
      close() {
        this.closed = true;
      }
    }

    Object.defineProperty(globalThis, 'window', {
      value: fakeWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: FakeBroadcastChannel,
      configurable: true,
      writable: true,
    });

    const onMessage = vi.fn();
    const onHide = vi.fn();
    const onRestore = vi.fn();
    const unsubscribe = subscribeBroadcastChannel('opengen-session', onMessage, {
      onHide,
      onRestore,
    });

    expect(instances).toHaveLength(1);
    expect(instances[0]!.name).toBe('opengen-session');
    expect(instances[0]!.closed).toBe(false);

    // Receiving a message works while open.
    instances[0]!.onmessage?.({ data: { type: 'changed' } } as MessageEvent);
    expect(onMessage).toHaveBeenCalledTimes(1);

    // Leaving the page (bfcache freeze) must close the channel immediately and notify onHide.
    emit('pagehide', { persisted: true });
    expect(instances[0]!.closed).toBe(true);
    expect(instances[0]!.onmessage).toBeNull();
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onHide).toHaveBeenLastCalledWith({ persisted: true });

    // Non-persisted pageshow reopens the channel without triggering onRestore.
    emit('pageshow', { persisted: false });
    expect(instances).toHaveLength(2);
    expect(instances[1]!.closed).toBe(false);
    expect(onRestore).not.toHaveBeenCalled();

    // Closing on pagehide and restoring from bfcache reopens and runs onRestore.
    emit('pagehide', { persisted: true });
    expect(instances[1]!.closed).toBe(true);
    expect(onHide).toHaveBeenCalledTimes(2);
    emit('pageshow', { persisted: true });
    expect(instances).toHaveLength(3);
    expect(instances[2]!.closed).toBe(false);
    expect(onRestore).toHaveBeenCalledTimes(1);

    // Unsubscribing closes the active channel and detaches lifecycle listeners.
    unsubscribe();
    expect(instances[2]!.closed).toBe(true);
    expect(listeners.get('pagehide')?.size ?? 0).toBe(0);
    expect(listeners.get('pageshow')?.size ?? 0).toBe(0);
  });
});

describe('Next.js bundler-safe cssChunking config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('omits Turbopack-only graph cssChunking when TURBOPACK is unset (e.g. next dev --webpack) and enables it under Turbopack', async () => {
    vi.resetModules();
    vi.stubEnv('TURBOPACK', '');
    const webpackConfig = (await import('../apps/web/next.config')).default;
    expect(webpackConfig.experimental?.cssChunking).toBeUndefined();

    vi.resetModules();
    vi.stubEnv('TURBOPACK', '1');
    const turbopackConfig = (await import('../apps/web/next.config')).default;
    expect(turbopackConfig.experimental?.cssChunking).toEqual({
      type: 'graph',
      requestCost: 8000,
      weightDistribution: 1,
    });
  });

  it('allows same-origin microphone access strictly on /playground while keeping microphone=() on all other HTML pages', async () => {
    vi.resetModules();
    const config = (await import('../apps/web/next.config')).default;
    const rules = (await config.headers?.()) ?? [];
    const defaultRule = rules.find((rule) =>
      rule.headers.some((h) => h.key === 'Content-Security-Policy'),
    );
    const playgroundRule = rules.find((rule) => rule.source === '/playground');

    expect(defaultRule?.headers.find((h) => h.key === 'Permissions-Policy')?.value).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
    expect(playgroundRule?.headers.find((h) => h.key === 'Permissions-Policy')?.value).toBe(
      'camera=(), microphone=(self), geolocation=()',
    );
    expect(rules.indexOf(playgroundRule!)).toBeGreaterThan(rules.indexOf(defaultRule!));
  });
});

describe('Zod browser jitless CSP safety', () => {
  const originalWindow = globalThis.window;

  afterEach(async () => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    vi.resetModules();
  });

  it('enables Zod jitless mode in browser environments so strict CSPs do not report eval violations', async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, 'window', {
      value: {},
      configurable: true,
      writable: true,
    });
    const { z } = await import('../packages/contracts/src/zod-browser');
    expect(z.config().jitless).toBe(true);
    expect(z.object({ ok: z.boolean() }).parse({ ok: true })).toEqual({ ok: true });
    // Restore Node default so sibling tests keep normal config.
    z.config({ jitless: false });
  });
});

describe('Desktop CWV bundle & preload hygiene', () => {
  it('keeps example-slug.ts free of runtime imports and decouples model pages from example-library-core', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const appDir = path.resolve(import.meta.dirname, '../apps/web/app');
    const slugSource = readFileSync(path.join(appDir, 'example-slug.ts'), 'utf8');
    // Only type-only imports allowed so client components never pull zod/contracts/example data.
    expect(slugSource).not.toMatch(/^\s*import\s+(?!type\b)/m);
    expect(slugSource).not.toContain('playground-example-data');
    expect(slugSource).not.toContain('@media-router/contracts/generation');

    const seriesExamplesSource = readFileSync(path.join(appDir, 'series-examples.tsx'), 'utf8');
    expect(seriesExamplesSource).toContain("from './example-slug'");
    expect(seriesExamplesSource).not.toContain('./example-library-core');

    const seriesPageSource = readFileSync(
      path.join(appDir, '[provider]/[series]/page.tsx'),
      'utf8',
    );
    expect(seriesPageSource).not.toMatch(/^\s*import\s+.*preview-model-page/m);
    expect(seriesPageSource).toContain("import('../../preview-model-page')");
  });

  it('lazy-loads AgentIcon images, disables home brand prefetch, and sets Cache-Control on static public media', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const appDir = path.resolve(import.meta.dirname, '../apps/web/app');
    const brandIconsSource = readFileSync(path.join(appDir, 'brand-icons.tsx'), 'utf8');
    const agentIconFn = brandIconsSource.slice(
      brandIconsSource.indexOf('export function AgentIcon'),
      brandIconsSource.indexOf('export function ProviderIcon'),
    );
    expect(agentIconFn).toContain('loading="lazy"');

    const uiSource = readFileSync(path.join(appDir, 'ui.tsx'), 'utf8');
    expect(uiSource).toContain('<AppLink href="/" className="brand" prefetch={false}>');

    vi.resetModules();
    const config = (await import('../apps/web/next.config')).default;
    const rules = (await config.headers?.()) ?? [];
    for (const prefix of [
      '/curated-examples/:path*',
      '/playground-examples/:path*',
      '/provider-icons/:path*',
      '/agent-icons/:path*',
      '/brand/:path*',
    ]) {
      const rule = rules.find((entry) => entry.source === prefix);
      expect(rule?.headers.find((h) => h.key === 'Cache-Control')?.value).toBe(
        'public, max-age=86400, stale-while-revalidate=604800',
      );
    }

    const { DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL, DISCOVERY_STATIC_CDN_CACHE_CONTROL } =
      await import('../apps/web/app/discovery-cache');
    const robotsRule = rules.find((entry) => entry.source === '/robots.txt');
    expect(robotsRule?.headers.find((h) => h.key === 'CDN-Cache-Control')?.value).toBe(
      DISCOVERY_STATIC_CDN_CACHE_CONTROL,
    );
    expect(robotsRule?.headers.find((h) => h.key === 'Vercel-CDN-Cache-Control')?.value).toBe(
      DISCOVERY_STATIC_CDN_CACHE_CONTROL,
    );

    const sitemapRule = rules.find((entry) => entry.source === '/sitemap.xml');
    expect(sitemapRule?.headers.find((h) => h.key === 'CDN-Cache-Control')?.value).toBe(
      DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL,
    );
    expect(sitemapRule?.headers.find((h) => h.key === 'Vercel-CDN-Cache-Control')?.value).toBe(
      DISCOVERY_DYNAMIC_CDN_CACHE_CONTROL,
    );

    // next.config.ts is compiled to standalone CJS by Next.js and must stay free of local runtime `.ts` imports.
    const nextConfigSource = readFileSync(
      path.resolve(import.meta.dirname, '../apps/web/next.config.ts'),
      'utf8',
    );
    expect(nextConfigSource).not.toMatch(/from\s+['"]\.\//);
  });

  it('keeps /skills client views zero-zod, split from unused playground CSS, LCP-prioritized, and ISR 3600s', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const appDir = path.resolve(import.meta.dirname, '../apps/web/app');
    const skillsPage = readFileSync(path.join(appDir, 'skills', 'page.tsx'), 'utf8');
    const reverseVideoPage = readFileSync(
      path.join(appDir, 'skills', 'reverse-video', 'page.tsx'),
      'utf8',
    );
    const skillSlugPage = readFileSync(path.join(appDir, 'skills', '[slug]', 'page.tsx'), 'utf8');
    const skillsHome = readFileSync(path.join(appDir, 'skills', 'skills-home.tsx'), 'utf8');
    const inspector = readFileSync(
      path.join(appDir, 'skills', 'reverse-video-inspector.tsx'),
      'utf8',
    );
    const brief = readFileSync(path.join(appDir, 'skills', 'reverse-video-brief.ts'), 'utf8');
    const examples = readFileSync(
      path.join(appDir, 'skills', 'reverse-video-examples.tsx'),
      'utf8',
    );
    const tile = readFileSync(path.join(appDir, 'skills', 'comparison-tile.tsx'), 'utf8');
    const preview = readFileSync(path.join(appDir, 'skills', 'comparison-preview.tsx'), 'utf8');
    const proxySource = readFileSync(
      path.resolve(import.meta.dirname, '../apps/web/proxy.ts'),
      'utf8',
    );

    expect(skillsPage).toContain('export const revalidate = 3600;');
    expect(skillsPage).toContain('ReverseVideoLanding');
    expect(skillsPage).not.toContain('SkillsLanding');
    expect(reverseVideoPage).toContain('export const revalidate = 3600;');
    expect(reverseVideoPage).toContain('ReverseVideoLanding');
    expect(skillSlugPage).toContain('export const revalidate = 3600;');
    expect(brief).toContain("from '@media-router/contracts/skills'");
    expect(skillsHome).toContain("from './reverse-video-brief'");
    expect(skillsHome).not.toContain("from './skill-catalog-ui'");
    expect(inspector).toContain("from '../reference-upload-client'");
    expect(inspector).not.toContain("from '../reference-upload'");
    expect(examples).toContain("from './skills-showcase.module.css'");
    expect(examples).toContain('priority={rowIndex === 0 && i === 0}');
    expect(examples).toContain('immediate={rowIndex === 0 && i <= 1}');
    expect(examples).toContain('new ResizeObserver(measureRows)');
    expect(tile).toContain("loading={priority ? 'eager' : 'lazy'}");
    expect(proxySource).toContain('<https://media.opengen.dev>; rel="preconnect"');
    expect(preview).toContain('startTransition');

    const { GET: llmsFullGet } = await import('../apps/web/app/llms-full.txt/route');
    const { webEdition } = await import('@opengen/web-edition');
    const mutableEdition = webEdition as unknown as {
      loadSkillExamples?: () => Promise<unknown[]>;
    };
    const origLoader = mutableEdition.loadSkillExamples;
    mutableEdition.loadSkillExamples = async () => [];
    try {
      const dynamicFull = await llmsFullGet();
      expect(dynamicFull.headers.get('cache-control')).toBe(
        'public, max-age=60, s-maxage=300, stale-while-revalidate=86400',
      );
      expect(dynamicFull.headers.get('cdn-cache-control')).toBe(
        'public, max-age=300, s-maxage=300, stale-while-revalidate=86400',
      );
      expect(dynamicFull.headers.get('vercel-cdn-cache-control')).toBe(
        'public, max-age=300, s-maxage=300, stale-while-revalidate=86400',
      );
    } finally {
      mutableEdition.loadSkillExamples = origLoader;
    }
  });

  it('returns 404 no-store from generic /webhooks/[provider] in OSS edition when resolveWebhookPath is unset', async () => {
    const { POST } = await import('../apps/web/app/webhooks/[provider]/route');
    const res = await POST(
      new Request('https://opengen.invalid/webhooks/custom', { method: 'POST' }),
      {
        params: Promise.resolve({ provider: 'custom' }),
      },
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
