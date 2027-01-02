import { expect, test } from '@playwright/test';
import { recoveryContext, recoveryKey } from '../app/playground-recovery';
import { hydrated } from './hydration-helpers';
import {
  expectPlaygroundModel,
  expectPlaygroundOperation,
  selectPlaygroundModel,
} from './playground-selector-helpers';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.route('**/v1/generations', (route) => route.abort());
});

test('previewing and copying a prompt leave the draft intact until Use prompt', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/playground');
  await expectPlaygroundModel(page, 'kling/kling-image-4.0');
  await expectPlaygroundOperation(page, 'text-to-image');
  const prompt = page.locator('textarea[name="prompt"]');
  const route = page.getByLabel('Provider route', { exact: true });
  const pin = 'kling-ap-southeast-1/kling-kling-image-4.0';
  await expect(route).toHaveValue(pin);
  await expect(page.getByTestId('playground-gallery')).toBeVisible();
  await prompt.fill('Draft for a ceramics poster');
  const cta = page.getByTestId('playground-signin-cta');
  await expect(cta).toBeVisible();
  const card = page.getByRole('button', { name: /^Preview example from Nano Banana 3 ·/ }).first();
  await card.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img').last()).toBeVisible();
  const text = await dialog.locator('p').innerText();
  expect(text.length).toBeGreaterThan(0);
  await dialog.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await expect(prompt).toHaveValue('Draft for a ceramics poster');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(prompt).toHaveValue('Draft for a ceramics poster');
  await card.click();
  await dialog.getByRole('button', { name: 'Use prompt' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(prompt).toHaveValue(text);
  await expectPlaygroundModel(page, 'kling/kling-image-4.0');
  await expect(route).toHaveValue(pin);
  await expect(cta).toHaveAttribute('href', /returnTo=/);
  await expect(cta).not.toHaveAttribute('href', /ceramics/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(prompt).toHaveValue('Draft for a ceramics poster');
});

test('only the visible video example autoplays, including in a dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/playground?model=bytedance%2Fseedance-2.5-flash&operation=text-to-video');
  const gallery = page.getByTestId('playground-gallery');
  const stage = gallery.locator('video[controls]');
  const playing = () =>
    page.evaluate(
      () =>
        Array.from(document.querySelectorAll('video')).filter((v) => !v.paused && v.currentTime > 0)
          .length,
    );
  await expect(stage).toBeVisible();
  await expect(stage).toHaveJSProperty('muted', true);
  await expect(stage).toHaveJSProperty('playsInline', true);
  await expect(stage).toHaveJSProperty('loop', true);
  await expect
    .poll(() => stage.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0);
  await expect.poll(playing).toBe(1);
  await page.getByRole('button', { name: 'Expand example', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('video')).toHaveJSProperty('muted', true);
  await expect(dialog.locator('video')).toHaveJSProperty('paused', false);
  await expect(stage).toHaveJSProperty('paused', true);
  await expect(dialog.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(stage).toHaveJSProperty('paused', false);
  const prompt = page.locator('textarea[name="prompt"]');
  await prompt.fill('My original scene');
  await gallery
    .getByRole('button', { name: /Preview example from/ })
    .first()
    .click();
  await expect(dialog.locator('video')).toHaveJSProperty('paused', false);
  await expect.poll(playing).toBe(1);
  const idea = await dialog.locator('p').innerText();
  await expect(prompt).toHaveValue('My original scene');
  await dialog.getByRole('button', { name: 'Use prompt' }).click();
  await expectPlaygroundModel(page, 'bytedance/seedance-2.5-flash');
  await expect(prompt).toHaveValue(idea);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(prompt).toHaveValue('My original scene');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

test('desktop controls follow the expanded gallery and keep focused settings above pricing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/playground?model=bytedance%2Fseedance-2.6&operation=text-to-video');
  const gallery = page.getByTestId('playground-gallery');
  const form = page.locator('#playground-input-form');
  const pricing = page.locator('#playground-pricing');
  const generate = page.getByTestId('playground-signin-cta');
  const seeAll = gallery.getByRole('button', { name: /^See all/ });
  await expect(generate).toBeInViewport();
  await hydrated(seeAll);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  const height = () => form.evaluate((node) => node.clientHeight);
  const collapsed = await height();
  await seeAll.click();
  await expect.poll(height).toBeGreaterThan(collapsed);
  const panelHeight = await form.evaluate((node) => node.parentElement!.offsetHeight);
  expect(panelHeight).toBe(await gallery.evaluate((node: HTMLElement) => node.offsetHeight));
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(generate).toBeInViewport({ ratio: 1 });

  const aspect = page.getByLabel('Aspect ratio', { exact: true });
  await page.getByRole('button', { name: 'About Aspect ratio' }).press('Tab');
  await expect(aspect).toBeFocused();
  await expect
    .poll(async () => {
      const control = await aspect.boundingBox();
      const dock = await pricing.boundingBox();
      return dock!.y - (control!.y + control!.height);
    })
    .toBeGreaterThanOrEqual(0);
  await expect(generate).toBeInViewport({ ratio: 1 });
  await gallery.getByRole('button', { name: 'Show fewer' }).click();
  await expect.poll(height).toBe(collapsed);
});

test('manually paused videos stay paused across dialogs and reduced motion disables autoplay', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/playground?model=bytedance%2Fseedance-2.5-flash&operation=text-to-video');
  const stage = page.getByTestId('playground-gallery').locator('video[controls]');
  await expect(stage).toHaveJSProperty('paused', false);
  await stage.evaluate((video: HTMLVideoElement) => video.pause());
  const expand = page.getByRole('button', { name: 'Expand example' });
  await expand.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('video')).toHaveJSProperty('paused', false);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(stage).toHaveJSProperty('paused', true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expand.click();
  await expect(dialog.locator('video')).toBeVisible();
  await expect(dialog.locator('video')).toHaveJSProperty('controls', true);
  await expect(dialog.locator('video')).toHaveJSProperty('paused', true);
  await dialog.locator('video').evaluate((video: HTMLVideoElement) => video.play());
  await expect(dialog.locator('video')).toHaveJSProperty('paused', false);
  await page.keyboard.press('Escape');
  await expect(stage).toHaveJSProperty('paused', true);
  await stage.evaluate((video: HTMLVideoElement) => video.play());
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await expect(stage).toBeHidden();
  await expect(stage).toHaveJSProperty('paused', true);
});

test('an output preview keeps starter prompts and asset shortcuts usable', async ({ page }) => {
  await page.goto('/playground');
  await expect(page.getByTestId('playground-gallery')).toBeVisible();
  await page
    .getByRole('group', { name: 'Starter prompts' })
    .getByRole('button', { name: 'Ceramic studio' })
    .click();
  const prompt = page.locator('textarea[name="prompt"]');
  await expect(prompt).toHaveValue(/stoneware teapot/);
  await page
    .getByRole('group', { name: 'Add assets' })
    .getByRole('button', { name: /Edit/ })
    .click();
  await expectPlaygroundOperation(page, 'image-edit');
  await expect(prompt).toHaveValue(/stoneware teapot/);
  await expect(page.getByRole('group', { name: 'Add assets' })).toHaveCount(0);
});

test('operation help is read-only and route savings agree with the estimate', async ({ page }) => {
  const pin = 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5-flash';
  await page.goto(
    '/playground?model=bytedance%2Fseedance-2.5-flash&operation=text-to-video&route=' +
      encodeURIComponent(pin),
  );
  const route = page.getByLabel('Provider route', { exact: true });
  await expect(route).toHaveValue(pin);
  const tasks = page.locator('[data-operation]');
  await expect(page.locator('[data-operation-help]')).toHaveCount(await tasks.count());
  await page.locator('[data-operation-help="reference-to-video"]').click();
  const help = page.getByRole('dialog');
  await expect(help.getByRole('heading', { name: 'Inputs' })).toBeVisible();
  await expect(help.getByRole('heading', { name: 'Output' })).toBeVisible();
  await help.getByRole('combobox').selectOption({ index: 1 });
  await page.keyboard.press('Escape');
  await expectPlaygroundOperation(page, 'text-to-video');
  await expect(route).toHaveValue(pin);
  const price = page.getByTestId('playground-cost-pill');
  await expect(price).toContainText(/\d+% off/);
  await expect(price).toContainText('Estimated hold');
  const discount = (await price.innerText()).match(/\d+% off/)![0]!;
  await page.getByRole('button', { name: 'Compare providers', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Compare providers' });
  await expect(dialog.locator('button[aria-pressed="true"]')).toContainText(discount);
  await expect(dialog).toContainText('Estimated credit hold');
  await expect(dialog).not.toContainText(/undisclosed|% off vs|spending limit/i);
  await dialog.getByRole('button', { name: /Pika/ }).click();
  await expect(route).not.toHaveValue(pin);
  await expect(page.getByRole('button', { name: 'Compare providers', exact: true })).toContainText(
    'Pika',
  );
});

test('phone picker switches modalities and hides galleries for operations without media', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/playground');
  // A tap before the page's code runs is lost.
  await expect(page.getByTestId('playground-signin-cta')).toBeVisible();
  const examples = page.getByTestId('playground-example-row');
  await examples.getByRole('button').first().click();
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
  await page.keyboard.press('Escape');
  await selectPlaygroundModel(page, 'qwen/qwen3-tts');
  await expectPlaygroundOperation(page, 'text-to-speech');
  // The hosted edition has speech examples. Neither edition has one for voice design.
  await page.locator('[data-operation="voice-design"]').click();
  await expectPlaygroundOperation(page, 'voice-design');
  await expect(page.locator('[data-operation-help="voice-design"]')).toBeVisible();
  await expect(page.getByTestId('playground-gallery')).toHaveCount(0);
  await expect(examples).toHaveCount(0);
  await expect(page.getByTestId('playground-signin-cta')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('prompt dialog returns focus to the prompt and a full preset can be undone', async ({
  page,
}) => {
  await page.goto('/playground');
  await expect(page.getByTestId('playground-signin-cta')).toBeVisible();
  const prompt = page.locator('textarea[name="prompt"]');
  await prompt.fill('Preserve this composition');
  await page.getByRole('button', { name: 'Prompt ideas', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Preview example from/ })
    .first()
    .click();
  await expect(prompt).toHaveValue('Preserve this composition');
  await page.getByRole('dialog').getByRole('button', { name: 'Use prompt', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(prompt).toBeFocused();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  const resolution = page.getByLabel('Resolution', { exact: true });
  await resolution.selectOption({ index: 0 });
  const changed = await resolution.inputValue();
  const example = page
    .locator('details')
    .filter({ hasText: 'Ceramic studio coffee pour editorial still' });
  await example.locator('summary').click();
  await example.getByRole('button', { name: 'Use this prompt' }).click();
  await expect(resolution).toHaveValue(changed);
  await undo.click();
  await example.getByRole('button', { name: 'Load all example inputs' }).click();
  await expect(prompt).toHaveValue(/Kyoto ceramics/);
  await undo.click();
  await expect(prompt).toHaveValue('Preserve this composition');
  await expect(resolution).toHaveValue(changed);
});

test('a model page example transfers only its matching prompt and rejects unrelated IDs', async ({
  page,
}) => {
  await page.goto('/google/nano-banana-3#examples');
  const item = page
    .locator('#examples article')
    .filter({ has: page.getByRole('button', { name: /astrolabe/i }) })
    .first();
  await item.getByRole('button', { name: 'View prompt' }).click();
  const dialog = page.getByRole('dialog');
  const text = await dialog.locator('p').innerText();
  const link = dialog.getByRole('link', { name: 'Try in Playground' });
  const target = new URL((await link.getAttribute('href'))!, page.url());
  expect(target.searchParams.has('prompt')).toBe(false);
  await link.click();
  await expectPlaygroundModel(page, 'google/nano-banana-3');
  await expectPlaygroundOperation(page, 'text-to-image');
  await expect(page.locator('textarea[name="prompt"]')).toHaveValue(text);
  target.searchParams.set('model', 'openai/gpt-image-2.5-flare');
  expect((await page.request.get(target.href)).status()).toBe(404);
  await page.goto('/elevenlabs/flash-v2.5');
  await expect(page.locator('#estimate')).toBeVisible();
  await expect(page.locator('#examples, a[href="#examples"]')).toHaveCount(0);
});

test('signed-in gallery links preserve the scoped draft and respect explicit route choices', async ({
  page,
}) => {
  const session = {
    authenticated: true,
    workspaceId: 'gallery-fixture',
    recoveryScope: 'gallery-reader',
    scopes: ['read', 'generate'],
    oidcEnabled: false,
    byokDeploymentIds: [],
  };
  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 5000000, reservedMicros: 0 } }),
  );
  const modelId = 'google/nano-banana-3';
  const operation = 'text-to-image';
  const key = recoveryKey(recoveryContext(session, modelId, operation)!, 'draft');
  const saved = {
    modelId,
    operation,
    routeId: 'replicate-undisclosed/google-nano-banana-3',
    billing: 'managed',
    maxCostMicros: 125000,
    input: {
      prompt: 'Original',
      resolution: '2K',
      aspectRatio: '16:9',
      count: 1,
    },
  };
  await page.goto('/google/nano-banana-3#examples');
  const card = page
    .locator('#examples article')
    .filter({ has: page.getByRole('button', { name: /astrolabe/i }) });
  const href = await card.getByRole('link', { name: 'Try in Playground' }).getAttribute('href');
  await page.evaluate(
    ({ key, saved }) =>
      sessionStorage.setItem(key, JSON.stringify({ version: 1, namespace: key, value: saved })),
    { key, saved },
  );
  await page.goto(href!);
  const readDraft = () =>
    page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? 'null')?.value, key);
  const promptField = page.locator('textarea[name="prompt"]');
  await expect(promptField).toHaveValue(/engraved solid brass pocket astrolabe/);
  const prompt = await promptField.inputValue();
  await expect.poll(readDraft).toEqual({ ...saved, input: { ...saved.input, prompt } });
  const routeId = 'fal-undisclosed/google-nano-banana-3';
  await page.goto(href + '&route=' + encodeURIComponent(routeId));
  await expect.poll(readDraft).toMatchObject({
    routeId,
    maxCostMicros: saved.maxCostMicros,
    input: { ...saved.input, prompt },
  });
});

test('configured URLs keep recording permissions, validate pins and only deliver relevant public examples', async ({
  page,
}) => {
  const link = '/playground?model=bytedance%2Fseedance-2.5&operation=text-to-video';
  const response = await page.goto(link);
  expect(response?.status()).toBe(200);
  expect(response?.headers()['permissions-policy']).toContain('microphone=(self)');
  expect(new URL(page.url()).pathname).toBe('/playground');
  await expectPlaygroundOperation(page, 'text-to-video');
  await expectPlaygroundModel(page, 'bytedance/seedance-2.5');
  expect(await response!.text()).not.toMatch(/curated-examples\/sp[0-9]+\.mp3/);
  for (const query of [
    '&operation=image-edit',
    '&sample=invalid',
    '&route=not-a-real-route',
    '&region=invalid',
    '&example=nonexistent',
  ]) {
    expect((await page.request.get(link + query)).status()).toBe(404);
  }
});

test('links to a chosen model are rendered without the web server calling itself', async ({
  request,
}) => {
  for (const [link, target] of [
    ['/playground?model=minimax%2Fh3-max', '/playground/selection/minimax/h3-max/text-to-video'],
    // A pinned provider route is checked per request, so it uses the shared page.
    [
      '/playground?model=minimax%2Fh3-max&route=fal-undisclosed%2Fminimax-h3-max',
      '/playground/selection',
    ],
  ] as const) {
    const response = await request.get(link);
    expect(response.status()).toBe(200);
    // A full address here means Next fetched the page from itself over HTTP. That extra request
    // fails with a 500 whenever its kept-open connection is closing.
    expect(response.headers()['x-middleware-rewrite']?.split('?')[0]).toBe(target);
  }
});

test('changing routes clears a hidden watermark only on incompatible pins', async ({ page }) => {
  await page.goto('/playground?model=bytedance%2Fseedance-2.6&operation=text-to-video');
  await page.locator('textarea[name="prompt"]').fill('A blue kite');
  await page.locator('summary').filter({ hasText: 'Additional settings' }).click();
  const toggle = page.getByRole('switch', { name: 'Watermark', exact: true });
  await toggle.click();
  await page
    .locator('summary')
    .filter({ hasText: /Routing & (limits|billing)/ })
    .click();
  const route = page.getByLabel('Provider route', { exact: true });
  await route.selectOption('byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await route.selectOption('auto');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await route.selectOption('fal-undisclosed/bytedance-seedance-2.6');
  await expect(toggle).toHaveCount(0);
  await expect(page.getByText(/Watermark setting cleared/)).toBeVisible();
  await route.selectOption('auto');
  await expect(toggle).toHaveText('Off (default)');
});

test('model chooser stays usable, selected watermark is unambiguous and a snippet copies once', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/playground?model=kling%2Fkling-4.5-preview&operation=text-to-video');
  const picker = page.getByRole('combobox', { name: 'Choose generation model' });
  await picker.click();
  await expect(page.getByRole('searchbox', { name: 'Filter models' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await page.goto('/playground?model=bytedance%2Fseedance-2.5-flash&operation=text-to-video');
  await page.locator('textarea[name="prompt"]').fill('A blue kite');
  await page
    .locator('details')
    .filter({ hasText: 'Additional settings' })
    .locator('summary')
    .click();
  const toggle = page.getByRole('switch', { name: 'Watermark', exact: true });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(toggle).toHaveText('Off (default)');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await page.getByRole('tab', { name: 'Request JSON' }).click();
  const snippet = page.getByRole('button', { name: 'Copy code block' });
  await expect(snippet).toContainText(/"watermark"\s*:\s*true/);
  await snippet.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(await snippet.innerText());
});
