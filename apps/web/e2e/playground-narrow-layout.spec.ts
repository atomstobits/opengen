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
    if (route.request().method() === 'POST') authenticated = true;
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
  let created: Job | undefined;
  await page.route('**/api/generations**', (route) => {
    if (route.request().method() !== 'POST')
      return created && route.request().url().endsWith(created.id)
        ? route.fulfill({ json: created })
        : route.fulfill({ status: 404, json: {} });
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
    created = job;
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
/** The server's HTML has no sign-in button, and a tap before the page's code runs is lost. */
const readyForVisitor = (page: Page) =>
  expect(page.getByTestId('playground-signin-cta')).toBeVisible();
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
    await readyForVisitor(page);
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
    await expect.poll(() => new Set(videoRequests).size).toBe(1);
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
    await readyForVisitor(page);
    await expect(row(page)).toBeVisible();
    await expect(row(page)).not.toContainText('Made with');
    await expect(row(page)).toContainText('Ideas from other models');
    await expectNoSidewaysScroll(page, width);

    // The rest of the ideas open from the end of the row, also while the JSON editor is open.
    await page.getByRole('button', { name: 'JSON', exact: true }).click();
    const seeAll = row(page).getByRole('button', { name: /^See all \d+$/ });
    const count = Number((await seeAll.innerText()).match(/\d+/)![0]);
    await seeAll.click();
    const dialog = page.getByRole('dialog', { name: 'Prompt ideas' });
    await expect(dialog.getByRole('button', { name: /^Preview example from/ })).toHaveCount(count);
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
    expect((await box(copy)).width).toBeGreaterThanOrEqual(44);
    if (session === signedIn) {
      const history = page.getByRole('button', { name: 'History', exact: true });
      await expect(history).toBeInViewport({ ratio: 1 });
      // One row: only a very small phone needs a second one.
      const tab = await box(page.getByRole('tab', { name: 'Playground', exact: true }));
      if (width >= 360) expect((await box(history)).y).toBeLessThan(tab.y + tab.height / 2);
      expect((await box(history)).width).toBeGreaterThanOrEqual(44);
    }
    if (width >= 360) {
      const mode = await box(page.locator('[data-operation="text-to-video"]'));
      const help = await box(page.locator('[data-operation-help="text-to-video"]'));
      expect(help.y).toBe(mode.y);
    }
    await expectNoSidewaysScroll(page, width);
  });
}

const exampleFile = /\/(?:playground|curated)-examples\/[^/]+$/;

async function openAndCollect(page: Page, model: string, operation: string) {
  await signedOut(page);
  const files = new Set<string>();
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (exampleFile.test(pathname)) files.add(pathname);
  });
  await page.goto(`/playground?model=${encodeURIComponent(model)}&operation=${operation}`);
  await readyForVisitor(page);
  // Hidden media would start now. Some requests never end, so this cannot wait for a quiet network.
  await page.waitForTimeout(1_000);
  return files;
}

