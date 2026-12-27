import { expect, test, type Locator, type Page } from '@playwright/test';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Job } from '@media-router/contracts';

// Synthetic session and jobs only. Nothing here reaches a provider or is billed.
const video = '/playground?model=bytedance%2Fseedance-2.6&operation=text-to-video';
const narrow = [
  { width: 375, height: 812 },
  { width: 430, height: 932 },
  { width: 760, height: 1024 },
];

async function signedOut(page: Page) {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.route('**/v1/generations', (route) => route.abort());
}

async function signedIn(page: Page) {
  let authenticated = true;
  await page.route('**/api/session', (route) => {
    if (route.request().method() === 'DELETE') authenticated = false;
    return route.fulfill({
      json: {
        authenticated,
        workspaceId: 'fixture-workspace-a',
        recoveryScope: 'fixture-identity-a',
        scopes: ['read', 'generate'],
        oidcEnabled: false,
        byokDeploymentIds: [],
      },
    });
  });
  await page.route('**/api/generations**', (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ status: 404, json: {} });
    const input = route.request().postDataJSON() as GenerateInput;
    const selected =
      catalog.routes.find((entry) => entry.id === input.routeId) ??
      catalog.routes.find((entry) => entry.modelId === input.modelId)!;
    const job: Job = {
      id: 'fixture-job-a',
      workspaceId: 'fixture-workspace-a',
      status: 'succeeded',
      input,
      routeId: selected.id,
      deploymentId: selected.deploymentId,
      upstreamId: null,
      outputs: [
        {
          url: 'https://owned.example/private/fixture-output.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      ],
      error: null,
      createdAt: '2026-11-04T00:00:00.000Z',
      updatedAt: '2026-11-04T00:00:00.000Z',
      reservedMicros: 10000,
      settledMicros: 10000,
      attemptCount: 1,
      deliveryStatus: 'available',
    };
    return route.fulfill({ json: job });
  });
  await page.route('https://owned.example/**', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZrJQAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
}

const row = (page: Page) => page.getByTestId('playground-example-row');
const prompt = (page: Page) => page.locator('textarea[name="prompt"]');
const panes = (page: Page) => page.getByRole('group', { name: 'Studio pane' });
const generate = (page: Page) => page.getByRole('button', { name: 'Generate', exact: true });

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

async function expectNoSidewaysScroll(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
}

for (const viewport of narrow) {
  test(`whole examples stand between the modes and the prompt at ${viewport.width}px`, async ({
    page,
  }) => {
    await signedOut(page);
    const videoRequests: string[] = [];
    page.on('request', (request) => {
      if (/\.(mp4|webm)(\?|$)/.test(request.url())) videoRequests.push(request.url());
    });
    await page.setViewportSize(viewport);
    await page.goto(video);
    await expect(row(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Prompt ideas', exact: true })).toBeHidden();
    await expect(page.getByTestId('playground-gallery')).toBeHidden();
    await expect(panes(page)).toHaveCount(0);

    const modes = await box(page.getByRole('group', { name: 'Operation' }));
    const cards = await box(row(page));
    const field = await box(prompt(page));
    expect(cards.y).toBeGreaterThanOrEqual(modes.y + modes.height);
    expect(field.y).toBeGreaterThanOrEqual(cards.y + cards.height);

    const picture = row(page).getByRole('button').first().locator('img').first();
    await expect(picture).toHaveCSS('object-fit', 'contain');
    await expectNoSidewaysScroll(page, viewport.width);
    expect(videoRequests).toEqual([]);

    // The video loads only after a tap.
    await row(page).getByRole('button').first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('video')).toBeVisible();
    await expect(dialog.locator('video')).toHaveJSProperty('muted', true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // The wide-screen gallery is in the page but hidden. Its video must neither load nor play.
    await expect(page.locator('video:visible')).toHaveCount(0);
    expect(
      await page
        .locator('video')
        .evaluateAll((all) => all.every((v) => (v as HTMLVideoElement).paused)),
    ).toBe(true);
    expect(new Set(videoRequests).size).toBe(1);
    await row(page).getByRole('button').first().click();
    await dialog.getByRole('button', { name: 'Use prompt' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(prompt(page)).not.toHaveValue('');
    await expect(prompt(page)).toBeFocused();
  });

  test(`controls are easy to tap and nothing is cut off at ${viewport.width}px`, async ({
    page,
  }) => {
    await signedOut(page);
    await page.setViewportSize(viewport);
    await page.goto(video);
    const modes = page.locator('[data-operation]');
    const count = await modes.count();
    expect(count).toBeGreaterThan(3);
    const first = await box(modes.first());
    for (let index = 0; index < count; index++) {
      const mode = modes.nth(index);
      const bounds = await box(mode);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.y).toBe(first.y);
      const cut = await mode.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(cut).toBeLessThanOrEqual(0);
    }
    await expect(page.locator('[data-operation-help]:visible')).toHaveCount(1);
    await expect(page.locator('[data-operation-help="text-to-video"]')).toBeVisible();
    for (const tab of ['Playground', 'MCP & API'])
      expect(
        (await box(page.getByRole('tab', { name: tab, exact: true }))).height,
      ).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole('button', { name: 'Copy link', exact: true })).toBeVisible();

    // The form tools stand below the settings.
    const json = page.getByRole('button', { name: 'JSON', exact: true });
    await expect(json).toHaveCount(1);
    expect((await box(json)).y).toBeGreaterThan((await box(prompt(page))).y);
    await expectNoSidewaysScroll(page, viewport.width);
  });

  test(`the price and the main button stay on screen at ${viewport.width}px`, async ({ page }) => {
    await signedOut(page);
    await page.setViewportSize(viewport);
    await page.goto(video);
    const price = page.getByRole('button', { name: 'Compare providers', exact: true });
    const action = page.getByTestId('playground-signin-cta');
    await expect(price).toBeInViewport({ ratio: 1 });
    await expect(action).toBeInViewport({ ratio: 1 });
    // The bar must not hide the end of the page.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(action).toBeInViewport({ ratio: 1 });
    const reset = await box(page.getByRole('button', { name: 'Reset', exact: true }));
    expect(reset.y + reset.height).toBeLessThanOrEqual((await box(price)).y);
  });
}

for (const { width, height } of narrow)
  test(`a model without its own example shows only ideas, inside the page, at ${width}px`, async ({
    page,
  }) => {
    await signedOut(page);
    await page.setViewportSize({ width, height });
    await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
    await expect(row(page)).toBeVisible();
    await expect(row(page)).not.toContainText('Made with');
    await expect(row(page)).toContainText('Ideas from other models');
    await expectNoSidewaysScroll(page, width);

    // The rest of the ideas open from the end of the row, also while the JSON editor is open.
    await page.getByRole('button', { name: 'JSON', exact: true }).click();
    await row(page)
      .getByRole('button', { name: /^See all \d+$/ })
      .click();
    await expect(page.getByRole('dialog', { name: 'Prompt ideas' })).toBeVisible();
  });

test('a phone shows the prompt without scrolling', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(video);
  await expect(row(page)).toBeVisible();
  expect((await box(prompt(page))).y).toBeLessThanOrEqual(440);
});

for (const [width, session] of [
  [375, signedIn],
  [360, signedIn],
  [320, signedOut],
  [320, signedIn],
] as const) {
  test(`the header fits at ${width}px for a ${session === signedIn ? 'signed-in' : 'new'} visitor`, async ({
    page,
  }) => {
    await session(page);
    await page.setViewportSize({ width, height: 740 });
    await page.goto(video);
    await expect(row(page)).toBeVisible();
    const copy = page.getByRole('button', { name: 'Copy link', exact: true });
    await expect(copy).toBeInViewport({ ratio: 1 });
    if (session === signedIn) {
      const history = page.getByRole('button', { name: 'History', exact: true });
      await expect(history).toBeInViewport({ ratio: 1 });
      // One row: only a very small phone needs a second one.
      const tab = await box(page.getByRole('tab', { name: 'Playground', exact: true }));
      if (width >= 360) expect((await box(history)).y).toBeLessThan(tab.y + tab.height / 2);
    }
    if (width >= 360) {
      const mode = await box(page.locator('[data-operation="text-to-video"]'));
      const help = await box(page.locator('[data-operation-help="text-to-video"]'));
      expect(help.y).toBe(mode.y);
    }
    await expectNoSidewaysScroll(page, width);
  });
}

test('switching to JSON and back keeps a phone at the editor', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(video);
  await expect(row(page)).toBeVisible();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Canonical request JSON', exact: true });
  await expect(editor).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await expect(prompt(page)).toBeInViewport({ ratio: 1 });
});

test('the MCP & API tab keeps the modes and their help on one line', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(video);
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  const mode = await box(page.locator('[data-operation="text-to-video"]'));
  const help = await box(page.locator('[data-operation-help="text-to-video"]'));
  expect(help.y).toBe(mode.y);
  await expectNoSidewaysScroll(page, 375);
});

