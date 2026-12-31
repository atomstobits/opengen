import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { freeImages } from '../app/agent-setup-prompt';

const session = {
  authenticated: true,
  workspaceId: 'studio-a',
  membershipId: '00000000-0000-4000-8000-000000000201',
  recoveryScope: 'a'.repeat(64),
  scopes: ['read', 'generate', 'keys:write'],
  canSwitchWorkspace: true,
  role: 'admin',
  oidcEnabled: true,
};
async function fixture(page: Page, current: Record<string, unknown> = session) {
  await page.route('**/api/session', (route) => route.fulfill({ json: current }));
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/generations', (route) =>
    route.fulfill({
      status: 405,
      json: { error: 'Use compact activity and explicit job detail.' },
    }),
  );
  for (const path of [
    'ledger',
    'policies',
    'keys',
    'workspaces',
    'oauth/grants',
    'governance/keys',
    'governance/policies',
  ])
    await page.route(`**/api/${path}`, (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/api/governance/policies?*', (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route('**/api/catalog', (route) =>
    route.fulfill({ json: { models: [], providers: [] } }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
  );
}

test('sign-in creates an account through configured identity, with self-hosted access collapsed', async ({
  page,
}) => {
  await fixture(page, { authenticated: false, oidcEnabled: true });
  await page.goto('/app#start');
  await expect(
    page.getByRole('link', { name: 'Sign in or create account', exact: true }),
  ).toHaveAttribute('href', '/auth/login');
  const firstSignIn = page.getByText(/First sign-in creates your account/);
  await expect(firstSignIn).toBeVisible();
  // Only the hosted site has free images.
  if (process.env.OPENGEN_EDITION === 'oss') await expect(firstSignIn).not.toContainText('free');
  else await expect(firstSignIn).toContainText(freeImages);
  await expect(page.getByLabel('Workspace API key', { exact: true })).not.toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('unconfigured identity is honest and gateway outage offers recovery', async ({ page }) => {
  await fixture(page, { authenticated: false, oidcEnabled: false });
  await page.goto('/start');
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText(/Account sign-in is not configured/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in or create account' })).toHaveCount(0);
  await page.route('**/api/session', (route) =>
    route.fulfill({ status: 503, json: { error: 'unavailable' } }),
  );
  await page.reload();
  await expect(
    page.getByRole('region', { name: 'OpenGen account' }).getByRole('alert'),
  ).toContainText('Sign-in is temporarily unavailable');
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in or create account' })).toBeVisible();
});

test('first use exposes agent, CLI/API, browser, selected workspace and honest zero credit', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator('.account-context')).toContainText('studio-a');
  await expect(page.locator('.gateway-connected')).toHaveCount(0);
  const creditCard = page.getByRole('region', { name: 'Available credit', exact: true });
  await expect(creditCard).toContainText('$0.00');
  if (process.env.OPENGEN_EDITION === 'oss') {
    await expect(creditCard.getByRole('link', { name: /Provider keys \(BYOK\)/ })).toHaveAttribute(
      'href',
      '/app/providers',
    );
    await expect(creditCard.getByRole('link', { name: /Add credit/ })).toHaveCount(0);
  } else {
    await expect(creditCard.getByRole('link', { name: /Add credit/ })).toHaveAttribute(
      'href',
      '/billing',
    );
  }
  const quickLaunch = page.getByRole('navigation', { name: 'Quick launch', exact: true });
  await expect(quickLaunch.getByRole('link', { name: /Playground/ })).toHaveAttribute(
    'href',
    '/playground',
  );
  await expect(quickLaunch.getByRole('link', { name: /Agents & AI Tools/ })).toHaveAttribute(
    'href',
    '/app/apps',
  );
  await expect(quickLaunch.getByRole('link', { name: /API & CLI docs/ })).toHaveAttribute(
    'href',
    '/docs/api',
  );
  await expect(page.getByRole('region', { name: 'Recent generations', exact: true })).toContainText(
    'npx @opengen-dev/cli login',
  );
});

test('scoped keys expire explicitly, appear once, revoke and stay out of browser storage', async ({
  page,
}) => {
  await fixture(page);
  const token = `og_sk_${'f'.repeat(64)}`;
  let input: Record<string, unknown> | undefined,
    revoked = false,
    created = false;
  await page.route('**/api/keys', async (route) => {
    if (route.request().method() === 'POST') {
      input = route.request().postDataJSON();
      created = true;
      await route.fulfill({ status: 201, json: { id: 'key-1', name: 'Studio agent', token } });
    } else
      await route.fulfill({
        json: {
          data: created
            ? [
                {
                  id: 'key-1',
                  name: 'Studio agent',
                  scopes: ['read', 'generate'],
                  expires_at: input?.expiresAt,
                  revoked_at: revoked ? new Date().toISOString() : null,
                },
              ]
            : [],
        },
      });
  });
  await page.route('**/api/keys/key-1', async (route) => {
    revoked = true;
    await route.fulfill({ json: {} });
  });
  await page.goto('/dashboard#keys');
  await expect(page).toHaveURL(/\/app\/keys$/);
  await expect(
    page
      .getByRole('navigation', { name: 'Account navigation', exact: true })
      .getByRole('link', { name: 'API keys', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Add key', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create API key', exact: true });
  await expect(dialog.getByRole('combobox', { name: 'Key expiry', exact: true })).toHaveValue('30');
  await dialog.getByLabel('Key name', { exact: true }).fill('Studio agent');
  const before = Date.now();
  await dialog.getByRole('button', { name: 'Create API key', exact: true }).click();
  const createdDialog = page.getByRole('dialog', { name: 'API key created', exact: true });
  await expect(createdDialog).toBeVisible();
  await expect(createdDialog).toContainText(token);
  await expect(createdDialog).toContainText('Studio agent');
  await expect(createdDialog).toContainText('studio-a');
  const confirmButton = createdDialog.getByRole('button', {
    name: 'I’ve saved this key',
    exact: true,
  });
  await expect(confirmButton).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(createdDialog).toBeVisible();
  await page.mouse.click(10, 10);
  await expect(createdDialog).toBeVisible();
  expect(input?.scopes).toEqual(['read', 'generate']);
  expect(Date.parse(String(input?.expiresAt))).toBeGreaterThan(before + 29 * 86400000);
  expect(
    await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage })),
  ).not.toContain(token);
  await createdDialog
    .getByRole('checkbox', {
      name: /I have copied and saved this API key/,
    })
    .check();
  await expect(confirmButton).toBeEnabled();
  await confirmButton.click();
  await expect(createdDialog).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0);
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Key revoked' })).toBeVisible();
  expect(revoked).toBe(true);
});

