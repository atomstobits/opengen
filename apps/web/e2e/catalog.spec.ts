import { expect, test } from '@playwright/test';
import { listedModels, listedSeries } from '@media-router/catalog';
import { expectPlaygroundModel, selectPlaygroundModel } from './playground-selector-helpers';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const evidenceDir = path.resolve(import.meta.dirname, '../../..', 'docs/evidence');
const seriesGroups = (page: import('@playwright/test').Page) =>
  page.getByTestId('model-series-group');
const seriesGroup = (page: import('@playwright/test').Page, seriesId: string) =>
  page.locator(`[data-testid="model-series-group"][data-series-id="${seriesId}"]`);
const cards = (page: import('@playwright/test').Page) => page.locator('.model-directory-card');
const card = (page: import('@playwright/test').Page, modelId: string) =>
  page.locator(`.model-directory-card[data-model-id="${modelId}"]`);

test('the model catalog filters discovery while model pages preserve every regional offering', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/models');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'AI image, video, audio, 3D & world model catalog.',
    }),
  ).toBeVisible();
  const heading = page.locator('.browse-page-heading');
  const startCreating = heading.getByRole('link', { name: 'Start creating', exact: true });
  const copyForAgent = heading.getByRole('button', { name: 'Agent prompt', exact: true });
  await expect(startCreating).toHaveAttribute('href', '/playground');
  await expect(copyForAgent).toHaveAttribute('data-variant', 'inline');
  const [startBox, copyBox] = await Promise.all([
    startCreating.boundingBox(),
    copyForAgent.boundingBox(),
  ]);
  expect(startBox).not.toBeNull();
  expect(copyBox).not.toBeNull();
  expect(Math.abs(startBox!.height - copyBox!.height)).toBeLessThanOrEqual(1);
  await copyForAgent.click();
  await expect(heading.getByRole('button', { name: 'Copied', exact: true })).toHaveAttribute(
    'data-copied',
    'true',
  );
  const modelsPrompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(modelsPrompt).toContain('/llms.txt');
  expect(modelsPrompt).toContain('find_models');
  await expect(seriesGroups(page)).toHaveCount(listedSeries().length);
  await expect(cards(page)).toHaveCount(listedModels().length);
  await expect(
    seriesGroup(page, 'bytedance/seedance-2.5').locator('.model-directory-card'),
  ).toHaveCount(2);
  await expect(
    seriesGroup(page, 'bytedance/seedance-2.0').locator('.model-directory-card'),
  ).toHaveCount(3);
  await expect(seriesGroup(page, 'alibaba/wan-3.0').locator('.model-directory-card')).toHaveCount(
    2,
  );
  const h3Group = seriesGroup(page, 'minimax/h3');
  await expect(h3Group.locator('.model-directory-card')).toHaveCount(6);
  await expect(h3Group.locator('[data-model-id="fal/h3-max-turbo"]')).toContainText('by fal');
  await expect(
    h3Group.locator('[data-model-id="fal/h3-max-turbo"] img[src="/provider-icons/fal.svg"]'),
  ).toHaveCount(1);
  await expect(h3Group.locator('[data-model-id="pika/h3-flex"]')).toContainText('by Pika');
  await expect(
    h3Group.locator('[data-model-id="pika/h3-flex"] img[src="/provider-icons/pika.svg"]'),
  ).toHaveCount(1);
  await expect(
    seriesGroup(page, 'bytedance/seedance-2.5').locator(
      '.model-series-kicker img[src="/provider-icons/bytedance.svg"]',
    ),
  ).toHaveCount(1);
  await expect(page.locator('.hero')).toHaveCount(0);
  await expect(page.locator('.playground-view')).toHaveCount(0);
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, 'catalog-desktop.png') });
  await expect(page.getByLabel('Filter endpoint region').locator('option')).toHaveText([
    'All regions',
    'CN',
    'DE',
    'EU',
    'HK',
    'JP',
    'SG',
    'US',
  ]);
  await expect(card(page, 'openai/gpt-image-2.5-flare')).not.toContainText(/not disclosed/i);
  await expect(card(page, 'alibaba/wan-3.0')).toContainText('Endpoints: CN, DE, HK, JP, SG, US');
  await page.getByLabel('Search models, providers or regions').fill('Wan 3.0');
  await expect(seriesGroups(page)).toHaveCount(1);
  await expect(cards(page)).toHaveCount(2);
  await expect(card(page, 'alibaba/wan-3.0').getByTestId('card-price')).toHaveText(
    /From\s*\$0\.03\s*\/ sec/,
  );
  await expect(card(page, 'alibaba/wan-3.0').getByTestId('card-savings')).toHaveText(
    'Up to 35% off',
  );
  await page.getByLabel('Filter endpoint region').selectOption('ap-southeast-1');
  await expect(card(page, 'alibaba/wan-3.0')).toBeVisible();
  await expect(card(page, 'alibaba/wan-3.0-prime')).toBeVisible();
  await expect(card(page, 'alibaba/wan-3.0').getByTestId('card-price')).toHaveText(
    /From\s*\$0\.05\s*\/ sec/,
  );
  await expect(card(page, 'alibaba/wan-3.0').getByTestId('card-savings')).toHaveCount(0);
  await card(page, 'alibaba/wan-3.0').getByRole('link', { name: 'Wan 3.0', exact: true }).click();
  await expect(page).toHaveURL(/\/alibaba\/wan-3\.0\?variant=alibaba%2Fwan-3\.0$/);
  const standard = page.locator('[data-testid="series-variant"][data-model-id="alibaba/wan-3.0"]');
  await expect(standard.locator('.route-table tbody tr')).toHaveCount(11);
  for (const region of [
    'Endpoint: CN',
    'Endpoint: SG',
    'Endpoint: JP',
    'Endpoint: DE',
    'Endpoint: US',
    'Endpoint: HK',
  ])
    await expect(standard.locator('.route-table')).toContainText(region);
  await expect(standard.locator('.route-table')).toContainText('$0.08');
  await expect(standard.locator('.route-table')).toContainText('$0.10');
});

