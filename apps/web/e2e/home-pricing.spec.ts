import { test, expect } from '@playwright/test';

test('homepage compares the exact video preset and preserves the route for MCP, HTTP and Playground', async ({
  page,
}) => {
  await page.goto('/');
  const panel = page.getByRole('region', { name: 'Compare prices' });
  const model = panel.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveText('Seedance 2.5 Standard');
  await expect(panel.getByRole('button', { name: 'Select Replicate' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const dialog = page.getByRole('dialog');
  await panel.getByRole('button', { name: 'About Pika list pricing' }).click();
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
test('phone model picker shows provider icons, supports keyboard selection and switches to image rates', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const panel = page.locator('#compare');
  const picker = panel.getByRole('combobox', { name: 'Model' });
  await picker.click();
  const list = panel.getByRole('listbox');
  await expect(
    list.getByRole('option', { name: 'Seedance 2.5 Flash' }).locator('img'),
  ).toHaveAttribute('src', '/provider-icons/bytedance.svg');
  await picker.press('ArrowDown');
  await picker.press('Enter');
  await expect(picker).toHaveText('Seedance 2.5 Flash');
  await expect(panel.getByRole('link', { name: 'Detailed pricing' })).toHaveAttribute(
    'href',
    /variant=bytedance%2Fseedance-2.5-flash/,
  );
  await panel.getByRole('button', { name: 'Image', exact: true }).click();
  await expect(picker).toHaveText('Nano Banana 3');
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/google.svg');
  await expect(panel.getByLabel('Duration')).toHaveCount(0);
  await picker.click();
  await list.getByRole('option', { name: 'Kling Image 4.0' }).click();
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/kling.svg');
  await expect(panel.getByLabel('Resolution')).toHaveValue('2K');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