test('member gets no key administration and signout removes private workspace UI', async ({
  page,
}) => {
  await fixture(page, { ...session, role: 'member', scopes: ['read', 'generate'] });
  await page.goto('/dashboard#keys');
  await expect(page).toHaveURL(/\/app\/keys$/);
  await expect(page.getByText(/Your workspace administrator manages API keys/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add key', exact: true })).toHaveCount(0);
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.getByRole('button', { name: /^Account menu for / }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in or create account' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Account navigation', exact: true }),
  ).toHaveCount(0);
});

test('connected app authorizations can be reviewed and revoked independently of keys', async ({
  page,
}) => {
  await fixture(page);
  let revoked = false;
  await page.route('**/api/oauth/grants', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'grant-1',
            client_name: 'Studio desktop',
            scopes: ['read', 'generate'],
            created_at: new Date().toISOString(),
            expires_at: '2026-12-03T00:00:00Z',
            revoked_at: revoked ? new Date().toISOString() : null,
          },
        ],
      },
    }),
  );
  await page.route('**/api/oauth/grants/grant-1', async (route) => {
    expect(route.request().method()).toBe('DELETE');
    revoked = true;
    await route.fulfill({ json: {} });
  });
  await page.goto('/app/keys');
  await expect(page.getByRole('region', { name: 'Authorized apps', exact: true })).toContainText(
    'Studio desktop',
  );
  await page.getByRole('button', { name: 'Revoke Studio desktop', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'App authorization revoked' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Revoke Studio desktop', exact: true }),
  ).toHaveCount(0);
});

