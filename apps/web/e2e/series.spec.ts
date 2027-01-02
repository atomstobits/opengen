import { expect, test } from '@playwright/test';
import { catalog } from '@media-router/catalog';
import { holdScripts, hydrated } from './hydration-helpers';
import {
  expectPlaygroundModel,
  expectPlaygroundOperation,
  selectPlaygroundModel,
  selectPlaygroundOperation,
} from './playground-selector-helpers';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const isEe = process.env.OPENGEN_EDITION === 'ee';
const evidenceDir = path.resolve(import.meta.dirname, '../../..', 'docs/evidence');
const variant = (page: import('@playwright/test').Page, id: string) =>
  page.locator(`[data-testid="series-variant"][data-model-id="${id}"]`);

test('company pages expose every owned variant through its canonical series', async ({ page }) => {
  await page.goto('/bytedance');
  await expect(
    page.getByRole('heading', { level: 1, name: 'ByteDance', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.provider-hero-mark img[src="/provider-icons/bytedance.svg"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId('series-card')).toHaveCount(13);
  const seedance25Card = page.locator('[data-series-id="bytedance/seedance-2.5"]');
  await expect(
    seedance25Card.locator('.provider-icon-tile img[src="/provider-icons/bytedance.svg"]'),
  ).toHaveCount(1);
  await expect(seedance25Card.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.07\s*\/ sec/);
  await expect(seedance25Card.getByTestId('card-savings')).toHaveText('Up to 50% off');
  const seedream5ProCard = page.locator('[data-series-id="bytedance/seedream-5.0-pro"]');
  await expect(seedream5ProCard.getByTestId('card-price')).toHaveText(/From\s*\$0\.04\s*\/ image/);
  await expect(seedream5ProCard.getByTestId('card-savings')).toHaveText('Up to 47% off');
  const seedance10Card = page.locator('[data-series-id="bytedance/seedance-1.0"]');
  await expect(seedance10Card.getByTestId('card-price')).toHaveText(/From\s*\$0\.009\s*\/ sec/);
  await expect(seedance10Card.getByTestId('card-savings')).toHaveText('Up to 17% off');
  for (const [name, href] of [
    ['Seedance 2.6', '/bytedance/seedance-2.6'],
    ['Seedance 2.5', '/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5'],
    ['Seedance 2.5 Flash', '/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5-flash'],
    ['Seedance 2.0', '/bytedance/seedance-2.0?variant=bytedance%2Fseedance-2.0'],
    ['Seedance 2.0 Fast', '/bytedance/seedance-2.0?variant=bytedance%2Fseedance-2.0-fast'],
    ['Seedance 2.0 Mini', '/bytedance/seedance-2.0?variant=bytedance%2Fseedance-2.0-mini'],
    ['Seedream 5.0 Pro', '/bytedance/seedream-5.0-pro'],
  ] as const) {
    const link = page.locator(`a[href="${href}"]`).filter({ hasText: name }).first();
    await expect(link).toBeVisible();
  }
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({
    path: path.join(evidenceDir, 'company-bytedance-desktop.png'),
    fullPage: true,
  });
  await page.locator('a[href="/bytedance/seedance-2.5"]').first().click();
  await expect(page).toHaveURL(/\/bytedance\/seedance-2\.5$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Seedance 2.5 API & MCP Pricing', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.series-hero-mark img[src="/provider-icons/bytedance.svg"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId('series-variant')).toHaveCount(2);
  await expect(
    variant(page, 'bytedance/seedance-2.5').locator(
      '.provider-initial img[src="/provider-icons/byteplus.svg"]',
    ),
  ).toHaveCount(1);
  await expect(
    variant(page, 'bytedance/seedance-2.5').locator(
      '.provider-initial img[src="/provider-icons/fal.svg"]',
    ),
  ).toHaveCount(1);
  await expect(
    variant(page, 'bytedance/seedance-2.5').locator('.route-table tbody tr'),
  ).toHaveCount(
    catalog.routes.filter((route) => route.modelId === 'bytedance/seedance-2.5').length,
  );
  const prices = variant(page, 'bytedance/seedance-2.5');
  await expect(prices.locator('.route-table tbody tr').first()).toHaveAttribute(
    'data-route-id',
    'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
  );
  await expect(prices.getByRole('link', { name: 'BytePlus', exact: true })).toHaveCount(1);
  const byteplus = prices.locator(
    '[data-route-id="byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5"]',
  );
  await expect(byteplus.locator('.price-details summary')).toHaveText([
    /480p\s*≈\$0\.10\s*\/ sec/,
    /720p\s*≈\$0\.23\s*\/ sec/,
    /1080p\s*≈\$0\.57\s*\/ sec/,
  ]);
  await expect(
    prices.locator(
      '[data-route-id="fal-undisclosed/bytedance-seedance-2.5"] .price-details summary',
    ),
  ).toHaveText([
    /480p\s*≈\$0\.21\s*\/ sec/,
    /720p\s*≈\$0\.46\s*\/ sec/,
    /1080p\s*≈\$1\.14\s*\/ sec/,
  ]);
  await expect(prices.locator('.unknown-price')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'ByteDance', exact: true }).first()).toHaveAttribute(
    'href',
    '/bytedance',
  );
  await expect(page).toHaveTitle(/Seedance 2\.5/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /\/bytedance\/seedance-2\.5$/,
  );
});

test('MiniMax H3 groups one Max variant across providers and retains the other variants', async ({
  page,
}) => {
  await page.goto('/minimax/h3');
  await expect(
    page.getByRole('heading', { level: 1, name: 'MiniMax H3 API & MCP Pricing', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'MiniMax', exact: true }).first()).toHaveAttribute(
    'href',
    '/minimax',
  );
  await expect(page.getByTestId('series-variant')).toHaveCount(6);
  for (const id of [
    'minimax/h3',
    'minimax/h3-highspeed',
    'minimax/h3-lite',
    'minimax/h3-max',
    'fal/h3-max-turbo',
    'pika/h3-flex',
  ]) {
    await expect(variant(page, id)).toBeVisible();
    await expect(variant(page, id)).toContainText(id);
    await expect(variant(page, id).locator('.route-table tbody tr')).toHaveCount(
      catalog.routes.filter((route) => route.modelId === id).length,
    );
  }
  const max = variant(page, 'minimax/h3-max');
  await expect(max.locator('.route-table tbody tr')).toHaveCount(4);
  await expect(max.locator('.route-table tbody tr').first()).toHaveAttribute(
    'data-route-id',
    'minimax-undisclosed/minimax-h3-max',
  );
  await expect(max).toContainText('MiniMax');
  await expect(max).toContainText('fal');
  await expect(max).toContainText('Runway');
  await expect(max).toContainText('Listed as H3 Max');
  await expect(max.locator('.variant-attribution .official-tag')).toHaveText('Official');
  const nativeMax = max.locator('tr[data-route-id="minimax-undisclosed/minimax-h3-max"]');
  const falMax = max.locator('tr[data-route-id="fal-undisclosed/minimax-h3-max"]');
  await expect(nativeMax.locator('.provider-name .official-tag')).toHaveText('Official');
  await expect(falMax.locator('.provider-name .official-tag')).toHaveCount(0);
  await expect(
    variant(page, 'fal/h3-max-turbo').locator('.provider-name .official-tag'),
  ).toHaveText(['Official']);
  await expect(variant(page, 'fal/h3-max-turbo').locator('.route-table tbody tr')).toHaveCount(1);
  await expect(variant(page, 'fal/h3-max')).toHaveCount(0);
  await expect(variant(page, 'pika/h3-flex')).toContainText('Pika');
  // Legacy provider-named links select the same canonical Max group.
  await page.goto('/minimax/h3?variant=fal%2Fh3-max');
  await expect(page).toHaveURL(/variant=minimax%2Fh3-max/);
  await expect(max).toHaveClass(/variant-highlighted/);
  await expect(page.getByTestId('series-variant')).toHaveCount(6);
  await expect(
    page.getByRole('heading', { level: 1, name: 'MiniMax H3 API & MCP Pricing', exact: true }),
  ).toBeVisible();
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, 'series-h3-desktop.png'), fullPage: true });
  await page.goto('/fal/h3-max');
  await expect(page).toHaveURL(/\/minimax\/h3\?variant=minimax%2Fh3-max/);
  await variant(page, 'minimax/h3-max')
    .getByRole('link', { name: 'Playground for fal', exact: true })
    .first()
    .click();
  await expectPlaygroundModel(page, 'minimax/h3-max');
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/minimax-h3-max',
  );
  // Legacy model alias + RouteAlias redirect cleanly to the unified canonical route.
  await page.goto('/playground?model=fal%2Fh3-max&route=fal-undisclosed%2Ffal-h3-max');
  await expect(page).toHaveURL(/model=minimax%2Fh3-max/);
  await expect(page).toHaveURL(/route=fal-undisclosed%2Fminimax-h3-max/);
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/minimax-h3-max',
  );
});