test('catalog search and image filtering preserve the exact variant when opening its model page', async ({
  page,
}) => {
  await page.goto('/models');
  await page.getByLabel('Search models, providers or regions').fill('Seedance 2.0');
  await expect(seriesGroups(page)).toHaveCount(1);
  await expect(cards(page)).toHaveCount(3);
  const mini = card(page, 'bytedance/seedance-2.0-mini');
  await expect(mini.getByRole('link', { name: 'Seedance 2.0 Mini', exact: true })).toHaveAttribute(
    'href',
    '/bytedance/seedance-2.0?variant=bytedance%2Fseedance-2.0-mini',
  );
  await mini.getByRole('link', { name: 'Seedance 2.0 Mini', exact: true }).click();
  await expect(page).toHaveURL(
    /\/bytedance\/seedance-2\.0\?variant=bytedance%2Fseedance-2\.0-mini$/,
  );
  await expect(page.locator('.variant-highlighted')).toHaveAttribute(
    'data-model-id',
    'bytedance/seedance-2.0-mini',
  );
  await page.goto('/models');
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await expect(cards(page).filter({ hasText: 'Seedance' })).toHaveCount(0);
  await page.getByLabel('Search models, providers or regions').fill('Sunburst');
  await expect(seriesGroups(page)).toHaveCount(2);
  await expect(cards(page)).toHaveCount(2);
  const gptImage25 = seriesGroup(page, 'openai/gpt-image-2.5');
  await expect(gptImage25.getByRole('heading', { level: 2 })).toHaveText('GPT Image 2.5');
  await expect(gptImage25).toContainText('1 of 2 variants');
  await expect(
    gptImage25.getByRole('link', { name: 'GPT Image 2.5 Flare', exact: true }),
  ).toHaveAttribute('href', '/openai/gpt-image-2.5?variant=openai%2Fgpt-image-2.5-flare');
  const sunburst = card(page, 'openai/gpt-image-2.5-sunburst');
  await expect(sunburst.getByRole('heading', { level: 3 })).toHaveText('GPT Image 2.5 Sunburst');
  await expect(
    sunburst.getByRole('link', { name: 'Compare providers', exact: true }),
  ).toHaveAttribute('href', '/openai/gpt-image-2.5?variant=openai%2Fgpt-image-2.5-sunburst');
  const sunburst26 = card(page, 'openai/gpt-image-2.6-sunburst');
  await expect(sunburst26.getByRole('heading', { level: 3 })).toHaveText('GPT Image 2.6 Sunburst');
  await expect(
    sunburst26.getByRole('link', { name: 'Compare providers', exact: true }),
  ).toHaveAttribute('href', '/openai/gpt-image-2.6?variant=openai%2Fgpt-image-2.6-sunburst');
});

