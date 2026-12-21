import { expect, test } from '@playwright/test';

const isOss = process.env.OPENGEN_EDITION === 'oss';
const session = {
  authenticated: true,
  workspaceId: 'studio-a',
  scopes: ['read', 'feedback:write'],
  role: 'admin',
};

test.describe('private feedback', () => {
  test.skip(isOss, 'Private feedback page is EE-only.');

  test('reviews only exact sanitized fields and sends once after explicit consent', async ({
    page,
  }, info) => {
    const writes: unknown[] = [];
    await page.route('**/api/session', (route) => route.fulfill({ json: session }));
    await page.route('**/v1/feedback', (route) => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({
        status: 201,
        json: { id: '11111111-1111-4111-8111-111111111111', status: 'received' },
      });
    });
    await page.goto('/feedback');
    await expect(
      page.getByRole('heading', { name: 'Tell us what got in your way.' }),
    ).toBeVisible();
    await page
      .getByLabel('Sanitized summary')
      .fill('The upload instructions should explain when the file is ready.');
    expect(writes).toEqual([]);
    await page.getByRole('button', { name: 'Review report', exact: true }).click();
    const exact = {
      kind: 'feedback',
      category: 'setup',
      summary: 'The upload instructions should explain when the file is ready.',
      reviewedForPrivacy: true,
    };
    expect(JSON.parse(await page.getByLabel('Exact report JSON').innerText())).toEqual(exact);
    expect(writes).toEqual([]);
    await expect(
      page.getByRole('button', { name: 'Send private report', exact: true }),
    ).toBeDisabled();
    await page.getByLabel('I reviewed these exact fields and removed private information.').check();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath('feedback.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Send private report', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Report received' })).toBeVisible();
    expect(writes).toEqual([exact]);
    await expect(page.getByRole('button', { name: 'Send private report' })).toHaveCount(0);
    expect(
      await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage })),
    ).not.toContain(exact.summary);
  });

  test('blocks private pastes and invalidates review after edits', async ({ page }) => {
    let writes = 0;
    await page.route('**/api/session', (route) => route.fulfill({ json: session }));
    await page.route('**/v1/feedback', (route) => {
      writes++;
      return route.abort();
    });
    await page.goto('/feedback');
    const summary = page.getByLabel('Sanitized summary');
    await summary.fill('My source link is https://private.example/secret');
    await page.getByRole('button', { name: 'Review report', exact: true }).click();
    await expect(page.locator('.error-notice[role=alert]')).toContainText('Remove URLs');
    await expect(page.getByLabel('Exact report JSON')).toHaveCount(0);
    await summary.fill('The regional route labels need clearer descriptions.');
    await page.getByRole('button', { name: 'Review report', exact: true }).click();
    await page.getByLabel('I reviewed these exact fields and removed private information.').check();
    await summary.fill('The regional route labels need more examples.');
    await expect(page.getByLabel('Exact report JSON')).toHaveCount(0);
    expect(writes).toBe(0);
  });

  test('read-only agent access cannot submit feedback and denied sends are visible', async ({
    page,
  }) => {
    await page.route('**/api/session', (route) =>
      route.fulfill({ json: { ...session, scopes: ['read', 'generate'] } }),
    );
    await page.goto('/feedback');
    await expect(
      page.getByText('Your current access can read reports.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Review report', exact: true })).toBeDisabled();
    await page.route('**/api/session', (route) => route.fulfill({ json: session }));
    await page.route('**/v1/feedback', (route) =>
      route.fulfill({
        status: 503,
        json: {
          error: {
            code: 'feedback_not_configured',
            message: 'Private report storage is not configured.',
          },
        },
      }),
    );
    await page.reload();
    await page.getByLabel('Sanitized summary').fill('The upload instructions need more detail.');
    await page.getByRole('button', { name: 'Review report', exact: true }).click();
    await page.getByLabel('I reviewed these exact fields and removed private information.').check();
    await page.getByRole('button', { name: 'Send private report', exact: true }).click();
    await expect(page.locator('.error-notice[role=alert]')).toHaveText(
      'Private report storage is not configured.',
    );
  });

  test('catalog requests link explicit owned IDs only', async ({ page }) => {
    let body: unknown;
    await page.route('**/api/session', (route) => route.fulfill({ json: session }));
    await page.route('**/v1/catalog/requests', (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: { id: '11111111-1111-4111-8111-111111111111' } });
    });
    await page.goto('/feedback');
    await page.getByLabel('Report type').selectOption('catalog-request');
    await page
      .getByRole('combobox', { name: 'Category', exact: true })
      .selectOption('missing-route');
    await page
      .getByLabel('Sanitized summary')
      .fill('Please document whether this model has a Frankfurt route.');
    await page
      .getByText('Link existing model, route or job IDs (optional)', { exact: true })
      .click();
    await page.getByLabel('Model ID', { exact: true }).fill('minimax/h3-max');
    await page.getByRole('button', { name: 'Review report', exact: true }).click();
    await page.getByLabel('I reviewed these exact fields and removed private information.').check();
    await page.getByRole('button', { name: 'Send private report', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Report received' })).toBeVisible();
    expect(body).toEqual({
      kind: 'catalog-request',
      category: 'missing-route',
      summary: 'Please document whether this model has a Frankfurt route.',
      modelId: 'minimax/h3-max',
      reviewedForPrivacy: true,
    });
  });
});

