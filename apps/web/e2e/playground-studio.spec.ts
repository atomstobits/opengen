import { expect, test } from '@playwright/test';
import { recoveryContext, recoveryKey } from '../app/playground-recovery';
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

test('a prompt idea changes only the prompt, with undo and a sign-up return path', async ({
  page,
}) => {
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
  await page.getByRole('button', { name: 'Use prompt from Nano Banana 3', exact: true }).click();
  await expect(prompt).not.toHaveValue('Draft for a ceramics poster');
  await expectPlaygroundModel(page, 'kling/kling-image-4.0');
  await expect(route).toHaveValue(pin);
  await expect(cta).toHaveAttribute('href', /returnTo=/);
  await expect(cta).not.toHaveAttribute('href', /ceramics/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(prompt).toHaveValue('Draft for a ceramics poster');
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
  const open = page.getByRole('button', { name: 'View example', exact: true });
  await open.click();
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
  await page.keyboard.press('Escape');
  await selectPlaygroundModel(page, 'elevenlabs/flash-v2.5');
  await expectPlaygroundOperation(page, 'text-to-speech');
  await expect(page.getByTestId('playground-gallery')).toHaveCount(0);
  await expect(open).toHaveCount(0);
  await expect(page.locator('[data-operation-help="text-to-speech"]')).toBeVisible();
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
    .getByRole('button', { name: /Use prompt from/ })
    .first()
    .click();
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
  const item = page.locator('#examples article').filter({ hasText: 'astrolabe' }).first();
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
  target.searchParams.set('model', 'openai/gpt-image-2');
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
  const modelId = 'openai/gpt-image-2';
  const operation = 'image-edit';
  const key = recoveryKey(recoveryContext(session, modelId, operation)!, 'draft');
  const saved = {
    modelId,
    operation,
    routeId: 'replicate-undisclosed/openai-gpt-image-2',
    billing: 'managed',
    maxCostMicros: 125000,
    input: {
      prompt: 'Original',
      quality: 'high',
      count: 1,
      references: [{ type: 'image', asset: { assetKey: 'inputs/test/portrait.png' } }],
    },
  };
  await page.goto('/openai/gpt-image-2#examples');
  const card = page
    .locator('#examples article')
    .filter({ hasText: 'Change the season in a billboard scene' });
  const href = await card.getByRole('link', { name: 'Try in Playground' }).getAttribute('href');
  await page.evaluate(
    ({ key, saved }) =>
      sessionStorage.setItem(key, JSON.stringify({ version: 1, namespace: key, value: saved })),
    { key, saved },
  );
  await page.goto(href!);
  const readDraft = () =>
    page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? 'null')?.value, key);
  const prompt = 'Make it look like a winter evening with snowfall.';
  await expect(page.locator('textarea[name="prompt"]')).toHaveValue(prompt);
  await expect.poll(readDraft).toEqual({ ...saved, input: { ...saved.input, prompt } });
  const routeId = 'openai-undisclosed/openai-gpt-image-2';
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
  const toggle = page.getByRole('group', { name: 'Watermark', exact: true });
  await toggle.getByRole('button', { name: 'Off' }).click();
  await expect(toggle.getByRole('button', { name: 'Off' })).toBeDisabled();
  await toggle.getByRole('button', { name: 'On' }).click();
  await expect(toggle.getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await page.getByRole('tab', { name: 'Request JSON' }).click();
  const snippet = page.getByRole('button', { name: 'Copy code block' });
  await snippet.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(await snippet.innerText());
});