test('the separate playground displays published route pricing and preserves a selected regional pin', async ({
  page,
}) => {
  const generationPosts: string[] = [];
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: false } }),
  );
  await page.route('**/api/generations', async (route) => {
    if (route.request().method() === 'POST') generationPosts.push(route.request().method());
    await route.fulfill({
      status: 503,
      json: { error: 'Generation is disabled in this browser fixture.' },
    });
  });
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Playground · GPT Image 2.5 Flare' }),
  ).toBeAttached();
  await expect(page.getByRole('tab', { name: 'Playground', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expectPlaygroundModel(page, 'openai/gpt-image-2.5-flare');
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByRole('tablist', { name: 'Model view' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /quote/i })).toHaveCount(0);
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('Hand-thrown stoneware pitcher in crisp morning studio light.');
  const imagePricing = page.getByRole('region', { name: 'GPT Image 2.5 Flare pricing' });
  await expect(
    imagePricing.getByText(/View \d+ regional route prices|Pricing details/),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();

  await page.goto('/playground?model=alibaba%2Fwan-3.0');
  await expectPlaygroundModel(page, 'alibaba/wan-3.0');
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('A quiet coastal road at sunrise, filmed in a slow tracking shot.');
  const pricing = page.getByRole('region', { name: 'Wan 3.0 pricing' });
  await expect(pricing.getByText('View 11 regional route prices')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
  await page
    .getByLabel('Provider route', { exact: true })
    .selectOption('alibaba/ap-southeast-1/wan-3.0');
  await expect(pricing.getByText('Pricing details')).toBeVisible();
  await expect(pricing).toContainText('Alibaba Cloud · Model Studio · SG');
  expect(generationPosts).toEqual([]);
  await selectPlaygroundModel(page, 'openai/gpt-image-2.5-sunburst');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Playground · GPT Image 2.5 Sunburst',
      exact: true,
    }),
  ).toBeAttached();
  await expectPlaygroundModel(page, 'openai/gpt-image-2.5-sunburst');
  await expect(page.getByLabel('Prompt', { exact: true })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Model view' })).toHaveCount(0);
});