test('Wan keeps Standard and Prime in separate provider tables with all regional offerings', async ({
  page,
}) => {
  await page.goto('/alibaba/wan-3.0');
  const standard = variant(page, 'alibaba/wan-3.0');
  const prime = variant(page, 'alibaba/wan-3.0-prime');
  await expect(page.getByTestId('series-variant')).toHaveCount(2);
  for (const section of [standard, prime]) {
    await expect(section.locator('.route-table tbody tr')).toHaveCount(11);
    await expect(section.locator('.provider-name .official-tag')).toHaveCount(6);
    await expect(section.locator('.unknown-price')).toHaveCount(0);
    for (const location of [
      'Endpoint: CN',
      'Endpoint: SG',
      'Endpoint: JP',
      'Endpoint: DE',
      'Endpoint: US',
      'Endpoint: HK',
    ]) {
      await expect(section.locator('.route-table')).toContainText(location);
    }
  }
  await expect(standard).toContainText('$0.08');
  await expect(prime).toContainText('$0.13');
  const verified = standard.locator('[data-route-id="alibaba/ap-southeast-1/wan-3.0"]');
  await expect(verified.getByText('Verified', { exact: true })).toBeVisible();
  await expect(standard.getByText('Verified', { exact: true })).toHaveCount(1);
  await expect(prime.getByText('Verified', { exact: true })).toHaveCount(1);
  await verified.getByRole('link', { name: 'Alibaba Cloud', exact: true }).hover();
  await expect(verified.getByRole('tooltip')).toContainText(
    /text to video and image to video at 480p and 2s/i,
  );
  const primeVerified = prime.locator('[data-route-id="alibaba/ap-southeast-1/wan-3.0-prime"]');
  await primeVerified.getByRole('link', { name: 'Alibaba Cloud', exact: true }).hover();
  await expect(primeVerified.getByRole('tooltip')).toContainText(
    /text to video and image to video at 480p and 2s/i,
  );
  await expect(page.getByRole('columnheader', { name: 'Attempt completion' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Success rate' })).toHaveCount(0);
  await expect(page.getByLabel('Completion percentile')).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Uptime', exact: true })).toHaveCount(0);
});

test('provider region labels and tooltips only show known locations', async ({ page }) => {
  await page.goto('/bytedance/seedance-2.5');
  const row = (route: string) => page.locator(`[data-route-id="${route}"] .provider-region`);
  const unknown = row('fal-undisclosed/bytedance-seedance-2.5');
  const provider = unknown.getByRole('link', { name: 'fal', exact: true });
  const tooltip = unknown.locator('[role="tooltip"]');
  await expect(unknown.locator('.region-line')).toHaveCount(0);
  await expect(unknown.getByText('Region details unavailable')).toHaveCount(0);
  await expect(unknown.locator('.route-state')).toHaveCount(0);
  await expect(tooltip).toBeHidden();
  await provider.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('Documented by the provider.');
  await expect(unknown).not.toContainText(/undisclosed/i);
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await page.mouse.move(1, 1);
  await provider.hover();
  await expect(tooltip).toBeVisible();
  await page.mouse.move(1, 1);
  await expect(tooltip).toBeHidden();
  await provider.focus();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await expect(provider).toBeFocused();
  await page.keyboard.press('Tab');
  await provider.focus();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(tooltip).toBeHidden();

  const endpointOnly = row('byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5');
  await expect(endpointOnly.locator('.endpoint-region')).toHaveText('Endpoint: SG');
  await expect(endpointOnly.locator('svg')).toHaveCount(1);
  await expect(endpointOnly.locator('.scope-tag')).toHaveCount(0);

  await page.goto('/bytedance/seedance-2.0');
  const scopeOnly = row('fal-seedance-us-account-enabled/bytedance-seedance-2.0');
  await expect(scopeOnly.locator('.scope-tag')).toHaveText('Inference scope: Regional');
  await expect(scopeOnly.locator('svg, .endpoint-region')).toHaveCount(0);

  await page.goto('/alibaba/wan-3.0');
  const disclosed = row('alibaba/eu-central-1/wan-3.0');
  await expect(disclosed.locator('.endpoint-region')).toHaveText('Endpoint: DE');
  await expect(disclosed.locator('.scope-tag')).toHaveText('Inference scope: Global');
  await expect(disclosed.locator('svg')).toHaveCount(1);
  await expect(disclosed.locator('.route-state')).toHaveCount(0);
  const documented = disclosed.locator('[role="tooltip"]');
  await expect(documented).toBeHidden();
  await disclosed.getByRole('link', { name: 'Alibaba Cloud' }).hover();
  await expect(documented).toBeVisible();
  await expect(documented).toHaveText('Documented by the provider.');
  expect(await disclosed.getAttribute('tabindex')).toBeNull();
});

test('provider Try handoff preserves the exact model variant and regional route', async ({
  page,
}) => {
  await page.goto('/alibaba/wan-3.0');
  await variant(page, 'alibaba/wan-3.0-prime')
    .getByRole('link', { name: 'Playground for Alibaba Cloud · SG', exact: true })
    .click();
  await expect(page).toHaveURL(/model=alibaba%2Fwan-3\.0-prime/);
  await expect(page).toHaveURL(/route=alibaba%2Fap-southeast-1%2Fwan-3\.0-prime/);
  await expect(page).toHaveURL(/\/playground\?/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Playground · Wan 3.0 Prime', exact: true }),
  ).toBeAttached();
  await expectPlaygroundModel(page, 'alibaba/wan-3.0-prime');
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'alibaba/ap-southeast-1/wan-3.0-prime',
  );
  await page.getByLabel('Prompt', { exact: true }).fill('A paper sailboat on still water.');
  await expect(page.getByRole('button', { name: /quote/i })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Wan 3.0 Prime pricing' })).toContainText(
    'Alibaba Cloud · Model Studio · SG',
  );
  const connect = page.getByRole('tab', { name: 'MCP & API', exact: true });
  await hydrated(connect);
  await connect.click();
  await page.getByRole('tab', { name: 'Request JSON', exact: true }).click();
  const requestJson = JSON.parse(
    (await page.getByTestId('playground-code-tabs').locator('pre code').textContent()) ?? '{}',
  );
  expect(requestJson.modelId).toBe('alibaba/wan-3.0-prime');
  expect(requestJson.routeId).toBe('alibaba/ap-southeast-1/wan-3.0-prime');
  await page.getByRole('tab', { name: 'Playground', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
});

test('unknown company and series URLs return a real 404', async ({ page }) => {
  const company = await page.goto('/not-a-company');
  expect(company?.status()).toBe(404);
  await expect(page).toHaveTitle('Page Not Found | OpenGen');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();

  const series = await page.goto('/minimax/not-a-series');
  expect(series?.status()).toBe(404);
  await expect(page).toHaveTitle('Page Not Found | OpenGen');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();

  const nested = await page.goto('/nonexistent/nested/404');
  expect(nested?.status()).toBe(404);
  await expect(page).toHaveTitle('Page Not Found | OpenGen');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});

test('a new route choice overrides a legacy handoff and stays selected while editing inputs', async ({
  page,
}) => {
  await page.goto(
    '/?model=alibaba%2Fwan-3.0-prime&route=alibaba%2Fap-southeast-1%2Fwan-3.0-prime&view=playground#catalog',
  );
  await expect(page).toHaveURL(/\/playground\?/);
  const route = page.getByLabel('Provider route', { exact: true });
  await expect(route).toHaveValue('alibaba/ap-southeast-1/wan-3.0-prime');
  await route.selectOption('alibaba/eu-central-1/wan-3.0-prime');
  await page.getByLabel('Prompt', { exact: true }).fill('A slow tracking shot.');
  await page.getByRole('combobox', { name: 'Resolution', exact: true }).selectOption('1080p');
  await expect(route).toHaveValue('alibaba/eu-central-1/wan-3.0-prime');
  await selectPlaygroundModel(page, 'bytedance/seedance-2.5');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Playground · Seedance 2.5', exact: true }),
  ).toBeAttached();
  await expectPlaygroundModel(page, 'bytedance/seedance-2.5');
  await expect(route).toHaveValue('auto');
  await expect(route.locator('option').nth(1)).toHaveAttribute(
    'value',
    'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
  );
});

test('provider metrics stay regional and the percentile picker reads the selected observation', async ({
  page,
}) => {
  let metricRequests = 0;
  await page.route('**/api/metrics', async (route) => {
    metricRequests += 1;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            routeId: 'alibaba/ap-southeast-1/wan-3.0',
            sampleCount: 20,
            succeeded: 18,
            failed: 2,
            unresolved: 0,
            unclassifiedFailures: 0,
            technicalSuccessRate: 0.9,
            p50CompletionMs: 1200,
            p75CompletionMs: 2000,
            p90CompletionMs: 3000,
            p95CompletionMs: 4000,
            p99CompletionMs: 9500,
            window: '7 days',
            benchmarkOrigin: 'controlled-test-fixture',
          },
        ],
      }),
    });
  });
  await page.goto('/alibaba/wan-3.0');
  const standard = variant(page, 'alibaba/wan-3.0');
  const singapore = standard.locator('tr[data-route-id="alibaba/ap-southeast-1/wan-3.0"]');
  const frankfurt = standard.locator('tr[data-route-id="alibaba/eu-central-1/wan-3.0"]');
  await expect(singapore).toContainText(/1\.2\s?s/);
  await expect(singapore).toContainText(/90(?:\.0+)?%/);
  await expect(frankfurt.locator('.metric-cell')).toHaveText(['', '']);
  await expect(standard).not.toContainText('No observations');
  await expect(standard).not.toContainText(/\b0 samples\b/);
  await page.getByLabel('Completion percentile').selectOption('p99');
  await expect(singapore).toContainText(/9\.5\s?s/);
  await expect(frankfurt.locator('.metric-cell')).toHaveText(['', '']);
  await expect(page.getByRole('columnheader', { name: 'Uptime', exact: true })).toHaveCount(0);
  expect(metricRequests).toBe(1);
});

test.describe('phone series pages', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('keeps grouped variants and regional tables inside the page width', async ({ page }) => {
    await page.goto('/minimax/h3');
    await expect(page.getByTestId('series-variant')).toHaveCount(6);
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: innerWidth,
    }));
    expect(overflow.page).toBeLessThanOrEqual(overflow.viewport);
    await expect(variant(page, 'pika/h3-flex')).toBeVisible();
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({ path: path.join(evidenceDir, 'series-h3-mobile.png'), fullPage: true });
    await page.goto('/bytedance');
    await expect(page.getByTestId('series-card')).toHaveCount(13);
    const seedance25Card = page.locator('[data-series-id="bytedance/seedance-2.5"]');
    await expect(seedance25Card.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.07\s*\/ sec/);
    await expect(seedance25Card.getByTestId('card-savings')).toHaveText('Up to 50% off');
    const seedream5ProCard = page.locator('[data-series-id="bytedance/seedream-5.0-pro"]');
    await expect(seedream5ProCard.getByTestId('card-price')).toHaveText(
      /From\s*\$0\.04\s*\/ image/,
    );
    await expect(seedream5ProCard.getByTestId('card-savings')).toHaveText('Up to 47% off');
    const seedance10Card = page.locator('[data-series-id="bytedance/seedance-1.0"]');
    await expect(seedance10Card.getByTestId('card-price')).toHaveText(/From\s*\$0\.009\s*\/ sec/);
    await expect(seedance10Card.getByTestId('card-savings')).toHaveText('Up to 17% off');
    const companyOverflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: innerWidth,
    }));
    expect(companyOverflow.page).toBeLessThanOrEqual(companyOverflow.viewport);
    await page.screenshot({
      path: path.join(evidenceDir, 'company-bytedance-mobile.png'),
      fullPage: true,
    });
  });
});