test('consent can be denied without approving billable permissions', async ({ page, baseURL }) => {
  const callbackOrigin = new URL(baseURL!).origin;
  const requestId = `og_req_${'r'.repeat(43)}`;
  let decision: Record<string, unknown> | undefined;
  await page.route('**/api/oauth/consent**', async (route) => {
    if (route.request().method() === 'POST') {
      decision = route.request().postDataJSON();
      await route.fulfill({
        json: { redirectTo: `${callbackOrigin}/docs/clients?error=access_denied` },
      });
    } else
      await route.fulfill({
        json: {
          client: {
            id: 'fixture',
            name: 'Fixture client',
            redirectOrigin: callbackOrigin,
          },
          requestedScopes: ['read', 'generate'],
          availableScopes: ['read', 'generate'],
          workspaces: [{ id: 'studio-a', name: 'Studio A', role: 'admin' }],
          resource: 'https://opengen.example/mcp',
        },
      });
  });
  await page.goto(`/oauth/consent?request=${requestId}`);
  const authorize = page.getByRole('button', { name: 'Connect Fixture client', exact: true });
  await expect(authorize).toBeEnabled();
  await page.getByTestId('oauth-customize-permissions').locator('summary').click();
  await page.getByRole('checkbox', { name: /Read workspace activity/ }).uncheck();
  await page.getByRole('checkbox', { name: /Generate images and video/ }).uncheck();
  await expect(authorize).toBeDisabled();
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect.poll(() => decision?.approve).toBe(false);
  expect(decision?.workspaceId).toBe('studio-a');
  await expect(page).toHaveURL(/error=access_denied/);
});

test('consent supports simplified 1-click $0 approval, hides single-workspace picker, shows multi-workspace picker, and renders friendly already-connected reload state', async ({
  page,
  baseURL,
}) => {
  const callbackOrigin = new URL(baseURL!).origin;
  const requestId = `og_req_${'a'.repeat(43)}`;
  let completionState: 'connected' | 'pending' | 'expired' | null = null;
  let decision: Record<string, unknown> | undefined;
  let multiWorkspace = false;
  await page.route('**/api/oauth/consent**', async (route) => {
    if (route.request().method() === 'POST') {
      decision = route.request().postDataJSON();
      completionState = 'connected';
      await route.fulfill({
        json: { redirectTo: `${callbackOrigin}/docs/clients?code=fixture_code` },
      });
    } else {
      await route.fulfill({
        json: {
          ...(completionState ? { alreadyCompleted: true, completionState } : {}),
          assistant: 'claude',
          client: {
            id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
            name: 'Claude',
            host: 'claude.ai',
            redirectOrigin: callbackOrigin,
          },
          requestedScopes: ['read', 'generate'],
          availableScopes: ['read', 'generate'],
          workspaces: multiWorkspace
            ? [
                { id: 'user-personal-a', name: 'Personal', role: 'admin', availableMicros: 0 },
                {
                  id: 'team-studio-b',
                  name: 'Studio Team',
                  role: 'member',
                  availableMicros: 5000000,
                },
              ]
            : [{ id: 'user-personal-a', name: 'Personal', role: 'admin', availableMicros: 0 }],
          resource: 'https://opengen.example/mcp',
        },
      });
    }
  });

  await page.goto(`/oauth/consent?request=${requestId}`);
  const card = page.getByRole('region', { name: 'Agent authorization' });
  // Single workspace: compact summary row shown, redundant <select> hidden.
  await expect(card.getByTestId('oauth-single-workspace')).toContainText('Personal · $0.00');
  await expect(card.getByLabel('Workspace', { exact: true })).toHaveCount(0);
  // Active approval collapses endpoint troubleshooting and permission checkboxes by default.
  await expect(page.getByTestId('oauth-endpoint-troubleshooting')).not.toHaveAttribute('open', '');
  await expect(card.getByTestId('oauth-permissions-summary')).toContainText(
    'Allows claude.ai to view workspace activity & models',
  );
  await expect(card.getByTestId('oauth-customize-permissions')).not.toHaveAttribute('open', '');
  const callout = card.getByTestId('oauth-zero-balance-callout');
  await expect(callout).toBeVisible();
  await expect(callout).toContainText('No credit needed to connect ($0.00 balance).');
  await expect(callout.locator('a')).toHaveCount(0);
  const authorize = card.getByRole('button', { name: 'Connect claude.ai', exact: true });
  expect((await callout.boundingBox())!.y).toBeLessThan((await authorize.boundingBox())!.y);
  await expect(authorize).toBeInViewport({ ratio: 1 });
  await expect(authorize).toBeEnabled();

  // Multi-workspace accounts still get the explicit workspace dropdown.
  multiWorkspace = true;
  await page.goto(`/oauth/consent?request=${requestId}`);
  await expect(card.getByLabel('Workspace', { exact: true })).toBeVisible();
  await expect(card.getByTestId('oauth-single-workspace')).toHaveCount(0);
  await card.getByLabel('Workspace', { exact: true }).selectOption('team-studio-b');
  await card.getByRole('button', { name: 'Connect claude.ai', exact: true }).click();
  await expect.poll(() => decision?.approve).toBe(true);
  expect(decision?.workspaceId).toBe('team-studio-b');
  await expect(page).toHaveURL(/code=fixture_code/);

  // Reloading after code redemption renders a calm Already connected card.
  await page.goto(`/oauth/consent?request=${requestId}`);
  const already = page.getByTestId('oauth-already-connected');
  await expect(already).toBeVisible();
  await expect(already).toHaveAttribute('data-completion-state', 'connected');
  await expect(already).toContainText('Already connected — return to your agent.');
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);

  // If the client never exchanged the code before expiry, show restart guidance instead of "Already connected".
  completionState = 'expired';
  await page.goto(`/oauth/consent?request=${requestId}`);
  await expect(already).toHaveAttribute('data-completion-state', 'expired');
  await expect(already).toContainText(
    'Authorization expired before your agent finished connecting.',
  );
  await expect(already).not.toContainText('Already connected');
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
});