test('no example row and no gap for a model without examples', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/playground?model=elevenlabs%2Fflash-v2.5&operation=text-to-speech');
  await expect(page.getByTestId('playground-signin-cta')).toBeVisible();
  await expect(row(page)).toHaveCount(0);
  await expect(panes(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page, 375);
});

test('Generate opens the result on a phone, and Input brings the prompt back', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await expect(generate(page)).toBeEnabled();
  await generate(page).click();

  const result = page.locator('#playground-result');
  await expect(panes(page).getByRole('button', { name: 'Result' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(result).toBeInViewport();
  await expect(result).toBeFocused();
  await expect(prompt(page)).toBeHidden();
  await expect(panes(page).getByRole('button', { name: 'Examples' })).toHaveCount(0);

  await panes(page).getByRole('button', { name: 'Input', exact: true }).click();
  await expect(prompt(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('A paper sailboat on a quiet lake');
});

test('losing the result returns a phone to the form', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await generate(page).click();
  await expect(prompt(page)).toBeHidden();
  await page.getByRole('button', { name: /^(Sign out|Log out)$/ }).click();
  await expect(prompt(page)).toBeVisible();
  await expect(panes(page)).toHaveCount(0);
});

test('Generate does not move a wide screen', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(row(page)).toBeHidden();
  await expect(page.locator('[data-operation-help]:visible')).toHaveCount(
    await page.locator('[data-operation]').count(),
  );
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await expect(generate(page)).toBeEnabled();
  const before = await page.evaluate(() => window.scrollY);
  await generate(page).click();
  await expect(page.getByRole('heading', { name: 'Result', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await expect(page.locator('#playground-result')).not.toBeFocused();
  await expect(prompt(page)).toBeVisible();
});