test('home onboarding uses the configured public origin and the setup dialog keeps CLI and API commands', async ({
  page,
}) => {
  await page.goto('/');
  const origin = new URL(
    process.env.OPENGEN_PUBLIC_URL ?? process.env.MEDIA_ROUTER_PUBLIC_URL ?? 'https://opengen.dev',
  ).origin;
  await page.locator('.hero').getByRole('button', { name: 'Connect agent' }).click();
  await page.getByRole('button', { name: 'View setup instructions' }).click();
  const sheet = page.getByRole('dialog', { name: 'Connect agent' });
  const setupPrompt = await sheet.getByRole('textbox').inputValue();
  expect(setupPrompt).toContain(origin + '/setup.md');
  await page.keyboard.press('Escape');
  // An ordinary page exposes the shared compact dialog on both viewports.
  await page.goto('/docs/clients');
  const setupOrigin = new URL((await page.locator('link[rel=canonical]').getAttribute('href'))!)
    .origin;
  if (
    !(await page
      .getByRole('button', { name: 'Connect agent', exact: true })
      .filter({ visible: true })
      .count())
  )
    await page.locator('.mobile-nav summary').click();
  await page
    .getByRole('button', { name: 'Connect agent', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const setup = page.getByRole('dialog');
  const text = setup.getByRole('textbox');
  await expect(text).toHaveValue(setupPrompt);
  await expect(setup.getByRole('link', { name: /All client guides/ })).toHaveAttribute(
    'href',
    '/docs/clients',
  );
  await setup.getByRole('button', { name: 'Set up MCP' }).click();
  await expect(text).toHaveValue(setupOrigin + '/mcp/readonly');
  await setup.getByRole('button', { name: /Connect workspace/ }).click();
  await expect(text).toHaveValue(setupOrigin + '/mcp');
  await setup.getByLabel('Choose your agent').selectOption('cli');
  await expect(text).toHaveValue(/opengen login\nopengen doctor/);
  await expect(setup.getByRole('link', { name: /guide/ })).toHaveAttribute(
    'href',
    '/docs/clients/cli',
  );
  await setup.getByRole('button', { name: 'API', exact: true }).click();
  await expect(text).toHaveValue(/v1\/doctor/);
  await setup.getByRole('button', { name: /Compare prices/ }).click();
  expect(await text.inputValue()).toContain(setupOrigin + '/v1/pricing/estimate');
  await expect(setup.getByRole('link', { name: /API guide/ })).toHaveAttribute(
    'href',
    '/docs/pricing-and-analytics',
  );
  await setup.getByRole('button', { name: 'Close setup' }).click();
  const feedbackFooterLink = page
    .getByRole('contentinfo')
    .getByRole('link', { name: 'Private feedback', exact: true });
  if (isOss) {
    await expect(feedbackFooterLink).toHaveCount(0);
  } else {
    await expect(feedbackFooterLink).toHaveAttribute('href', '/feedback');
  }
  const guide = await page.request.get('/docs/guides/image-to-video.md');
  expect(guide.status()).toBe(200);
  expect(guide.headers()['content-type']).toContain('text/markdown');
  const markdown = await guide.text();
  for (const term of [
    '## Agent Prompt',
    '/v1/assets',
    '/v1/assets/complete',
    '/v1/pricing/estimate',
    'maxCostMicros',
    '## Supported Models',
    'resume',
  ])
    expect(markdown).toContain(term);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