test('published token tariffs render as crawlable information without claiming a full quote', async ({
  page,
}) => {
  const route = catalog.routes.find(
    (route) =>
      route.modelId === 'openai/gpt-image-2.5-flare' && route.deploymentId === 'openai-undisclosed',
  )!;
  const raw = await page.request.get('/openai/gpt-image-2.5');
  expect(raw.status()).toBe(200);
  expect(await raw.text()).toContain('class="published-tariff"');
  await page.goto('/openai/gpt-image-2.5');
  const row = variant(page, route.modelId).locator(`[data-route-id="${route.id}"]`);
  const summaries = row.locator('.price-details summary');
  await expect(summaries).toHaveText([
    /1K\s*≈\$0\.01\s*\/ image/,
    /2K\s*≈\$0\.03\s*\/ image/,
    /4K\s*≈\$0\.03\s*\/ image/,
  ]);
  const price = summaries.first();
  await expect(price).toHaveAttribute('title', /per 1M tokens/i);
  await expect(row.locator('.unknown-price')).toHaveCount(0);
  await expect(row.locator('.published-tariff').filter({ visible: true })).toHaveCount(0);
  await price.click();
  await expect(row.locator('.published-tariff').filter({ visible: true })).toHaveCount(1);
  await expect(row).toContainText(/per 1M tokens/i);
  await expect(row).toContainText('Published tariff');
  await expect(row).toContainText('exact request cost unqualified');
  await expect(row).toContainText(`Checked ${route.publishedPricing!.source.checkedAt}`);
  await expect(row).toContainText('actual token consumption');
  await expect(row.getByRole('link', { name: 'Price source' })).toHaveAttribute(
    'href',
    route.publishedPricing!.source.url,
  );
  await page.goto('/bytedance/seedream-5.0-pro');
  await expect(
    page.locator(
      '[data-route-id="replicate-undisclosed/bytedance-seedream-5.0-pro"] .price-details summary',
    ),
  ).toHaveText([/1K\s*\$0\.05\s*\/ image/, /2K\s*\$0\.09\s*\/ image/]);
  await expect(page.locator('.unknown-price')).toHaveCount(0);
});

test('unified official-standard routes filter by feature, switch operations cleanly in Playground, and redirect legacy aliases', async ({
  page,
}) => {
  await page.goto('/bytedance/seedance-2.5');
  const section = variant(page, 'bytedance/seedance-2.5');
  const filter = page.getByLabel('Filter operations');
  await expect(filter).toHaveValue('all');
  await expect(section.locator('.route-table tbody tr')).toHaveCount(7);
  const falRow = section.locator('tr[data-route-id="fal-undisclosed/bytedance-seedance-2.5"]');
  const pikaRow = section.locator('tr[data-route-id="pika-undisclosed/bytedance-seedance-2.5"]');
  await expect(falRow).toHaveAttribute('data-route-group', 'single');
  await expect(falRow).toContainText('Text to video');
  await expect(falRow).toContainText('Image to video');
  await expect(falRow).toContainText('Reference to video');
  await expect(pikaRow).toHaveAttribute('data-route-group', 'single');

  await filter.selectOption('image-to-video');
  await expect(section.locator('.route-table tbody tr')).toHaveCount(7);
  await expect(falRow).toHaveAttribute('data-route-group', 'single');
  await expect(pikaRow).toHaveAttribute('data-route-group', 'single');

  await filter.selectOption('video-edit');
  await expect(section.locator('.route-table tbody tr')).toHaveCount(4);
  await expect(
    section.locator('tr[data-route-id="pika-undisclosed/bytedance-seedance-2.5"]'),
  ).toHaveCount(1);
  await expect(
    section.locator('tr[data-route-id="runway-undisclosed/bytedance-seedance-2.5"]'),
  ).toHaveCount(1);
  await expect(
    section.locator('tr[data-route-id="atlascloud-undisclosed/bytedance-seedance-2.5"]'),
  ).toHaveCount(1);
  await expect(
    section.locator('tr[data-route-id="atlascloud-us/bytedance-seedance-2.5"]'),
  ).toHaveCount(1);

  await filter.selectOption('image-to-video');
  await falRow
    .getByRole('link', { name: 'Playground for fal · Image to video', exact: true })
    .click();
  await expect(page).toHaveURL(/operation=image-to-video/);
  await expect(page).toHaveURL(/route=fal-undisclosed%2Fbytedance-seedance-2\.5/);
  await expectPlaygroundOperation(page, 'image-to-video');
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/bytedance-seedance-2.5',
  );
  await expect(page.getByRole('region', { name: 'Seedance 2.5 pricing' })).toContainText('fal');
  await expect(page.getByRole('region', { name: 'Seedance 2.5 pricing' })).not.toContainText(
    'Not disclosed',
  );

  // Switching operation while pinned to a unified route keeps the exact same canonical route ID pinned.
  await selectPlaygroundOperation(page, 'reference-to-video');
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/bytedance-seedance-2.5',
  );

  // Legacy split RouteAlias URLs redirect cleanly to the unified canonical route + operation.
  await page.goto(
    '/playground?model=bytedance%2Fseedance-2.5&route=fal-undisclosed%2Fbytedance%2Fseedance-2.5%2Fimage-to-video',
  );
  await expect(page).toHaveURL(/operation=image-to-video/);
  await expect(page).toHaveURL(/route=fal-undisclosed%2Fbytedance-seedance-2\.5/);
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/bytedance-seedance-2.5',
  );

  // Pika H3 Flex unifies into one route row and updates displayed pricing per operation lens.
  await page.goto('/minimax/h3');
  const flex = variant(page, 'pika/h3-flex');
  await expect(flex.locator('.route-table tbody tr')).toHaveCount(1);
  const flexRow = flex.locator('tr[data-route-id="pika-undisclosed/pika-h3-flex"]');
  await expect(flexRow).toContainText('$0.01');
  await page.getByLabel('Filter operations').selectOption('reference-to-video');
  await expect(flex.locator('.route-table tbody tr')).toHaveCount(1);
  await expect(flexRow).toContainText('$0.03');
  await expect(flex.locator('.cheapest-trigger')).toHaveCount(0);
});

test('published savings follow each price and reuse the homepage palette on phones', async ({
  page,
}) => {
  await page.goto('/#compare');
  const homepage = page
    .locator('#compare')
    .getByRole('button', { name: 'Select BytePlus · SG' })
    .getByText('50% off');
  const color = await homepage.evaluate((el) => getComputedStyle(el).color);

  await page.goto('/bytedance/seedance-2.6');
  const table = variant(page, 'bytedance/seedance-2.6');
  const route = (id: string) => table.locator('tr[data-route-id^="' + id + '/"]');
  const badges = (id: string) => route(id).locator('.price-details summary .discount-badge');
  await expect(badges('byteplus-modelark-ap-southeast-1')).toHaveText([
    '50% off',
    '50% off',
    '50% off',
  ]);
  await expect(badges('runway-undisclosed')).toHaveText(['37% off', '42% off', '42% off']);
  await expect(badges('fal-undisclosed')).toHaveCount(0);
  await expect(badges('pika-undisclosed')).toHaveText(['52% off', '52% off', '52% off']);
  await expect(table.locator('.cheapest-trigger')).toHaveCount(1);
  await expect(badges('byteplus-modelark-ap-southeast-1').first()).toHaveCSS('color', color);
  await expect(badges('runway-undisclosed').first()).not.toHaveCSS('color', color);
  await page.setViewportSize({ width: 320, height: 780 });
  const rate = route('runway-undisclosed').locator('.price-details').first();
  await rate.locator('summary').click();
  await expect(rate.locator('.price-detail-body')).toContainText(
    '37% off the highest published rate',
  );
  await expect(rate.locator('.price-detail-body')).toContainText('fal');
  expect(
    await table
      .locator('td.price-cell')
      .evaluateAll((cells) => cells.every((cell) => cell.scrollWidth <= cell.clientWidth)),
  ).toBe(true);
  await page.getByLabel('Filter operations').selectOption('video-edit');
  await expect(badges('runway-undisclosed')).toHaveCount(0);
  await expect(badges('byteplus-modelark-ap-southeast-1').first()).toHaveCSS('color', color);
});

