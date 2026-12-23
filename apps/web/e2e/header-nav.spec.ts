import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { selectPlaygroundModel } from './playground-selector-helpers';

const isOss = process.env.OPENGEN_EDITION === 'oss';

function buildSession(options: {
  authenticated: boolean;
  oidcEnabled?: boolean;
  workspaceId?: string;
  scopes?: string[];
  role?: 'admin' | 'member';
}) {
  if (!options.authenticated)
    return { authenticated: false, oidcEnabled: options.oidcEnabled ?? true };
  const workspaceId = options.workspaceId ?? 'studio-a';
  const scopes = options.scopes ?? ['read', 'generate', 'keys:write'];
  const membershipId = '00000000-0000-4000-8000-000000000501';
  const recoveryScope = createHash('sha256')
    .update(JSON.stringify([workspaceId, membershipId, [...scopes].sort()]))
    .digest('hex');
  return {
    authenticated: true,
    workspaceId,
    membershipId,
    recoveryScope,
    scopes,
    role: options.role ?? 'admin',
    canSwitchWorkspace: true,
    oidcEnabled: options.oidcEnabled ?? true,
  };
}

async function noOverflow(page: Page) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(result.scrollWidth).toBeLessThanOrEqual(result.innerWidth);
}

async function assertHeaderClearance(page: Page) {
  await noOverflow(page);
  const geometry = await page.evaluate(() => {
    const header = document.querySelector<HTMLElement>('.site-header');
    const brand = document.querySelector<HTMLElement>('.site-header .brand');
    const actions = document.querySelector<HTMLElement>('.header-actions');
    if (!header || !brand || !actions) return null;
    const headerRect = header.getBoundingClientRect();
    const brandRect = brand.getBoundingClientRect();
    const actionsRect = actions.getBoundingClientRect();
    const visibleLinks = Array.from(document.querySelectorAll<HTMLElement>('.header-links a'))
      .filter((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0;
      })
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return { text: el.textContent?.trim() ?? '', left: rect.left, right: rect.right };
      });
    return {
      headerLeft: headerRect.left,
      headerRight: headerRect.right,
      brandRight: brandRect.right,
      actionsLeft: actionsRect.left,
      actionsRight: actionsRect.right,
      visibleLinks,
    };
  });
  expect(geometry).not.toBeNull();
  expect(geometry!.brandRight).toBeLessThanOrEqual(geometry!.actionsLeft + 0.5);
  expect(geometry!.actionsRight).toBeLessThanOrEqual(geometry!.headerRight + 0.5);
  for (const link of geometry!.visibleLinks) {
    expect(link.left).toBeGreaterThanOrEqual(geometry!.brandRight - 0.5);
    expect(link.right).toBeLessThanOrEqual(geometry!.actionsLeft + 0.5);
  }
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 960 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test.describe(`persistent top nav bar (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('homepage actions follow the hero without covering search or footer links', async ({
      page,
    }) => {
      await page.route('**/api/session', (route) =>
        route.fulfill({ json: buildSession({ authenticated: false }) }),
      );
      await page.route('**/api/promotions', (route) =>
        route.fulfill({
          json: { data: { authenticated: false, enabled: false, promotions: [], banner: null } },
        }),
      );
      await page.goto('/');
      const bar = page.getByRole('group', { name: 'Get started', exact: true });
      const hero = page.locator('.hero');
      await expect(bar).toHaveCount(0);
      await hero.evaluate((node) =>
        window.scrollBy({ top: node.getBoundingClientRect().bottom + 4, behavior: 'instant' }),
      );
      await expect(bar).toBeInViewport({ ratio: 1 });
      const primary = bar.getByRole('link', { name: isOss ? 'Get free API key' : 'Sign up free' });
      await expect(primary).toHaveAttribute(
        'href',
        (await hero.locator('.hero-primary-cta').getAttribute('href'))!,
      );
      const connect = bar.getByRole('button', { name: 'Connect agent' });
      await expect(connect.locator('img')).toHaveCount(6);
      const agentBox = (await connect.boundingBox())!;
      const signupBox = (await primary.boundingBox())!;
      expect(agentBox.x + agentBox.width).toBeLessThan(signupBox.x);
      expect(agentBox.y).toBeCloseTo(signupBox.y, 0);
      if (!isOss) await expect(primary.getByText('No card needed')).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Offer details' })).toHaveCount(0);
      await connect.focus();
      await page.keyboard.press('Tab');
      await expect(primary).toBeFocused();
      await connect.click();
      await expect(connect.getByText('Paste into your agent')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(connect).toBeFocused();
      expect(await connect.boundingBox()).toEqual(agentBox);
      expect(await primary.boundingBox()).toEqual(signupBox);
      await page.keyboard.press('Tab');
      await expect(primary).toBeFocused();
      const search = page.getByRole('searchbox', { name: 'Search all models' });
      await search.focus();
      await expect(bar).toBeHidden();
      await search.blur();
      await expect(bar).toBeVisible();
      await page.evaluate(() =>
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
      );
      const bottom = await page.locator('.site-footer a').last().boundingBox();
      expect(bottom!.y + bottom!.height).toBeLessThan((await bar.boundingBox())!.y);
      await noOverflow(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await expect(bar).toHaveCount(0);
    });

    if (!isOss) {
      test('floating signup includes the no-card note without a separate details button', async ({
        page,
      }) => {
        await page.route('**/api/session', (route) =>
          route.fulfill({ json: buildSession({ authenticated: false }) }),
        );
        await page.route('**/api/promotions', (route) =>
          route.fulfill({
            json: {
              data: {
                authenticated: false,
                enabled: true,
                promotions: [],
                banner: {
                  campaignKey: 'action-bar-offer',
                  eyebrow: 'NEW USER OFFER',
                  headline: '2 free generations',
                  detail: 'Sign up with Google or GitHub for free generations.',
                  ctaLabel: 'Sign up free',
                  ctaHref: '/auth/login?returnTo=%2Fplayground',
                  requiresSignUp: true,
                  freeQuotaLimit: 2,
                },
              },
            },
          }),
        );
        await page.goto('/');
        const bar = page.getByRole('group', { name: 'Get started', exact: true });
        await page
          .locator('.hero')
          .evaluate((node) =>
            window.scrollBy({ top: node.getBoundingClientRect().bottom + 4, behavior: 'instant' }),
          );
        await expect(bar).toBeInViewport({ ratio: 1 });
        const connect = bar.getByRole('button', { name: 'Connect agent' });
        const primary = bar.getByRole('link', { name: 'Sign up for free generations' });
        const note = primary.getByText('No card needed');
        await expect(note).toBeVisible();
        await expect(note).toHaveCSS('font-size', '10px');
        await expect(bar.getByRole('button')).toHaveCount(1);
        await expect(primary).toHaveAccessibleName('Sign up for free generations No card needed');
        const signupBox = (await primary.boundingBox())!;
        const noteBox = (await note.boundingBox())!;
        expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(signupBox.y + signupBox.height);
        expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(62);
        await connect.focus();
        await page.keyboard.press('Tab');
        await expect(primary).toBeFocused();
        await expect(primary).toHaveAttribute('href', '/auth/login?returnTo=%2Fplayground');
        await noOverflow(page);
      });
    }

    test('persists Connect an agent and Sign in across home overlay and inner pages when signed out', async ({
      page,
    }) => {
      let oidcEnabled = true;
      // Exercise the normal navigation without a campaign replacing the signup pill.
      await page.route('**/api/promotions', (route) =>
        route.fulfill({
          json: { data: { authenticated: false, enabled: false, promotions: [], banner: null } },
        }),
      );
      const balanceCalls: string[] = [];
      await page.route('**/api/session', (route) =>
        route.fulfill({ json: buildSession({ authenticated: false, oidcEnabled }) }),
      );
      await page.route('**/api/balance', (route) => {
        balanceCalls.push(route.request().url());
        return route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      });

      for (const path of ['/models', '/playground', '/docs', '/']) {
        await page.goto(path);
        const nav = page.getByRole('navigation', { name: 'Main navigation' });
        const connect = (path === '/' ? page.locator('.hero') : nav).getByRole('button', {
          name: path === '/' || path === '/docs' ? 'Connect agent' : 'Connect an agent',
          exact: true,
        });
        const signIn = nav.getByRole('link', { name: 'Sign in', exact: true });
        const signUp = nav.getByRole('link', { name: 'Get free API key — Sign up', exact: true });
        const expectedSignInHref =
          path === '/' ? '/auth/login' : `/auth/login?returnTo=${encodeURIComponent(path)}`;
        await expect(connect).toBeVisible();
        if (viewport.name === 'phone' && (path === '/' || (!isOss && path === '/playground'))) {
          if (path === '/playground')
            await expect(page.getByTestId('playground-signin-cta')).toBeVisible();
          await nav.getByLabel('Navigation menu').click();
          await expect(
            nav.locator('.mobile-nav').getByRole('link', { name: 'Sign in' }),
          ).toBeVisible();
          await expect(
            nav.locator('.mobile-nav').getByRole('link', { name: 'Sign in' }),
          ).toHaveAttribute('href', expectedSignInHref);
          await expect(
            nav.locator('.mobile-nav').getByRole('link', { name: 'Get free API key' }),
          ).toHaveAttribute('href', '/auth/login?returnTo=%2Fapp%2Fkeys');
          await nav.getByLabel('Navigation menu').click();
        } else {
          await expect(signUp).toBeVisible();
          await expect(signUp).toHaveAttribute('href', '/auth/login?returnTo=%2Fapp%2Fkeys');
          await expect(signIn).toBeVisible();
          await expect(signIn).toHaveAttribute('href', expectedSignInHref);
        }
        await expect(nav.getByRole('link', { name: 'Workspace', exact: true })).toHaveCount(0);
        await expect(page.getByTestId('header-balance')).toHaveCount(0);
        await assertHeaderClearance(page);
      }

      // The homepage uses the hero action instead of repeating it above the fold.
      const nav = page.getByRole('navigation', { name: 'Main navigation' });
      await expect(nav.locator('.header-connect')).toHaveCount(0);
      const connect = page
        .locator('.hero')
        .getByRole('button', { name: 'Connect agent', exact: true });
      await connect.click();
      await expect(connect.getByText('Paste into your agent')).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(connect).toBeFocused();

      // Self-hosted / unconfigured OIDC links Sign in to /app and Get free API key — Sign up to /app/keys.
      oidcEnabled = false;
      await page.goto('/models');
      await expect(nav.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
        'href',
        '/app',
      );
      await expect(
        nav.getByRole('link', { name: 'Get free API key — Sign up', exact: true }),
      ).toHaveAttribute('href', '/app/keys');
      expect(balanceCalls).toEqual([]);
    });

    test('always shows remaining credit, Connect an agent and workspace menu across the site when signed in', async ({
      page,
    }) => {
      let authenticated = true;
      let workspaceId = 'studio-a';
      let availableMicros = 9_600_000;
      let reservedMicros = 400_000;
      let signOutCalls = 0;

      await page.route('**/api/session', async (route) => {
        if (route.request().method() === 'DELETE') {
          signOutCalls++;
          authenticated = false;
        }
        await route.fulfill({
          json: buildSession({ authenticated, workspaceId }),
        });
      });
      await page.route('**/api/balance', (route) =>
        route.fulfill({
          json: { availableMicros, reservedMicros },
        }),
      );
      await page.route(/\/api\/activity(?:\?|$)/, (route) =>
        route.fulfill({ json: { items: [], nextCursor: null } }),
      );
      await page.route('**/api/ledger', (route) => route.fulfill({ json: { data: [] } }));

      for (const path of ['/models', '/playground', '/docs', '/']) {
        await page.goto(path);
        const nav = page.getByRole('navigation', { name: 'Main navigation' });
        await expect(
          nav.getByRole('button', {
            name: path === '/docs' ? 'Connect agent' : 'Connect an agent',
            exact: true,
          }),
        ).toBeVisible();
        await expect(nav.getByRole('link', { name: 'Workspace', exact: true })).toHaveCount(0);
        const balancePill = page.getByTestId('header-balance');
        if (isOss) {
          await expect(balancePill).toHaveCount(0);
        } else {
          await expect(balancePill).toBeVisible();
          await expect(balancePill).toContainText('$9.60');
          if (path === '/playground') {
            await expect
              .poll(async () => {
                const currentLocation = await page.evaluate(
                  () => `${window.location.pathname}${window.location.search}`,
                );
                return (
                  (await balancePill.getAttribute('href')) ===
                  `/billing?topup=1&returnTo=${encodeURIComponent(currentLocation)}`
                );
              })
              .toBe(true);
          } else {
            await expect(balancePill).toHaveAttribute('href', '/billing');
          }
        }
        await expect(nav.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0);
        await expect(page.getByTestId('header-auth-capsule')).toHaveCount(0);
        if (path === '/') {
          // Signed-in home renders the workspace Dashboard instead of the public marketing hero.
          await expect(
            page.getByRole('heading', { level: 1, name: 'Dashboard', exact: true }),
          ).toBeVisible();
          await expect(page.locator('.hero')).toHaveCount(0);
        }
        await assertHeaderClearance(page);
        if (path === '/playground' && !isOss) {
          await selectPlaygroundModel(page, 'alibaba/wan-3.0');
          await expect
            .poll(() => page.evaluate(() => window.location.search))
            .toContain('model=alibaba%2Fwan-3.0');
          const updatedLocation = await page.evaluate(
            () => `${window.location.pathname}${window.location.search}`,
          );
          const updatedBillingHref = `/billing?topup=1&returnTo=${encodeURIComponent(updatedLocation)}`;
          await expect(balancePill).toHaveAttribute('href', updatedBillingHref);
          const playgroundTrigger = page.getByRole('button', {
            name: 'Account menu for studio-a',
            exact: true,
          });
          await playgroundTrigger.click();
          const playgroundMenu = page.getByRole('menu', {
            name: 'Workspace account',
            exact: true,
          });
          await expect(
            playgroundMenu.getByRole('menuitem', { name: 'Add credit' }),
          ).toHaveAttribute('href', updatedBillingHref);
          await page.keyboard.press('Escape');
          await expect(playgroundMenu).not.toBeVisible();
        }
      }

      // Account popover shows workspace identity, available + reserved breakdown, Add credit (EE) and Sign out.
      const trigger = page.getByRole('button', { name: 'Account menu for studio-a', exact: true });
      await expect(trigger).toBeVisible();
      await trigger.click();
      const menu = page.getByRole('menu', { name: 'Workspace account', exact: true });
      await expect(menu).toBeVisible();
      await expect(menu).toContainText('studio-a');
      await expect(menu).toContainText('$9.60');
      await expect(menu).toContainText('Reserved for jobs');
      await expect(menu).toContainText('$0.40');
      if (isOss) {
        await expect(menu.getByRole('menuitem', { name: 'Add credit' })).toHaveCount(0);
      } else {
        await expect(menu.getByRole('menuitem', { name: 'Add credit' })).toHaveAttribute(
          'href',
          '/billing',
        );
      }
      await noOverflow(page);

      // Escape closes the account menu and restores focus to the trigger.
      await page.keyboard.press('Escape');
      await expect(menu).not.toBeVisible();
      await expect(trigger).toBeFocused();

      // Workspace switch clears stale balance and loads the new workspace's remaining amount.
      workspaceId = 'studio-b';
      availableMicros = 0;
      reservedMicros = 0;
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent('opengen:session-changed', { detail: { source: 'test-switch' } }),
        ),
      );
      if (!isOss) {
        const balancePill = page.getByTestId('header-balance');
        await expect(balancePill).toContainText('$0.00');
        await expect(balancePill).toHaveClass(/header-balance-zero/);
      }
      await expect(
        page.getByRole('button', { name: 'Account menu for studio-b', exact: true }),
      ).toBeVisible();

      // Sign out from the account menu ends the session and returns `/` to the signed-out hero home.
      await page.getByRole('button', { name: 'Account menu for studio-b', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
      await expect.poll(() => signOutCalls).toBe(1);
      await expect(page.getByTestId('header-balance')).toHaveCount(0);
      await expect(page.locator('.hero')).toBeVisible();
      const homeNav = page.getByRole('navigation', { name: 'Main navigation' });
      await expect(homeNav.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
      if (viewport.name === 'phone') {
        await homeNav.getByLabel('Navigation menu').click();
        await expect(
          homeNav.locator('.mobile-nav').getByRole('link', { name: 'Sign in', exact: true }),
        ).toBeVisible();
      }
    });
  });
}

test('suspends private header data while rechecking authority after a cross-tab signal', async ({
  page,
}) => {
  let holdSession = false;
  let releaseSession: (() => void) | null = null;
  let authenticated = true;

  await page.route('**/api/session', async (route) => {
    if (holdSession) {
      await new Promise<void>((resolve) => {
        releaseSession = resolve;
      });
    }
    await route.fulfill({ json: buildSession({ authenticated, workspaceId: 'studio-a' }) });
  });
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 9_600_000, reservedMicros: 0 } }),
  );

  await page.goto('/models');
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toContainText('$9.60');
  }
  const trigger = page.getByRole('button', { name: 'Account menu for studio-a', exact: true });
  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(page.getByRole('menu', { name: 'Workspace account', exact: true })).toBeVisible();

  // Hold the revalidation GET and simulate another tab signing out.
  holdSession = true;
  authenticated = false;
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('opengen:session-changed', { detail: { source: 'other-tab' } }),
    ),
  );

  // Private credit, workspace name, and account menu disappear immediately before /api/session completes.
  await expect(page.getByTestId('header-checking')).toBeVisible();
  await expect(page.getByTestId('header-balance')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Account menu for studio-a' })).toHaveCount(0);
  await expect(page.getByRole('menu', { name: 'Workspace account' })).toHaveCount(0);

  // Release the pending session response and verify clean transition to signed-out UI.
  await expect.poll(() => releaseSession !== null).toBe(true);
  releaseSession!();
  await expect(page.getByTestId('header-checking')).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Sign in', exact: true }),
  ).toBeVisible();
});

test('keeps header balance and menu mounted during passive tab focus/visibility revalidation', async ({
  page,
}) => {
  let holdSession = false;
  let releaseSession: (() => void) | null = null;
  let sessionGets = 0;

  await page.route('**/api/session', async (route) => {
    sessionGets++;
    if (holdSession) {
      await new Promise<void>((resolve) => {
        releaseSession = resolve;
      });
    }
    await route.fulfill({ json: buildSession({ authenticated: true, workspaceId: 'studio-a' }) });
  });
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 9_600_000, reservedMicros: 0 } }),
  );

  await page.goto('/models');
  if (isOss) {
    await expect(page.getByRole('button', { name: 'Account menu for studio-a' })).toBeVisible();
  } else {
    await expect(page.getByTestId('header-balance')).toContainText('$9.60');
  }
  const getsBefore = sessionGets;

  // Hold passive revalidation and dispatch back-to-back visibilitychange + focus events.
  holdSession = true;
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect.poll(() => releaseSession !== null).toBe(true);

  // Header balance and workspace menu stay visible (no "Checking…" flash) and duplicate events coalesce into 1 GET.
  await expect(page.getByTestId('header-checking')).toHaveCount(0);
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toContainText('$9.60');
  }
  await expect(page.getByRole('button', { name: 'Account menu for studio-a' })).toBeVisible();
  expect(sessionGets).toBe(getsBefore + 1);

  releaseSession!();
  await page.waitForTimeout(100);
  await expect(page.getByTestId('header-checking')).toHaveCount(0);
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toContainText('$9.60');
  }
});

test('preserves sign-out error across session revalidation until a new attempt succeeds', async ({
  page,
}) => {
  let authenticated = true;
  let failDelete = true;
  let sessionGets = 0;

  await page.route('**/api/session', async (route) => {
    if (route.request().method() === 'DELETE') {
      if (failDelete) {
        await route.fulfill({ status: 500, json: { error: 'Temporary failure' } });
        return;
      }
      authenticated = false;
      await route.fulfill({ status: 204 });
      return;
    } else {
      sessionGets++;
    }
    await route.fulfill({ json: buildSession({ authenticated, workspaceId: 'studio-a' }) });
  });
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 9_600_000, reservedMicros: 0 } }),
  );

  await page.goto('/models');
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toContainText('$9.60');
  } else {
    await expect(
      page.getByRole('button', { name: 'Account menu for studio-a', exact: true }),
    ).toBeVisible();
  }
  const getsBeforeSignOut = sessionGets;

  await page.getByRole('button', { name: 'Account menu for studio-a', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();

  // Wait for the revalidation GET after failed DELETE and verify the error alert persists.
  await expect.poll(() => sessionGets).toBeGreaterThan(getsBeforeSignOut);
  const menu = page.getByRole('menu', { name: 'Workspace account', exact: true });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('alert')).toContainText('Sign-out could not be completed.');

  // Retrying sign-out with HTTP 204 clears the error and preserves the OIDC Sign in target.
  failDelete = false;
  await menu.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page.getByTestId('header-balance')).toHaveCount(0);
  const signIn = page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Sign in', exact: true });
  await expect(signIn).toBeVisible();
  await expect(signIn).toHaveAttribute('href', '/auth/login?returnTo=%2Fmodels');
  await expect(
    page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Get free API key — Sign up', exact: true }),
  ).toHaveAttribute('href', '/auth/login?returnTo=%2Fapp%2Fkeys');
});

test('refreshes remaining credit via bounded visible-page polling without session-change events', async ({
  page,
}) => {
  test.skip(isOss, 'Header balance pill is EE-only.');
  let availableMicros = 9_600_000;
  let reservedMicros = 0;
  let balanceCalls = 0;

  await page.clock.install();
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: true, workspaceId: 'studio-a' }) }),
  );
  await page.route('**/api/balance', (route) => {
    balanceCalls++;
    return route.fulfill({ json: { availableMicros, reservedMicros } });
  });

  await page.goto('/playground');
  const balancePill = page.getByTestId('header-balance');
  await expect(balancePill).toContainText('$9.60');

  // Simulate an in-page generation reserving and spending balance without emitting session-changed.
  availableMicros = 8_400_000;
  reservedMicros = 400_000;
  await page.clock.runFor(15_500);
  await expect(balancePill).toContainText('$8.40');

  // Polling stops after the bounded idle cap (20 unchanged polls) instead of running forever.
  // A tick is skipped while the previous reply is still being handled, so count polls, not ticks.
  const callsBeforeIdle = balanceCalls;
  await expect
    .poll(
      async () => {
        await page.clock.runFor(15_000);
        return balanceCalls - callsBeforeIdle;
      },
      { intervals: [50], timeout: 20_000 },
    )
    .toBeGreaterThanOrEqual(20);
  for (let i = 0; i < 4; i++) {
    await page.clock.runFor(15_000);
    await page.waitForTimeout(50);
  }
  expect(balanceCalls - callsBeforeIdle).toBe(20);
});

test('supports keyboard navigation and focus restoration for the account menu', async ({
  page,
}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: true, workspaceId: 'studio-a' }) }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 9_600_000, reservedMicros: 0 } }),
  );

  await page.goto('/models');
  const trigger = page.getByRole('button', { name: 'Account menu for studio-a', exact: true });
  await expect(trigger).toBeVisible();
  await trigger.focus();

  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Workspace account', exact: true });
  await expect(menu).toBeVisible();
  if (isOss) {
    await expect(menu.getByRole('menuitem', { name: 'Dashboard', exact: true })).toBeFocused();
  } else {
    await expect(menu.getByRole('menuitem', { name: 'Add credit' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Dashboard', exact: true })).toBeFocused();
  }

  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: 'Sign out', exact: true })).toBeFocused();

  await page.keyboard.press('Home');
  await expect(
    menu.getByRole('menuitem', { name: isOss ? 'Dashboard' : 'Add credit', exact: isOss }),
  ).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test('keeps header links clear of actions across responsive breakpoints for overlay and regular headers', async ({
  page,
}) => {
  let authenticated = false;
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated, workspaceId: 'studio-alpha' }) }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 1_234_560_000, reservedMicros: 0 } }),
  );
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/ledger', (route) => route.fulfill({ json: { data: [] } }));

  const widths = [1440, 1151, 1024, 960, 851, 850, 761, 760, 621, 390, 360];
  for (const signedIn of [false, true]) {
    authenticated = signedIn;
    for (const path of ['/', '/models']) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      if (signedIn) {
        if (isOss) {
          await expect(
            page.getByRole('button', { name: 'Account menu for studio-alpha', exact: true }),
          ).toBeVisible();
        } else {
          await expect(page.getByTestId('header-balance')).toContainText('$1,234.56');
        }
      } else {
        await expect(
          page
            .getByRole('navigation', { name: 'Main navigation' })
            .getByRole('link', { name: 'Sign in', exact: true }),
        ).toBeVisible();
      }
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await assertHeaderClearance(page);
      }
    }
  }
});

test('signed-in session without read scope never fabricates zero credit or calls /api/balance', async ({
  page,
}) => {
  test.skip(isOss, 'Header balance pill is EE-only.');
  let balanceCalls = 0;
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: buildSession({ authenticated: true, workspaceId: 'studio-a', scopes: ['keys:write'] }),
    }),
  );
  await page.route('**/api/balance', (route) => {
    balanceCalls++;
    return route.fulfill({ status: 403, json: { error: 'Read scope required.' } });
  });
  await page.goto('/models');
  const balancePill = page.getByTestId('header-balance');
  await expect(balancePill).toBeVisible();
  await expect(balancePill).toContainText('—');
  await expect(balancePill).not.toContainText('$0.00');
  expect(balanceCalls).toBe(0);
});

test('formats fractional balances to at most 2 decimals without rounding tiny positive credit down to zero', async ({
  page,
}) => {
  test.skip(isOss, 'Header balance pill is EE-only.');
  let availableMicros = 109_174_770;
  let reservedMicros = 0;

  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: true, workspaceId: 'studio-a' }) }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros, reservedMicros } }),
  );

  await page.goto('/models');
  const balancePill = page.getByTestId('header-balance');
  await expect(balancePill).toHaveText('$109.17');

  availableMicros = 94_257_920;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:balance-changed')));
  await expect(balancePill).toHaveText('$94.26');

  availableMicros = 5_970;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:balance-changed')));
  await expect(balancePill).toHaveText('<$0.01');

  availableMicros = 50;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:balance-changed')));
  await expect(balancePill).toHaveText('<$0.01');
  await expect(balancePill).not.toHaveClass(/header-balance-zero/);
});

test('consolidates /start to /app once authenticated', async ({ page }) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: true, workspaceId: 'studio-a' }) }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 9_600_000, reservedMicros: 0 } }),
  );
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  for (const path of ['ledger', 'policies', 'keys', 'workspaces', 'connections', 'oauth/grants']) {
    await page.route(`**/api/${path}`, (route) => route.fulfill({ json: { data: [] } }));
  }

  await page.goto('/start');
  await expect(page).toHaveURL(/\/app$/);
});

test('redirects legacy /start to /auth/login when signed out with configured sign-in', async ({
  page,
}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: false, oidcEnabled: true }) }),
  );
  await page.route('**/auth/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><h1>Welcome to OpenGen</h1></body></html>',
    }),
  );

  await page.goto('/start');
  await expect(page).toHaveURL(/\/auth\/login$/);
  await expect(page.getByRole('heading', { name: 'Welcome to OpenGen' })).toBeVisible();
});

test('takes a guessed sign-up address to sign-in and keeps only its campaign tags', async ({
  page,
}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: false, oidcEnabled: true }) }),
  );
  await page.route('**/auth/login*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><h1>Welcome to OpenGen</h1></body></html>',
    }),
  );

  await page.goto('/signup?utm_source=chatgpt.com&ref=docs&gclid=x');
  await expect(page).toHaveURL(/\/auth\/login\?utm_source=chatgpt\.com&ref=docs$/);
  await expect(page.getByRole('heading', { name: 'Welcome to OpenGen' })).toBeVisible();

  // The link shown when the session check fails does the same.
  await page.route('**/api/session', (route) => route.fulfill({ status: 503 }));
  await page.goto('/start?utm_source=chatgpt.com&ref=docs&gclid=x');
  await expect(page.getByRole('link', { name: 'Continue to sign in' })).toHaveAttribute(
    'href',
    '/auth/login?utm_source=chatgpt.com&ref=docs',
  );
});

test('brand logo opens Dashboard on / when signed in and expired session cookie falls back to hero', async ({
  page,
  baseURL,
}) => {
  let authenticated = true;
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated, workspaceId: 'studio-a' }) }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 9_600_000, reservedMicros: 0 } }),
  );
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/ledger', (route) => route.fulfill({ json: { data: [] } }));

  await page.goto('/models');
  if (isOss) {
    await expect(
      page.getByRole('button', { name: 'Account menu for studio-a', exact: true }),
    ).toBeVisible();
  } else {
    await expect(page.getByTestId('header-balance')).toContainText('$9.60');
  }
  await page.locator('.site-header .brand').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Dashboard', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.hero')).toHaveCount(0);

  // An expired og_session cookie must never withhold public SSR HTML or strand a signed-out visitor on a dashboard gate.
  const ssrResponse = await page.request.get('/', {
    headers: { cookie: 'og_session=expired-fixture-token' },
  });
  expect(ssrResponse.status()).toBe(200);
  const ssrHtml = await ssrResponse.text();
  expect(ssrHtml).toContain('0% markup on direct routes.');
  expect(ssrHtml).not.toContain('Loading your dashboard');

  authenticated = false;
  await page.context().addCookies([
    {
      name: 'og_session',
      value: 'expired-fixture-token',
      url: new URL(baseURL!).origin,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  await page.goto('/');
  await expect(page.locator('.hero')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', {
      name: 'Sign in',
      exact: true,
    }),
  ).toBeVisible();
});

test('client-side navigation via brand logo and top nav always lands at scrollY 0', async ({
  page,
}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: buildSession({ authenticated: false, oidcEnabled: true }) }),
  );
  await page.setViewportSize({ width: 1100, height: 800 });

  await page.goto('/docs');
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);

  // Clicking the OpenGen brand logo from a scrolled inner page lands at the very top of /.
  await page.locator('.site-header .brand').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.hero')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  // Navigating across top-nav links also lands at scrollY 0 without clipping the site header.
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Models', exact: true }).click();
  await expect(page).toHaveURL(/\/models$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  await nav.getByRole('link', { name: 'Docs', exact: true }).click();
  await expect(page).toHaveURL(/\/docs$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  await page.locator('.site-header .brand').click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});
