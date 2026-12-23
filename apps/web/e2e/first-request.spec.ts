import { expect, test, type Page } from '@playwright/test';

const isOss = process.env.OPENGEN_EDITION === 'oss';
const token = `og_sk_${'c'.repeat(64)}`;
const klingRoute = 'kling-ap-southeast-1/kling-kling-image-4.0';

type EstimateRequest = { modelId: string; billing: string; maxCostMicros?: number };

/** A signed-in workspace with no credit. `freeImages` is what the hosted site would answer. */
async function fixture(page: Page, freeImages: number) {
  const seen = { estimates: [] as EstimateRequest[], sent: [] as string[] };
  page.on('request', (request) => {
    seen.sent.push(`${request.url()} ${request.postData() ?? ''}`);
  });
  const estimate = (request: EstimateRequest) => {
    seen.estimates.push(request);
    const free = request.maxCostMicros === 0;
    const runs = free ? freeImages > 0 : request.modelId === 'bfl/flux-3-klein';
    return {
      estimateOnly: true,
      modelId: request.modelId,
      operation: 'text-to-image',
      candidates: [{ routeId: 'route-a', estimatedCostMicros: 9_000, executable: runs }],
      selectedRouteId: runs ? (free ? klingRoute : 'route-a') : null,
      recommendedMaxCostMicros: free ? 0 : 9_000,
      ...(free && runs
        ? { appliedPromotion: { kind: 'free-generations', remainingFreeUnits: freeImages } }
        : {}),
    };
  };
  await page.route('**/v1/pricing/estimate', (route) =>
    route.fulfill({ json: estimate(route.request().postDataJSON()) }),
  );
  await page.route('**/v1/pricing/estimate/batch', (route) =>
    route.fulfill({
      json: { estimates: route.request().postDataJSON().requests.map(estimate) },
    }),
  );
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/session')
      return route.fulfill({
        json: {
          authenticated: true,
          workspaceId: 'studio',
          scopes: ['read', 'generate', 'keys:write'],
          membershipId: '30000000-0000-4000-8000-000000000001',
          recoveryScope: 'a'.repeat(64),
          role: 'admin',
          canSwitchWorkspace: false,
          oidcEnabled: false,
        },
      });
    if (path === '/api/balance')
      return route.fulfill({ json: { data: { availableMicros: 0, reservedMicros: 0 } } });
    if (path === '/api/keys' && route.request().method() === 'POST')
      return route.fulfill({ status: 201, json: { id: 'key-1', name: 'My app', token } });
    return route.fulfill({ json: { data: [], items: [], nextCursor: null } });
  });
  return seen;
}

async function createKey(page: Page) {
  await page.goto('/app/keys');
  await page.getByRole('button', { name: 'Add key', exact: true }).first().click();
  const form = page.getByRole('dialog', { name: 'Create API key', exact: true });
  await form.getByLabel('Key name', { exact: true }).fill('My app');
  await form.getByRole('button', { name: 'Create API key', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'API key created', exact: true });
  await expect(dialog).toContainText(token);
  return dialog;
}

for (const width of [1440, 390]) {
  test(`a new key comes with a request it can run at once (${width}px)`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height: 844 });
    const seen = await fixture(page, 2);
    const dialog = await createKey(page);
    await expect(
      dialog.getByRole('heading', { name: isOss ? 'Make your first image' : 'Make a free image' }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Copy command', exact: true }).click();
    const command = await page.evaluate(() => navigator.clipboard.readText());
    expect(command).toContain('/v1/generations');
    expect(command).toContain(`Authorization: Bearer ${token}`);
    expect(command).toContain('Idempotency-Key: first-image-key-1');
    if (isOss) {
      // A self-hosted copy has no free images, so it never asks for one or mentions one.
      expect(seen.estimates.some((request) => request.maxCostMicros === 0)).toBe(false);
      await expect(dialog).not.toContainText(/free/i);
      expect(command).toContain('"maxCostMicros": 9000');
    } else {
      await expect(dialog).toContainText('You have 2 free images left');
      expect(command).toContain('"maxCostMicros": 0');
      expect(command).toContain(klingRoute);
    }
    const activity = dialog.getByRole('link', { name: /Activity/ });
    await expect(activity).toHaveAttribute('href', '/app/activity');
    await expect(activity).toHaveAttribute('target', '_blank');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    // The key stays on this screen: not in an address, a request, storage or a recording.
    expect(page.url()).not.toContain('og_sk_');
    expect(seen.sent.some((sent) => sent.includes('og_sk_'))).toBe(false);
    expect(
      await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage })),
    ).not.toContain('og_sk_');
    await expect(dialog.locator('pre')).toHaveClass(/og-private-content/);
  });
}

test('a new key shows the live price when no free image is left', async ({ page }) => {
  await fixture(page, 0);
  const dialog = await createKey(page);
  await expect(dialog).toContainText('makes one image with FLUX 3 Klein for about $0.009.');
  await expect(dialog).not.toContainText(/free/i);
  await expect(dialog.locator('pre')).toContainText('"maxCostMicros": 9000');
});

test('a failed price check offers another try and no command', async ({ page }) => {
  await fixture(page, 0);
  let down = true;
  await page.route('**/v1/pricing/estimate/batch', (route) =>
    down ? route.fulfill({ status: 503, json: {} }) : route.fallback(),
  );
  const dialog = await createKey(page);
  await expect(dialog).toContainText('We couldn’t check the price');
  await expect(dialog.locator('pre')).toHaveCount(0);
  down = false;
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.locator('pre')).toContainText('bfl/flux-3-klein');
});

test('the workspace home offers the free image before “Add credit”', async ({ page }) => {
  const seen = await fixture(page, 1);
  await page.goto('/app');
  const card = page.getByRole('region', { name: 'Available credit', exact: true });
  await expect(card).toContainText('$0.00');
  const offer = card.getByRole('link', { name: 'Make a free image' });
  if (isOss) {
    await expect(offer).toHaveCount(0);
    expect(seen.estimates).toEqual([]);
    return;
  }
  await expect(card).toContainText('You have 1 free image left.');
  await expect(card.getByRole('link')).toHaveText([/Make a free image/, /Add credit/]);
  await expect(offer).toHaveAttribute(
    'href',
    `/playground?model=kling%2Fkling-image-4.0&operation=text-to-image&route=${encodeURIComponent(klingRoute)}`,
  );
});

test('the workspace home leads with “Add credit” when no free image is left', async ({ page }) => {
  test.skip(isOss, 'A self-hosted copy has no billing page.');
  await fixture(page, 0);
  await page.goto('/app');
  const card = page.getByRole('region', { name: 'Available credit', exact: true });
  await expect(card.getByRole('link').first()).toHaveText(/Add credit/);
  await expect(card).not.toContainText(/free/i);
});