test('cheapest route highlight shows xx% off vs highest priced route with hover details', async ({
  page,
}) => {
  await page.goto('/bytedance/seedance-2.5');
  const seedance = variant(page, 'bytedance/seedance-2.5');
  const replicate = seedance.locator(
    'tr[data-route-id="replicate-undisclosed/bytedance-seedance-2.5"]',
  );
  const byteplus = seedance.locator(
    'tr[data-route-id="byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5"]',
  );
  const falRow = seedance.locator('tr[data-route-id="fal-undisclosed/bytedance-seedance-2.5"]');
  await expect(byteplus.locator('.cheapest-trigger')).toContainText('Cheapest');
  await expect(byteplus.locator('.cheapest-trigger')).toContainText('50% off');
  await expect(replicate.locator('.cheapest-trigger')).toHaveCount(0);
  await expect(falRow.locator('.cheapest-trigger')).toHaveCount(0);

  const byteplusTooltip = byteplus.locator('.cheapest-tooltip');
  await expect(byteplusTooltip).toBeHidden();
  await byteplus.locator('.cheapest-trigger').hover();
  await expect(byteplusTooltip).toBeVisible();
  await expect(byteplusTooltip).toContainText('480p · Text to video');
  await expect(byteplusTooltip).toContainText('vs fal (≈$0.21 / sec)');
  await expect(byteplusTooltip).toContainText('50% off');
  await expect(byteplusTooltip).toContainText('720p · Text to video');
  await expect(byteplusTooltip).toContainText('vs fal (≈$0.46 / sec)');
  // Clicking after hover pins the tooltip open instead of immediately collapsing it; a second click closes it.
  await byteplus.locator('.cheapest-trigger').click();
  await expect(byteplusTooltip).toBeVisible();
  await byteplus.locator('.cheapest-trigger').click();
  await expect(byteplusTooltip).toBeHidden();
  await page.mouse.move(1, 1);
  await byteplus.locator('.cheapest-trigger').hover();
  await expect(byteplusTooltip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(byteplusTooltip).toBeHidden();

  // Switching to Video editing compares Pika, Atlas Cloud (standard), and Atlas Cloud US
  // (selectable 480p/720p/1080p) while excluding Runway's source-derived resolution -> Pika is cheapest.
  await page.getByLabel('Filter operations').selectOption('video-edit');
  await expect(seedance.locator('.cheapest-trigger')).toHaveCount(1);
  await expect(
    seedance.locator(
      'tr[data-route-id="pika-undisclosed/bytedance-seedance-2.5"] .cheapest-trigger',
    ),
  ).toContainText('Cheapest');

  await page.goto('/alibaba/wan-3.0');
  const wan = variant(page, 'alibaba/wan-3.0');
  const frankfurt = wan.locator('tr[data-route-id="alibaba/eu-central-1/wan-3.0"]');
  const singapore = wan.locator('tr[data-route-id="alibaba/ap-southeast-1/wan-3.0"]');
  const pikaRow = wan.locator('tr[data-route-id="pika-undisclosed/alibaba-wan-3.0"]');
  await expect(pikaRow.locator('.cheapest-trigger')).toContainText('Cheapest');
  await expect(pikaRow.locator('.cheapest-trigger')).toContainText('35% off');
  await expect(frankfurt.locator('.cheapest-trigger')).toHaveCount(0);
  await expect(singapore.locator('.cheapest-trigger')).toHaveCount(0);
  await expect(
    page.getByLabel('Filter operations').locator('option[value="video-edit"]'),
  ).toHaveCount(0);

  await page.goto('/bfl/flux-3-video');
  const flux = variant(page, 'bfl/flux-3-video');
  const bflFluxRow = flux.locator('tr[data-route-id="bfl-undisclosed/bfl-flux-3-video"]');
  const falFluxRow = flux.locator('tr[data-route-id="fal-undisclosed/bfl-flux-3-video"]');
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('Cheapest');
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('Up to 54% off');
  await expect(falFluxRow.locator('.cheapest-trigger')).toHaveCount(0);
  await expect(falFluxRow.locator('.price-details[data-cheapest="true"]')).toHaveCount(0);
  await bflFluxRow.locator('.cheapest-trigger').hover();
  await expect(bflFluxRow.locator('.cheapest-tooltip')).toBeVisible();
  await expect(bflFluxRow.locator('.cheapest-tooltip')).toContainText('fal');
  await page.keyboard.press('Escape');
  await page.getByLabel('Filter operations').selectOption('video-extend');
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('54% off');
  await expect(bflFluxRow.locator('.price-details[data-cheapest="true"]')).toHaveCount(2);
  await expect(falFluxRow.locator('.price-details[data-cheapest="true"]')).toHaveCount(0);
  await page.getByLabel('Filter operations').selectOption('text-to-video');
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('Up to 25% off');
  await expect(falFluxRow.locator('.cheapest-trigger')).toHaveCount(0);
});

test('model series pages render SSR API inputs, limits, and schema links per variant', async ({
  page,
}) => {
  await page.goto('/openai/gpt-image-2.5');
  const flare = variant(page, 'openai/gpt-image-2.5-flare');
  const specs = flare.getByTestId('variant-specs');
  await expect(specs).toBeVisible();
  await specs.locator('summary').click();
  await expect(specs).toContainText('text-to-image, image-edit');
  await expect(specs).toContainText('1K, 2K, 4K');
  await expect(specs).toContainText('Aspect ratios (5)');
  await expect(specs).toContainText('1:1, 16:9, 9:16, 4:3, 3:4');
  await expect(specs).toContainText('auto, low, medium, high, xhigh, max');
  await expect(specs).toContainText('Up to 10 per request');
  await expect(specs).toContainText('background');
  await expect(specs.getByRole('link', { name: 'Inspect model schema ↗' })).toHaveAttribute(
    'href',
    '/v1/models/schema?modelId=openai%2Fgpt-image-2.5-flare&operation=text-to-image',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('model series pages render single-source connect docs, AgentPromptBox, doc backlinks, and exact .md parity', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/google/nano-banana-3');
  const connect = page.getByTestId('series-connect');
  await expect(connect).toBeVisible();
  await expect(connect).toHaveAttribute('data-model-id', 'google/nano-banana-3');
  await expect(connect).toHaveAttribute('data-operation', 'text-to-image');

  // Visible AgentPromptBox matches GET /google/nano-banana-3.md verbatim
  const promptBox = connect.getByTestId('agent-prompt-box');
  await expect(promptBox).toBeHidden();
  await connect.getByText('Set up your agent', { exact: true }).click();
  await expect(promptBox).toBeVisible();
  const htmlPrompt = (await promptBox.locator('pre code').innerText()).trim();
  await expect(connect.getByText('Copied instructions', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(htmlPrompt);
  expect(htmlPrompt).toContain('google/nano-banana-3');
  expect(htmlPrompt).toContain('text-to-image');
  expect(htmlPrompt).toContain('/docs/guides/text-to-image.md');

  // Copy page as Markdown fetches remote .md via promise-backed ClipboardItem and writes verbatim text
  await promptBox.getByRole('button', { name: 'Copy page as Markdown', exact: true }).click();
  await expect(promptBox.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  const copiedSeriesMd = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedSeriesMd).toContain('## Connect & Call `google/nano-banana-3` (`text-to-image`)');

  const mdRes = await page.request.get('/google/nano-banana-3.md');
  expect(mdRes.status()).toBe(200);
  const mdText = await mdRes.text();
  const mdPromptMatch = /## Agent Prompt\n\n```text\n([\s\S]*?)\n```/.exec(mdText);
  expect(mdPromptMatch).not.toBeNull();
  const pageOrigin = new URL(page.url()).origin;
  const mdPrompt = mdPromptMatch![1]!.trim();
  const mdOriginMatch = /https?:\/\/[^/\s)]+(?=\/llms\.txt)/.exec(mdPrompt);
  expect(mdOriginMatch).not.toBeNull();
  expect(htmlPrompt.replaceAll(pageOrigin, '{{ORIGIN}}')).toBe(
    mdPrompt.replaceAll(mdOriginMatch![0], '{{ORIGIN}}'),
  );

  // Synced 5-tab code examples exist and switch cleanly
  const codeTabs = connect.getByTestId('docs-code-tabs');
  await expect(codeTabs).toBeHidden();
  await connect.getByText('Code templates', { exact: true }).click();
  for (const label of ['cURL', 'TypeScript', 'Python', 'MCP', 'CLI'] as const) {
    const tab = codeTabs.getByRole('tab', { name: label, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await expect(codeTabs.locator('pre code')).toContainText(
    'opengen catalog get google/nano-banana-3',
  );

  await connect.getByText('Code templates', { exact: true }).click();
  await expect(connect.getByText('Copied CLI template', { exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(await codeTabs.locator('pre code').innerText());
  await connect.getByRole('button', { name: 'Hide Code templates', exact: true }).click();
  await expect(codeTabs).toBeHidden();
  await connect.getByRole('button', { name: 'Preview Code templates', exact: true }).click();
  await expect(codeTabs).toBeVisible();
  // Switching operation to image-edit updates AgentPromptBox, asset upload step, raw .md links, and matches .md?operation=image-edit
  await connect.getByLabel('Operation', { exact: true }).selectOption('image-edit');
  await expect(connect.getByText('Upload your media')).toBeVisible();
  await expect(connect.getByRole('link', { name: /Edit estimate/ })).toHaveCount(0);
  await connect.getByRole('button', { name: 'Preview API request' }).click();
  const template = connect.locator('pre[aria-label="API request"]');
  await expect(template).toContainText('/v1/generations');
  await expect(template).toContainText('"operation": "image-edit"');
  await expect(template).toContainText('REPLACE_WITH_OWNED_ASSET_KEY');
  await expect(template).toContainText('"maxCostMicros": 0');
  await expect(template).not.toContainText('routeId');
  await expect(connect.locator('pre[aria-label="API request"]')).not.toContainText(
    'pricing/estimate',
  );
  await expect(connect).toHaveAttribute('data-operation', 'image-edit');
  await expect(promptBox.locator('pre code')).toContainText('/v1/assets');
  await expect(promptBox.getByRole('link', { name: 'View raw .md ↗' })).toHaveAttribute(
    'href',
    '/google/nano-banana-3.md?operation=image-edit',
  );
  const docLinksNav = connect.getByTestId('series-guides-links');
  const guides = docLinksNav.getByRole('button', { name: 'Show guides', exact: true });
  await expect(guides).toHaveAttribute('aria-expanded', 'false');
  await expect(docLinksNav.getByRole('link')).toHaveCount(0);
  await guides.click();
  await expect(docLinksNav.getByRole('link', { name: 'Model page in Markdown' })).toHaveAttribute(
    'href',
    '/google/nano-banana-3.md?operation=image-edit',
  );
  await expect(docLinksNav.getByRole('link', { name: 'JSON Schema' })).toHaveAttribute(
    'href',
    '/v1/models/schema?modelId=google%2Fnano-banana-3&operation=image-edit',
  );
  await expect(docLinksNav.locator('a[href="/docs/guides/image-edit"]')).toHaveCount(1);
  const hrefs = await docLinksNav
    .getByRole('link')
    .evaluateAll((els) => els.map((el) => el.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  const editMdRes = await page.request.get('/google/nano-banana-3.md?operation=image-edit');
  expect(editMdRes.status()).toBe(200);
  const editMdText = await editMdRes.text();
  expect(editMdText).toContain('## Connect & Call `google/nano-banana-3` (`image-edit`)');
  expect(editMdText).toContain('/v1/assets');

  // Doc backlinks resolve cleanly and link back bidirectionally
  await expect(docLinksNav.getByRole('heading')).toHaveCount(3);
  await expect(docLinksNav.getByRole('button', { name: 'Hide guides' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(docLinksNav.getByRole('link', { name: /Quickstart/i })).toHaveAttribute(
    'href',
    '/docs/quickstart',
  );
  await expect(
    docLinksNav.getByRole('link', { name: /Interactive API Reference/i }),
  ).toHaveAttribute('href', '/docs/api');
  await docLinksNav.getByRole('link', { name: /Image editing guide/i }).click();
  await expect(page).toHaveURL(/\/docs\/guides\/image-edit$/);
  await expect(page.locator('#supported-models')).toBeVisible();
  await expect(
    page.locator(
      'a[href="/google/nano-banana-3?operation=image-edit#variant-google-nano-banana-3"]',
    ),
  ).toBeVisible();

  // Multi-variant switching updates modelId across prompt & code tabs + zero mobile overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/bytedance/seedance-2.5');
  const seedanceConnect = page.getByTestId('series-connect');
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5-flash');
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'text-to-video');

  // popstate query additions and removals sync and reset connection state while preserving later local choices
  await page.evaluate(() => {
    window.history.pushState(
      null,
      '',
      '/bytedance/seedance-2.5?variant=bytedance/seedance-2.5-flash&operation=image-to-video',
    );
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5-flash');
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'image-to-video');

  await page.evaluate(() => window.history.back());
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5-flash');
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'text-to-video');

  // Operation-only query addition and removal also reset cleanly on popstate
  await page.evaluate(() => {
    window.history.pushState(null, '', '/bytedance/seedance-2.5?operation=image-to-video');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'image-to-video');
  await page.evaluate(() => window.history.back());
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'text-to-video');

  const seedanceVariantPicker = seedanceConnect.getByRole('combobox', { name: 'Exact variant' });
  await expect(seedanceVariantPicker).not.toHaveAttribute('popovertarget', /./, {
    timeout: 10_000,
  });
  await seedanceVariantPicker.click();
  await seedanceConnect.getByRole('option', { name: 'Seedance 2.5', exact: true }).click();
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5');
  await expect(seedanceConnect.getByTestId('agent-prompt-box')).toContainText(
    '"bytedance/seedance-2.5"',
  );
  const directory = seedanceConnect.getByTestId('series-guides-links');
  await directory.getByRole('button', { name: 'Show guides' }).click();
  await expect(
    directory.getByRole('link', { name: 'Text to video guide', exact: true }),
  ).toBeVisible();
  await expect(directory.getByRole('link', { name: 'JSON Schema' })).toHaveAttribute(
    'href',
    /bytedance%2Fseedance-2.5&operation=text-to-video/,
  );
  await directory.getByRole('button', { name: 'Hide guides' }).click();
  await expect(directory.getByRole('link')).toHaveCount(0);
  await expect(page.locator('#estimate').getByLabel('Model', { exact: true })).toHaveText(
    'Seedance 2.5',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('series pricing links, MCP instructions and route prompts use the selected variant', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/bytedance/seedance-2.5');

  const hero = page.locator('.series-hero');
  const estimate = hero.locator('#estimate');
  await expect(
    hero.getByRole('link', {
      name: isEe ? /Sign up (?:free|for free generations)/ : /Get free API key/,
    }),
  ).toBeVisible();
  await expect(estimate.getByLabel('Model', { exact: true })).toHaveText('Seedance 2.5 Flash');
  await expect(estimate.getByRole('link', { name: 'Playground' })).toHaveAttribute(
    'href',
    /model=bytedance%2Fseedance-2.5-flash/,
  );
  await expect(estimate.getByRole('link', { name: 'MCP & API' })).toHaveAttribute(
    'href',
    '#connect',
  );
  await expect(hero).toContainText('No subscription');
  const sidebar = page.getByRole('complementary', { name: 'Series navigation' });
  await expect(sidebar.locator('a[aria-current="location"]')).toHaveCount(1);
  await expect(sidebar.getByRole('group', { name: 'Variants' }).getByRole('link')).toHaveCount(2);
  await expect(sidebar).toContainText('$0.27');
  await expect(sidebar).toContainText('50% off at 480p');
  await sidebar.getByRole('link', { name: /MCP & API/ }).click();
  await expect(sidebar.locator('a[aria-current="location"]')).toContainText('MCP & API');
  await sidebar.getByRole('link', { name: /Variant pricing/ }).click();

  const seedance = variant(page, 'bytedance/seedance-2.5');
  const actions = seedance.locator('.variant-section-actions');
  const connect = actions.getByRole('link', { name: 'MCP & API' });
  const play = actions.getByRole('link', { name: 'Try Seedance 2.5' });
  await expect(play).toHaveAttribute('href', /model=bytedance%2Fseedance-2.5&/);
  expect(
    Math.abs((await connect.boundingBox())!.height - (await play.boundingBox())!.height),
  ).toBeLessThanOrEqual(1);
  await connect.click();
  await expect(page.getByTestId('series-connect')).toHaveAttribute(
    'data-model-id',
    'bytedance/seedance-2.5',
  );
  const copy = seedance.getByRole('button', { name: 'Agent prompt', exact: true });
  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(seedance.getByRole('button', { name: 'Copied', exact: true })).toHaveAttribute(
    'data-copied',
    'true',
  );
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('/llms.txt');
  expect(copied).toContain('"bytedance/seedance-2.5" (text-to-video)');

  // ProviderTable row (wide desktop = 1280px, 0 metric cols): expanded split-control shows Agent prompt + Playground inline.
  const byteplusRow = seedance.locator(
    'tr[data-route-id="byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5"]',
  );
  const byteplusGroup = byteplusRow.getByRole('group', {
    name: 'Try BytePlus SG Text to video, Image to video, Reference to video route',
    exact: true,
  });
  await expect(byteplusGroup).toBeVisible();
  const byteplusExpandedAgent = byteplusGroup.getByRole('button', {
    name: 'Agent prompt for BytePlus · SG · Text to video, Image to video, Reference to video',
    exact: true,
  });
  const byteplusExpandedPlayground = byteplusGroup.getByRole('link', {
    name: 'Playground for BytePlus · SG · Text to video, Image to video, Reference to video',
    exact: true,
  });
  await expect(byteplusExpandedAgent).toBeVisible();
  await expect(byteplusExpandedPlayground).toBeVisible();
  await expect(byteplusExpandedPlayground).toHaveAttribute(
    'href',
    /\/playground\?model=bytedance%2Fseedance-2\.5&route=byteplus-modelark-ap-southeast-1%2Fbytedance-seedance-2\.5/,
  );
  await expect(
    byteplusRow.getByRole('button', {
      name: 'Try BytePlus SG Text to video, Image to video, Reference to video route',
      exact: true,
    }),
  ).toBeHidden();
  await expect(byteplusGroup).toContainText('Try this route');

  const beforeCopyWidth = (await byteplusExpandedAgent.boundingBox())!.width;
  await byteplusExpandedAgent.click();
  await expect(
    byteplusGroup.getByRole('button', {
      name: /Copied agent prompt for BytePlus/,
    }),
  ).toHaveAttribute('data-copied', 'true');
  const afterCopyWidth = (await byteplusGroup.locator('button').first().boundingBox())!.width;
  expect(Math.abs(beforeCopyWidth - afterCopyWidth)).toBeLessThanOrEqual(1);
  const byteplusPrompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(byteplusPrompt).toContain('"bytedance/seedance-2.5" (text-to-video)');
  expect(byteplusPrompt).toContain(
    'on route "byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5" (SG endpoint)',
  );

  // Filtering by feature updates the copied operation and omits undisclosed regions cleanly.
  await page.getByLabel('Filter operations').selectOption('image-to-video');
  const falRow = seedance.locator('tr[data-route-id="fal-undisclosed/bytedance-seedance-2.5"]');
  await falRow
    .getByRole('button', { name: 'Agent prompt for fal · Image to video', exact: true })
    .click();
  const falPrompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(falPrompt).toContain('"bytedance/seedance-2.5" (image-to-video)');
  expect(falPrompt).toContain('on route "fal-undisclosed/bytedance-seedance-2.5".');
  expect(falPrompt).not.toContain('endpoint)');

  // Compact width (1080px with sidebar -> table container < 780px): collapses to Try menu trigger with full keyboard support.
  await page.setViewportSize({ width: 1080, height: 900 });
  await page.getByLabel('Filter operations').selectOption('all');
  await expect(byteplusGroup).toBeHidden();
  const byteplusTry = byteplusRow.getByRole('button', {
    name: 'Try BytePlus SG Text to video, Image to video, Reference to video route',
    exact: true,
  });
  await expect(byteplusTry).toBeVisible();
  await expect(byteplusTry).toHaveText('Try');
  await byteplusTry.focus();
  await page.keyboard.press('Enter');

  const byteplusMenu = page.getByRole('menu', {
    name: 'Try BytePlus · SG · Text to video, Image to video, Reference to video',
  });
  await expect(byteplusMenu).toBeVisible();
  const byteplusAgentItem = byteplusMenu.getByRole('menuitem', { name: /Agent prompt/ });
  const byteplusPlaygroundItem = byteplusMenu.getByRole('menuitem', { name: /Playground/ });
  await expect(byteplusAgentItem).toBeFocused();
  await expect(byteplusPlaygroundItem).toHaveAttribute(
    'href',
    /\/playground\?model=bytedance%2Fseedance-2\.5&route=byteplus-modelark-ap-southeast-1%2Fbytedance-seedance-2\.5/,
  );

  // Tab from inside the menu dismisses it without trapping focus.
  await page.keyboard.press('Tab');
  await expect(byteplusMenu).toHaveCount(0);

  // Re-open with Space, copy Agent prompt with Enter, and confirm trigger regains focus on auto-close.
  await byteplusTry.focus();
  await page.keyboard.press('Space');
  await expect(byteplusAgentItem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(byteplusMenu.getByRole('menuitem', { name: /Copied/ })).toHaveAttribute(
    'data-copied',
    'true',
  );
  await expect(byteplusMenu).toHaveCount(0);
  await expect(byteplusRow.getByRole('button', { name: /Copied agent prompt/ })).toBeFocused();

  // Opening the compact menu and widening back to 1440px automatically dismisses the portaled menu.
  await byteplusRow.locator('button[aria-haspopup="menu"]').click();
  await expect(byteplusMenu).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(byteplusMenu).toHaveCount(0);
  await expect(byteplusGroup).toBeVisible();

  await page.goto('/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5');
  await expect(estimate.getByRole('combobox', { name: 'Model', exact: true })).toHaveText(
    'Seedance 2.5',
  );
  await expect(page.getByTestId('agent-prompt-box')).toContainText('"bytedance/seedance-2.5"');
  await page.goto('/openai/gpt-image-2.5');
  await variant(page, 'openai/gpt-image-2.5-flare')
    .getByRole('button', { name: 'Agent prompt', exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    '"openai/gpt-image-2.5-flare" (text-to-image)',
  );
  // Horizontal pill rail activates at <= 960px (tested at 920px).
  await page.setViewportSize({ width: 920, height: 900 });
  const railDirection = await page
    .getByRole('complementary', { name: 'Series navigation', exact: true })
    .evaluate((el) => getComputedStyle(el).flexDirection);
  expect(railDirection).toBe('row');
});

test('route Try control adapts threshold when 5-column live metrics are present', async ({
  page,
}) => {
  await page.route('**/api/metrics', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
            sampleCount: 12,
            succeeded: 12,
            failed: 0,
            unresolved: 0,
            unclassifiedFailures: 0,
            technicalSuccessRate: 1,
            p50CompletionMs: 239380,
            p75CompletionMs: 260000,
            p90CompletionMs: 280000,
            p95CompletionMs: 300000,
            p99CompletionMs: 320000,
            window: '7 days',
            benchmarkOrigin: 'controlled-test-fixture',
          },
        ],
      }),
    });
  });

  // At 1280px with 2 metric columns (table wrap ~902px < 990px), Try stays compact so columns never cramp.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/bytedance/seedance-2.5');
  const seedance = variant(page, 'bytedance/seedance-2.5');
  const byteplusRow = seedance.locator(
    'tr[data-route-id="byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5"]',
  );
  await expect(byteplusRow).toContainText('239.38s');
  await expect(seedance.locator('.route-table-wrap')).toHaveAttribute('data-metric-cols', '2');
  const compactTrigger = byteplusRow.locator('button[aria-haspopup="menu"]');
  const expandedGroup = byteplusRow.getByRole('group', {
    name: 'Try BytePlus SG Text to video, Image to video, Reference to video route',
    exact: true,
  });
  await expect(compactTrigger).toBeVisible();
  await expect(expandedGroup).toBeHidden();

  // At 1440px with 2 metric columns (table wrap ~1058px >= 1000px), Try expands inline cleanly with zero overflow.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(expandedGroup).toBeVisible();
  await expect(compactTrigger).toBeHidden();
  await expect(expandedGroup).toContainText('Try this route');
  const tableFits = await seedance.locator('.route-table-wrap').evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(tableFits.scrollWidth).toBeLessThanOrEqual(tableFits.clientWidth);
});

test('series pages surface headline price in hero, lead straight into variant tables, keep pricing prose in about, and avoid mobile overflow', async ({
  page,
}) => {
  await page.goto('/bytedance/seedance-2.5');
  await expect(page).toHaveTitle(
    'Seedance 2.5 API & MCP Pricing: ≈$0.07/s, Up to 50% Off | OpenGen',
  );
  await expect(page.getByTestId('series-pricing-summary')).toHaveCount(0);
  const heroPrice = page.getByTestId('series-hero-price');
  await expect(heroPrice).toBeVisible();
  await expect(heroPrice).toContainText('From $0.27 per clip');
  await expect(heroPrice).toContainText('Save up to 50%');

  // Verify the main column leads directly with Providers & variants (no duplicate summary block above it).
  const firstChildId = await page
    .locator('.series-main > :first-child')
    .evaluate((el) => el.getAttribute('id'));
  expect(firstChildId).toBe('providers');

  // The price question under #about is answered first, in SSR HTML.
  const aboutPricing = page.getByTestId('series-about-price');
  await expect(aboutPricing.locator('xpath=preceding-sibling::*[1]')).toHaveText(
    'How much does Seedance 2.5 cost?',
  );
  await expect(aboutPricing).toContainText('≈$0.07 / sec');
  await expect(aboutPricing).toContainText('≈$67.20 per 1,000 sec');

  // Verify zero horizontal page overflow at 390px mobile width on multi-region Alibaba Wan 3.0.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/alibaba/wan-3.0');
  await expect(page).toHaveTitle(
    'Wan 3.0 API & MCP Pricing: From $0.03/s, Up to 35% Off | OpenGen',
  );
  await expect(page.getByTestId('series-pricing-summary')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-price')).toContainText('From $0.07 per clip');
  await expect(page.getByTestId('series-about-pricing-summary')).toContainText(
    'CN, SG, JP, DE, US, HK',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Verify mobile provider route table stays 2-column scannable with Try directly under prices and 44px price tap targets.
  await page.goto('/bytedance/seedance-2.5');
  const flashVariant = variant(page, 'bytedance/seedance-2.5-flash');
  const flashWrap = flashVariant.locator('.route-table-wrap');
  const flashFits = await flashWrap.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(flashFits.scrollWidth).toBeLessThanOrEqual(flashFits.clientWidth);
  const cheapestRow = flashVariant.locator('tr[data-cheapest-route="true"]').first();
  const providerCell = cheapestRow.locator('td').first();
  const priceCell = cheapestRow.locator('td.price-cell');
  const mobileTryBtn = cheapestRow.locator('td.route-actions-td button[aria-haspopup="menu"]');
  await expect(mobileTryBtn).toBeVisible();
  const providerBox = await providerCell.boundingBox();
  const priceBox = await priceCell.boundingBox();
  const tryBox = await mobileTryBtn.boundingBox();
  expect(providerBox).not.toBeNull();
  expect(priceBox).not.toBeNull();
  expect(tryBox).not.toBeNull();
  expect(priceBox!.x).toBeGreaterThanOrEqual(providerBox!.x + providerBox!.width);
  expect(tryBox!.x).toBeGreaterThanOrEqual(priceBox!.x - 1);
  expect(tryBox!.y).toBeGreaterThanOrEqual(priceBox!.y + priceBox!.height);
  expect(tryBox!.x + tryBox!.width).toBeLessThanOrEqual(390);
  const cheapestTrigger = cheapestRow.locator('.cheapest-trigger');
  const cheapestTriggerBox = await cheapestTrigger.boundingBox();
  expect(cheapestTriggerBox).not.toBeNull();
  expect(cheapestTriggerBox!.height).toBeGreaterThanOrEqual(44);
  const cheapestSummary = cheapestRow.locator('.price-details > summary').first();
  const summaryBox = await cheapestSummary.boundingBox();
  expect(summaryBox).not.toBeNull();
  expect(summaryBox!.height).toBeGreaterThanOrEqual(44);
  await cheapestSummary.click();
  await expect(cheapestRow.locator('.price-details').first()).toHaveAttribute('open', '');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('series pages hide Get free API key signup ingress when signed in and prefill Playground once from sessionStorage', async ({
  page,
}) => {
  let authenticated = false;
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: authenticated
        ? {
            authenticated: true,
            workspaceId: 'studio-a',
            recoveryScope: 'series-auth-gating-scope',
            scopes: ['read', 'generate'],
            role: 'admin',
            oidcEnabled: true,
          }
        : { authenticated: false, oidcEnabled: true },
    }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 5_000_000, reservedMicros: 0 } }),
  );

  await page.goto('/bytedance/seedance-2.5');
  await expect(page.getByRole('link', { name: /Get free API key/ })).toHaveCount(isEe ? 2 : 4);
  await expect(page.getByTestId('series-pricing-cta')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-reassurance')).toBeVisible();
  await expect(page.getByTestId('series-sidebar-cta')).toBeVisible();
  await expect(page.getByTestId('series-sidebar-signup')).toBeVisible();
  if (isEe) {
    await expect(page.getByTestId('series-hero-reassurance')).toContainText(
      /Sign up (?:free|for free generations)/,
    );
    await expect(page.getByTestId('series-sidebar-signup')).toContainText(
      /Sign up (?:free|for free generations)/,
    );
    await expect(page.locator('.series-hero')).toContainText('No card needed');
  }

  // Clicking Connect Claude / ChatGPT in the sticky desktop sidebar opens the single shared agent dialog.
  await page.getByTestId('series-sidebar-connect-mcp').click();
  await expect(page.locator('dialog.agent-dialog')).toHaveCount(1);
  await expect(page.locator('dialog.agent-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.agent-dialog')).not.toBeVisible();

  // Signed-in visitors see zero signup ingress while hero Playground CTA, TryActionGroup, and sidebar Playground CTA stay visible.
  authenticated = true;
  await page.goto('/bytedance/seedance-2.5');
  await expect(page.getByRole('link', { name: /Get free API key/ })).toHaveCount(0);
  await expect(page.getByTestId('series-pricing-cta')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-reassurance')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-playground')).toBeVisible();
  await expect(page.getByTestId('series-hero-connect-mcp')).toBeVisible();
  await expect(page.getByTestId('series-sidebar-signup')).toHaveCount(0);
  await expect(page.getByTestId('series-sidebar-playground')).toBeVisible();
  await expect(page.locator('#estimate').getByRole('link', { name: 'Playground' })).toBeVisible();
  await expect(page.locator('#estimate').getByRole('link', { name: 'MCP & API' })).toBeVisible();

  // Verify one-time Playground prompt prefill handoff from sessionStorage.
  const promptText = 'Slow dolly shot across misty bamboo forest at dawn';
  await page.evaluate((prompt) => {
    window.sessionStorage.setItem(
      'opengen.playground.v1:prompt-prefill',
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        modelId: 'bytedance/seedance-2.5',
        operation: 'text-to-video',
        prompt,
      }),
    );
  }, promptText);
  await page.goto('/playground?model=bytedance%2Fseedance-2.5&operation=text-to-video');
  await expect(page.getByLabel('Prompt', { exact: true })).toHaveValue(promptText);
  await expect
    .poll(() =>
      page.evaluate(() => window.sessionStorage.getItem('opengen.playground.v1:prompt-prefill')),
    )
    .toBeNull();
});

test('H3 picker, savings, guide and Playground share the exact managed sample', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/minimax/h3');
  const card = page.locator('#estimate');
  const picker = card.getByRole('combobox', { name: 'Model', exact: true });
  await expect(picker).toHaveText('MiniMax H3 Max');
  await expect(card).toContainText('$0.05');
  await expect(card.getByLabel('Duration')).toHaveValue('0.92');
  await picker.click();
  const options = card.getByRole('listbox').getByRole('option');
  await expect(options).toHaveCount(6);
  for (const row of await options.all()) {
    await expect(row).toContainText('From $');
    await expect(row.locator('img')).toHaveCount(1);
  }
  await expect(options.first()).toContainText('76% off at 768p');
  await picker.press('Home');
  await picker.press('Enter');
  await expect(card.getByLabel('Duration')).toHaveValue('4');
  await expect(card).toContainText('$0.06');
  const compare = page.getByRole('button', { name: /Compare .*H3 list rates, 76%/ });
  await compare.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Runway');
  await expect(dialog.getByRole('link')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Estimate with Atlas Cloud' }).click();
  await expect(card.getByLabel('Resolution')).toHaveValue('768p');
  await card.getByLabel('Duration').selectOption('5');
  await expect(card).toContainText('$0.12');
  await card.getByRole('link', { name: 'MCP & API' }).click();
  const connect = page.locator('#connect');
  await expect(connect.getByRole('heading', { name: 'Generate with MCP & API' })).toBeVisible();
  await expect(connect.getByText('Check the price')).toHaveCount(0);
  await expect(connect.locator('pre[aria-label="MCP prompt"]')).toHaveCount(0);
  await connect.getByRole('button', { name: 'Copy MCP prompt' }).click();
  const mcp = connect.locator('pre[aria-label="MCP prompt"]');
  await expect(mcp).toBeVisible();
  const prompt = await mcp.innerText();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
  const call = JSON.parse(prompt.slice(prompt.indexOf('{')));
  expect(call.tool).toBe('generate');
  expect(prompt).toContain('Wait for my approval');
  const { idempotencyKey, ...payload } = call.arguments;
  expect(idempotencyKey).toBeTruthy();
  expect(payload).toMatchObject({
    modelId: 'minimax/h3',
    routeId: 'atlascloud-developer-undisclosed/minimax-h3',
    input: { duration: 5, resolution: '768p' },
    billing: 'managed',
    maxCostMicros: 120000,
  });
  await connect.getByRole('button', { name: 'Copy cURL', exact: true }).click();
  await expect(mcp).toHaveCount(0);
  const api = await connect.locator('pre[aria-label="API request"]').innerText();
  expect(api).toContain('/v1/generations');
  expect(api).toContain('Idempotency-Key: ' + idempotencyKey);
  expect(api).toContain(JSON.stringify(payload, null, 2));
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(api);
  await connect.getByRole('button', { name: 'Close preview' }).click();
  await expect(connect.locator('pre[aria-label="API request"]')).toHaveCount(0);
  await page.locator('.series-sidebar').getByRole('link', { name: 'Quick estimate' }).click();
  await card.getByRole('button', { name: /Variant minimum/ }).click();
  await card.getByRole('button', { name: /Lowest overall/ }).click();
  await card.getByRole('link', { name: 'Playground' }).click();
  await expect(page).toHaveURL(/route=fal-undisclosed%2Fminimax-h3-max/);
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/minimax-h3-max',
  );
  await expect(page.getByRole('spinbutton', { name: 'Duration' })).toHaveValue('0.92');
});

test('MCP and API show the exact model icon in the trigger, menu and selected variant', async ({
  page,
}) => {
  await page.goto('/minimax/h3#connect');
  const connect = page.getByTestId('series-connect');
  const picker = connect.getByRole('combobox', { name: 'Exact variant' });
  const options = connect.getByRole('listbox', { name: 'Model variants' }).getByRole('option');
  const providers = ['minimax', 'minimax', 'minimax', 'minimax', 'fal', 'pika'];
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/minimax.svg');
  await picker.click();
  await expect(options).toHaveCount(providers.length);
  for (const [index, provider] of providers.entries()) {
    const icon = '/provider-icons/' + provider + '.svg';
    await expect(options.nth(index).locator('img')).toHaveAttribute('src', icon);
    await expect(page.getByTestId('series-variant').nth(index).locator('h3 img')).toHaveAttribute(
      'src',
      icon,
    );
  }
  await expect(options.nth(3)).toHaveAttribute('aria-selected', 'true');
  await picker.press('ArrowDown');
  await picker.press('Enter');
  await expect(connect).toHaveAttribute('data-model-id', 'fal/h3-max-turbo');
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/fal.svg');
  await picker.click();
  await options.last().click();
  await expect(connect).toHaveAttribute('data-model-id', 'pika/h3-flex');
  await expect(picker.locator('img')).toHaveAttribute('src', '/provider-icons/pika.svg');
  await expect(page.locator('#estimate [role=combobox] img')).toHaveAttribute(
    'src',
    '/provider-icons/pika.svg',
  );
  await picker.press('Home');
  await picker.press('Escape');
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await expect(picker).toHaveText('H3 Flex · Pika');
  await expect(picker).toBeFocused();
});

for (const [path, area, label, list] of [
  ['/minimax/h3', '#estimate', 'Model', 'Models'],
  ['/minimax/h3', '#connect', 'Exact variant', 'Model variants'],
  ['/', '#compare', 'Model', 'Models'],
] as const)
  test(`a click before hydration still opens the ${label} menu in ${path}${area}`, async ({
    page,
  }) => {
    const resume = await holdScripts(page);
    const card = page.locator(area);
    const picker = card.getByRole('combobox', { name: label, exact: true });
    const options = card.getByRole('listbox', { name: list }).getByRole('option');
    try {
      await page.goto(path, { waitUntil: 'commit' });
      await picker.click();
      await expect(options).toHaveCount(0);
    } finally {
      resume();
    }
    await expect(picker).toHaveAttribute('aria-expanded', 'true', { timeout: 10_000 });
    await expect(options.first()).toBeVisible();
    // After that the menu works as usual.
    await picker.click();
    await expect(picker).toHaveAttribute('aria-expanded', 'false');
    await expect(options).toHaveCount(0);
    await picker.click();
    await expect(options.first()).toBeVisible();
  });

test('an early click that is taken back leaves the menu closed after hydration', async ({
  page,
}) => {
  const resume = await holdScripts(page);
  const picker = page.locator('#connect').getByRole('combobox', { name: 'Exact variant' });
  try {
    await page.goto('/minimax/h3', { waitUntil: 'commit' });
    await expect(picker).toHaveAttribute('popovertarget', /./);
    await picker.click();
    await page.locator('#series-connect-heading').click();
  } finally {
    resume();
  }
  // The menu drops this attribute at the moment it takes over from the browser.
  await expect(picker).not.toHaveAttribute('popovertarget', /./, { timeout: 10_000 });
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await picker.click();
  await expect(picker).toHaveAttribute('aria-expanded', 'true');
});

test('mobile pricing stays readable, without empty galleries on video, image, speech, and asset-only models', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  for (const slug of [
    'minimax/h3',
    'google/nano-banana-3',
    'elevenlabs/eleven-v4',
    'bria/remove-background',
    'openai/gpt-image-2.5',
    'qwen/image-2.1',
  ]) {
    await page.goto('/' + slug);
    await expect(page.locator('#estimate')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      slug,
    ).toBeLessThanOrEqual(320);
    const results = page.locator('#examples article');
    if (['minimax/h3', 'google/nano-banana-3', 'qwen/image-2.1'].includes(slug))
      await expect(results.first()).toBeVisible();
    if (await results.count()) {
      await expect(page.locator('.series-hero a[href="#examples"]')).toBeVisible();
      await expect(page.locator('#examples article').first().locator('a')).toHaveAttribute(
        'href',
        /[&]example=/,
      );
    } else {
      await expect(page.locator('#examples, a[href="#examples"]')).toHaveCount(0);
    }
    await expect(page.locator('#connect')).toBeVisible();
    const variantPicker = page.getByRole('combobox', { name: 'Exact variant' });
    await expect(variantPicker.locator('img')).toHaveCount(1);
    if (slug === 'google/nano-banana-3') await expect(variantPicker).toBeDisabled();
    if (slug === 'minimax/h3' || slug === 'qwen/image-2.1') {
      await expect(variantPicker).not.toHaveAttribute('popovertarget', /./, { timeout: 10_000 });
      await variantPicker.click();
      const options = page.getByRole('listbox', { name: 'Model variants' });
      await expect(options.getByRole('option').locator('img')).toHaveCount(
        slug === 'minimax/h3' ? 6 : 3,
      );
      expect(await options.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
    }
    if (slug === 'minimax/h3' || slug === 'google/nano-banana-3') {
      const modelPicker = page.locator('#estimate').getByRole('combobox', {
        name: 'Model',
        exact: true,
      });
      await expect(modelPicker).not.toHaveAttribute('popovertarget', /./, { timeout: 10_000 });
      await modelPicker.click();
      const menu = page.getByRole('listbox', { name: 'Models' });
      await expect(menu).toBeVisible();
      expect(await menu.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
    }
    if (slug.startsWith('elevenlabs'))
      await expect(page.getByLabel('Text length')).toHaveValue('100');
    if (slug.startsWith('bria'))
      await expect(page.locator('#estimate')).toContainText('The price depends on your request');
  }
});

test('editing the generation prompt refreshes the exact route, previews and cap without spending', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const posts: string[] = [];
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    const path = new URL(req.url()).pathname;
    posts.push(path);
    if (path !== '/v1/pricing/estimate') return route.abort();
    const input = req.postDataJSON();
    if (input.input.prompt === 'Network error') return route.fulfill({ status: 503, json: {} });
    return route.fulfill({
      json: {
        modelId: input.modelId,
        operation: input.operation,
        selectedRouteId: input.routeId,
        estimateOnly: true,
        recommendedMaxCostMicros: 56000,
        candidates: [
          { routeId: input.routeId, executable: true, estimatedCostMicros: 51000, issues: [] },
        ],
      },
    });
  });
  await page.goto('/minimax/h3#connect');
  const c = page.locator('#connect');
  const editor = c.getByRole('textbox', { name: 'Prompt', exact: true });
  const reset = c.getByRole('button', { name: 'Reset sample' });
  const copy = c.getByRole('button', { name: 'Copy MCP prompt', exact: true });
  const curl = c.getByRole('button', { name: 'Copy cURL', exact: true });
  const preview = c.locator('pre[aria-label="MCP prompt"]');
  const sample = await editor.inputValue();
  await copy.click();
  const first = await preview.innerText();
  const oldKey = JSON.parse(first.slice(first.indexOf('{'))).arguments.idempotencyKey;
  await editor.fill('First draft');
  const edited = 'Sunrise over a lake.\nA small boat called "Dawn" crosses the water.';
  await editor.fill(edited);
  await expect(curl).toBeDisabled();
  await expect(c.getByText('$0.05', { exact: true })).toBeVisible();
  await expect(c.getByText('$0.06', { exact: true })).toBeVisible();
  await copy.click();
  const prompt = await preview.innerText();
  const call = JSON.parse(prompt.slice(prompt.indexOf('{')));
  expect(call.arguments.idempotencyKey).not.toBe(oldKey);
  expect(call.arguments).toMatchObject({
    modelId: 'minimax/h3-max',
    routeId: 'fal-undisclosed/minimax-h3-max',
    input: { prompt: edited, duration: 0.92, resolution: '480p' },
    maxCostMicros: 56000,
  });
  await curl.click();
  const command = await c.locator('pre[aria-label="API request"]').innerText();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(command);
  expect(command).toContain(JSON.stringify(edited));
  expect(command).toContain(call.arguments.idempotencyKey);
  expect(command).toContain('"maxCostMicros": 56000');
  await editor.fill('   ');
  await expect(copy).toBeDisabled();
  await expect(curl).toBeDisabled();
  await expect(c.locator('pre[aria-label="API request"]')).toHaveCount(0);
  await editor.fill('Network error');
  await expect(c.getByRole('button', { name: 'Retry estimate' })).toBeVisible();
  await expect(copy).toBeDisabled();
  await reset.click();
  await expect(editor).toHaveValue(sample);
  await expect(copy).toBeEnabled();
  await expect(c).toContainText('$0.05');
  expect(posts).toEqual(['/v1/pricing/estimate', '/v1/pricing/estimate']);
});

test('family defaults stay implicit while exact links, pricing, guides and selection agree', async ({
  page,
}) => {
  const picker = page.locator('#estimate').getByRole('combobox', { name: 'Model', exact: true });
  const selected = page.locator('.variant-highlighted');
  const connect = page.getByTestId('series-connect');
  await page.goto('/minimax/h3');
  await expect(picker).toHaveText('MiniMax H3 Max');
  await expect(page.locator('.selected-variant-label')).toHaveCount(0);
  await page.goto('/minimax/h3?variant=minimax%2Fh3');
  await expect(picker).toHaveText('MiniMax H3');
  await expect(selected).toHaveAttribute('data-model-id', 'minimax/h3');
  await expect(connect).toHaveAttribute('data-model-id', 'minimax/h3');
  await picker.click();
  await page.getByRole('option', { name: 'MiniMax H3 Lite', exact: true }).click();
  await expect(selected).toHaveAttribute('data-model-id', 'minimax/h3-lite');
  await expect(selected.locator('.selected-variant-label')).toHaveText('SELECTED');
  await expect(connect).toHaveAttribute('data-model-id', 'minimax/h3-lite');
  await expect(variant(page, 'minimax/h3').locator('.selected-variant-label')).toHaveCount(0);

  await page.goto('/xai/grok-imagine-video#variant-xai-grok-imagine-video');
  await expect(selected).toHaveAttribute('data-model-id', 'xai/grok-imagine-video');
  const walkthrough = page.getByRole('link', { name: 'Follow the image-to-video walkthrough' });
  await expect(walkthrough).toHaveCount(0);
  await connect.getByRole('combobox', { name: 'Exact variant' }).click();
  await connect.getByRole('option').first().click();
  await expect(walkthrough).toBeVisible();
});

test('fastest sort falls back to official when no visible route has timing data', async ({
  page,
}) => {
  await page.route('**/api/metrics', (r) =>
    r.fulfill({
      json: {
        data: [
          {
            routeId: 'fal-undisclosed/bytedance-seedance-2.5',
            sampleCount: 10,
            p50CompletionMs: 1360,
            technicalSuccessRate: 1,
          },
        ],
      },
    }),
  );
  await page.goto('/bytedance/seedance-2.5');
  const sort = page.getByLabel('Provider order');
  const filter = page.getByLabel('Filter operations');
  await sort.selectOption('latency');
  const rows = variant(page, 'bytedance/seedance-2.5').locator('.route-table tbody tr');
  await expect(rows.first()).toHaveAttribute(
    'data-route-id',
    'fal-undisclosed/bytedance-seedance-2.5',
  );
  await filter.selectOption('video-edit');
  await expect(sort).toHaveValue('official');
  await expect(sort.locator('option[value=latency]')).toHaveCount(0);
  await expect(page.getByLabel('Completion percentile')).toHaveCount(0);
  await filter.selectOption('all');
  await expect(sort).toHaveValue('official');
  await expect(rows.first()).toHaveAttribute(
    'data-route-id',
    'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
  );
});

test('opening a price sample directly in a fresh tab restores the pinned public preset', async ({
  page,
  context,
}) => {
  await page.goto('/minimax/h3');
  const link = page.locator('#estimate').getByRole('link', { name: 'Playground' });
  const href = await link.getAttribute('href');
  const url = new URL(href!, page.url());
  expect(url.searchParams.get('sample')).toBeTruthy();
  expect(url.searchParams.has('prompt')).toBe(false);
  const fresh = await context.newPage();
  await fresh.addInitScript(() => {
    sessionStorage.setItem(
      'opengen.playground.v1:prompt-prefill',
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        modelId: 'minimax/h3-max',
        operation: 'text-to-video',
        prompt: 'Stale prefill',
      }),
    );
  });
  await fresh.goto(url.toString());
  await expect(fresh.getByRole('spinbutton', { name: 'Duration' })).toHaveValue('0.92');
  await expect(fresh.getByLabel('Provider route', { exact: true })).toHaveValue(
    'fal-undisclosed/minimax-h3-max',
  );
  await expect(fresh.getByLabel('Prompt', { exact: true })).toHaveValue(/blue ceramic mug/);
  await expect(fresh.getByRole('link', { name: /Model details/ }).first()).toHaveAttribute(
    'href',
    '/minimax/h3?variant=minimax%2Fh3-max',
  );
  expect(
    await fresh.evaluate(() => sessionStorage.getItem('opengen.playground.v1:prompt-prefill')),
  ).toBeNull();
  await fresh.close();
  url.searchParams.set('sample', 'arbitrary-settings');
  expect((await page.request.get(url.href)).status()).toBe(404);
});

test('Back restores the exact model after an anchor selection while section jumps keep it', async ({
  page,
}) => {
  await page.goto('/minimax/h3?variant=minimax%2Fh3');
  const connect = page.getByTestId('series-connect');
  const chosen = page.locator('.variant-highlighted');
  await expect(connect).toHaveAttribute('data-model-id', 'minimax/h3');
  const nav = page.locator('.series-sidebar');
  await nav.locator('a[href="#variant-minimax-h3-lite"]').click();
  await expect(connect).toHaveAttribute('data-model-id', 'minimax/h3-lite');
  await page.goBack();
  await expect(chosen).toHaveAttribute('data-model-id', 'minimax/h3');
  await expect(connect).toHaveAttribute('data-model-id', 'minimax/h3');
  await expect(page.locator('#estimate').getByLabel('Model', { exact: true })).toHaveText(
    'MiniMax H3',
  );
  await page.goForward();
  await expect(chosen).toHaveAttribute('data-model-id', 'minimax/h3-lite');
  await nav.locator('a[href="#connect"]').click();
  await expect(connect).toHaveAttribute('data-model-id', 'minimax/h3-lite');
});

test('a Seed Audio edit separates published rate, total and cap and rejects unselected pins', async ({
  page,
}) => {
  await page.route('**/v1/pricing/estimate', async (r) => {
    const { modelId, operation, routeId, input } = r.request().postDataJSON();
    const unavailable = input.prompt === 'Unavailable';
    return r.fulfill({
      json: {
        modelId,
        operation,
        estimateOnly: true,
        selectedRouteId: unavailable ? null : routeId,
        recommendedMaxCostMicros: 450000,
        candidates: [
          { routeId, executable: !unavailable, estimatedCostMicros: 125000, issues: [] },
        ],
      },
    });
  });
  await page.goto('/bytedance/seed-audio-1.5#connect');
  const c = page.getByTestId('series-connect');
  await expect(c).toHaveAttribute('data-operation', 'text-to-audio');
  const text = c.getByRole('textbox', { name: 'Prompt' });
  await text.fill('A new line of narration.');
  await expect(c).toContainText('Published rate $0.0025/s');
  await expect(c.getByText('$0.13', { exact: true })).toBeVisible();
  await expect(c.getByText('$0.45', { exact: true })).toBeVisible();
  await text.fill('Unavailable');
  await expect(c.getByText(/No estimate for this prompt/)).toBeVisible();
  await expect(c.getByRole('button', { name: 'Copy MCP prompt', exact: true })).toBeDisabled();
  await expect(c.getByRole('button', { name: 'Copy cURL', exact: true })).toBeDisabled();
});

test('blocked clipboard exposes the exact route ID for manual copying only after failure', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('Blocked');
        },
      },
    }),
  );
  await page.goto('/bytedance/seedance-2.5');
  const id = 'fal-undisclosed/bytedance-seedance-2.5';
  const row = page.locator('tr[data-route-id="' + id + '"]');
  const manual = row.getByRole('textbox', { name: 'Route ID', exact: true });
  await expect(manual).toHaveCount(0);
  await row.getByRole('button', { name: 'Copy route ID' }).click();
  await expect(manual).toHaveValue(id);
  await expect(manual).toBeFocused();
  expect(
    await manual.evaluate((field: HTMLInputElement) =>
      field.value.slice(field.selectionStart!, field.selectionEnd!),
    ),
  ).toBe(id);
});

