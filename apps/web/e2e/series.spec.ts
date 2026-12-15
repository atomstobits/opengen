import { expect, test } from '@playwright/test';
import { catalog } from '@media-router/catalog';
import {
  expectPlaygroundModel,
  expectPlaygroundOperation,
  selectPlaygroundModel,
  selectPlaygroundOperation,
} from './playground-selector-helpers';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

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
  await expect(page.getByTestId('series-card')).toHaveCount(11);
  const seedance25Card = page.locator('[data-series-id="bytedance/seedance-2.5"]');
  await expect(
    seedance25Card.locator('.provider-icon-tile img[src="/provider-icons/bytedance.svg"]'),
  ).toHaveCount(1);
  await expect(seedance25Card.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.07\s*\/ sec/);
  await expect(seedance25Card.getByTestId('card-savings')).toHaveText('Up to 53% off');
  const seedream5ProCard = page.locator('[data-series-id="bytedance/seedream-5.0-pro"]');
  await expect(seedream5ProCard.getByTestId('card-price')).toHaveText(
    /From\s*\$0\.03825\s*\/ image/,
  );
  await expect(seedream5ProCard.getByTestId('card-savings')).toHaveText('Up to 43% off');
  const seedance10Card = page.locator('[data-series-id="bytedance/seedance-1.0"]');
  await expect(seedance10Card.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.01\s*\/ sec/);
  await expect(seedance10Card.getByTestId('card-savings')).toHaveCount(0);
  for (const [name, href] of [
    ['Seedance 2.5', '/bytedance/seedance-2.5'],
    ['Seedance 2.5 Flash', '/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5-flash'],
    ['Seedance 2.0', '/bytedance/seedance-2.0'],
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
    /480p\s*≈\$0\.10272\s*\/ sec/,
    /720p\s*≈\$0\.23112\s*\/ sec/,
    /1080p\s*≈\$0\.56862\s*\/ sec/,
  ]);
  await expect(
    prices.locator(
      '[data-route-id="fal-undisclosed/bytedance-seedance-2.5"] .price-details summary',
    ),
  ).toHaveText([
    /480p\s*≈\$0\.2205\s*\/ sec/,
    /720p\s*≈\$0\.473\s*\/ sec/,
    /1080p\s*≈\$1\.164\s*\/ sec/,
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
  await expect(max.locator('.route-table tbody tr')).toHaveCount(3);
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
    await expect(section.locator('.route-table tbody tr')).toHaveCount(10);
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
  await expect(standard).toContainText('$0.082513');
  await expect(prime).toContainText('$0.127199');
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
  await expect(page.getByRole('group', { name: 'Latency percentile' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Uptime', exact: true })).toHaveCount(0);
});

test('provider region labels show only disclosed fields and explain missing details', async ({
  page,
}) => {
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
  await expect(tooltip).toContainText('Documented by the provider.');
  await expect(tooltip).toHaveText(/endpoint region.*inference scope.*not disclosed/i);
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
    page.getByRole('heading', { level: 1, name: 'Wan 3.0 Prime playground', exact: true }),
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
  await page.getByRole('tab', { name: 'API & Agent', exact: true }).click();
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
    page.getByRole('heading', { level: 1, name: 'Seedance 2.5 playground', exact: true }),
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
  await page.getByRole('button', { name: 'P99', exact: true }).click();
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
    await expect(page.getByTestId('series-card')).toHaveCount(11);
    const seedance25Card = page.locator('[data-series-id="bytedance/seedance-2.5"]');
    await expect(seedance25Card.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.07\s*\/ sec/);
    await expect(seedance25Card.getByTestId('card-savings')).toHaveText('Up to 53% off');
    const seedream5ProCard = page.locator('[data-series-id="bytedance/seedream-5.0-pro"]');
    await expect(seedream5ProCard.getByTestId('card-price')).toHaveText(
      /From\s*\$0\.03825\s*\/ image/,
    );
    await expect(seedream5ProCard.getByTestId('card-savings')).toHaveText('Up to 43% off');
    const seedance10Card = page.locator('[data-series-id="bytedance/seedance-1.0"]');
    await expect(seedance10Card.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.01\s*\/ sec/);
    await expect(seedance10Card.getByTestId('card-savings')).toHaveCount(0);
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
    /1K\s*≈\$0\.0132\s*\/ image/,
    /2K\s*≈\$0\.0268\s*\/ image/,
    /4K\s*≈\$0\.026\s*\/ image/,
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
  ).toHaveText([/1K\s*\$0\.045\s*\/ image/, /2K\s*\$0\.09\s*\/ image/]);
  await expect(page.locator('.unknown-price')).toHaveCount(0);
});

test('unified official-standard routes filter by feature, switch operations cleanly in Playground, and redirect legacy aliases', async ({
  page,
}) => {
  await page.goto('/bytedance/seedance-2.5');
  const section = variant(page, 'bytedance/seedance-2.5');
  const filter = section.getByRole('group', { name: 'Filter routes by feature' });
  await expect(filter.getByRole('button', { name: 'All (5)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const falRow = section.locator('tr[data-route-id="fal-undisclosed/bytedance-seedance-2.5"]');
  const pikaRow = section.locator('tr[data-route-id="pika-undisclosed/bytedance-seedance-2.5"]');
  await expect(falRow).toHaveAttribute('data-route-group', 'single');
  await expect(falRow).toContainText('Text to video');
  await expect(falRow).toContainText('Image to video');
  await expect(falRow).toContainText('Reference to video');
  await expect(pikaRow).toHaveAttribute('data-route-group', 'single');

  await filter.getByRole('button', { name: 'Image to video', exact: true }).click();
  await expect(section.locator('.route-table tbody tr')).toHaveCount(5);
  await expect(falRow).toHaveAttribute('data-route-group', 'single');
  await expect(pikaRow).toHaveAttribute('data-route-group', 'single');

  await filter.getByRole('button', { name: 'Video editing', exact: true }).click();
  await expect(section.locator('.route-table tbody tr')).toHaveCount(2);
  await expect(
    section.locator('tr[data-route-id="pika-undisclosed/bytedance-seedance-2.5"]'),
  ).toHaveCount(1);
  await expect(
    section.locator('tr[data-route-id="runway-undisclosed/bytedance-seedance-2.5"]'),
  ).toHaveCount(1);

  await filter.getByRole('button', { name: 'Image to video', exact: true }).click();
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
  await flex
    .getByRole('group', { name: 'Filter routes by feature' })
    .getByRole('button', { name: 'Reference to video', exact: true })
    .click();
  await expect(flex.locator('.route-table tbody tr')).toHaveCount(1);
  await expect(flexRow).toContainText('$0.03');
  await expect(flex.locator('.cheapest-trigger')).toHaveCount(0);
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
  await expect(byteplus.locator('.cheapest-trigger')).toContainText('53% off');
  await expect(replicate.locator('.cheapest-trigger')).toHaveCount(0);
  await expect(falRow.locator('.cheapest-trigger')).toHaveCount(0);

  const byteplusTooltip = byteplus.locator('.cheapest-tooltip');
  await expect(byteplusTooltip).toBeHidden();
  await byteplus.locator('.cheapest-trigger').hover();
  await expect(byteplusTooltip).toBeVisible();
  await expect(byteplusTooltip).toContainText('480p · Text to video');
  await expect(byteplusTooltip).toContainText('vs fal (≈$0.2205 / sec)');
  await expect(byteplusTooltip).toContainText('53% off');
  await expect(byteplusTooltip).toContainText('720p · Text to video');
  await expect(byteplusTooltip).toContainText('vs fal (≈$0.473 / sec)');
  await expect(byteplusTooltip).toContainText('51% off');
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

  // Switching to Video editing leaves Pika (selectable 480p/720p/1080p) and Runway
  // (source-derived resolution only) -> no apples-to-apples per-resolution cheapest badge is shown.
  await seedance
    .getByRole('group', { name: 'Filter routes by feature' })
    .getByRole('button', { name: 'Video editing', exact: true })
    .click();
  await expect(seedance.locator('.cheapest-trigger')).toHaveCount(0);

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
    wan
      .getByRole('group', { name: 'Filter routes by feature' })
      .getByRole('button', { name: 'Video editing', exact: true }),
  ).toHaveCount(0);

  await page.goto('/bfl/flux-3-video');
  const flux = variant(page, 'bfl/flux-3-video');
  const bflFluxRow = flux.locator('tr[data-route-id="bfl-undisclosed/bfl-flux-3-video"]');
  const falFluxRow = flux.locator('tr[data-route-id="fal-undisclosed/bfl-flux-3-video"]');
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('Cheapest');
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('Up to 17% off');
  await expect(falFluxRow.locator('.cheapest-trigger')).toContainText('Cheapest');
  await expect(falFluxRow.locator('.cheapest-trigger')).toContainText('19% off');
  // Under All, fal displays its text-to-video rate while winning only video-extend (720p) -> not marked data-cheapest.
  await expect(falFluxRow.locator('.price-details[data-cheapest="true"]')).toHaveCount(0);
  await falFluxRow.locator('.cheapest-trigger').hover();
  await expect(falFluxRow.locator('.cheapest-tooltip')).toBeVisible();
  await expect(falFluxRow.locator('.cheapest-tooltip')).toContainText('Black Forest Labs');
  await page.keyboard.press('Escape');
  await flux
    .getByRole('group', { name: 'Filter routes by feature' })
    .getByRole('button', { name: 'Video extension', exact: true })
    .click();
  await expect(falFluxRow.locator('.price-details[data-cheapest="true"]')).toHaveCount(1);
  await flux
    .getByRole('group', { name: 'Filter routes by feature' })
    .getByRole('button', { name: 'Text to video', exact: true })
    .click();
  await expect(bflFluxRow.locator('.cheapest-trigger')).toContainText('Up to 17% off');
  await expect(falFluxRow.locator('.cheapest-trigger')).toHaveCount(0);
});

test('model series pages render SSR API inputs, limits, and schema links per variant', async ({
  page,
}) => {
  await page.goto('/openai/gpt-image-2');
  const gptImage2 = variant(page, 'openai/gpt-image-2');
  const specs = gptImage2.getByTestId('variant-specs');
  await expect(specs).toBeVisible();
  await specs.locator('summary').click();
  await expect(specs).toContainText('text-to-image, image-edit');
  await expect(specs).toContainText('1K, 2K, 4K');
  await expect(specs).toContainText('Aspect ratios (5)');
  await expect(specs).toContainText('1:1, 16:9, 9:16, 4:3, 3:4');
  await expect(specs).toContainText('auto, low, medium, high');
  await expect(specs).toContainText('Up to 10 per request');
  await expect(specs).toContainText('background');
  await expect(specs.getByRole('link', { name: 'Inspect model schema ↗' })).toHaveAttribute(
    'href',
    '/v1/models/schema?modelId=openai%2Fgpt-image-2&operation=text-to-image',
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
  await page.goto('/openai/gpt-image-2');
  const connect = page.getByTestId('series-connect');
  await expect(connect).toBeVisible();
  await expect(connect).toHaveAttribute('data-model-id', 'openai/gpt-image-2');
  await expect(connect).toHaveAttribute('data-operation', 'text-to-image');

  // Visible AgentPromptBox matches GET /openai/gpt-image-2.md verbatim
  const promptBox = connect.getByTestId('agent-prompt-box');
  await expect(promptBox).toBeVisible();
  const htmlPrompt = (await promptBox.locator('pre code').innerText()).trim();
  expect(htmlPrompt).toContain('openai/gpt-image-2');
  expect(htmlPrompt).toContain('text-to-image');
  expect(htmlPrompt).toContain('/docs/guides/text-to-image.md');

  // Copy page as Markdown fetches remote .md via promise-backed ClipboardItem and writes verbatim text
  await promptBox.getByRole('button', { name: 'Copy page as Markdown', exact: true }).click();
  await expect(promptBox.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  const copiedSeriesMd = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedSeriesMd).toContain('## Connect & Call `openai/gpt-image-2` (`text-to-image`)');

  const mdRes = await page.request.get('/openai/gpt-image-2.md');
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
  for (const label of ['cURL', 'TypeScript', 'Python', 'MCP', 'CLI'] as const) {
    const tab = codeTabs.getByRole('tab', { name: label, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
  await expect(codeTabs.locator('pre code')).toContainText(
    'opengen catalog get openai/gpt-image-2',
  );

  // Switching operation to image-edit updates AgentPromptBox, asset upload step, raw .md links, and matches .md?operation=image-edit
  const opGroup = connect.getByRole('group', {
    name: 'Select operation for connection instructions',
  });
  await opGroup.getByRole('button', { name: /Image edit/i }).click();
  await expect(connect).toHaveAttribute('data-operation', 'image-edit');
  await expect(promptBox.locator('pre code')).toContainText('/v1/assets');
  await expect(promptBox.getByRole('link', { name: 'View raw .md ↗' })).toHaveAttribute(
    'href',
    '/openai/gpt-image-2.md?operation=image-edit',
  );
  const docLinksNav = connect.getByTestId('series-guides-links');
  await expect(docLinksNav.getByRole('link', { name: 'View as Markdown (.md) ↗' })).toHaveAttribute(
    'href',
    '/openai/gpt-image-2.md?operation=image-edit',
  );
  const editMdRes = await page.request.get('/openai/gpt-image-2.md?operation=image-edit');
  expect(editMdRes.status()).toBe(200);
  const editMdText = await editMdRes.text();
  expect(editMdText).toContain('## Connect & Call `openai/gpt-image-2` (`image-edit`)');
  expect(editMdText).toContain('/v1/assets');

  // Doc backlinks resolve cleanly and link back bidirectionally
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
    page.locator('a[href="/openai/gpt-image-2#variant-openai-gpt-image-2"]'),
  ).toBeVisible();

  // Multi-variant switching updates modelId across prompt & code tabs + zero mobile overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/bytedance/seedance-2.5');
  const seedanceConnect = page.getByTestId('series-connect');
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5');
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'text-to-video');

  // popstate query additions and removals sync and reset connection state while preserving later local pills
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
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5');
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'text-to-video');

  // Operation-only query addition and removal also reset cleanly on popstate
  await page.evaluate(() => {
    window.history.pushState(null, '', '/bytedance/seedance-2.5?operation=image-to-video');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'image-to-video');
  await page.evaluate(() => window.history.back());
  await expect(seedanceConnect).toHaveAttribute('data-operation', 'text-to-video');

  const variantGroup = seedanceConnect.getByRole('group', {
    name: 'Select model variant for connection instructions',
  });
  await variantGroup.getByRole('button', { name: 'Seedance 2.5 Flash', exact: true }).click();
  await expect(seedanceConnect).toHaveAttribute('data-model-id', 'bytedance/seedance-2.5-flash');
  await expect(seedanceConnect.getByTestId('agent-prompt-box')).toContainText(
    'bytedance/seedance-2.5-flash',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('model detail hero, variant banner, and ProviderTable Agent prompt CTAs match heights and copy exact prompts', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/bytedance/seedance-2.5');

  // Hero: Get free API key + shared inline TryActionGroup (Agent prompt | Playground) + Connect & API align cleanly on one 46px row.
  const heroActions = page.locator('.series-hero-actions');
  const heroApiKey = heroActions.getByRole('link', { name: 'Get free API key', exact: true });
  const heroTryGroup = heroActions.getByRole('group', { name: 'Try Seedance 2.5', exact: true });
  const heroPlayground = heroTryGroup.getByRole('link', { name: 'Open playground', exact: true });
  const heroCopy = heroTryGroup.getByRole('button', { name: 'Agent prompt', exact: true });
  const heroConnect = heroActions.getByRole('link', { name: 'Connect & API', exact: true });
  await expect(heroApiKey).toBeVisible();
  await expect(heroApiKey).toHaveAttribute(
    'href',
    /^(?:\/auth\/login\?returnTo=%2Fapp%2Fkeys|\/app\/keys)$/,
  );
  await expect(heroTryGroup).toBeVisible();
  await expect(heroPlayground).toBeVisible();
  await expect(heroCopy).toBeVisible();
  await expect(heroConnect).toBeVisible();
  await expect(page.getByTestId('series-hero-reassurance')).toContainText('0% OpenGen markup');

  const heroPrice = page.getByTestId('series-hero-price');
  await expect(heroPrice).toBeVisible();
  await expect(heroPrice).toContainText('From ≈$0.07/s');
  await expect(heroPrice).toContainText('Up to 53% spread');
  const heroStatItems = page.locator('.series-hero-stats-grid > div');
  await expect(heroStatItems).toHaveCount(3);
  const [stat0Box, stat2Box, heroPriceBox] = await Promise.all([
    heroStatItems.nth(0).boundingBox(),
    heroStatItems.nth(2).boundingBox(),
    heroPrice.boundingBox(),
  ]);
  expect(stat0Box).not.toBeNull();
  expect(stat2Box).not.toBeNull();
  expect(heroPriceBox).not.toBeNull();
  expect(Math.abs(stat0Box!.y - stat2Box!.y)).toBeLessThanOrEqual(2);
  expect(stat2Box!.x).toBeGreaterThan(stat0Box!.x);
  expect(heroPriceBox!.y).toBeGreaterThan(stat0Box!.y + stat0Box!.height - 1);
  await expect(page.getByTestId('series-pricing-summary')).toHaveCount(0);
  await expect(page.getByTestId('series-pricing-cta')).toHaveCount(0);

  await expect(
    page.locator('.series-canonical-id').getByRole('link', { name: 'Original model' }),
  ).toBeVisible();
  const [heroApiKeyBox, heroTryBox, heroConnectBox] = await Promise.all([
    heroApiKey.boundingBox(),
    heroTryGroup.boundingBox(),
    heroConnect.boundingBox(),
  ]);
  expect(heroApiKeyBox).not.toBeNull();
  expect(heroTryBox).not.toBeNull();
  expect(heroConnectBox).not.toBeNull();
  expect(Math.abs(heroApiKeyBox!.height - heroTryBox!.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(heroApiKeyBox!.height - heroConnectBox!.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(heroApiKeyBox!.y - heroConnectBox!.y)).toBeLessThanOrEqual(2);

  // Left sidebar: top-level links share left edge, variants are nested cleanly under Providers & variants, and stay single-line.
  const sidebar = page.getByRole('complementary', { name: 'Series navigation', exact: true });
  await expect(sidebar.locator('a[aria-current="location"]')).toHaveCount(1);
  await expect(sidebar.locator('a[aria-current="location"]')).toContainText('Providers & variants');
  await expect(
    page.getByRole('heading', { level: 2, name: 'Providers & variants', exact: true }),
  ).toBeVisible();
  const topLinks = sidebar.locator('a.series-sidebar-top-link');
  await expect(topLinks).toHaveCount(3);
  const topBoxes = await Promise.all([
    topLinks.nth(0).boundingBox(),
    topLinks.nth(1).boundingBox(),
    topLinks.nth(2).boundingBox(),
  ]);
  for (const box of topBoxes) {
    expect(box).not.toBeNull();
    expect(Math.abs(box!.x - topBoxes[0]!.x)).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(topBoxes[0]!.height - topBoxes[1]!.height)).toBeLessThanOrEqual(2);
  const nestedVariants = sidebar.locator('.series-sidebar-sublist a.series-sidebar-variant');
  const nestedCount = await nestedVariants.count();
  expect(nestedCount).toBeGreaterThanOrEqual(2);
  const nestedBoxes = await Promise.all(
    Array.from({ length: nestedCount }, (_, index) => nestedVariants.nth(index).boundingBox()),
  );
  for (const box of nestedBoxes) {
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThan(topBoxes[0]!.x + 8);
    expect(Math.abs(box!.x - nestedBoxes[0]!.x)).toBeLessThanOrEqual(1);
    expect(box!.y).toBeGreaterThan(topBoxes[0]!.y);
    expect(box!.y).toBeLessThan(topBoxes[1]!.y);
  }
  const parentCountBadge = topLinks.nth(0).locator('.series-sidebar-count');
  const variantCountBadges = nestedVariants.locator('.series-sidebar-count');
  await expect(parentCountBadge).toHaveText('9');
  await expect(variantCountBadges).toHaveText(['5', '4']);
  const [parentBadgeBox, firstVariantBadgeBox] = await Promise.all([
    parentCountBadge.boundingBox(),
    variantCountBadges.nth(0).boundingBox(),
  ]);
  expect(parentBadgeBox).not.toBeNull();
  expect(firstVariantBadgeBox).not.toBeNull();
  expect(
    Math.abs(
      parentBadgeBox!.x +
        parentBadgeBox!.width -
        (firstVariantBadgeBox!.x + firstVariantBadgeBox!.width),
    ),
  ).toBeLessThanOrEqual(1);
  await sidebar.getByRole('link', { name: /Connect & API/ }).click();
  await expect(sidebar.locator('a[aria-current="location"]')).toHaveCount(1);
  await expect(sidebar.locator('a[aria-current="location"]')).toContainText('Connect & API');
  await sidebar.getByRole('link', { name: /Providers & variants/ }).click();

  await heroCopy.click();
  await expect(heroActions.getByRole('button', { name: 'Copied', exact: true })).toHaveAttribute(
    'data-copied',
    'true',
  );
  const heroCopied = await page.evaluate(() => navigator.clipboard.readText());
  expect(heroCopied).toContain('/llms.txt');
  expect(heroCopied).toContain('"bytedance/seedance-2.5" (text-to-video)');

  // Variant banner: Agent prompt and Try this variant match heights and copy exact model prompt.
  const seedance = variant(page, 'bytedance/seedance-2.5');
  const bannerActions = seedance.locator('.variant-section-actions');
  const bannerCopy = bannerActions.getByRole('button', {
    name: 'Agent prompt',
    exact: true,
  });
  const bannerTry = bannerActions.getByRole('link', { name: 'Try this variant', exact: true });
  await expect(bannerCopy).toHaveAttribute('data-variant', 'banner');
  const [bannerCopyBox, bannerTryBox] = await Promise.all([
    bannerCopy.boundingBox(),
    bannerTry.boundingBox(),
  ]);
  expect(bannerCopyBox).not.toBeNull();
  expect(bannerTryBox).not.toBeNull();
  expect(Math.abs(bannerCopyBox!.height - bannerTryBox!.height)).toBeLessThanOrEqual(1);

  // Verify keyboard activation (focus + Enter) works cleanly on the banner button.
  await bannerCopy.focus();
  await page.keyboard.press('Enter');
  await expect(bannerActions.getByRole('button', { name: 'Copied', exact: true })).toHaveAttribute(
    'data-copied',
    'true',
  );
  const bannerCopied = await page.evaluate(() => navigator.clipboard.readText());
  expect(bannerCopied).toContain('/llms.txt');
  expect(bannerCopied).toContain('"bytedance/seedance-2.5" (text-to-video)');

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
  await seedance
    .getByRole('group', { name: 'Filter routes by feature' })
    .getByRole('button', { name: 'Image to video', exact: true })
    .click();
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
  await seedance
    .getByRole('group', { name: 'Filter routes by feature' })
    .getByRole('button', { name: 'All (5)', exact: true })
    .click();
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

  // Deep-linking ?variant= targets that variant in the hero Agent prompt CTA.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5-flash');
  await page
    .locator('.series-hero-actions')
    .getByRole('button', { name: 'Agent prompt', exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    '"bytedance/seedance-2.5-flash"',
  );

  // Image peach variant banner renders equal-height CTAs and copies image operation prompt.
  await page.goto('/openai/gpt-image-2');
  const gptBanner = variant(page, 'openai/gpt-image-2').locator('.variant-section-actions');
  const gptCopy = gptBanner.getByRole('button', { name: 'Agent prompt', exact: true });
  const gptTry = gptBanner.getByRole('link', { name: 'Try this variant', exact: true });
  const [gptCopyBox, gptTryBox] = await Promise.all([gptCopy.boundingBox(), gptTry.boundingBox()]);
  expect(gptCopyBox).not.toBeNull();
  expect(gptTryBox).not.toBeNull();
  expect(Math.abs(gptCopyBox!.height - gptTryBox!.height)).toBeLessThanOrEqual(1);
  await gptCopy.click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    '"openai/gpt-image-2" (text-to-image)',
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
    'Seedance 2.5 API & MCP Pricing: ≈$0.07/s, Up to 53% Off | OpenGen',
  );
  await expect(page.getByTestId('series-pricing-summary')).toHaveCount(0);
  const heroPrice = page.getByTestId('series-hero-price');
  await expect(heroPrice).toBeVisible();
  await expect(heroPrice).toContainText('From ≈$0.07/s');
  await expect(heroPrice).toContainText('Up to 53% spread');

  // Verify the main column leads directly with Providers & variants (no duplicate summary block above it).
  const firstChildId = await page
    .locator('.series-main > :first-child')
    .evaluate((el) => el.getAttribute('id'));
  expect(firstChildId).toBe('providers');

  // Extractable pricing summary prose stays in SSR HTML under #about.
  const aboutPricing = page.getByTestId('series-about-pricing-summary');
  await expect(aboutPricing).toContainText('≈$0.07 / sec');
  await expect(aboutPricing).toContainText('≈$70.00 per 1,000 sec');

  // Verify zero horizontal page overflow at 390px mobile width on multi-region Alibaba Wan 3.0.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/alibaba/wan-3.0');
  await expect(page).toHaveTitle(
    'Wan 3.0 API & MCP Pricing: From $0.033/s, Up to 35% Off | OpenGen',
  );
  await expect(page.getByTestId('series-pricing-summary')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-price')).toContainText('From $0.033/s');
  await expect(page.getByTestId('series-about-pricing-summary')).toContainText(
    'CN, SG, JP, DE, US, HK',
  );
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
  await expect(page.getByRole('link', { name: /Get free API key/ })).toHaveCount(3);
  await expect(page.getByTestId('series-pricing-cta')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-reassurance')).toBeVisible();

  // Signed-in visitors see zero signup ingress while TryActionGroup stays visible.
  authenticated = true;
  await page.goto('/bytedance/seedance-2.5');
  await expect(page.getByRole('link', { name: /Get free API key/ })).toHaveCount(0);
  await expect(page.getByTestId('series-pricing-cta')).toHaveCount(0);
  await expect(page.getByTestId('series-hero-reassurance')).toHaveCount(0);
  const heroTryGroup = page
    .locator('.series-hero-actions')
    .getByRole('group', { name: 'Try Seedance 2.5', exact: true });
  await expect(heroTryGroup).toBeVisible();
  await expect(
    heroTryGroup.getByRole('link', { name: 'Open playground', exact: true }),
  ).toBeVisible();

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