test('approving a terminal on another device shows its code and ends on our own page', async ({
  page,
  baseURL,
}, testInfo) => {
  const here = new URL(baseURL!).origin;
  await page.route('**/api/oauth/consent**', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'POST'
          ? { redirectTo: `${here}/oauth/device?result=approved` }
          : {
              client: {
                id: 'og_client_fixture',
                name: 'OpenGen CLI',
                host: null,
                redirectOrigin: 'http://127.0.0.1',
                otherDevice: true,
                userCode: 'WDJB-MJHT',
              },
              requestedScopes: ['read'],
              availableScopes: ['read'],
              workspaces: [{ id: 'studio-a', name: 'Studio A', role: 'admin' }],
              resource: 'https://opengen.example/mcp',
            },
    }),
  );
  // A stranger can send this address alone, so the person may never have seen the code page.
  await page.goto(`/oauth/consent?request=og_req_${'r'.repeat(43)}`);
  const card = page.getByRole('region', { name: 'Agent authorization' });
  await expect(card).not.toContainText('It returns to a program on this computer.');
  await expect(card).toContainText('Check that your terminal shows this code.');
  const code = card.getByText('WDJB-MJHT', { exact: true });
  const warning = card.getByText(
    'If someone sent you this link or code, close this page. Approving it lets them spend your credit.',
  );
  // Both stand above the choice of workspace, and nobody has to scroll to see them.
  await expect(code).toBeInViewport({ ratio: 1 });
  await expect(warning).toBeInViewport({ ratio: 1 });
  const top = async (locator: Locator) => (await locator.boundingBox())!.y;
  expect(await top(code)).toBeLessThan(await top(warning));
  expect(await top(warning)).toBeLessThan(await top(card.getByTestId('oauth-single-workspace')));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: testInfo.outputPath('consent-device.png'), fullPage: true });
  await page.getByRole('button', { name: 'Connect OpenGen CLI', exact: true }).click();
  await expect(page).toHaveURL(/\/oauth\/device\?result=approved$/);
  await expect(page.getByRole('heading', { name: 'Connected.', exact: true })).toBeVisible();
});

