import { expect, test } from '@playwright/test';

const url = '/bytedance/seedance-2.6';

test('model examples wait for visibility, reveal prompts and pause behind the dialog', async ({
  page,
}) => {
  const videos: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.mp4')) videos.push(request.url());
  });
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(url);
  const section = page.locator('#examples');
  const toggle = section.getByRole('switch', { name: 'Autoplay' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(section).not.toBeInViewport();
  expect(videos).toEqual([]);
  const card = section.locator('article').first();
  const clip = card.locator('video');
  await expect(clip).toHaveAttribute('preload', 'none');
  await section.evaluate((node) => node.scrollIntoView({ behavior: 'instant' }));
  await expect(clip).toHaveJSProperty('paused', false);
  await expect(clip).toHaveJSProperty('muted', true);
  await expect(clip).toHaveJSProperty('loop', true);
  await expect(card.locator('p')).toHaveCSS('opacity', '0');
  const cover = card.getByRole('button', { name: /View prompt/ });
  await cover.hover();
  await expect(card.locator('p')).toHaveCSS('opacity', '1');
  await cover.click();
  const dialog = section.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  await expect(dialog.getByRole('link')).not.toHaveCount(0);
  const playground = card.getByRole('link', { name: /Try in Playground/ });
  const href = (await playground.getAttribute('href'))!;
  expect(href).toContain('&example=');
  expect(href).not.toContain('prompt=');
  await expect(dialog.getByRole('link', { name: /Try in Playground/ })).toHaveAttribute(
    'href',
    href,
  );
  await expect
    .poll(() =>
      section
        .locator('article video')
        .evaluateAll((nodes) => nodes.every((v) => (v as HTMLVideoElement).paused)),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(clip).toHaveJSProperty('paused', false);
  await toggle.click();
  await expect(clip).toHaveJSProperty('paused', true);
  await toggle.click();
  await expect(clip).toHaveJSProperty('paused', false);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(clip).toHaveJSProperty('paused', true);
});

test('phone prompts appear only in the dialog and survive the Playground handoff', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(url + '#examples');
  const section = page.locator('#examples');
  const card = section.locator('article').first();
  await expect(section.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await expect(card.locator('video')).toHaveJSProperty('paused', true);
  await expect(section.locator('article p:visible')).toHaveCount(0);
  await expect(section.getByRole('button', { name: /Show more|Show less/ })).toHaveCount(0);
  await expect(section.locator('article h3')).toHaveCount(0);
  const model = card.getByText('Seedance 2.6', { exact: true });
  await expect(model).toBeVisible();
  const bounds = await card.locator('video').boundingBox();
  const label = await model.boundingBox();
  expect(label!.y).toBeGreaterThanOrEqual(bounds!.y);
  expect(label!.y + label!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height);
  expect(label!.x).toBeGreaterThanOrEqual(bounds!.x);
  expect(label!.x + label!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
  await card.getByRole('button', { name: /View prompt/ }).click();
  const dialog = section.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  await expect(dialog.getByRole('heading')).toBeVisible();
  await expect(dialog.locator('p')).toBeVisible();
  const text = await dialog.locator('p').innerText();
  expect(text.length).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(section.locator('article p:visible')).toHaveCount(0);
  // The Playground drops example= from its address once it has loaded, so watch for it from the click.
  const opened = page.waitForURL(/\/playground\?.*example=/, { waitUntil: 'commit' });
  await card.getByRole('link', { name: /Try in Playground/ }).click();
  await opened;
  await expect(page.locator('textarea[name="prompt"]')).toHaveValue(text);
});
