import { expect, test } from '@playwright/test';

const isOss = process.env.OPENGEN_EDITION === 'oss';

test.describe('UX friction regressions (/skills, /contact, /playground, /bytedance/seedance-2.6)', () => {
  test('/skills and the dedicated Reverse Video URL show the same workflow', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
    );
    const main = page.getByRole('main');
    const inspect = async (path: string) => {
      expect(new URL(page.url()).pathname).toBe(path);
      const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
      expect(new URL(canonical!).pathname).toBe(path);
      await expect(main.getByRole('heading', { level: 1 })).toHaveText(
        'Remix a video with your AI agent.',
      );
      await expect(main.getByRole('button', { name: 'Copy short link' })).toBeEnabled();
      await expect(main.getByRole('link', { name: /Page as Markdown/ })).toHaveAttribute(
        'href',
        path + '.md',
      );
      await expect(main.getByLabel('Source video URL')).toHaveValue('');
      await expect(main.getByLabel('Creative direction')).toHaveValue('');
      await expect(main.locator('#handoff')).toHaveAttribute('data-state', 'guest');
      await expect(main.getByRole('group', { name: 'Upfront spend ceiling' })).toHaveCount(0);
      if (!isOss) {
        await expect(main.getByRole('link', { name: /View more/ })).toHaveAttribute(
          'href',
          '/skills/reverse-video/examples',
        );
        await expect(
          main.locator('#handoff').getByRole('link', { name: /Sign up to connect/ }),
        ).toHaveAttribute('href', '/auth/login?returnTo=' + encodeURIComponent(path + '#composer'));
      }
      return main.innerText();
    };
    await page.goto('/skills');
    const hub = await inspect('/skills');
    await main.getByRole('link', { name: 'Open Reverse Video MCP skill details' }).click();
    await expect(page).toHaveURL(/\/skills\/reverse-video$/);
    expect(await inspect('/skills/reverse-video')).toEqual(hub);
    await main.getByRole('link', { name: 'MCP Skills', exact: true }).click();
    await expect(page).toHaveURL(/\/skills$/);
  });

  test('/contact provides working email copy actions, current-page breadcrumb, and feedback CTA', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/contact');

    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]'),
    ).toHaveText('Contact');

    if (!isOss) {
      const supportCard = page.locator('article', { hasText: 'Technical support & billing' });
      const copyBtn = supportCard.getByRole('button', {
        name: 'Copy support@opengen.dev',
        exact: true,
      });
      await expect(copyBtn).toBeVisible();
      await copyBtn.click();
      await expect(supportCard.getByRole('button', { name: 'Copied' })).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Copy legal@opengen.dev', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: /Open feedback form/ })).toHaveAttribute(
        'href',
        '/feedback',
      );
    }
  });

  test('/playground and /bytedance/seedance-2.6 protect native video controls and range sliders from false dead clicks', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/bytedance/seedance-2.6#examples');
    const section = page.locator('#examples');
    await section
      .locator('article')
      .first()
      .getByRole('button', { name: /View prompt/ })
      .click();
    const dialog = section.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const dialogVideo = dialog.locator('video');
    await expect(dialogVideo).toHaveClass(/ph-no-deadclick/);
    await expect(dialogVideo).toHaveAttribute('data-playing', /^(true|false)$/);
    await page.keyboard.press('Escape');

    await page.goto('/playground?model=bytedance/seedance-2.6');
    const durationSlider = page.getByRole('slider', { name: /Duration slider/i });
    if ((await durationSlider.count()) > 0) {
      await expect(durationSlider.first()).toHaveClass(/ph-no-deadclick/);
    }
    const activeOp = page
      .getByRole('group', { name: 'Operation' })
      .locator('button[aria-pressed="true"]');
    await expect(activeOp).toHaveClass(/ph-no-deadclick/);
  });

  test('/models makes multi-variant series summary headers clickable without blocking provider links', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1080, height: 720 });
    await page.goto('/models');
    const series = page.locator('section.model-series-group.has-variants').first();
    await expect(series).toBeVisible();
    const expectedHref = await series.locator('a.model-series-primary-link').getAttribute('href');
    expect(expectedHref).toBeTruthy();

    // Tapping the route-stat area inside .model-series-summary navigates via the stretched link.
    const routeStat = series.locator('.model-series-summary .model-directory-route-stat');
    await routeStat.scrollIntoViewIfNeeded();
    const box = await routeStat.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(page).toHaveURL(new RegExp(expectedHref!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    // Going back and clicking the provider link in .model-series-kicker still goes to the provider page.
    await page.goto('/models');
    const providerLink = page
      .locator('section.model-series-group.has-variants .model-series-kicker a')
      .first();
    const providerHref = await providerLink.getAttribute('href');
    expect(providerHref).toBeTruthy();
    await providerLink.click();
    await expect(page).toHaveURL(new RegExp(providerHref!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });

  test('/skills/reverse-video shows inline handoff error and 1-click chat-attachment recovery when Copy MCP prompt is clicked with an empty URL', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('https://media.opengen.dev/**', (r) => r.abort());
    await page.route('**/api/session', (r) =>
      r.fulfill({
        json: {
          authenticated: true,
          oidcEnabled: true,
          workspaceId: 'ws-handoff',
          recoveryScope: 'scope-handoff',
          scopes: ['read', 'generate'],
          role: 'member',
        },
      }),
    );
    await page.route('**/api/balance', (r) =>
      r.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
    );
    await page.route('**/api/oauth/grants', (r) => r.fulfill({ json: { data: [] } }));
    const writes: string[] = [];
    await page.exposeFunction('recordSkillCopy', (text: string) => writes.push(text));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (text: string) =>
            (
              window as Window & { recordSkillCopy?: (s: string) => Promise<number> }
            ).recordSkillCopy?.(text),
        },
      }),
    );

    await page.setViewportSize({ width: 980, height: 900 });
    await page.goto('/skills/reverse-video');
    const handoff = page.locator('#handoff');
    const copyBtn = handoff.getByRole('button', { name: 'Copy MCP prompt' });
    await expect(copyBtn).toBeEnabled();

    await copyBtn.click();
    const handoffError = handoff.getByTestId('handoff-copy-error');
    await expect(handoffError).toBeVisible();
    await expect(handoffError).toHaveAttribute('data-attempt', '1');

    // A repeat click mutates the attempt counter instead of silently no-oping as a dead click.
    await copyBtn.click();
    await expect(handoffError).toHaveAttribute('data-attempt', '2');
    expect(writes).toHaveLength(0);

    // Recovering directly from #handoff via "Attach clip in chat" preserves keyboard focus on Copy MCP prompt and lets it succeed immediately.
    await handoffError.getByRole('button', { name: 'Attach clip in chat' }).click();
    await expect(handoffError).toHaveCount(0);
    await expect(copyBtn).toBeFocused();
    await copyBtn.click();
    await expect(handoff.getByRole('button', { name: /Copied/ })).toBeVisible();
    expect(writes).toHaveLength(1);
  });
});