test('home keeps the agent-first hero and curated discovery while provider pages remain reachable without a Providers top-nav tab', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const hero = page.locator('.hero');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(hero.getByRole('heading', { level: 1 })).toHaveAccessibleName(
    'Cheapest image, video, audio, 3D & world MCP & API. Pay as you go.',
  );
  const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
  const connect = hero.getByRole('button', { name: 'Connect agent', exact: true });
  await expect(connect.locator('img')).toHaveCount(6);
  await connect.click();
  await expect(connect.getByText('Paste into your agent')).toBeVisible();
  const help = hero.getByRole('link', { name: 'MCP setup' });
  await help.click();
  const setup = page.getByRole('dialog', { name: 'Connect agent' });
  const prompt = await setup.getByRole('textbox').inputValue();
  expect(prompt).toContain(new URL('/setup.md', canonical ?? page.url()).href);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
  await setup.getByLabel('Choose your agent').selectOption('codex');
  await expect(setup.getByRole('link', { name: /Codex guide/ })).toHaveAttribute(
    'href',
    '/docs/clients/codex',
  );
  await page.keyboard.press('Escape');
  await expect(help).toBeFocused();
  await expect(hero.getByRole('link', { name: 'MCP setup' })).toHaveAttribute('href', '/docs/mcp');
  await expect(hero.getByRole('link', { name: 'API docs' })).toHaveAttribute(
    'href',
    '/docs/quickstart',
  );
  const pricing = page.getByRole('region', { name: '0% markup on direct routes.' });
  await expect(pricing).toContainText('provider rate + $0.000 OpenGen markup = your price');
  await expect(page.getByRole('button', { name: /pause/i })).toHaveCount(0);
  const signup = hero.getByRole('link', { name: /^Sign up (free|for free generations)/ });
  if (await signup.count()) {
    await expect(signup).toHaveAttribute('href', /^(https:\/\/opengen\.dev)?\/auth\/login\?/);
    await expect(hero.getByText('No card needed', { exact: true })).toBeVisible();
  } else {
    await expect(hero.getByRole('link', { name: 'Get free API key' })).toHaveAttribute(
      'href',
      /^(?:\/auth\/login\?returnTo=%2Fapp%2Fkeys|\/app\/keys)$/,
    );
  }
  await expect(hero.getByRole('link', { name: 'Create in browser' })).toHaveCount(0);
  await expect(hero.locator('.hero-cta-row a')).toHaveCount(1);
  await expect(nav.getByRole('link', { name: 'Models', exact: true })).toHaveAttribute(
    'href',
    '/models',
  );
  await expect(nav.getByRole('link', { name: 'Playground', exact: true }).first()).toHaveAttribute(
    'href',
    '/playground',
  );
  await expect(nav.getByRole('link', { name: 'Companies', exact: true })).toHaveCount(0);
  await expect(page.locator('.home-discovery').getByTestId('series-card')).toHaveCount(6);
  await expect(page.locator('.home-discovery [data-media="video"]')).toHaveCount(2);
  await expect(page.locator('.home-discovery [data-media="image"]')).toHaveCount(1);
  await expect(page.locator('.home-discovery [data-media="audio"]')).toHaveCount(1);
  await expect(page.locator('.home-discovery [data-media="3d"]')).toHaveCount(1);
  await expect(page.locator('.home-discovery [data-media="world"]')).toHaveCount(1);
  const homeSeedance = page.locator('.home-discovery [data-series-id="bytedance/seedance-2.6"]');
  await expect(homeSeedance.getByTestId('card-price')).toHaveText(/From\s*≈\$0\.24\s*\/ sec/);
  await expect(homeSeedance.getByTestId('card-savings')).toHaveText('Up to 52% off');
  const homeNanoBanana = page.locator('.home-discovery [data-series-id="google/nano-banana-3"]');
  await expect(homeNanoBanana.getByTestId('card-price')).toHaveText(/From\s*\$0\.03\s*\/ image/);
  await expect(homeNanoBanana.getByTestId('card-savings')).toHaveText('Up to 37% off');
  const homeEleven = page.locator('.home-discovery [data-series-id="elevenlabs/eleven-v4"]');
  await expect(homeEleven.getByTestId('card-price')).toHaveText(/From\s*\$0\.03\s*\/ 1k chars/);
  await expect(homeEleven.getByTestId('card-savings')).toHaveText('Up to 40% off');
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByLabel('Prompt', { exact: true })).toHaveCount(0);
  await mkdir(evidenceDir, { recursive: true });
  await hero.screenshot({ path: path.join(evidenceDir, 'hero-desktop.png') });
  await nav.getByRole('link', { name: 'Models', exact: true }).click();
  await seriesGroup(page, 'bytedance/seedance-2.5')
    .getByRole('link', { name: 'ByteDance', exact: true })
    .click();
  await expect(page).toHaveURL(/\/bytedance$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'ByteDance', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Companies', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Provider website', exact: true })).toBeVisible();
  // Legacy /companies permanently redirects to canonical /providers directory.
  await page.goto('/companies');
  await expect(page).toHaveURL(/\/providers$/);
  await expect(page.getByRole('heading', { level: 1, name: /Providers\./ })).toBeVisible();
  await page.getByRole('button', { name: 'Connect an agent', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect agent' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close setup', exact: true }).click();
  await expect(dialog).not.toBeVisible();
});

