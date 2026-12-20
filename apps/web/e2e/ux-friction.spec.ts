import { expect, test } from '@playwright/test';

const isOss = process.env.OPENGEN_EDITION === 'oss';

test.describe('UX friction regressions (/skills, /contact, /playground, /bytedance/seedance-2.6)', () => {
  test('/skills Reverse Video picker navigates to detail page and opens skill switcher menu there', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/skills');

    const hubPicker = page.getByRole('link', { name: 'Open Reverse Video MCP skill details' });
    await expect(hubPicker).toBeVisible();
    await expect(hubPicker).toContainText('Reverse Video');
    await hubPicker.click();

    await expect(page).toHaveURL(/\/skills\/reverse-video$/);
    const detailPicker = page.getByRole('button', {
      name: 'Skill: Reverse Video. Open skill switcher',
    });
    await expect(detailPicker).toBeVisible();
    await detailPicker.click();

    const menu = page.getByRole('menu', { name: 'Published MCP skills' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /All MCP Skills/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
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
