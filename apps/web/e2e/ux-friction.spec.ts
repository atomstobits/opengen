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
});
