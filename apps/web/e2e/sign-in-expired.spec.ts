import { expect, test, type Page } from '@playwright/test';

const expired = 'Your sign-in has expired. Sign in again.';
const apiText = 'No API key or sign-in was sent. Send a key as Authorization: Bearer <key>.';
const playground = '/playground?model=xai%2Fgrok-imagine-image-2.0&operation=text-to-image';
const privatePrompt = 'A brass compass on linen.';

/** A signed-in browser whose cookie the test can take away. */
async function signedIn(page: Page) {
  const gateway = {
    signedIn: true,
    submissions: 0,
    signIns: 1,
    workspaceId: 'private-test',
    // A workspace key signs in with the membership of the person who created it.
    withKey: false,
  };
  await page.route('**/api/session', (route) => {
    if (route.request().method() === 'DELETE') gateway.signedIn = false;
    return route.fulfill({
      json: gateway.signedIn
        ? {
            authenticated: true,
            workspaceId: gateway.workspaceId,
            membershipId: `member-of-${gateway.workspaceId}`,
            canSwitchWorkspace: !gateway.withKey,
            // Every sign-in gets a new one, also for the same person.
            recoveryScope: `sign-in-${gateway.signIns}`,
            scopes: ['read', 'generate'],
            oidcEnabled: true,
          }
        : { authenticated: false, oidcEnabled: true },
    });
  });
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 5_000_000, reservedMicros: 0 } }),
  );
  const refuse = { status: 401, json: { error: { code: 'unauthorized', message: apiText } } };
  await page.route(/\/(?:api\/generations|v1\/comparisons)(?:\?|$)/, (route) => {
    if (route.request().method() === 'POST') gateway.submissions++;
    else if (gateway.signedIn) return route.fulfill({ json: { data: [] } });
    return route.fulfill(refuse);
  });
  return gateway;
}

/** Text typed before the page has loaded the session is lost, so wait for it. */
async function openPlayground(page: Page) {
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
}

/** Follows "Sign in again.", signs in, and opens the address that sign-in returns to. */
async function signInAgain(page: Page, gateway: Awaited<ReturnType<typeof signedIn>>) {
  await page.route('**/auth/login**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Sign in</h1>' }),
  );
  await alert(page).getByRole('link', { name: 'Sign in again.' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const returnTo = new URL(page.url()).searchParams.get('returnTo')!;
  gateway.signedIn = true;
  gateway.signIns++;
  await page.goto(returnTo);
  return returnTo;
}

const generate = (page: Page) => page.getByRole('button', { name: 'Generate', exact: true });
const promptField = (page: Page) => page.locator('textarea[name="prompt"]').first();
/** The alert is drawn twice: in the panel, and in the bar that phones see. */
const alert = (page: Page) => page.getByRole('alert').filter({ hasText: expired }).first();

test('Playground: a sign-in that ran out before Generate says so and keeps the draft', async ({
  page,
}) => {
  const gateway = await signedIn(page);
  await openPlayground(page);
  await promptField(page).fill(privatePrompt);
  await expect(generate(page)).toBeEnabled();

  gateway.signedIn = false;
  await generate(page).click();
  await expect(alert(page)).toHaveText(expired);
  await expect(alert(page).getByRole('link', { name: 'Sign in again.' })).toHaveAttribute(
    'href',
    `/auth/login?returnTo=${encodeURIComponent(playground)}`,
  );
  expect(gateway.submissions).toBe(0);

  await signInAgain(page, gateway);
  await expect(promptField(page)).toHaveValue(privatePrompt);
  await expect(page.getByText(expired)).toHaveCount(0);
});

test('Playground: a refused request never shows the text for API callers', async ({ page }) => {
  const gateway = await signedIn(page);
  await openPlayground(page);
  await promptField(page).fill(privatePrompt);
  await generate(page).click();
  await expect(alert(page)).toHaveText(expired);
  await expect(page.getByText('Authorization: Bearer <key>')).toHaveCount(0);
  await expect(alert(page).getByRole('link')).toHaveAttribute(
    'href',
    `/auth/login?returnTo=${encodeURIComponent(playground)}`,
  );
  expect(gateway.submissions).toBe(1);

  // Nothing was admitted, so there is nothing to recover: the same request can be sent again.
  await signInAgain(page, gateway);
  await expect(promptField(page)).toHaveValue(privatePrompt);
  await expect(generate(page)).toBeEnabled();
});

test('Playground: the kept draft is not shown to someone who signs in to another workspace', async ({
  page,
}) => {
  const gateway = await signedIn(page);
  await openPlayground(page);
  await promptField(page).fill(privatePrompt);
  await generate(page).click();
  await expect(alert(page)).toHaveText(expired);

  gateway.workspaceId = 'someone-else';
  await signInAgain(page, gateway);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(promptField(page)).toHaveValue('');
  expect(
    await page.evaluate(() => sessionStorage.getItem('opengen.playground.v1:signin-handoff')),
  ).toBeNull();
});

test('Playground: a draft written with one workspace key is not shown to another key', async ({
  page,
}) => {
  const gateway = await signedIn(page);
  gateway.withKey = true;
  await openPlayground(page);
  await promptField(page).fill(privatePrompt);
  await generate(page).click();
  await expect(alert(page)).toHaveText(expired);

  await signInAgain(page, gateway);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(promptField(page)).toHaveValue('');
});

test('Playground: signing out on purpose is not an expired sign-in', async ({ page }) => {
  await signedIn(page);
  await page.goto(playground);
  await expect(page.locator('.gateway-connected')).toBeVisible();
  await page.locator('.gateway-connected').getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.gateway-connected')).toHaveCount(0);
  await expect(page.getByText(expired)).toHaveCount(0);
});

test('Comparison: a sign-in that ran out says so and carries the prompt through sign-in', async ({
  page,
}) => {
  const gateway = await signedIn(page);
  await page.goto('/playground/compare');
  const prompt = page
    .getByRole('group', { name: 'Comparison settings', exact: true })
    .getByRole('textbox', { name: 'Shared prompt' });
  await prompt.fill(privatePrompt);
  await page.getByRole('button', { name: 'Run comparison', exact: true }).click();
  await expect(alert(page)).toHaveText(expired);
  expect(gateway.submissions).toBe(1);

  expect(await signInAgain(page, gateway)).toMatch(/^\/playground\/compare\?routes=/);
  await expect(prompt).toHaveValue(privatePrompt);
});

test('Comparison: coming back to a tab whose sign-in ran out says so', async ({ page }) => {
  const gateway = await signedIn(page);
  await page.goto('/playground/compare');
  await expect(page.getByRole('button', { name: 'Run comparison', exact: true })).toBeVisible();
  gateway.signedIn = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(alert(page)).toHaveText(expired);

  // The page can still be edited now. What it shows comes back after sign-in.
  await page.getByRole('textbox', { name: 'Shared prompt' }).fill(privatePrompt);
  await page.getByRole('button', { name: 'Cheapest vs. alternate provider' }).click();
  const routes = page.getByRole('combobox', { name: /^Model \d and route/ });
  const chosen = [await routes.nth(0).inputValue(), await routes.nth(1).inputValue()];
  await signInAgain(page, gateway);
  await expect(page.getByRole('button', { name: 'Run comparison', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Shared prompt' })).toHaveValue(privatePrompt);
  await expect(routes.nth(0)).toHaveValue(chosen[0]!);
  await expect(routes.nth(1)).toHaveValue(chosen[1]!);
});