for (const [kind, model, operation] of [
  ['picture', 'google/nano-banana-3', 'text-to-image'],
  ['3D model', 'tripo/tripo-h3.5', 'text-to-3d'],
] as const) {
  for (const viewport of narrow) {
    test(`a ${kind} example loads only what its row shows at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const files = await openAndCollect(page, model, operation);
      const shown = await page
        .getByTestId('playground-example-row')
        .locator('img')
        .evaluateAll((images) =>
          images.map((image) => new URL((image as HTMLImageElement).src).pathname),
        );
      expect(files.size).toBeGreaterThan(0);
      expect([...files].filter((file) => !shown.includes(file))).toEqual([]);
      const large = await page
        .getByTestId('playground-gallery')
        .locator('img:not([alt=""])')
        .evaluateAll((images) =>
          images.map((image) => new URL((image as HTMLImageElement).src).pathname),
        );
      expect(large).toHaveLength(kind === 'picture' ? 1 : 0);
      expect([...files].filter((file) => large.includes(file))).toEqual([]);
    });
  }
}

test('a wide screen still loads the large picture', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const files = await openAndCollect(page, 'google/nano-banana-3', 'text-to-image');
  const picture = page.getByTestId('playground-gallery').locator('picture img');
  await expect
    .poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  const [large, current] = await picture.evaluate((image) => {
    const { src, currentSrc } = image as HTMLImageElement;
    return [new URL(src).pathname, new URL(currentSrc).pathname];
  });
  expect(current).toBe(large);
  expect(large).not.toContain('-thumb');
  expect(files).toContain(large);
});

test('turning a tablet to a wide screen loads the 3D model', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 1024 });
  const files = await openAndCollect(page, 'tripo/tripo-h3.5', 'text-to-3d');
  expect([...files].filter((file) => file.endsWith('.glb'))).toEqual([]);
  await page.setViewportSize({ width: 1024, height: 760 });
  await expect.poll(() => [...files].filter((file) => file.endsWith('.glb'))).toHaveLength(1);
});

test('a tapped picture card opens the large picture on a phone', async ({ page }) => {
  await page.setViewportSize(narrow[0]!);
  const files = await openAndCollect(page, 'google/nano-banana-3', 'text-to-image');
  const before = new Set(files);
  await page.getByTestId('playground-example-row').getByRole('button').first().click();
  const picture = page.getByRole('dialog').locator('img[alt]:not([alt=""])').first();
  await expect(picture).toBeVisible();
  const large = new URL((await picture.getAttribute('src'))!, page.url()).pathname;
  expect(large).not.toContain('-thumb');
  expect(before).not.toContain(large);
  await expect.poll(() => files.has(large)).toBe(true);
});

test('switching to JSON and back keeps a phone at the editor', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(video);
  await readyForVisitor(page);
  await expect(row(page)).toBeVisible();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Canonical request JSON', exact: true });
  await expect(editor).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await expect(prompt(page)).toBeInViewport({ ratio: 1 });
});

test('Tab goes into the editor after JSON or Form on a phone', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(video);
  await readyForVisitor(page);
  await expect(row(page)).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'Canonical request JSON', exact: true });
  await page.getByRole('button', { name: 'JSON', exact: true }).press('Enter');
  await expect(editor).toBeInViewport({ ratio: 1 });
  // A focused text field would open the on-screen keyboard before anyone asks for it.
  await expect(editor).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor).toBeFocused();

  await page.getByRole('button', { name: 'Form', exact: true }).press('Enter');
  await expect(prompt(page)).toBeInViewport({ ratio: 1 });
  await expect(prompt(page)).not.toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(prompt(page)).toBeFocused();
});

test('Reset, Form and JSON end below the pane tabs, with the notice in view', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await generate(page).click();
  await panes(page).getByRole('button', { name: 'Input', exact: true }).click();
  const label = page.locator('#playground-input-form label').first();
  const belowTabs = async (locator: Locator) => {
    const tabs = await box(panes(page));
    await expect
      .poll(async () => (await box(locator)).y)
      .toBeGreaterThanOrEqual(tabs.y + tabs.height);
    await expect(locator).toBeInViewport({ ratio: 1 });
  };

  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  await belowTabs(page.getByRole('textbox', { name: 'Canonical request JSON', exact: true }));
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await belowTabs(label);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(prompt(page)).toHaveValue('');
  await belowTabs(page.getByText('Inputs reset to model defaults.', { exact: true }));
  await expect(page.locator('#playground-input')).toBeFocused();
});

test('the MCP & API tab keeps the modes and their help on one line', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(video);
  await readyForVisitor(page);
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  const mode = await box(page.locator('[data-operation="text-to-video"]'));
  const help = await box(page.locator('[data-operation-help="text-to-video"]'));
  expect(help.y).toBe(mode.y);
  await expectNoSidewaysScroll(page, 375);
});

test('no example row and no gap for a mode without examples', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  // Voice design has no examples in the hosted edition either.
  await page.goto('/playground?model=qwen%2Fqwen3-tts&operation=voice-design');
  await readyForVisitor(page);
  await expect(row(page)).toHaveCount(0);
  await expect(panes(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page, 375);
});

test('Generate opens the result on a phone, and Input brings the prompt back', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 600 });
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

  // Also after a scroll inside the result, which would otherwise hold the page at the result.
  await expect.poll(async () => (await box(result)).y).toBeLessThanOrEqual(73);
  await page.evaluate(() => window.scrollBy({ top: 150, behavior: 'instant' }));
  expect((await box(result)).y).toBeLessThan(60);
  await panes(page).getByRole('button', { name: 'Input', exact: true }).click();
  await expect(prompt(page)).toBeInViewport({ ratio: 1 });
  await expect(prompt(page)).toHaveValue('A paper sailboat on a quiet lake');
});

test('reusing a result shows a phone the form and its notice', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await generate(page).click();
  await expect(page.locator('#playground-result')).toBeFocused();
  await page.getByRole('button', { name: 'Copy settings to form', exact: true }).click();
  await expect(page.locator('#playground-input')).toBeFocused();
  await expect(prompt(page)).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByText('Job settings copied to this draft.', { exact: false }),
  ).toBeInViewport({ ratio: 1 });
});

test('reusing a result with another model shows a phone the new form', async ({ page }) => {
  await signedIn(page);
  await page.route('**/api/assets', (route) =>
    route.fulfill({
      json: {
        assetKey: 'inputs/fixture-frame.png',
        state: 'ready',
        mediaType: 'image/png',
        expiresAt: null,
        deletionPending: false,
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await generate(page).click();
  await expect(page.locator('#playground-result')).toBeFocused();
  await page
    .getByRole('combobox', { name: 'Destination model', exact: true })
    .selectOption('alibaba/wan-3.0');
  await page.getByRole('button', { name: 'Use output as input', exact: true }).click();
  await expect(page.locator('#playground-input')).toBeFocused();
  await expect(page.locator('#playground-input')).toBeInViewport();
  await expect(page.locator('#playground-input')).toContainText('Wan 3.0');
  // The page glides there, so wait for the place where it stops: just below the tabs.
  const gap = async () => {
    const tabs = await box(panes(page));
    return (await box(page.locator('#playground-input'))).y - (tabs.y + tabs.height);
  };
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  expect(await gap()).toBeLessThan(60);
});

test('typing during the request keeps a phone at the form', async ({ page }) => {
  await signedIn(page);
  let answer = () => {};
  const gate = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/generations', async (route) => {
    await gate;
    return route.fallback();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  const sent = page.waitForRequest('**/api/generations');
  await generate(page).click();
  await sent;
  await prompt(page).fill('A paper sailboat at night');
  answer();
  await expect(panes(page).getByRole('button', { name: 'Result' })).toBeVisible();
  await expect(prompt(page)).toBeVisible();
  await expect(prompt(page)).toBeFocused();
});

test('an unfinished size during the request keeps a phone at the form', async ({ page }) => {
  await signedIn(page);
  let answer = () => {};
  const gate = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/generations', async (route) => {
    await gate;
    return route.fallback();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await page
    .locator('details')
    .filter({ hasText: 'Additional settings' })
    .locator('summary')
    .click();
  const sent = page.waitForRequest('**/api/generations');
  await generate(page).click();
  await sent;
  // One side alone is not a size yet, so the request itself does not change.
  const width = page.getByRole('spinbutton', { name: 'Width (px)', exact: true });
  await width.fill('1024');
  answer();
  await expect(panes(page).getByRole('button', { name: 'Result' })).toBeVisible();
  await expect(width).toBeFocused();
  await expect(width).toHaveValue('1024');

  // The form is not stuck on the finished request.
  await width.fill('');
  await expect(page.getByRole('button', { name: 'Prepare a new attempt' })).toBeEnabled();
});

test('a new sign-in starts at the form, not at an old result', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await generate(page).click();
  await expect(prompt(page)).toBeHidden();
  await page.getByRole('button', { name: /^(Sign out|Log out)$/ }).click();
  await expect(prompt(page)).toBeVisible();
  await page
    .getByText('Self-hosted access with an existing workspace key', { exact: true })
    .click();
  await page.getByLabel('Workspace API key', { exact: true }).fill('fixture-key');
  await page.getByRole('button', { name: 'Connect workspace', exact: true }).click();
  await expect(panes(page).getByRole('button', { name: 'Result' })).toBeVisible();
  await expect(prompt(page)).toBeVisible();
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

for (const { width, height } of [
  { width: 844, height: 340 },
  { width: 667, height: 331 },
])
  test(`the price bar never covers a short ${width}x${height} screen`, async ({ page }) => {
    await signedIn(page);
    await page.route('**/api/generations', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 400, json: { error: { message: 'The prompt was refused.' } } })
        : route.fallback(),
    );
    await page.setViewportSize({ width, height });
    await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await prompt(page).fill('A paper sailboat on a quiet lake');
    await generate(page).click();
    await expect(page.getByText('The prompt was refused.').locator('visible=true')).toHaveCount(1);
    await prompt(page).scrollIntoViewIfNeeded();
    // In the page like the rest of the form: nothing fixed stands in front of the prompt.
    const fixed = await page
      .getByRole('button', { name: 'Compare providers', exact: true })
      .evaluate((element) => {
        for (let node: Element | null = element; node; node = node.parentElement)
          if (getComputedStyle(node).position === 'fixed') return true;
        return false;
      });
    expect(fixed).toBe(false);
    await expectNoSidewaysScroll(page, width);
  });

test('a page without the price bar has no empty space for it', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 760, height: 1024 });
  const space = () =>
    page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom));
  await page.goto('/playground/compare');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await space()).toBeLessThan(40);

  await page.goto('/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  expect(await space()).toBeGreaterThan(80);
  await prompt(page).fill('A paper sailboat on a quiet lake');
  await generate(page).click();
  await expect(prompt(page)).toBeHidden();
  expect(await space()).toBeLessThan(40);
});

test('the drawing of a sound stands in the middle of its card', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(video);
  // This edition has no sound example, so the first card gets the drawing that such a card shows.
  const offset = await row(page)
    .getByRole('button')
    .first()
    .locator('img')
    .first()
    .evaluate((picture) => {
      const wave = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .map(
          (rule) =>
            (rule as CSSStyleRule).selectorText?.match(
              /^\.(gallery-media_wave__[\w-]+|[\w-]+_wave) svg$/,
            )?.[1],
        )
        .find(Boolean);
      if (!wave) throw new Error('The style of the drawing was not found.');
      const drawing = document.createElement('div');
      drawing.className = wave;
      drawing.append(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
      picture.replaceWith(drawing);
      const card = drawing.parentElement!.getBoundingClientRect();
      const mark = drawing.firstElementChild!.getBoundingClientRect();
      return {
        x: Math.abs(mark.x + mark.width / 2 - (card.x + card.width / 2)),
        y: Math.abs(mark.y + mark.height / 2 - (card.y + card.height / 2)),
      };
    });
  expect(offset.x).toBeLessThanOrEqual(2);
  expect(offset.y).toBeLessThanOrEqual(2);
});

test('the only mode of a model is a label, not a bright button', async ({ page }) => {
  await signedOut(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/playground?model=elevenlabs%2Fflash-v2.5&operation=text-to-speech');
  const modes = page.locator('[data-operation]');
  await expect(modes).toHaveCount(1);
  expect((await box(modes)).width).toBeLessThan(200);
  await expect(modes).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('[data-operation-help]:visible')).toHaveCount(1);
});
