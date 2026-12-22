import { test, expect } from '@playwright/test';

test.describe('Reverse Video', () => {
  test.use({ reducedMotion: 'reduce' });

  test('recovers a truncated share and copies only the stable public URL', async ({ page }) => {
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    let copied = '';
    await page.exposeFunction('recordShareLink', (value: string) => {
      copied = value;
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (window as Window & { recordShareLink?: (text: string) => void })
            .recordShareLink,
        },
      }),
    );
    await page.setViewportSize({ width: 320, height: 844 });
    const response = await page.goto('/skills/reverse?utm_source=x');
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/skills\/reverse-video\?utm_source=x$/);
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
      'href',
      /\/skills\/reverse-video$/,
    );
    await page.getByRole('button', { name: 'Copy short link' }).click();
    await expect
      .poll(() => copied)
      .toBe(
        new URL('/reverse', (await page.locator('link[rel=canonical]').getAttribute('href'))!).href,
      );
    await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    const missing = await page.goto('/skills/nonexistent-workflow');
    expect(missing?.status()).toBe(404);
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: /Open Reverse Video/ })).toHaveAttribute(
      'href',
      '/skills/reverse-video',
    );
    await expect(main.getByRole('link', { name: 'Skills', exact: true })).toHaveAttribute(
      'href',
      '/skills',
    );
    if (process.env.OPENGEN_EDITION === 'ee') {
      await expect(main.getByRole('link', { name: /Sign up free/ })).toHaveAttribute(
        'href',
        '/auth/login?returnTo=%2Fplayground',
      );
    }
  });

  test('prepares a private prompt locally and falls back to manual copy', async ({ page }) => {
    const privateRequests: string[] = [];
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await page.route('**/api/oauth/grants', (r) => {
      privateRequests.push('grants');
      return r.abort();
    });
    await page.route('**/v1/generations', (r) => {
      privateRequests.push('generation');
      return r.abort();
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw Error('clipboard unavailable');
          },
        },
      }),
    );
    await page.goto('/skills?preview=authorized');
    const panel = page.locator('#handoff');
    await expect(panel).toHaveAttribute('data-state', 'guest');
    const copy = panel.getByRole('button', { name: 'Copy MCP prompt' });
    await copy.click();
    await expect(page.locator('#composer [role=alert]')).toContainText('public HTTPS');
    await page.getByRole('button', { name: 'Chat attachment' }).click();
    await page.getByLabel('Creative direction').fill('Unique local draft');
    await copy.click();
    const preview = panel.getByLabel('Generated MCP prompt');
    await expect(preview).toBeVisible();
    await expect(preview).toHaveValue(/upload_attachment/);
    await expect(preview).toHaveValue(/explicit spend ceiling/);
    await expect(preview).toHaveValue(/Unique local draft/);
    await expect(panel).toContainText('copy it manually');
    expect(
      await page
        .locator('a')
        .evaluateAll((links) =>
          links.some((link) =>
            decodeURIComponent(link.getAttribute('href') ?? '').includes('Unique local draft'),
          ),
        ),
    ).toBe(false);
    expect(privateRequests).toEqual([]);
  });

  test('rechecks client permissions within the current workspace', async ({ page }) => {
    let workspaceId = 'ws-1';
    let scopes = ['read', 'generate'];
    const workspaces: string[] = [];
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: {
          authenticated: true,
          oidcEnabled: true,
          workspaceId,
          recoveryScope: 'scope-' + workspaceId,
          scopes: ['read', 'generate'],
          role: 'member',
        },
      }),
    );
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/api/oauth/grants', (r) => {
      const headers = r.request().headers();
      workspaces.push(headers['x-opengen-workspace'] + '/' + headers['x-opengen-recovery-scope']);
      return r.fulfill({
        json: {
          data:
            workspaceId === 'ws-1'
              ? [
                  {
                    client_name: 'Codex CLI',
                    scopes,
                    expires_at: new Date(Date.now() + 600000).toISOString(),
                    revoked_at: null,
                  },
                ]
              : [],
        },
      });
    });
    await page.goto('/reverse');
    await expect(page).toHaveURL(/\/skills\/reverse-video$/);
    const panel = page.locator('#handoff');
    await expect(panel).toHaveAttribute('data-state', 'authorized');
    await expect(panel).toContainText('Continue in Codex');
    scopes = ['read'];
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(panel).toHaveAttribute('data-state', 'limited');
    workspaceId = 'ws-2';
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
    await expect(panel).toHaveAttribute('data-state', 'setup');
    await expect(panel).not.toContainText('Authorized');
    expect(new Set(workspaces)).toEqual(new Set(['ws-1/scope-ws-1', 'ws-2/scope-ws-2']));
  });

  // Measure desktop and narrow-window layouts independently. Resizing during
  // a measurement can put the shift inside the browser's recent-input window.
  for (const [width, height, url] of [
    [878, 955, '/skills/reverse-video'],
    [439, 478, '/skills'],
  ] as const) {
    test(
      'keeps the handoff stable across delayed sign-in and grant refresh at ' + width + 'px',
      async ({ page }) => {
        await page.setViewportSize({ width, height });
        if (width === 878) await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.route('https://media.opengen.dev/**', (r) => r.abort());
        let signedIn = false;
        let connected = false;
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/api/session', (r) =>
          r.fulfill({
            json: signedIn
              ? {
                  authenticated: true,
                  oidcEnabled: true,
                  workspaceId: 'ws-check',
                  recoveryScope: 'scope-check',
                  scopes: ['read', 'generate'],
                  role: 'member',
                }
              : { authenticated: false, oidcEnabled: true },
          }),
        );
        await page.route('**/api/balance', (r) =>
          r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
        );
        await page.route('**/api/oauth/grants', async (r) => {
          await pending;
          await r.fulfill({
            json: {
              data: connected
                ? [
                    {
                      client_name: 'Claude Code',
                      scopes: ['read', 'generate'],
                      revoked_at: null,
                      expires_at: new Date(Date.now() + 600000).toISOString(),
                    },
                  ]
                : [],
            },
          });
        });
        await page.goto(url);
        const panel = page.locator('#handoff');
        await expect(panel.getByRole('button', { name: 'Copy MCP prompt' })).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        await panel.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        const positions = () =>
          page.evaluate(() =>
            ['#handoff > button', '#handoff > details', '#workflow'].map((selector) =>
              Math.round(
                document.querySelector(selector)!.getBoundingClientRect().top + window.scrollY,
              ),
            ),
          );
        const before = await positions();
        if (width === 439) {
          expect(await panel.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');
        }
        const measure = await page.evaluateHandle(() => {
          let score = 0;
          function count(entries: PerformanceEntry[]) {
            for (const entry of entries as Array<
              PerformanceEntry & { hadRecentInput: boolean; value: number }
            >) {
              if (!entry.hadRecentInput) score += entry.value;
            }
          }
          const observer = new PerformanceObserver((list) => count(list.getEntries()));
          observer.observe({ type: 'layout-shift' });
          return () => {
            count(observer.takeRecords());
            observer.disconnect();
            return score;
          };
        });
        const check = async (state: string) => {
          await expect(panel).toHaveAttribute('data-state', state);
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          expect(await positions(), state).toEqual(before);
        };
        try {
          signedIn = true;
          const checking = page.waitForRequest('**/api/oauth/grants');
          await page.evaluate(() =>
            window.dispatchEvent(new CustomEvent('opengen:session-changed')),
          );
          await checking;
          await check('checking');
        } finally {
          release();
        }
        await check('setup');
        connected = true;
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await check('authorized');
        signedIn = false;
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
        await check('guest');
        expect(await measure.evaluate((finish) => finish())).toBeLessThan(0.05);
        await measure.dispose();
      },
    );
  }

  test('honors reduced motion and returns from the watch page with a public example ID', async ({
    page,
  }) => {
    const media: string[] = [];
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await page.route('**/*.mp4', (r) => {
      media.push(r.request().url());
      return r.abort();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/skills');
    await expect(page.locator('main video')).toHaveCount(0);
    await expect(page.locator('#examples [role=switch]')).toHaveCount(0);
    const more = page.getByRole('link', { name: /View more/ });
    if (process.env.OPENGEN_EDITION !== 'ee') {
      await expect(more).toHaveCount(0);
      await expect(page.locator('#examples')).toHaveCount(0);
      return;
    }
    await expect(page.locator('[data-reel-row]')).toHaveCount(2);
    await more.click();
    const card = page.locator('main article').first();
    const title = card.getByRole('heading').getByRole('link');
    const href = await title.getAttribute('href');
    expect(href).toMatch(/^\/skills\/reverse-video\/examples\/[a-z0-9-]+$/);
    await expect(card.getByRole('button')).toBeEnabled();
    await page.getByRole('searchbox', { name: 'Search examples' }).fill('no-match-xyz-123');
    await expect(page.locator('main article')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await title.click();
    await expect(page.locator('main video[preload=none]')).toHaveCount(2);
    expect(media).toEqual([]);
    await page.getByRole('link', { name: 'Use in Reverse Video' }).click();
    await expect(page).toHaveURL(
      new RegExp('/skills\\?example=' + href!.split('/').pop() + '#composer$'),
    );
    await expect(
      page.locator('#handoff').getByRole('button', { name: 'Copy MCP prompt' }),
    ).toBeEnabled();
    await expect(page.getByLabel('Source video URL')).toHaveValue(/^https:/);
    await expect(page.getByLabel('Creative direction')).not.toHaveValue('');
  });
});

for (const phone of [false, true]) {
  test.describe('Reverse Video inline autoplay ' + (phone ? 'on touch' : 'on desktop'), () => {
    test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Requires hosted comparison media');
    test.use({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: phone,
      hasTouch: phone,
      reducedMotion: 'no-preference',
    });
    test('starts visible loops after load and advances both tracks together', async ({ page }) => {
      // Keep this test local. No CDN or provider requests are needed to play the staged loops.
      await page.route('https://media.opengen.dev/**', (r) => r.abort());
      const rows = page.locator('[data-reel-row]');
      await page.goto('/skills');
      const positions = () => rows.evaluateAll((nodes) => nodes.map((node) => node.scrollLeft));
      await expect(rows).toHaveCount(2);
      await expect
        .poll(async () => Math.min(...(await positions())), { timeout: 10000 })
        .toBeGreaterThan(3);
      const [top, bottom] = await positions();
      expect(top).toEqual(bottom);
      const playing = () =>
        rows.evaluateAll((nodes) => {
          let visible = 0;
          for (const node of nodes) {
            const row = node.getBoundingClientRect();
            for (const tile of node.querySelectorAll('[data-comparison-preview]')) {
              const rect = tile.getBoundingClientRect();
              const inView =
                Math.min(rect.right, row.right) - Math.max(rect.left, row.left) > 5 &&
                rect.top < innerHeight &&
                rect.bottom > 0;
              const video = tile.querySelector('video');
              if (!inView) continue;
              if (
                !video ||
                !video.muted ||
                !video.playsInline ||
                video.paused ||
                video.currentTime <= 0
              )
                return false;
              visible++;
            }
          }
          return visible >= 2;
        });
      await expect.poll(playing, { timeout: 10000 }).toBe(true);
      const timing = await page.evaluate(() => {
        const doc = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        return performance
          .getEntriesByType('resource')
          .filter((e) => e.name.endsWith('.mp4'))
          .map((e) => e.startTime >= doc.loadEventEnd);
      });
      expect(timing.length).toBeGreaterThan(0);
      expect(timing.every(Boolean)).toBe(true);
      await page.locator('#faq').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
      await expect(rows.locator('video')).toHaveCount(0);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await expect.poll(playing, { timeout: 10000 }).toBe(true);
      const pause = page.getByRole('button', { name: 'Pause previews' });
      const play = page.getByRole('button', { name: 'Play previews' });
      await pause.click();
      await expect(rows.locator('video')).toHaveCount(0);
      const paused = await positions();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(play).toBeVisible();
      expect(await positions()).toEqual(paused);
      await play.click();
      await expect.poll(playing, { timeout: 10000 }).toBe(true);
      await page.getByRole('link', { name: /View more/ }).click();
      const gallery = page.locator('#examples article video').first();
      await expect(gallery).toBeVisible();
      await pause.click();
      await expect(gallery).toHaveCount(0);
      await page.getByRole('button', { name: 'Replicas' }).click();
      await expect(play).toBeVisible();
      await expect(gallery).toHaveCount(0);
      await play.click();
      await expect(gallery).toBeVisible();
    });
  });
}