test('consent names an app by the address that vouches for it, not by the name it chose', async ({
  page,
}, testInfo) => {
  const card = page.getByRole('region', { name: 'Agent authorization' });
  const show = async (client: Record<string, unknown>) => {
    await page.route('**/api/oauth/consent**', (route) =>
      route.fulfill({
        json: {
          client,
          requestedScopes: ['read'],
          availableScopes: ['read'],
          workspaces: [{ id: 'studio-a', name: 'Studio A', role: 'admin' }],
          resource: 'https://opengen.example/mcp',
        },
      }),
    );
    await page.goto(`/oauth/consent?request=og_req_${'r'.repeat(43)}`);
    await expect(card).toBeVisible();
  };
  const unconfirmed = 'This app chose its own name. OpenGen has not confirmed who runs it.';
  const local = 'It returns to a program on this computer. Continue only if you just started it.';

  await show({
    id: 'https://attacker.example/client.json',
    name: 'Claude',
    host: 'attacker.example',
    redirectOrigin: 'https://attacker.example',
  });
  await expect(card.getByRole('heading', { name: 'attacker.example', exact: true })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Claude' })).toHaveCount(0);
  await expect(card).toContainText('App name: Claude');
  await expect(card).not.toContainText(unconfirmed);
  await expect(card).not.toContainText(local);
  await expect(card).not.toContainText('Check that your terminal shows this code.');

  // Anyone can publish a file on some hosts. This one says nothing about where the sign-in goes.
  await show({
    id: 'https://cdn.example/npm/some-package/client.json',
    name: 'Claude',
    host: 'cdn.example',
    redirectOrigin: 'https://attacker.example',
  });
  await expect(card.getByRole('heading', { name: 'cdn.example', exact: true })).toBeVisible();
  await expect(card).toContainText('Client origin: https://attacker.example');
  await expect(card).toContainText(unconfirmed);

  // An app that registered can call itself anything, so its name never stands alone.
  await show({
    id: 'og_client_fixture',
    name: 'claude.ai',
    host: null,
    redirectOrigin: 'https://attacker.example',
  });
  await expect(card.getByRole('heading', { name: 'claude.ai', exact: true })).toBeVisible();
  await expect(card).toContainText('Client origin: https://attacker.example');
  await expect(card).toContainText(unconfirmed);

  await show({
    id: 'https://claude.ai/oauth/claude-code-client-metadata',
    name: 'Claude Code',
    host: 'claude.ai',
    redirectOrigin: 'http://localhost:59158',
  });
  await expect(card.getByRole('heading', { name: 'claude.ai', exact: true })).toBeVisible();
  await expect(card).toContainText('App name: Claude Code');
  await expect(card).toContainText(local);
  await expect(card).not.toContainText('Check that your terminal shows this code.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: testInfo.outputPath('consent-host.png'), fullPage: true });
});

test('dedicated agent setup and evidence remain usable on this viewport', async ({
  page,
}, testInfo) => {
  await page.goto('/docs/clients');
  await expect(page.getByRole('heading', { name: 'Pick another app' })).toBeVisible();
  await page.locator('#support-matrix > summary').click();
  await expect(page.getByRole('table')).toContainText('None recorded');
  await page.goto('/docs/clients/cli');
  // Closed until someone wants the details.
  const evidence = page.getByTestId('guide-evidence');
  await expect(
    page.getByRole('heading', { name: 'Make images and video from your terminal' }),
  ).toBeVisible();
  await evidence.locator('summary').click();
  await expect(evidence).toContainText('LIVE GENERATION VERIFIED');
  await expect(
    evidence.locator('dd').filter({ hasText: 'Long-lived CLI token refresh, upload/edit flows' }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: testInfo.outputPath('agent-setup.png'), fullPage: true });
  await page.goto('/docs/clients/chatgpt');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Make images and video in ChatGPT',
  );
  await expect(evidence).toContainText('LIVE GENERATION VERIFIED');
  await page.goto('/docs/clients/claude');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Make images and video in Claude',
  );
  await expect(evidence).toContainText('LIVE GENERATION VERIFIED');
  await page.goto('/docs/clients/codex');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Make images and video in Codex',
  );
  await expect(evidence).toContainText('LIVE GENERATION VERIFIED');
  await page.goto('/docs/clients/hermes');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Make images and video in Hermes Agent',
  );
  await expect(evidence).toContainText('LIVE OAUTH + TOOLS VERIFIED');
  await page.goto('/docs/clients/muse');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Make images and video in Muse Code',
  );
  await expect(evidence).toContainText('LIVE OAUTH LOGIN VERIFIED');
  await expect(page.locator('pre code').filter({ hasText: 'muse mcp add opengen' })).toBeVisible();
  await page.goto('/docs/clients/grok-bot');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Make images and video in Grok Bot',
  );
  await expect(evidence).toContainText('LIVE GENERATION VERIFIED');
  const grokBotSteps = page.getByRole('region', { name: 'How it works' });
  await expect(grokBotSteps).toContainText('Add a custom connector');
  await expect(grokBotSteps).toContainText('Add plugin');
  await expect(
    page.getByRole('button', { name: 'Copy address for Grok Bot', exact: true }),
  ).toBeVisible();
  await page.goto('/docs/clients/cursor');
  await page.getByText('Set it up by hand', { exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Preview a project configuration change' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy preview command', exact: true }),
  ).toBeVisible();
  const previewCommand = await page
    .locator('details pre')
    .filter({ hasText: 'opengen bind preview' })
    .textContent();
  expect(previewCommand).toContain('opengen bind preview --client cursor');
  expect(previewCommand).not.toContain(String.fromCharCode(92) + 'n');
});

