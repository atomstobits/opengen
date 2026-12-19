import { test, expect } from '@playwright/test';

test('homepage compares the exact video preset and preserves the route for MCP, HTTP and Playground', async ({
  page,
}) => {
  await page.goto('/');
  const panel = page.getByRole('region', { name: 'Compare prices' });
  const model = panel.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveText('Seedance 2.5');
  await expect(panel.getByRole('link', { name: 'Detailed pricing' })).toHaveAttribute(
    'href',
    '/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5',
  );
  await expect(panel.getByRole('button', { name: 'Select BytePlus · SG' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const dialog = page.getByRole('dialog');
  await panel.getByRole('button', { name: 'Select Pika' }).click();
  await expect(panel.getByRole('button', { name: 'Select Pika' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await panel.getByRole('button', { name: /Est\. cost/ }).click();
  await expect(dialog.getByRole('link', { name: /Pika/ })).toHaveAttribute('href', /^https:/);
  await page.keyboard.press('Escape');
  await panel.getByLabel('Duration').selectOption('10');
  await panel.getByRole('button', { name: 'Select BytePlus · SG' }).click();
  const route = 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5';
  await panel.getByRole('button', { name: 'MCP prompt' }).click();
  const mcp = await dialog.locator('pre').innerText();
  expect(mcp).toContain('/mcp/readonly');
  expect(mcp).toContain('estimate_cost');
  const request = JSON.parse(mcp.slice(mcp.indexOf('{')));
  expect(request).toMatchObject({
    modelId: 'bytedance/seedance-2.5',
    routeId: route,
    billing: 'managed',
    operation: 'text-to-video',
    input: { duration: 10, resolution: '720p' },
  });
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'API request' }).click();
  await expect(dialog.locator('pre')).toContainText('/v1/pricing/estimate');
  await expect(dialog.locator('pre')).toContainText(JSON.stringify(request, null, 2));
  await page.keyboard.press('Escape');
  await panel.getByRole('link', { name: 'Try in Playground' }).click();
  await expect(page).toHaveURL(/\/playground\?/);
  expect(new URL(page.url()).searchParams.get('route')).toBe(route);
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(
    request.input.prompt,
  );
  await expect(page.getByRole('combobox', { name: 'Duration', exact: true })).toHaveValue('10');
});
test('rounds prices to cents and uses the unrounded preset for each provider discount', async ({
  page,
}) => {
  await page.goto('/#compare');
  const panel = page.locator('#compare');
  const provider = (name: string) =>
    panel.getByRole('button', { name: 'Select ' + name, exact: true });
  const byteplus = provider('BytePlus · SG');
  await expect(byteplus).toContainText('≈$0.23');
  await expect(byteplus).toContainText('$1.16');
  await expect(byteplus).toContainText('50% off');
  await expect(provider('Pika')).toContainText('50% off');
  await expect(provider('Runway')).toContainText('35% off');
  await expect(provider('fal')).toContainText('$2.31');
  await expect(provider('fal')).not.toContainText('% off');
  expect(await panel.innerText()).not.toMatch(/\$\d+\.\d{3}/);
  const badgeColor = (name: string) =>
    provider(name)
      .getByText(/% off$/)
      .evaluate((badge) => getComputedStyle(badge).color);
  const colors = await Promise.all(
    ['BytePlus · SG', 'Atlas Cloud', 'Runway', 'Atlas Cloud · US-hosted'].map(badgeColor),
  );
  expect(new Set(colors).size).toBe(4);
  expect(await badgeColor('Pika')).toBe(colors[0]);
  await provider('Runway').click();
  const selected = panel.locator('[aria-live="polite"]').getByText('35% off', { exact: true });
  await expect(selected).toHaveCSS('color', colors[2]!);
  expect(await badgeColor('Runway')).toBe(colors[2]);
  await panel.getByRole('button', { name: 'Sources', exact: true }).click();
  const source = page.getByRole('dialog').getByRole('link', { name: /BytePlus/ });
  await expect(source).toContainText('Est. $1.16');
  await expect(source).toContainText('≈$0.23');
});

test('phone video rows show the published rate beside the full clip cost', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#compare');
  const panel = page.locator('#compare');
  const byteplus = panel.getByRole('button', { name: 'Select BytePlus · SG', exact: true });
  const rate = byteplus.getByText('/s', { exact: true });
  await expect(rate).toBeVisible();
  await expect(byteplus).toContainText('≈$0.23/s');
  await expect(byteplus).toContainText('50% off');
  await expect(byteplus.locator('strong')).toHaveText('$1.16');
  await panel.getByLabel('Duration').selectOption('10');
  await expect(byteplus).toContainText('≈$0.23/s');
  await expect(byteplus.locator('strong')).toHaveText('$2.31');
  await page.setViewportSize({ width: 320, height: 750 });
  for (const row of await panel.getByRole('button', { name: /^Select / }).all()) {
    await expect(row.getByText('/s', { exact: true })).toBeVisible();
    expect(await row.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  }
  await panel.getByRole('searchbox').fill('Nano Banana 3');
  await panel
    .getByRole('option', { name: /Nano Banana 3/ })
    .first()
    .click();
  await expect(panel.getByText('/s', { exact: true })).toHaveCount(0);
});

test('phone model picker shows provider icons, supports keyboard selection and switches to image rates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const panel = page.locator('#compare');
  const picker = panel.getByRole('combobox', { name: 'Model' });
  await picker.click();
  const list = panel.getByRole('listbox');
  await expect(list.getByRole('option', { name: 'Muse Video 2' }).locator('img')).toHaveAttribute(
    'src',
    '/provider-icons/meta.svg',
  );
  await expect(
    list.getByRole('option', { name: 'Seedance 2.5 Flash' }).locator('img'),
  ).toHaveAttribute('src', '/provider-icons/bytedance.svg');
  await picker.press('ArrowDown');
  await picker.press('Enter');
  await expect(picker).toHaveText('Muse Video 2');
  await expect(panel.getByRole('link', { name: 'Detailed pricing' })).toHaveAttribute(
    'href',
    /variant=meta%2Fmuse-video-2/,
  );
  await panel.getByRole('searchbox').click();
  await panel.getByRole('button', { name: 'Image', exact: true }).click();
  await expect(panel.getByRole('option', { name: /Seedance 2.5/ })).toHaveCount(0);
  await panel
    .getByRole('option', { name: /Nano Banana 3/ })
    .first()
    .click();
  await expect(picker).toHaveText('Nano Banana 3');
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/google.svg');
  await expect(panel.getByLabel('Duration')).toHaveCount(0);
  await picker.click();
  await list.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/kling.svg');
  await expect(panel.getByLabel('Resolution')).toHaveValue('2K');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('speech estimates and read-only examples use the exact same text and pinned route as Playground', async ({
  page,
}) => {
  await page.goto('/#compare');
  const panel = page.locator('#compare');
  await panel.getByRole('button', { name: 'Audio', exact: true }).click();
  const picker = panel.getByRole('combobox', { name: 'Model' });
  await expect(picker).toHaveText('Eleven v4');
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/elevenlabs.svg');
  await expect(panel.getByLabel('Resolution')).toHaveCount(0);
  await expect(panel.getByLabel('Duration')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Select Runway' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await panel.getByLabel('Text length').selectOption('100');
  await expect(panel.getByRole('button', { name: 'Select ElevenLabs' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await panel.getByRole('button', { name: 'Select Pika' }).click();
  await panel.getByRole('button', { name: 'MCP prompt' }).click();
  const dialog = page.getByRole('dialog');
  const mcp = await dialog.locator('pre').innerText();
  const request = JSON.parse(mcp.slice(mcp.indexOf('{')));
  expect(request).toMatchObject({
    modelId: 'elevenlabs/eleven-v4',
    routeId: 'pika-undisclosed/elevenlabs-eleven-v4',
    operation: 'text-to-speech',
    billing: 'managed',
  });
  expect(request.input.prompt).toHaveLength(100);
  expect(request.input).not.toHaveProperty('resolution');
  expect(request.input).not.toHaveProperty('duration');
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'API request' }).click();
  await expect(dialog.locator('pre')).toContainText(JSON.stringify(request, null, 2));
  await page.keyboard.press('Escape');
  await panel.getByRole('link', { name: 'Try in Playground' }).click();
  await expect(page).toHaveURL(/\/playground\?/);
  expect(new URL(page.url()).searchParams.get('route')).toBe(request.routeId);
  await expect(page.getByRole('textbox', { name: 'Text to speak', exact: true })).toHaveValue(
    request.input.prompt,
  );
});

test('phone audio comparison distinguishes variable-duration and per-character models', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#compare');
  const panel = page.locator('#compare');
  await panel.getByRole('searchbox').click();
  await panel.getByRole('button', { name: 'Audio', exact: true }).click();
  await panel
    .getByRole('option', { name: /Eleven v4/ })
    .first()
    .click();
  const picker = panel.getByRole('combobox', { name: 'Model' });
  const choose = async (name: string) => {
    await picker.click();
    await panel.getByRole('option', { name, exact: true }).click();
  };
  await choose('Seed Audio 1.5');
  await expect(panel.getByLabel('Text length')).toHaveCount(0);
  await expect(panel).toContainText('$0.0025');
  expect(await panel.innerText()).not.toMatch(/\$0\.00(?!\d)/);
  await panel.getByRole('button', { name: 'Sources', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('$0.0025');
  await page.keyboard.press('Escape');
  await expect(panel).not.toContainText('$0.90');
  await expect(panel.getByRole('link', { name: 'Try in Playground' })).toBeVisible();
  await choose('GPT-4o mini TTS');
  await expect(panel.getByLabel('Text length')).toHaveCount(0);
  await expect(panel).toContainText('By duration');
  await expect(panel.getByRole('link', { name: 'Try in Playground' })).toBeVisible();
  await panel.getByRole('button', { name: 'MCP prompt' }).click();
  await expect(page.getByRole('dialog').locator('pre')).toContainText('estimate_cost');
  await page.keyboard.press('Escape');
  await choose('Qwen3-TTS Flash');
  await expect(panel.getByLabel('Text length')).toHaveValue('500');
  await expect(panel.getByRole('button', { name: 'Select Alibaba Cloud · SG' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('model search crosses categories and preserves the exact variant and price preset', async ({
  page,
}) => {
  await page.goto('/');
  const panel = page.locator('#compare');
  const search = panel.getByRole('searchbox', { name: 'Search all models' });
  await search.click();
  await search.fill('GPT image 2');
  const results = panel.getByRole('listbox', { name: 'Search results' });
  const first = results.getByRole('option').first();
  await expect(first).toBeInViewport();
  await expect(first.locator('strong')).toHaveText('GPT Image 2');
  await expect(first.locator('img')).toHaveAttribute('src', '/provider-icons/openai.svg');
  await search.press('Enter');
  await expect(results).toBeHidden();
  await expect(panel.getByRole('button', { name: 'Image', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(panel.getByRole('combobox', { name: 'Model' })).toHaveText('GPT Image 2');
  await expect(panel.getByLabel('Duration')).toHaveCount(0);
  const href = await panel.getByRole('link', { name: 'Try in Playground' }).getAttribute('href');
  const params = new URL(href!, page.url()).searchParams;
  expect(params.get('model')).toBe('openai/gpt-image-2');
  expect(params.get('sample')).toContain('medium');
  await panel.getByRole('button', { name: 'MCP prompt' }).click();
  const mcp = await page.getByRole('dialog').locator('pre').innerText();
  expect(JSON.parse(mcp.slice(mcp.indexOf('{')))).toMatchObject({
    modelId: params.get('model'),
    operation: 'text-to-image',
    routeId: params.get('route'),
    input: { resolution: '1K', quality: 'medium' },
  });
  await page.keyboard.press('Escape');
  await search.fill('seedance 2.5');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(panel.getByRole('combobox', { name: 'Model' })).toHaveText('Seedance 2.5 Flash');
});

test('phone search preserves pinned settings on cancel and offers model pages without a text preset', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/#compare');
  const panel = page.locator('#compare');
  const search = panel.getByRole('searchbox');
  await panel.getByLabel('Duration').selectOption('10');
  const fal = panel.getByRole('button', { name: 'Select fal', exact: true });
  await fal.click();
  await search.fill('missing model');
  await expect(panel.getByText(/No matching models/)).toBeVisible();
  await panel.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await search.fill('clarity');
  const details = panel.getByRole('option', { name: /Clarity Upscaler/ });
  await expect(details).toContainText('Model page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(fal).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByLabel('Duration')).toHaveValue('10');
  await panel.getByRole('button', { name: /Switch to lowest/ }).click();
  await expect(fal).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByText('Lowest estimate')).toBeVisible();
  await search.fill('gpt4o mini tts');
  await panel.getByRole('option', { name: /GPT-4o mini TTS/ }).click();
  await expect(panel.getByRole('button', { name: 'Rate / second' })).toBeVisible();
  await expect(panel.getByRole('combobox', { name: 'Model' })).toHaveText('GPT-4o mini TTS');
  await expect(panel.getByLabel('Duration')).toHaveCount(0);
  await search.fill('clarity');
  await details.click();
  await expect(page).toHaveURL(/\/clarity\/clarity-upscaler\?variant=clarity%2Fclarity-upscaler/);
});
