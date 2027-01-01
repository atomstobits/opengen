import { test, expect } from '@playwright/test';
import { hydrated } from './hydration-helpers';

test.describe('Blender Video', () => {
  test('turns a wish into a prompt for the chosen agent', async ({ page }) => {
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    let copied = '';
    await page.exposeFunction('recordCopy', (value: string) => {
      copied = value;
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (window as Window & { recordCopy?: (text: string) => void }).recordCopy,
        },
      }),
    );
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/skills');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Remix a video');
    await page
      .getByRole('main')
      .getByRole('link', { name: /Blender Video/ })
      .click();
    await expect(page).toHaveURL(/\/skills\/blender-video$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Make a Blender video');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

    const prompt = page.getByLabel('Prompt for your agent');
    await expect(prompt).toHaveValue(/Ask me what the video should show/);
    const wish = page.getByLabel('What should the video show?');
    await wish.fill('A paper boat on a blue sea');
    // The page keeps early text, but not an early click on a button.
    await hydrated(wish);
    await page.getByRole('group', { name: 'Length' }).getByRole('button', { name: '10 s' }).click();
    await page.getByRole('group', { name: 'Shape' }).getByRole('button', { name: '9:16' }).click();
    await expect(prompt).toHaveValue(/The video: A paper boat on a blue sea/);
    await expect(prompt).toHaveValue(/10 seconds, 9:16, 1080p/);
    await expect(prompt).toHaveValue(/check_blender_script/);
    await page.getByRole('button', { name: 'Copy prompt' }).click();
    await expect.poll(() => copied).toBe(await prompt.inputValue());

    await page.getByRole('button', { name: 'Codex', exact: true }).click();
    await page.getByRole('button', { name: /Copy command/ }).click();
    await expect.poll(() => copied).toContain('codex mcp add');
    await expect(page.getByRole('link', { name: 'Codex setup guide' })).toHaveAttribute(
      'href',
      '/docs/clients/codex',
    );
  });
});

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

  test('keeps the hero video link and private editor in sync', async ({ page }) => {
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await page.goto('/skills');
    const quick = page.getByLabel('Video link for remix');
    await expect(quick).toHaveAttribute('placeholder', 'Paste a social link');
    const editor = page.getByLabel('Source video URL');
    await expect(editor).toHaveAttribute('placeholder', 'Social post or video URL');
    for (const field of [quick, editor]) {
      await expect(field).toHaveAccessibleDescription(/TikTok, Instagram, YouTube, X or LinkedIn/);
      const row = page.locator('#' + (await field.getAttribute('aria-describedby')));
      await expect(row.locator('svg title')).toHaveText([
        'TikTok',
        'Instagram',
        'YouTube',
        'X',
        'LinkedIn',
      ]);
      await expect(row).toContainText('MP4, MOV or WebM');
    }
    await quick.fill('https://www.instagram.com/reel/fixture/');
    await quick.press('Enter');
    // Next moves the cursor to the brief a frame later. Typing before that would land in the brief.
    const brief = page.getByLabel('Creative direction');
    await expect(brief).toBeFocused();
    await expect(editor).toHaveValue('https://www.instagram.com/reel/fixture/');
    await expect(page.locator('#composer')).toContainText('Instagram URL');
    await quick.fill('http://fixture.invalid/private');
    await quick.press('Enter');
    await expect(page.locator('#quick-error')).toContainText('HTTPS');
    await quick.fill('https://fixture.invalid/movie.mp4');
    await quick.press('Enter');
    await expect(brief).toBeFocused();
    await expect(page.getByLabel('Source video URL')).toHaveValue(
      'https://fixture.invalid/movie.mp4',
    );
    await page.getByLabel('Source video URL').fill('https://fixture.invalid/clip');
    await expect(quick).toHaveValue('https://fixture.invalid/clip');
    await page.getByRole('button', { name: 'Chat attachment' }).click();
    await expect(quick).toHaveValue('');
    expect(page.url()).not.toContain('fixture.invalid');
  });

  for (const mobile of [false, true]) {
    test(
      'keeps the remix through a same-tab signup on ' + (mobile ? 'mobile' : 'desktop'),
      async ({ page }) => {
        test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Hosted account handoff');
        const path = mobile ? '/skills' : '/skills/reverse-video';
        await page.setViewportSize(
          mobile ? { width: 360, height: 692 } : { width: 1440, height: 900 },
        );
        let signed = false;
        await page.route('https://media.opengen.dev/**', (r) => r.abort());
        await page.route('**/api/session', (r) =>
          r.fulfill({
            json: signed
              ? {
                  authenticated: true,
                  oidcEnabled: true,
                  workspaceId: 'ws-fixture',
                  recoveryScope: 'tab',
                  scopes: ['read', 'generate'],
                  role: 'member',
                }
              : { authenticated: false, oidcEnabled: true },
          }),
        );
        await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
        await page.route('**/api/balance', (r) =>
          r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
        );
        await page.route('**/auth/login?*', async (r) => {
          const dest = new URL(r.request().url()).searchParams.get('returnTo')!;
          expect(dest).not.toMatch(/private-input|private-edit/);
          expect(dest).toContain('resume=');
          expect(dest).toContain('example=');
          expect(dest).toMatch(/#handoff$/);
          expect(dest.split('?')[0]).toBe(path);
          signed = true;
          await r.fulfill({ status: 302, headers: { location: dest } });
        });
        await page.goto(path);
        await expect(page.getByLabel('Video link for remix')).toBeInViewport();
        await page.getByRole('button', { name: 'Try an example' }).click();
        const direction = page.getByLabel('Creative direction');
        await expect(direction).not.toHaveValue('');
        await direction.fill('private-edit');
        await page.getByRole('button', { name: 'Match the original' }).click();
        await page.getByLabel('Reuse all audio').check();
        const cta = mobile
          ? page.locator('#handoff').getByRole('link', { name: /Sign up to connect/ })
          : page.locator('.header-auth-signup');
        await cta.click();
        await expect(page.locator('#handoff')).toHaveAttribute('data-state', 'setup');
        await expect(page.locator('#handoff')).toBeInViewport();
        await expect(direction).toHaveValue('private-edit');
        await expect(page.getByLabel('Reuse all audio')).toBeChecked();
        await expect(page.getByLabel('Reuse all visuals')).not.toBeChecked();
        await expect(page.getByRole('button', { name: 'Match the original' })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        expect(page.url()).not.toMatch(/private-edit|resume=|skill_flow=/);
        expect(
          await page.evaluate(() => sessionStorage.getItem('opengen:skills:remix:v1')),
        ).toBeNull();
        await page.reload();
        await expect(direction).not.toHaveValue('private-edit');
      },
    );
  }

  test('keeps edits open when tab storage is unavailable', async ({ page, context }) => {
    test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Hosted signup');
    await context.route('https://media.opengen.dev/**', (r) => r.abort());
    await context.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await context.route('**/auth/login?*', (r) => r.fulfill({ body: 'Fixture login' }));
    await page.addInitScript(() =>
      Object.defineProperty(window, 'sessionStorage', {
        get() {
          throw new Error('unavailable');
        },
      }),
    );
    await page.goto('/skills');
    await page.getByLabel('Creative direction').fill('edits stay here');
    const popup = page.waitForEvent('popup');
    await page
      .locator('#handoff')
      .getByRole('link', { name: /Sign up to connect/ })
      .click();
    const login = await popup;
    expect(login.url()).not.toContain('edits');
    await expect(page.getByLabel('Creative direction')).toHaveValue('edits stay here');
    await expect(page.getByText(/Return to this tab after signing in/)).toBeVisible();
    await login.close();
  });

  test('preserves the selected agent across OAuth redirect from the inline auth modal', async ({
    page,
  }) => {
    test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Hosted inline auth');
    await page.setViewportSize({ width: 1440, height: 900 });
    let signed = false;
    let oauthReturnTo = '';
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: signed
          ? {
              authenticated: true,
              oidcEnabled: true,
              workspaceId: 'ws-fixture',
              recoveryScope: 'tab',
              scopes: ['read', 'generate'],
              role: 'member',
            }
          : {
              authenticated: false,
              oidcEnabled: true,
              authProviders: {
                oidc: true,
                oidcLabel: 'Google',
                github: true,
                emailOtp: true,
              },
            },
      }),
    );
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/auth/login?*', async (r) => {
      const dest = new URL(r.request().url()).searchParams.get('returnTo')!;
      oauthReturnTo = dest;
      expect(dest).toContain('resume=');
      expect(dest).toMatch(/#handoff$/);
      await r.fulfill({
        json: {
          inline: true,
          actionToken: 'fixture-action-token',
          providers: {
            oidc: true,
            oidcLabel: 'Google',
            github: true,
            emailOtp: true,
          },
          googleHref: '/auth/start/google',
          githubHref: '/auth/start/github',
          embeddedWebview: null,
        },
      });
    });
    await page.route('**/auth/start/google', async (r) => {
      signed = true;
      await r.fulfill({ status: 302, headers: { location: oauthReturnTo } });
    });

    await page.goto('/skills/reverse-video');
    await page
      .locator('#handoff')
      .getByRole('link', { name: /Connect Grok free/ })
      .click();
    const modal = page.getByTestId('skills-inline-auth-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Sign in to connect Grok' })).toBeVisible();
    await modal.getByRole('button', { name: /Continue with Google/ }).click();

    await expect(page.locator('#handoff')).toHaveAttribute('data-state', 'setup');
    await expect(page.locator('#handoff').getByRole('button', { name: 'Grok' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(
      page.locator('#handoff').getByRole('link', { name: /Open Grok connectors/ }),
    ).toBeVisible();
  });
  test('offers the remix action immediately in the mobile comparison', async ({ page }) => {
    test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Hosted examples');
    await page.setViewportSize({ width: 360, height: 692 });
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await page.goto('/skills');
    await page.locator('#examples article:not([aria-hidden]) button').first().click();
    const viewer = page.getByRole('dialog');
    const name = await viewer.getAttribute('aria-label');
    await expect(viewer.getByRole('button', { name: 'Copy brief' })).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Play both', exact: true })).toBeVisible();
    const firstModalSignup = viewer.getByRole('link', { name: /Sign up free to remix/ });
    const firstHref = await firstModalSignup.getAttribute('href');
    expect(new URL(firstHref!, 'https://opengen.invalid').searchParams.get('returnTo')).toMatch(
      /example=[a-z0-9-]+#handoff$/,
    );
    await viewer.getByRole('button', { name: 'Next example' }).click();
    await expect(viewer).not.toHaveAttribute('aria-label', name!);
    await expect(firstModalSignup).not.toHaveAttribute('href', firstHref!);
    await viewer.getByRole('button', { name: 'Previous example' }).click();
    await expect(viewer).toHaveAttribute('aria-label', name!);
    await expect(firstModalSignup).toHaveAttribute('href', firstHref!);
    const remix = page.getByRole('button', { name: /Use in Reverse Video/ });
    await expect(remix).toBeInViewport({ ratio: 1 });
    await remix.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByLabel('Creative direction')).not.toHaveValue('');
    await expect(page.getByLabel('Source video URL')).toHaveValue(/^https:/);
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
    const copy = panel.getByRole('button', { name: /Copy (?:MCP prompt|prompt template)/ });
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
        await expect(
          panel.getByRole('button', { name: /Copy (?:MCP prompt|prompt template)/ }),
        ).toBeEnabled();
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
          if (width === 439) {
            const dockHeight = await page
              .locator('[aria-label="Brief actions"]')
              .evaluate((el) => Math.round(el.getBoundingClientRect().height));
            expect(dockHeight, `mobile dock fixed height in ${state}`).toBe(60);
          }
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
    await expect(page.locator('#examples [data-reel-row]')).toHaveCount(0);
    await expect(card.locator('img')).toHaveCount(2);
    await expect(card.getByRole('link', { name: /^Use example/ })).toHaveAttribute(
      'href',
      /#composer$/,
    );
    await page.getByRole('searchbox', { name: 'Search examples' }).fill('no-match-xyz-123');
    await expect(page.locator('main article')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await title.click();
    await expect(page.locator('main video[preload=none]')).toHaveCount(2);
    const hero = page.getByRole('region', { name: 'Video comparison' });
    const details = page.locator('main h1');
    await expect(hero).toBeVisible();
    expect((await hero.boundingBox())!.y + (await hero.boundingBox())!.height).toBeLessThanOrEqual(
      (await details.boundingBox())!.y,
    );
    const related = page.locator('#more-examples article').first();
    await expect(related.locator('img')).toHaveCount(2);
    await expect(related.getByRole('heading').getByRole('link')).not.toHaveAttribute('href', href!);
    await expect(related.getByRole('button')).toHaveAttribute('aria-haspopup', 'dialog');
    expect(media).toEqual([]);
    await page.getByRole('link', { name: 'Use in Reverse Video' }).click();
    await expect(page).toHaveURL(
      new RegExp('/skills\\?example=' + href!.split('/').pop() + '#composer$'),
    );
    await expect(
      page.locator('#handoff').getByRole('button', { name: /Copy (?:MCP prompt|prompt template)/ }),
    ).toBeEnabled();
    await expect(page.getByLabel('Source video URL')).toHaveValue(/^https:/);
    await expect(page.getByLabel('Creative direction')).not.toHaveValue('');
  });

  test('runs live browser clip inspection and shows inline 1-click connect for signed-in users', async ({
    page,
  }) => {
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: {
          authenticated: true,
          oidcEnabled: true,
          workspaceId: 'ws-inspect',
          recoveryScope: 'scope-inspect',
          scopes: ['read', 'generate'],
          role: 'member',
        },
      }),
    );
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    await page.route('**/api/assets', (r) =>
      r.fulfill({
        json: {
          assetKey: 'inputs/ws-inspect/00000000-0000-4000-8000-000000000001.mp4',
          state: 'ready',
        },
      }),
    );
    await page.route('**/api/media/inspect', (r) =>
      r.fulfill({
        json: {
          id: 'task-1',
          workspaceId: 'ws-inspect',
          kind: 'inspect',
          status: 'succeeded',
          idempotencyKey: 'k-1',
          createdAt: '2026-12-26T00:00:00Z',
          updatedAt: '2026-12-26T00:00:01Z',
          completedAt: '2026-12-26T00:00:01Z',
          result: {
            probe: {
              durationSeconds: 9.5,
              width: 1080,
              height: 1920,
              fps: 30,
              hasAudio: true,
            },
            shots: [
              {
                index: 0,
                startSeconds: 0,
                endSeconds: 4.5,
                durationSeconds: 4.5,
                midSeconds: 2.25,
              },
              {
                index: 1,
                startSeconds: 4.5,
                endSeconds: 9.5,
                durationSeconds: 5.0,
                midSeconds: 7.0,
              },
            ],
            beats: { bpm: 120, timestamps: [0.5, 1.0] },
          },
          outputs: [],
          error: null,
          telemetry: {
            wallMs: 800,
            outputSeconds: 9.5,
            mode: 'inspect',
            upstreamCostMicros: 0,
            billingMode: 'included-utility',
          },
        },
      }),
    );
    await page.route('**/v1/pricing/estimate/batch', (r) =>
      r.fulfill({
        json: {
          totalEstimatedCostMicros: 420_000,
          totalRecommendedMaxCostMicros: 500_000,
          unknownEstimateCount: 0,
          estimates: [
            {
              modelId: 'openai/gpt-image-2.5-flare',
              operation: 'text-to-image',
              selected: { estimatedCostMicros: 20_000 },
            },
            {
              modelId: 'bytedance/seedance-2.5',
              operation: 'image-to-video',
              selected: { estimatedCostMicros: 200_000 },
            },
            {
              modelId: 'bytedance/seedance-2.5',
              operation: 'image-to-video',
              selected: { estimatedCostMicros: 200_000 },
            },
          ],
        },
      }),
    );

    await page.goto('/skills/reverse-video');
    const panel = page.locator('#handoff');
    await expect(panel).toHaveAttribute('data-state', 'setup');
    await expect(panel.getByRole('link', { name: /Add to Claude/ })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Copy /mcp' })).toBeVisible();

    await page.getByLabel('Source video URL').fill('https://www.tiktok.com/@demo/video/123456');
    await page.getByRole('button', { name: 'Inspect clip free' }).click();
    await expect(page.locator('#composer')).toContainText('9.5s');
    await expect(page.locator('#composer')).toContainText('1080×1920');
    await expect(page.locator('#composer')).toContainText('2 shots');
    await expect(page.locator('#composer')).toContainText('≈$0.42');
    await expect(page.locator('#composer')).toContainText(
      'inputs/ws-inspect/00000000-0000-4000-8000-000000000001.mp4',
    );
  });

  test('fences inspected clip state on workspace switch and resumes pending inspect tasks without resubmitting', async ({
    page,
  }) => {
    let workspaceId = 'ws-alpha';
    let inspectPosts = 0;
    let taskPolls = 0;
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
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
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    await page.route('**/api/assets', (r) =>
      r.fulfill({
        json: {
          assetKey: `inputs/${workspaceId}/00000000-0000-4000-8000-000000000099.mp4`,
          state: 'ready',
        },
      }),
    );
    await page.route('**/api/media/inspect', (r) => {
      inspectPosts += 1;
      return r.fulfill({
        status: 202,
        json: {
          id: 'task-pending-1',
          workspaceId,
          kind: 'inspect',
          status: 'queued',
          idempotencyKey: r.request().headers()['idempotency-key'] ?? 'k',
          createdAt: '2026-12-26T00:00:00Z',
          updatedAt: '2026-12-26T00:00:00Z',
          completedAt: null,
          result: null,
          outputs: [],
          error: null,
          telemetry: {
            wallMs: null,
            outputSeconds: null,
            mode: 'inspect',
            upstreamCostMicros: null,
            billingMode: 'included-utility',
          },
        },
      });
    });
    await page.route('**/api/media/tasks/task-pending-1*', (r) => {
      taskPolls += 1;
      const done = taskPolls >= 5;
      return r.fulfill({
        json: {
          id: 'task-pending-1',
          workspaceId,
          kind: 'inspect',
          status: done ? 'succeeded' : 'running',
          idempotencyKey: 'k',
          createdAt: '2026-12-26T00:00:00Z',
          updatedAt: '2026-12-26T00:00:01Z',
          completedAt: done ? '2026-12-26T00:00:02Z' : null,
          result: done
            ? {
                probe: {
                  durationSeconds: 30,
                  width: 1080,
                  height: 1920,
                  fps: 30,
                  hasAudio: true,
                },
                shots: [
                  {
                    index: 0,
                    startSeconds: 0,
                    endSeconds: 30,
                    durationSeconds: 30,
                    midSeconds: 15,
                  },
                ],
              }
            : null,
          outputs: [],
          error: null,
          telemetry: {
            wallMs: done ? 1200 : null,
            outputSeconds: done ? 30 : null,
            mode: 'inspect',
            upstreamCostMicros: 0,
            billingMode: 'included-utility',
          },
        },
      });
    });
    await page.route('**/v1/pricing/estimate/batch', (r) =>
      r.fulfill({
        json: {
          totalEstimatedCostMicros: 900_000,
          totalRecommendedMaxCostMicros: 1_000_000,
          unknownEstimateCount: 0,
          estimates: [
            {
              modelId: 'bytedance/seedance-2.5',
              operation: 'image-to-video',
              selected: { estimatedCostMicros: 900_000 },
            },
          ],
        },
      }),
    );

    await page.goto('/skills/reverse-video');
    await expect(page.locator('#handoff')).toHaveAttribute('data-state', 'setup');
    await page.getByLabel('Source video URL').fill('https://www.tiktok.com/@demo/video/987654');
    await page.getByRole('button', { name: 'Inspect clip free' }).click();
    // Initial 4 polls still running -> keeps pending receipt and shows Check inspection status.
    const resumeBtn = page.getByRole('button', { name: 'Check inspection status' });
    await expect(resumeBtn).toBeVisible();
    expect(inspectPosts).toBe(1);
    expect(taskPolls).toBe(4);

    // Resuming polls the same task ID without submitting a second POST /api/media/inspect.
    await resumeBtn.click();
    await expect(page.locator('#composer')).toContainText('30.0s');
    await expect(page.locator('#composer')).toContainText('full 30.0s');
    await expect(page.locator('#composer')).toContainText(
      'inputs/ws-alpha/00000000-0000-4000-8000-000000000099.mp4',
    );
    expect(inspectPosts).toBe(1);

    // Switching workspaces immediately clears the previous account's private assetKey & breakdown.
    workspaceId = 'ws-beta';
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
    await expect(page.locator('#composer')).not.toContainText('inputs/ws-alpha/');
    await page.locator('#handoff summary').click();
    await expect(page.getByLabel('Generated MCP prompt')).not.toHaveValue(/inputs\/ws-alpha\//);
  });

  test('uploads and inspects a QuickTime MOV clip directly from the browser', async ({ page }) => {
    let putCount = 0;
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: {
          authenticated: true,
          oidcEnabled: true,
          workspaceId: 'ws-mov',
          recoveryScope: 'scope-mov',
          scopes: ['read', 'generate'],
          role: 'member',
        },
      }),
    );
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    await page.route('**/api/assets', (r) => {
      const body = r.request().postDataJSON() as { mediaType?: string; size?: number };
      expect(body.mediaType).toBe('video/quicktime');
      return r.fulfill({
        json: {
          key: 'inputs/ws-mov/00000000-0000-4000-8000-000000000055.mov',
          uploadUrl: 'https://uploads.opengen.invalid/put-mov',
          headers: { 'content-type': 'video/quicktime' },
        },
      });
    });
    await page.route('https://uploads.opengen.invalid/put-mov', (r) => {
      putCount += 1;
      return r.fulfill({ status: 200, body: '' });
    });
    await page.route('**/api/assets/complete', (r) =>
      r.fulfill({
        json: {
          assetKey: 'inputs/ws-mov/00000000-0000-4000-8000-000000000055.mov',
          state: 'ready',
          mediaType: 'video/quicktime',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      }),
    );
    await page.route('**/api/media/inspect', (r) =>
      r.fulfill({
        json: {
          id: 'task-mov-1',
          workspaceId: 'ws-mov',
          kind: 'inspect',
          status: 'succeeded',
          idempotencyKey: 'k-mov',
          createdAt: '2026-12-26T00:00:00Z',
          updatedAt: '2026-12-26T00:00:01Z',
          completedAt: '2026-12-26T00:00:01Z',
          result: {
            probe: {
              durationSeconds: 8.2,
              width: 1080,
              height: 1920,
              fps: 60,
              hasAudio: true,
            },
            shots: [
              {
                index: 0,
                startSeconds: 0,
                endSeconds: 8.2,
                durationSeconds: 8.2,
                midSeconds: 4.1,
              },
            ],
          },
          outputs: [],
          error: null,
          telemetry: {
            wallMs: 600,
            outputSeconds: 8.2,
            mode: 'inspect',
            upstreamCostMicros: 0,
            billingMode: 'included-utility',
          },
        },
      }),
    );
    await page.route('**/v1/pricing/estimate/batch', (r) =>
      r.fulfill({
        json: {
          totalEstimatedCostMicros: 260_000,
          totalRecommendedMaxCostMicros: 300_000,
          unknownEstimateCount: 0,
          estimates: [
            {
              modelId: 'bytedance/seedance-2.5',
              operation: 'image-to-video',
              selected: { estimatedCostMicros: 260_000 },
            },
          ],
        },
      }),
    );

    await page.goto('/skills/reverse-video');
    await expect(page.locator('#handoff')).toHaveAttribute('data-state', 'setup');
    await page
      .locator('input[type="file"][aria-label="Upload reference video clip"]')
      .setInputFiles({
        name: 'iphone-demo.mov',
        mimeType: 'video/quicktime',
        buffer: Buffer.from('000000146674797071742020', 'hex'),
      });
    await expect(page.locator('#composer')).toContainText('Inspected · iphone-demo.mov');
    await expect(page.locator('#composer')).toContainText('8.2s');
    await expect(page.locator('#composer')).toContainText(
      'inputs/ws-mov/00000000-0000-4000-8000-000000000055.mov',
    );
    await page.locator('#handoff summary').click();
    await expect(page.getByLabel('Generated MCP prompt')).toHaveValue(
      /media_task_get\(id="task-mov-1"\)/,
    );
    expect(putCount).toBe(1);

    // Selecting a replacement upload that fails clears the previous clip summary immediately so
    // copying the prompt cannot reference the earlier assetKey or task ID.
    await page.route('**/api/assets', (r) =>
      r.fulfill({ status: 500, json: { error: 'Upload prepare failed' } }),
    );
    await page
      .locator('input[type="file"][aria-label="Upload reference video clip"]')
      .setInputFiles({
        name: 'replacement.mov',
        mimeType: 'video/quicktime',
        buffer: Buffer.from('000000146674797071742020', 'hex'),
      });
    await expect(page.locator('#composer [role="alert"]')).toContainText('Upload prepare failed');
    await expect(page.locator('#composer')).not.toContainText(
      '00000000-0000-4000-8000-000000000055.mov',
    );
    await expect(page.getByLabel('Generated MCP prompt')).not.toHaveValue(
      /task-mov-1|00000000-0000-4000-8000-000000000055\.mov/,
    );
  });

  test('offers a mobile Playground prefill bridge on phone viewports', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await page.route('**/playground*', (r) => r.fulfill({ body: 'Playground fixture' }));
    await page.goto('/skills/reverse-video');
    await page.getByLabel('Creative direction').fill('Midnight neon coffee launch');
    const tryFrames = page.getByRole('button', { name: /Try 2 free preview frames/ });
    await expect(tryFrames).toBeVisible();
    await tryFrames.click();
    await expect(page).toHaveURL(
      /\/playground\?model=kling%2Fkling-image-4\.0&operation=text-to-image&route=kling-ap-southeast-1%2Fkling-kling-image-4\.0/,
    );
    const raw = await page.evaluate(() =>
      sessionStorage.getItem('opengen.playground.v1:prompt-prefill'),
    );
    expect(raw).toContain('Midnight neon coffee launch');
    expect(raw).toContain('kling/kling-image-4.0');
    expect(raw).toContain('kling-ap-southeast-1/kling-kling-image-4.0');
    expect(raw).toContain('reverse-video-preview');
  });

  test('translates opaque input_preparation_failed URL inspect errors and offers retry, upload, sample, and free preview recovery', async ({
    page,
  }) => {
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: {
          authenticated: true,
          oidcEnabled: true,
          workspaceId: 'ws-inspect-recover',
          recoveryScope: 'scope-inspect-recover',
          scopes: ['read', 'generate'],
          role: 'owner',
        },
      }),
    );
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/api/assets', (r) =>
      r.fulfill({
        status: 422,
        json: {
          error: {
            code: 'input_preparation_failed',
            message: 'Input preparation failed. No generation was admitted.',
          },
        },
      }),
    );

    await page.goto('/skills/reverse-video');
    await page
      .getByLabel('Source video URL or social post link')
      .fill('https://www.youtube.com/watch?v=jNQXAC9IVRw');
    await page.getByRole('button', { name: 'Inspect clip free' }).click();

    const alert = page.locator('#composer [role="alert"]');
    await expect(alert).toContainText('Could not download this video link automatically');
    await expect(alert).not.toContainText('No generation was admitted');
    await expect(alert.getByRole('button', { name: /Upload video file/ })).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Retry link' })).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Try 2 free preview frames' })).toBeVisible();
  });

  test('inspects built-in sample clips via direct hosted MP4 instead of social post URL and offers two-option top-up on funded_workspace_required', async ({
    page,
  }) => {
    const assetRequests: Array<{ url?: string; source?: string }> = [];
    let forceFundedError = false;
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: {
          authenticated: true,
          oidcEnabled: true,
          workspaceId: 'ws-skills-sample',
          recoveryScope: 'scope-skills-sample',
          scopes: ['read', 'generate'],
          role: 'owner',
        },
      }),
    );
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/api/assets', async (r) => {
      const payload = r.request().postDataJSON() as { url?: string; source?: string };
      assetRequests.push(payload);
      if (forceFundedError) {
        await r.fulfill({
          status: 402,
          json: {
            error: {
              code: 'funded_workspace_required',
              message:
                'You have used your 2 free social video link previews. Add workspace credit to unlock social URL import.',
            },
          },
        });
        return;
      }
      await r.fulfill({
        json: {
          assetKey: 'inputs/ws-skills-sample/00000000-0000-4000-8000-000000000099.mp4',
          state: 'ready',
        },
      });
    });
    await page.route('**/api/media/inspect', (r) =>
      r.fulfill({
        json: {
          id: 'task-sample-1',
          workspaceId: 'ws-skills-sample',
          kind: 'inspect',
          status: 'succeeded',
          idempotencyKey: 'k-sample-1',
          createdAt: '2026-12-30T00:00:00Z',
          updatedAt: '2026-12-30T00:00:01Z',
          completedAt: '2026-12-30T00:00:01Z',
          result: {
            probe: {
              durationSeconds: 8.0,
              width: 1080,
              height: 1920,
              fps: 30,
              hasAudio: true,
            },
            shots: [
              {
                index: 0,
                startSeconds: 0,
                endSeconds: 8.0,
                durationSeconds: 8.0,
                midSeconds: 4.0,
              },
            ],
          },
          outputs: [],
          error: null,
          telemetry: {
            wallMs: 500,
            outputSeconds: 8.0,
            mode: 'inspect',
            upstreamCostMicros: 0,
            billingMode: 'included-utility',
          },
        },
      }),
    );

    await page.goto('/skills/reverse-video');
    forceFundedError = true;
    await page
      .getByLabel('Source video URL or social post link')
      .fill('https://www.tiktok.com/@demo/video/987654');
    await page.getByRole('button', { name: 'Inspect clip free' }).click();

    const alert = page.locator('#composer [role="alert"]');
    await expect(alert).toContainText('2 free social video link previews');
    if (process.env.OPENGEN_EDITION === 'ee') {
      await expect(alert.getByTestId('skills-error-quick-topup-cta')).toHaveText('Pay $5');
      const chooseOther = alert.getByTestId('skills-error-choose-amount-cta');
      await expect(chooseOther).toHaveText('Choose other amount');
      await expect(chooseOther).toHaveAttribute(
        'href',
        /\/billing\?topup=1&returnTo=%2Fskills%2Freverse-video%23composer/,
      );
      const trySample = alert.getByRole('button', { name: 'Try a sample clip' });
      await expect(trySample).toBeVisible();
      forceFundedError = false;
      await trySample.click();
      await page.getByRole('button', { name: 'Inspect clip free' }).click();
      await expect(page.locator('#composer')).toContainText('8.0s');
      expect(assetRequests.at(-1)?.url).toMatch(/\.mp4(?:$|\?)/);
      expect(assetRequests.at(-1)?.url).not.toMatch(
        /tiktok\.com|x\.com|instagram\.com|youtube\.com/i,
      );
    }
  });

  for (const [label, viewport] of [
    ['desktop', { width: 1470, height: 993 }],
    ['mobile', { width: 390, height: 844 }],
  ] as const) {
    test(
      'keeps header balance width stable during delayed balance checks and preloads MCP tools on ' +
        label,
      async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.route('https://media.opengen.dev/**', (r) => r.abort());
        let releaseBalance!: () => void;
        const balanceGate = new Promise<void>((resolve) => {
          releaseBalance = resolve;
        });
        await page.route('**/api/session', (r) =>
          r.fulfill({
            json: {
              authenticated: true,
              oidcEnabled: true,
              workspaceId: 'ws-balance-cls',
              recoveryScope: 'scope-balance-cls',
              scopes: ['read', 'generate'],
              role: 'member',
            },
          }),
        );
        await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
        await page.route('**/api/balance', async (r) => {
          await balanceGate;
          await r.fulfill({ json: { availableMicros: 5_000_000, reservedMicros: 0 } });
        });

        await page.goto('/skills/reverse-video');
        if (process.env.OPENGEN_EDITION === 'ee') {
          const balanceLink = page.getByTestId('header-balance');
          await expect(balanceLink).toContainText('…');
          await page.evaluate(() => document.fonts.ready);
          const beforeBox = await balanceLink.boundingBox();
          const beforeActionsBox = await page.locator('.header-actions').boundingBox();
          releaseBalance();
          await expect(balanceLink).toContainText('$5.00');
          const afterBox = await balanceLink.boundingBox();
          const afterActionsBox = await page.locator('.header-actions').boundingBox();
          expect(Math.abs(afterBox!.width - beforeBox!.width)).toBeLessThan(1);
          expect(Math.abs(afterActionsBox!.x - beforeActionsBox!.x)).toBeLessThan(1);
        } else {
          releaseBalance();
        }

        const summary = page.locator('#workflow details > summary');
        await summary.hover();
        await summary.click();
        await expect(page.getByText('How your assistant executes it')).toBeVisible();
      },
    );
  }

  test('toggles comparison playback when clicking directly on either video', async ({ page }) => {
    test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Requires hosted comparison examples');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    await page.addInitScript(() => {
      const log: string[] = [];
      const pausedState = new WeakMap<HTMLMediaElement, boolean>();
      (window as Window & { __videoCalls?: string[] }).__videoCalls = log;
      Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
        configurable: true,
        get() {
          return 4;
        },
      });
      Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
        configurable: true,
        get() {
          return 6;
        },
      });
      Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
        configurable: true,
        get() {
          return pausedState.get(this) ?? true;
        },
      });
      Object.defineProperty(HTMLMediaElement.prototype, 'play', {
        configurable: true,
        value() {
          pausedState.set(this, false);
          log.push('play');
          return Promise.resolve();
        },
      });
      Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
        configurable: true,
        value() {
          pausedState.set(this, true);
          log.push('pause');
        },
      });
    });
    await page.goto('/skills/reverse-video');
    await page.locator('#examples article:not([aria-hidden]) button').first().click();
    const dialog = page.getByRole('dialog');
    const videos = dialog.locator('video');
    await expect(videos).toHaveCount(2);
    await expect(videos.first()).toHaveAttribute('data-interactive', 'true');
    const playButton = dialog.getByRole('button', { name: 'Play both', exact: true });
    await expect(playButton).toBeEnabled();
    const beforePlayCalls = await page.evaluate(
      () => (window as Window & { __videoCalls?: string[] }).__videoCalls?.length ?? 0,
    );
    await videos.nth(1).click();
    await expect(dialog.getByRole('button', { name: 'Pause both', exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          (offset) =>
            ((window as Window & { __videoCalls?: string[] }).__videoCalls ?? []).slice(offset),
          beforePlayCalls,
        ),
      )
      .toEqual(['play', 'play']);

    const beforePauseCalls = await page.evaluate(
      () => (window as Window & { __videoCalls?: string[] }).__videoCalls?.length ?? 0,
    );
    await videos.nth(0).click();
    await expect(playButton).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          (offset) =>
            ((window as Window & { __videoCalls?: string[] }).__videoCalls ?? []).slice(offset),
          beforePauseCalls,
        ),
      )
      .toEqual(['pause', 'pause']);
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
      await page.route('https://media.opengen.dev/**', async (r) => {
        // Exercise the production CDN filenames using the local reviewed loop fixtures.
        const match = /^\/skills\/reverse-video\/(v\d+)\/([a-z0-9-]+)\/preview\.mp4$/.exec(
          new URL(r.request().url()).pathname,
        );
        if (!match) return r.abort();
        const url = new URL(
          '/curated-examples/skill-' + match[1] + '-' + match[2] + '.mp4',
          page.url(),
        );
        const response = await page.request.get(url.href);
        await r.fulfill({ response });
      });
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
      await expect
        .poll(
          async () => {
            const [nextTop, nextBottom] = await positions();
            return (
              nextTop !== undefined &&
              nextBottom !== undefined &&
              nextTop > paused[0]! &&
              nextBottom > paused[1]! &&
              nextTop === nextBottom
            );
          },
          { timeout: 10000 },
        )
        .toBe(true);
      await page.getByRole('link', { name: /View more/ }).click();
      const gallery = page.locator('#examples article video').first();
      await expect(gallery).toBeVisible();
      const grid = page.locator('#examples [data-hub]');
      const sizeOf = (aspect: string) =>
        grid
          .locator('article[data-aspect="' + aspect + '"]')
          .first()
          .evaluate((el) => {
            const { width, height } = el.getBoundingClientRect();
            return { width, height };
          });
      const portrait = await sizeOf('9:16');
      const square = await sizeOf('1:1');
      const landscape = await sizeOf('16:9');
      expect(portrait.width).toBeGreaterThanOrEqual(350);
      expect(portrait.width).toBeLessThanOrEqual(540);
      expect(portrait.height).toBeGreaterThanOrEqual(330);
      expect(portrait.height).toBeLessThanOrEqual(504);
      expect(portrait.height).toBeGreaterThan(square.height);
      const gridWidth = await grid.evaluate((el) => el.getBoundingClientRect().width);
      const occupied = (count: number) => count * portrait.width + (count - 1) * 6;
      expect(Math.abs(occupied(phone ? 1 : 3) - gridWidth)).toBeLessThan(1);
      expect(Math.abs(square.width - portrait.width)).toBeLessThan(1);
      expect(Math.abs(landscape.width - occupied(phone ? 1 : 2))).toBeLessThan(1);
      // Check every shape with real content, including the portrait cards below the fold.
      const overlays = await grid.locator('article').evaluateAll((cards) =>
        cards.map((card) => {
          const area = card.querySelector('button')!.getBoundingClientRect();
          const title = card.querySelector('h3')!;
          const facts = title.nextElementSibling as HTMLElement;
          const action = card.querySelector<HTMLAnchorElement>('a[aria-label^="Use example"]')!;
          const info = facts.getBoundingClientRect();
          const cta = action.getBoundingClientRect();
          return {
            meta: facts.textContent,
            label: action.innerText,
            overlaps: info.right > cta.left || title.getBoundingClientRect().right > cta.left,
            bottom: area.bottom - info.bottom,
            right: area.right - cta.right,
          };
        }),
      );
      for (const overlay of overlays) {
        expect(overlay.meta).toMatch(/@.+· .+s · \d+ shots?/);
        expect(overlay.label).toMatch(/Use example\s*→/);
        expect(overlay.overlaps).toBe(false);
        expect(overlay.bottom).toBeGreaterThanOrEqual(0);
        expect(overlay.bottom).toBeLessThan(16);
        expect(overlay.right).toBeGreaterThanOrEqual(0);
        expect(overlay.right).toBeLessThan(16);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        phone ? 390 : 1440,
      );
      await pause.click();
      await expect(gallery).toHaveCount(0);
      await page.getByRole('button', { name: 'Replicas' }).click();
      expect(await sizeOf('9:16')).toEqual(portrait);
      await expect(play).toBeVisible();
      await expect(gallery).toHaveCount(0);
      await play.click();
      await expect(gallery).toBeVisible();
    });
  });
}