test('accepted invitations switch the selected workspace and preserve member boundaries', async ({
  page,
}) => {
  test.skip(process.env.OPENGEN_EDITION === 'oss', 'Multi-tenant team invitations are EE-only.');
  await fixture(page);
  let current = 'studio-a',
    accepted = false;
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        ...session,
        workspaceId: current,
        membershipId:
          current === 'studio-a'
            ? '00000000-0000-4000-8000-000000000201'
            : '00000000-0000-4000-8000-000000000202',
        recoveryScope: (current === 'studio-a' ? 'a' : 'b').repeat(64),
        scopes: current === 'studio-a' ? session.scopes : ['read', 'generate'],
        role: current === 'studio-a' ? 'admin' : 'member',
      },
    }),
  );
  await page.route('**/api/workspaces', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'studio-a',
            name: 'Personal studio',
            role: 'admin',
            accepted_at: '2026-11-03T00:00:00Z',
          },
          {
            id: 'studio-b',
            name: 'Guest studio',
            role: 'member',
            accepted_at: accepted ? '2026-11-03T00:00:00Z' : null,
          },
        ],
      },
    }),
  );
  await page.route('**/api/workspaces/studio-b/accept-invite', async (route) => {
    accepted = true;
    await route.fulfill({ json: {} });
  });
  await page.route('**/api/session/workspace', async (route) => {
    const input = route.request().postDataJSON();
    expect(input).toEqual({ workspaceId: 'studio-b' });
    current = input.workspaceId;
    await route.fulfill({
      json: {
        authenticated: true,
        workspaceId: current,
        membershipId: '00000000-0000-4000-8000-000000000202',
        recoveryScope: 'b'.repeat(64),
        scopes: ['read', 'generate'],
        role: 'member',
        oidcEnabled: true,
        canSwitchWorkspace: true,
      },
    });
  });
  await page.goto('/app/workspaces');
  await expect(page.getByText('Invitation to Guest studio', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
  await expect(
    page.getByText('Invitation accepted. Click Switch next to Guest studio to open it.', {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Switch to Guest studio', exact: true }).click();
  await expect(page.locator('.account-context')).toContainText('studio-b');
  await expect(page.locator('.gateway-connected')).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Account navigation', exact: true })
    .getByRole('link', { name: 'Provider keys', exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/providers$/);
  await expect(
    page.getByText('Your workspace administrator manages encrypted provider connections (BYOK).', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add key', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('returning users see canonical generation history and can resume review', async ({ page }) => {
  await fixture(page);
  const id = '00000000-0000-4000-8000-000000000301';
  const job = {
    id,
    workspaceId: session.workspaceId,
    status: 'succeeded',
    input: {
      modelId: 'studio/model',
      operation: 'text-to-video',
      input: { prompt: 'An origami boat on still water.' },
    },
    routeId: 'studio/route',
    deploymentId: 'studio/deployment',
    upstreamId: null,
    error: null,
    createdAt: '2026-11-03T00:00:00Z',
    updatedAt: '2026-11-03T00:01:00Z',
    reservedMicros: 100000,
    settledMicros: 100000,
    attemptCount: 1,
    outputs: [],
    deliveryStatus: 'failed',
  };
  const compact = {
    id,
    modelId: job.input.modelId,
    operation: job.input.operation,
    routeId: job.routeId,
    deploymentId: job.deploymentId,
    providerId: 'studio',
    endpointRegion: 'fixture-region',
    status: job.status,
    deliveryStatus: job.deliveryStatus,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    reservedMicros: 100000,
    ledgerReservedMicros: 100000,
    settledMicros: 100000,
    heldMicros: 0,
    accountingState: 'reconciled',
    attribution: null,
    project: null,
  };
  let listReads = 0,
    detailReads = 0;
  await page.route('**/api/generations', (route) => {
    listReads++;
    return route.fulfill({ status: 405, json: { error: 'Full job lists are not Activity.' } });
  });
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [compact], nextCursor: null } }),
  );
  await page.route(`**/api/generations/${id}`, (route) => {
    detailReads++;
    return route.fulfill({ json: job });
  });
  await page.goto('/app/activity');
  const activity = page.getByRole('region', { name: 'Private activity', exact: true });
  await expect(activity.getByRole('table')).toContainText('studio/model');
  await expect(page.getByRole('region', { name: 'Start generating', exact: true })).toHaveCount(0);
  expect(JSON.stringify(compact)).not.toContain(job.input.input.prompt);
  expect(listReads).toBe(0);
  expect(detailReads).toBe(0);
  await page.getByRole('button', { name: `View generation ${id}`, exact: true }).click();
  await expect(page.locator('.workspace-job-detail')).toContainText(job.input.input.prompt);
  expect(detailReads).toBe(1);
  expect(listReads).toBe(0);
});

test('a key administrator without read permission can still list and revoke keys', async ({
  page,
}) => {
  await fixture(page, { ...session, scopes: ['keys:write'] });
  let revoked = false;
  await page.route('**/api/policies', (route) =>
    route.fulfill({ status: 403, json: { error: 'read required' } }),
  );
  await page.route('**/api/keys', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'existing-key',
            name: 'Existing automation',
            scopes: ['read'],
            expires_at: '2026-12-01T00:00:00Z',
            revoked_at: revoked ? new Date().toISOString() : null,
          },
        ],
      },
    }),
  );
  await page.route('**/api/keys/existing-key', async (route) => {
    revoked = true;
    await route.fulfill({ json: {} });
  });
  await page.goto('/dashboard#keys');
  await expect(page.getByText('Existing automation', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect.poll(() => revoked).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: 'Key revoked' })).toBeVisible();
});

