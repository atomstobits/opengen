import { expect, test, type Page } from '@playwright/test';
import { getModel, listedModels, seriesHref } from '@media-router/catalog';
import { lifecycleLabel } from '@media-router/contracts/route-helpers';

// The first model that has a shutdown date and still takes jobs.
const model = listedModels().find((item) => item.lifecycle?.shutdownOn);
const sidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.beforeEach(async ({ page }) => {
  test.skip(!model, 'No listed model has a shutdown date.');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: false } }),
  );
});

test('the page of a model that ends shows the date near the title on a phone', async ({ page }) => {
  await page.goto(seriesHref(model!.id)!);
  const line = page.locator('.series-hero').getByRole('link', { name: /Shuts down/ });
  await expect(line).toHaveText(new RegExp(lifecycleLabel(model!.lifecycle!) + '$'));
  await expect(line).toBeInViewport();
  await expect(page.getByRole('note').filter({ hasText: 'Shuts down' })).toHaveCount(1);
  expect(await sidewaysScroll(page)).toBe(0);
});

test('the Playground shows the date in the model list and beside the chosen model on a phone', async ({
  page,
}) => {
  const label = lifecycleLabel(model!.lifecycle!);
  await page.goto('/playground?model=' + encodeURIComponent(model!.id));
  const note = page.getByRole('note').filter({ hasText: label });
  await expect(note).toHaveCount(1);
  const next = getModel(model!.lifecycle!.replacements![0]!)!;
  await expect(note.getByRole('link', { name: next.name, exact: true })).toHaveAttribute(
    'href',
    '/playground?model=' + encodeURIComponent(next.id),
  );
  expect(await sidewaysScroll(page)).toBe(0);

  await page.getByRole('combobox', { name: 'Choose generation model', exact: true }).click();
  const option = page.locator(`[role="option"][data-value="${model!.id}"]`);
  await expect(option).toContainText(label);
  expect(
    await option.getByText(label).evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
});

test('the price search on the home page shows the date', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Search all models' }).fill(model!.name);
  const option = page.getByRole('option').filter({ hasText: lifecycleLabel(model!.lifecycle!) });
  await expect(option.first()).toBeVisible();
  expect(await sidewaysScroll(page)).toBe(0);
});