test('mobile signed-in series page keeps zero-CLS hero CTAs and exposes Playground, free-offer, and BYOK paths', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as unknown as { __clsTotal: number }).__clsTotal = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
        if (!shift.hadRecentInput && typeof shift.value === 'number') {
          (window as unknown as { __clsTotal: number }).__clsTotal += shift.value;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  let promoMode: 'email-otp' | 'google-free' = 'email-otp';
  await page.route('**/api/session', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    await route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'user-mobile-cls-test',
        recoveryScope: 'user-mobile-cls-test',
        scopes: ['read', 'generate'],
        role: 'owner',
        oidcEnabled: true,
        profile: { email: 'tester@example.com' },
      },
    });
  });
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
  );
  await page.route('**/api/promotions', (route) =>
    route.fulfill({
      json: {
        data:
          promoMode === 'google-free'
            ? {
                enabled: true,
                authenticated: true,
                promotions: [
                  {
                    id: 'kling-image-4-new-user-free',
                    kind: 'free-generations',
                    title: '2 free Kling Image 4 generations',
                    badgeLabel: '2 FREE',
                    targetLabel: 'Kling Image 4 · Official Kling AI',
                    description: '2 free generations.',
                    audience: 'new-verified-user',
                    discountPercent: 100,
                    discountBps: 10000,
                    quotaLimit: 2,
                    allowedAuthProviders: ['google', 'github'],
                    matcher: {
                      deploymentIds: ['kling-ap-southeast-1'],
                      modalities: ['image'],
                      modelIdSubstrings: ['image-4'],
                      officialOnly: true,
                    },
                    matchedRouteIds: ['kling-ap-southeast-1/kling-kling-image-4.0'],
                    matchedModelIds: ['kling/kling-image-4.0'],
                    ctaHref: '/kling/kling-image-4',
                    userEligibility: {
                      eligible: true,
                      reason: 'eligible',
                      quotaLimit: 2,
                      usedUnits: 0,
                      reservedUnits: 0,
                      remainingUnits: 2,
                    },
                  },
                ],
                banner: {
                  campaignKey: 'kling-image-4-new-user-free',
                  eyebrow: '2/2 FREE LEFT',
                  headline: '2 free Kling Image 4 · Official Kling AI generations ready',
                  detail: 'Auto-applied at $0 across Playground, API & MCP.',
                  ctaLabel: 'Generate free',
                  ctaHref: '/kling/kling-image-4',
                  requiresSignUp: false,
                  freeRemainingUnits: 2,
                  freeQuotaLimit: 2,
                },
              }
            : {
                enabled: true,
                authenticated: true,
                promotions: [
                  {
                    id: 'kling-image-4-new-user-free',
                    kind: 'free-generations',
                    title: '2 free Kling Image 4 generations',
                    badgeLabel: '2 FREE',
                    targetLabel: 'Kling Image 4 · Official Kling AI',
                    description: '2 free generations.',
                    audience: 'new-verified-user',
                    discountPercent: 100,
                    discountBps: 10000,
                    quotaLimit: 2,
                    allowedAuthProviders: ['google', 'github'],
                    matcher: {
                      deploymentIds: ['kling-ap-southeast-1'],
                      modalities: ['image'],
                      modelIdSubstrings: ['image-4'],
                      officialOnly: true,
                    },
                    matchedRouteIds: ['kling-ap-southeast-1/kling-kling-image-4.0'],
                    matchedModelIds: ['kling/kling-image-4.0'],
                    ctaHref: '/kling/kling-image-4',
                    userEligibility: {
                      eligible: false,
                      reason: 'unsupported-auth-method',
                      quotaLimit: 2,
                      usedUnits: 0,
                      reservedUnits: 0,
                      remainingUnits: 0,
                    },
                  },
                ],
                banner: null,
              },
      },
    }),
  );

  await page.goto('/google/gemini-omni-1.2-flash');
  await expect(page.getByTestId('series-hero-reassurance')).toHaveCount(0);
  const heroPlayground = page.getByTestId('series-hero-playground');
  await expect(heroPlayground).toBeVisible();
  await expect(heroPlayground).toHaveAttribute('href', /model=google%2Fgemini-omni-1\.2-flash/);
  await expect(page.getByTestId('series-hero-connect-mcp')).toBeVisible();
  if (isEe) {
    await expect(page.getByTestId('series-hero-byok-link')).toHaveAttribute(
      'href',
      '/app/providers',
    );
    await expect(page.getByTestId('series-hero-billing-link')).toHaveAttribute(
      'href',
      /^\/billing\?topup=1&returnTo=%2Fplayground/,
    );
  }
  await page.waitForTimeout(300);
  const emailOtpCls = await page.evaluate(
    () => (window as unknown as { __clsTotal: number }).__clsTotal,
  );
  expect(emailOtpCls).toBeLessThan(0.05);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  if (isEe) {
    promoMode = 'google-free';
    await page.goto('/google/gemini-omni-1.2-flash');
    await expect(page.getByTestId('series-hero-playground')).toBeVisible();
    await expect(page.getByTestId('series-hero-free-offer')).toBeVisible();
    await expect(page.getByTestId('series-hero-free-offer')).toHaveAttribute(
      'href',
      /\/playground\?model=kling%2Fkling-image-4\.0/,
    );
    await page.waitForTimeout(300);
    const freeCls = await page.evaluate(
      () => (window as unknown as { __clsTotal: number }).__clsTotal,
    );
    expect(freeCls).toBeLessThan(0.05);
  }
});