test('a stale session retry cannot reconnect after successful sign-out', async ({ page }) => {
  await fixture(page);
  let deletes = 0,
    holdGet = false,
    authenticated = true;
  let heldRequest: Request | undefined;
  let release: (() => Promise<void>) | undefined;
  await page.route('**/api/session', async (route) => {
    if (route.request().method() === 'DELETE') {
      deletes++;
      if (deletes > 1) authenticated = false;
      await route.fulfill({
        status: deletes === 1 ? 503 : 200,
        json: deletes === 1 ? { error: 'retry' } : { authenticated: false, oidcEnabled: true },
      });
      return;
    }
    const snapshot = authenticated ? session : { authenticated: false, oidcEnabled: true };
    if (holdGet && authenticated && !release) {
      heldRequest = route.request();
      let released = false;
      release = async () => {
        if (released) return;
        released = true;
        try {
          await route.fulfill({ json: snapshot });
        } catch (error) {
          if (!heldRequest?.failure() && !page.isClosed()) throw error;
        }
      };
    } else await route.fulfill({ json: snapshot });
  });
  try {
    await page.goto('/playground?model=alibaba%2Fwan-3.0');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('region', { name: 'OpenGen account' })).toContainText(
      'Sign-out could not be completed',
    );
    holdGet = true;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => Boolean(release)).toBe(true);
    // Signing out must remain possible while an authority check is delayed.
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
    await expect(signOut).toBeEnabled();
    const retried = heldRequest!.response();
    await signOut.click();
    await expect(
      page.getByRole('link', { name: 'Sign in or create account', exact: true }),
    ).toBeVisible();
    await release!();
    const response = await retried;
    if (response) await response.finished();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    expect(deletes).toBe(2);
    await expect(page.locator('.gateway-connected')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Sign in or create account', exact: true }),
    ).toBeVisible();
  } finally {
    await release?.();
  }
});