test.describe('phone model discovery', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('keeps the hero and dedicated model catalog inside the viewport', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.hero').getByRole('heading', { level: 1 })).toHaveAccessibleName(
      'Cheapest image, video, audio, 3D & world MCP & API. Pay as you go.',
    );
    await expect(page.getByRole('searchbox', { name: 'Search all models' })).toBeInViewport();
    const setup = page.locator('.hero-cta-row');
    const connect = setup.getByRole('button', { name: 'Connect agent' });
    await expect(connect).toBeInViewport();
    await expect(connect.locator('img')).toHaveCount(6);
    await expect(connect.locator('img[src="/agent-icons/muse.svg"]')).toBeVisible();
    await connect.click();
    await expect(connect.getByText('Paste into your agent')).toBeVisible();
    const menu = page.getByLabel('Navigation menu');
    await menu.click();
    await page
      .locator('.mobile-nav')
      .getByRole('button', { name: 'Connect agent', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Connect agent' });
    const picker = dialog.getByLabel('Choose your agent');
    for (const slug of ['muse', 'instinct', 'grok-bot']) {
      await picker.selectOption(slug);
      await expect(dialog.getByRole('link', { name: /guide/ })).toHaveAttribute(
        'href',
        '/docs/clients/' + slug,
      );
      await expect(dialog.locator('img')).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(page.locator('#home-title')).toHaveText(
      'Cheapest image, video, audio, 3D & world MCP & API. Pay as you go.',
    );
    expect(await setup.evaluate((panel) => panel.scrollWidth)).toBeLessThanOrEqual(
      (await setup.boundingBox())!.width,
    );
    await mkdir(evidenceDir, { recursive: true });
    await page.locator('.hero').screenshot({ path: path.join(evidenceDir, 'hero-mobile.png') });
    // Split comparisons keep their own media controls in the hero. Their
    // catalog link lives in the discovery section immediately below pricing.
    const catalogLink = (await page.locator('.hero-reel').count())
      ? page.getByRole('link', { name: /^Explore all \d+ models/ })
      : page.locator('.hero').getByRole('link', { name: 'Explore models', exact: true });
    await catalogLink.click();
    await expect(page).toHaveURL(/\/models$/);
    await expect(cards(page)).toHaveCount(listedModels().length);
    const overflow = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      viewport: innerWidth,
    }));
    expect(overflow.width).toBeLessThanOrEqual(overflow.viewport);
    await page.screenshot({ path: path.join(evidenceDir, 'catalog-mobile.png') });
    await page.getByLabel('Filter endpoint region').selectOption('us-east-1');
    await expect(card(page, 'alibaba/wan-3.0')).toBeVisible();
    await expect(card(page, 'alibaba/wan-3.0-prime')).toBeVisible();
  });
});

test('catalog HTML is crawlable and legacy playground links preserve intent while invalid pins return 404', async ({
  page,
}) => {
  const response = await page.request.get('/models');
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(
    new Set([...html.matchAll(/data-model-id="([^"]+)"/g)].map((match) => match[1])).size,
  ).toBe(listedModels().length);
  expect(html).toContain('href="/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5"');
  expect(html).toContain('href="/minimax/h3?variant=minimax%2Fh3-max"');
  await page.goto('/models');
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/models$/);
  await expect(page.locator('meta[name=robots]')).not.toHaveAttribute('content', /noindex/);
  await page.goto(
    '/?model=alibaba%2Fwan-3.0-prime&route=alibaba%2Fap-southeast-1%2Fwan-3.0-prime&view=playground#catalog',
  );
  const current = new URL(page.url());
  expect(current.pathname).toBe('/playground');
  expect(current.searchParams.get('model')).toBe('alibaba/wan-3.0-prime');
  expect(current.searchParams.get('route')).toBe('alibaba/ap-southeast-1/wan-3.0-prime');
  expect(current.searchParams.has('view')).toBe(false);
  await expectPlaygroundModel(page, 'alibaba/wan-3.0-prime');
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(
    'alibaba/ap-southeast-1/wan-3.0-prime',
  );
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/playground$/);
  for (const target of [
    '/playground?model=missing%2Fmodel',
    '/playground?route=missing%2Froute',
    '/playground?model=bytedance%2Fseedance-2.5&route=alibaba%2Fap-southeast-1%2Fwan-3.0-prime',
  ]) {
    const invalid = await page.goto(target);
    expect(invalid?.status()).toBe(404);
    await expect(page.getByLabel('Choose generation model')).toHaveCount(0);
  }
});
