import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { agentClients } from '../app/docs/clients/clients';
import type { ActivityItem } from '../app/dashboard/activity-view';
import type { Job, KeyScope } from '@media-router/contracts';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const isOss = process.env.OPENGEN_EDITION === 'oss';

const evidenceDir = path.resolve(import.meta.dirname, '../../..', 'docs/evidence/account-app');

const adminScopes: KeyScope[] = [
  'read',
  'generate',
  'keys:write',
  'policies:write',
  'connections:write',
  'webhooks:write',
  'members:write',
];
const studioJobs: Record<string, Job> = {
  'studio-a': {
    id: '00000000-0000-4000-8000-000000000101',
    workspaceId: 'studio-a',
    status: 'succeeded',
    input: {
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      input: { prompt: 'A paper boat in the original studio.' },
    },
    routeId: 'alibaba/ap-southeast-1/wan-3.0',
    deploymentId: 'alibaba/ap-southeast-1',
    upstreamId: null,
    outputs: [],
    error: null,
    createdAt: '2026-11-03T12:00:00Z',
    updatedAt: '2026-11-03T12:01:00Z',
    reservedMicros: 500000,
    settledMicros: 400000,
    attemptCount: 1,
  },
  'studio-b': {
    id: '00000000-0000-4000-8000-000000000102',
    workspaceId: 'studio-b',
    status: 'succeeded',
    input: {
      modelId: 'minimax/h3-max',
      operation: 'text-to-video',
      input: { prompt: 'A red kite in the guest studio.' },
    },
    routeId: 'fal-undisclosed/minimax-h3-max',
    deploymentId: 'fal-undisclosed',
    upstreamId: null,
    outputs: [],
    error: null,
    createdAt: '2026-11-03T13:00:00Z',
    updatedAt: '2026-11-03T13:01:00Z',
    reservedMicros: 400000,
    settledMicros: 300000,
    attemptCount: 1,
  },
};

function compactActivity(job: Job): ActivityItem {
  return {
    id: job.id,
    modelId: job.input.modelId,
    operation: job.input.operation,
    providerId: job.workspaceId === 'studio-a' ? 'alibaba' : 'fal',
    endpointRegion: job.workspaceId === 'studio-a' ? 'ap-southeast-1' : 'undisclosed',
    routeId: job.routeId,
    deploymentId: job.deploymentId,
    status: job.status,
    deliveryStatus: job.deliveryStatus ?? 'failed',
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    reservedMicros: job.reservedMicros,
    ledgerReservedMicros: job.reservedMicros,
    settledMicros: job.settledMicros,
    heldMicros: job.settledMicros === null ? job.reservedMicros : 0,
    accountingState: 'reconciled',
    attribution: null,
    project: null,
  };
}

async function accountFixture(page: Page) {
  const state = {
    authenticated: true,
    workspaceId: 'studio-a',
    scopes: undefined as KeyScope[] | undefined,
    accepted: false,
    requests: [] as { method: string; path: string; workspaceId: string }[],
    switches: [] as string[],
    unexpected: [] as string[],
  };
  await page.route('**/api/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname,
      method = request.method(),
      workspaceId = state.workspaceId;
    state.requests.push({ method, path, workspaceId });
    const scopes =
      state.scopes ?? (workspaceId === 'studio-a' ? adminScopes : ['read', 'generate']);
    const membershipId =
      workspaceId === 'studio-a'
        ? '00000000-0000-4000-8000-000000000201'
        : '00000000-0000-4000-8000-000000000202';
    const recoveryScope = createHash('sha256')
      .update(JSON.stringify([workspaceId, membershipId, [...scopes].sort()]))
      .digest('hex');
    if (path === '/api/session') {
      if (method === 'DELETE') state.authenticated = false;
      else if (method !== 'GET') {
        state.unexpected.push(`${method} ${path}`);
        await route.fulfill({ status: 405, json: { error: 'Unexpected session mutation.' } });
        return;
      }
      await route.fulfill({
        json: state.authenticated
          ? {
              authenticated: true,
              workspaceId,
              scopes,
              membershipId,
              recoveryScope,
              oidcEnabled: true,
              canSwitchWorkspace: true,
              role: workspaceId === 'studio-a' ? 'admin' : 'member',
              identity: { issuer: 'https://identity.example', subject: 'fixture-owner' },
            }
          : { authenticated: false, oidcEnabled: true },
      });
      return;
    }
    if (!state.authenticated) {
      await route.fulfill({ status: 401, json: { error: 'Sign-in required.' } });
      return;
    }
    if (method === 'GET' && path === '/api/workspaces') {
      await route.fulfill({
        json: {
          data: [
            {
              id: 'studio-a',
              name: 'Original studio',
              role: 'admin',
              accepted_at: '2026-11-03T00:00:00Z',
            },
            {
              id: 'studio-b',
              name: 'Guest studio',
              role: 'member',
              accepted_at: state.accepted ? '2026-11-03T00:00:00Z' : null,
            },
          ],
        },
      });
      return;
    }
    if (method === 'POST' && path === '/api/workspaces/studio-b/accept-invite') {
      expect(request.postDataJSON()).toEqual({});
      state.accepted = true;
      await route.fulfill({ json: {} });
      return;
    }
    if (method === 'POST' && path === '/api/session/workspace') {
      expect(request.postDataJSON()).toEqual({ workspaceId: 'studio-b' });
      expect(state.accepted).toBe(true);
      state.workspaceId = 'studio-b';
      state.switches.push(state.workspaceId);
      await route.fulfill({
        json: {
          authenticated: true,
          workspaceId: state.workspaceId,
          scopes: ['read', 'generate'],
          membershipId: '00000000-0000-4000-8000-000000000202',
          recoveryScope: createHash('sha256')
            .update(
              JSON.stringify([
                state.workspaceId,
                '00000000-0000-4000-8000-000000000202',
                ['generate', 'read'],
              ]),
            )
            .digest('hex'),
        },
      });
      return;
    }
    if (method === 'GET' && ['/api/activity', '/api/balance', '/api/ledger'].includes(path)) {
      if (!scopes.includes('read')) {
        await route.fulfill({ status: 403, json: { error: 'Read permission required.' } });
        return;
      }
      const job = studioJobs[workspaceId]!;
      if (path === '/api/activity') {
        const row = compactActivity(job);
        expect(JSON.stringify(row)).not.toContain(job.input.input.prompt!);
        await route.fulfill({ json: { items: [row], nextCursor: null } });
      } else
        await route.fulfill({
          json: {
            data:
              path === '/api/balance'
                ? {
                    availableMicros: workspaceId === 'studio-a' ? 9600000 : 1700000,
                    reservedMicros: 0,
                  }
                : [
                    {
                      id: 'fixture-ledger-' + workspaceId,
                      job_id: job.id,
                      kind: 'settle',
                      amount_micros: String(job.settledMicros),
                      created_at: job.updatedAt,
                    },
                  ],
          },
        });
      return;
    }
    if (method === 'GET' && path === '/api/promotions') {
      await route.fulfill({
        json: {
          data: {
            enabled: false,
            authenticated: true,
            promotions: [],
            banner: null,
          },
        },
      });
      return;
    }
    if (method === 'GET' && path.startsWith('/api/generations/')) {
      if (!scopes.includes('read')) {
        await route.fulfill({ status: 403, json: { error: 'Read permission required.' } });
        return;
      }
      const job = studioJobs[workspaceId]!;
      await route.fulfill(
        path === `/api/generations/${job.id}`
          ? { json: job }
          : { status: 404, json: { error: 'Generation not found.' } },
      );
      return;
    }
    if (
      method === 'GET' &&
      ['/api/webhooks', '/api/webhook-deliveries', '/api/alerts', '/api/alerts/settings'].includes(
        path,
      )
    ) {
      if (!scopes.includes('webhooks:write')) {
        state.unexpected.push(`${method} ${path} in ${workspaceId}`);
        await route.fulfill({
          status: 403,
          json: { error: 'Administration permission required.' },
        });
      } else
        await route.fulfill({
          json:
            path === '/api/alerts/settings'
              ? {
                  enabled: false,
                  low_balance_micros: null,
                  spending_limit_micros: null,
                  key_expiry_hours: null,
                  webhook_failures: false,
                }
              : { data: [] },
        });
      return;
    }
    if (
      method === 'GET' &&
      ['/api/notifications', '/api/notifications/preferences'].includes(path)
    ) {
      if (!scopes.includes('read')) {
        await route.fulfill({ status: 403, json: { error: 'Read permission required.' } });
        return;
      }
      await route.fulfill({
        json:
          path === '/api/notifications'
            ? { items: [], nextCursor: null }
            : {
                inApp: true,
                eventTypes: ['alert.triggered', 'alert.resolved'],
                email: false,
                emailAvailable: false,
              },
      });
      return;
    }
    if (method === 'GET' && path === '/api/catalog') {
      await route.fulfill({ json: { models: [], providers: [] } });
      return;
    }
    if (
      method === 'GET' &&
      [
        '/api/members',
        '/api/keys',
        '/api/policies',
        '/api/connections',
        '/api/oauth/grants',
        '/api/governance/keys',
        '/api/governance/policies',
      ].includes(path)
    ) {
      const permission =
        path === '/api/members'
          ? 'members:write'
          : path === '/api/keys' || path === '/api/governance/keys'
            ? 'keys:write'
            : path === '/api/governance/policies'
              ? 'policies:write'
              : 'read';
      if (!scopes.includes(permission)) {
        state.unexpected.push(`${method} ${path} in ${workspaceId}`);
        await route.fulfill({ status: 403, json: { error: 'Permission required.' } });
      } else if (path === '/api/members') {
        await route.fulfill({
          json: {
            data: [
              {
                id: '00000000-0000-4000-8000-000000000201',
                issuer: 'https://identity.example',
                subject: 'fixture-owner',
                role: 'admin',
                accepted_at: '2026-11-03T00:00:00Z',
                removed_at: null,
              },
              {
                id: '00000000-0000-4000-8000-000000000203',
                issuer: 'https://accounts.google.com',
                subject: 'alex-designer',
                role: 'member',
                accepted_at: '2026-11-04T00:00:00Z',
                removed_at: null,
              },
              {
                id: '00000000-0000-4000-8000-000000000204',
                issuer: 'https://github.com',
                subject: 'sam-producer',
                role: 'member',
                accepted_at: null,
                removed_at: null,
              },
            ],
          },
        });
      } else await route.fulfill({ json: { data: [] } });
      return;
    }
    state.unexpected.push(`${method} ${path}`);
    await route.fulfill({
      status: 405,
      json: { error: 'Unexpected API request in account-page fixture.' },
    });
  });
  return state;
}

test('account entry gates avoid private reads before sign-in or without read permission', async ({
  page,
}) => {
  const state = await accountFixture(page);
  state.authenticated = false;
  for (const hash of ['activity', 'team']) {
    await page.goto('/app#' + hash);
    await expect(
      page.getByRole('link', { name: 'Sign in or create account', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /View generation/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Invite member', exact: true })).toHaveCount(0);
  }
  expect(state.requests.filter(({ path }) => path !== '/api/session')).toEqual([]);

  state.authenticated = true;
  state.scopes = ['keys:write'];
  await page.goto('/app#activity');
  // A hash-only navigation preserves the guest document; reload after changing fixture identity.
  await page.reload();
  await expect(
    page.getByText(/Your workspace permissions do not include activity access/),
  ).toBeVisible();
  expect(
    state.requests.filter(({ path }) =>
      ['/api/activity', '/api/generations', '/api/balance', '/api/ledger'].includes(path),
    ),
  ).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

for (const width of [1440, 390]) {
  test(`account navigation preserves routes, workspace and activity at ${width}px`, async ({
    page,
  }) => {
    const state = await accountFixture(page);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/app');
    const navigation = page.getByRole('navigation', { name: 'Account navigation', exact: true });
    await expect(navigation).toBeVisible();
    const navItems = (
      isOss
        ? [
            ['Dashboard', '/app'],
            ['Activity', '/app/activity'],
            ['Workspace', '/app/workspaces'],
            ['API keys', '/app/keys'],
            ['Provider keys', '/app/providers'],
            ['Agents & AI Tools', '/app/apps'],
          ]
        : [
            ['Dashboard', '/app'],
            ['Activity', '/app/activity'],
            ['Workspaces', '/app/workspaces'],
            ['Members', '/app/members'],
            ['Credit & billing', '/billing'],
            ['API keys', '/app/keys'],
            ['Provider keys', '/app/providers'],
            ['Agents & AI Tools', '/app/apps'],
          ]
    ) as ReadonlyArray<readonly [string, string]>;
    for (const [name, href] of navItems)
      await expect(navigation.getByRole('link', { name, exact: true })).toHaveAttribute(
        'href',
        href,
      );
    if (isOss) {
      await expect(navigation.getByRole('link', { name: 'Members' })).toHaveCount(0);
      await expect(navigation.getByRole('link', { name: 'Credit & billing' })).toHaveCount(0);
    }
    await expect(navigation.getByRole('link', { name: 'Webhooks & alerts' })).toHaveCount(0);
    await expect(page.locator('.gateway-connected')).toHaveCount(0);
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Available credit', exact: true })).toContainText(
      '$9.60',
    );
    await mkdir(evidenceDir, { recursive: true });
    await page.screenshot({
      path: path.join(evidenceDir, `start-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });

    await navigation.getByRole('link', { name: 'Activity', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/activity$/);
    await expect(
      page.getByRole('region', { name: 'Private activity', exact: true }).getByRole('table'),
    ).toContainText('alibaba/wan-3.0');
    await expect(page.locator('.workspace-job-detail')).toHaveCount(0);
    await page.screenshot({
      path: path.join(evidenceDir, `activity-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    expect(
      state.requests.filter(
        ({ path }) => path === '/api/generations' || path.startsWith('/api/generations/'),
      ),
    ).toEqual([]);
    await page
      .getByRole('button', { name: `View generation ${studioJobs['studio-a']!.id}`, exact: true })
      .click();
    const detailDrawer = page.getByRole('dialog', { name: 'Generation details', exact: true });
    await expect(detailDrawer).toContainText(studioJobs['studio-a']!.routeId);
    await expect(detailDrawer).toContainText(studioJobs['studio-a']!.input.input.prompt!);
    await detailDrawer.getByRole('button', { name: 'Close details', exact: true }).click();
    await expect(detailDrawer).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.reload();
    await expect(page).toHaveURL(/\/app\/activity$/);
    await expect(
      page.getByRole('region', { name: 'Private activity', exact: true }).getByRole('table'),
    ).toContainText('alibaba/wan-3.0');

    if (isOss) {
      await navigation.getByRole('link', { name: 'Workspace', exact: true }).click();
      await expect(page).toHaveURL(/\/app\/workspaces$/);
      await expect(page.getByRole('button', { name: 'Create team', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Invite member', exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    } else {
      await navigation.getByRole('link', { name: 'Workspaces', exact: true }).click();
      await expect(page).toHaveURL(/\/app\/workspaces$/);
      await expect(
        page.getByRole('heading', { name: 'Workspaces', exact: true, level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Personal Profile', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Team Details', exact: true })).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Your workspaces', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Copy workspace ID for Original studio', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Create team', exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: /3 members/ })).toHaveAttribute(
        'href',
        '/app/members',
      );
      await expect(
        page.getByRole('region', { name: 'Workspace operations', exact: true }),
      ).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({
        path: path.join(evidenceDir, `team-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });

      await page.getByRole('link', { name: /3 members/ }).click();
      await expect(page).toHaveURL(/\/app\/members$/);
      await expect(
        page.getByRole('region', { name: 'Active team details', exact: true }),
      ).toContainText('Original studio');
      await expect(
        page.getByRole('heading', { name: 'Team members', exact: true, level: 2 }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Invite member', exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({
        path: path.join(evidenceDir, `members-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }

    await navigation.getByRole('link', { name: 'Provider keys', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/providers$/);
    await expect(
      page.getByRole('heading', {
        name: 'Provider integrations',
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText('Bring Your Own Keys · $0 OpenGen platform fee', { exact: true }),
    ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    await navigation.getByRole('link', { name: 'Agents & AI Tools', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/apps$/);
    await expect(
      page.getByRole('region', { name: 'Agents and AI Tools setup', exact: true }),
    ).toContainText('/mcp');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    await navigation.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(state.requests.filter(({ path }) => path === '/api/generations')).toEqual([]);
    expect(state.workspaceId).toBe('studio-a');
    expect(state.switches).toEqual([]);
    expect(state.unexpected).toEqual([]);
  });
}

test('team invitation acceptance and switching clear the previous workspace and admin controls', async ({
  page,
}) => {
  test.skip(isOss, 'Team invitations are EE-only.');
  const state = await accountFixture(page);
  await page.goto('/app#activity');
  await expect(
    page.getByRole('button', {
      name: `View generation ${studioJobs['studio-a']!.id}`,
      exact: true,
    }),
  ).toBeVisible();
  const navigation = page.getByRole('navigation', { name: 'Account navigation', exact: true });
  await navigation.getByRole('link', { name: 'Workspaces', exact: true }).click();
  await expect(page.getByText('Invitation to Guest studio', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Switch to Guest studio', exact: true }),
  ).toHaveCount(0);
  expect(state.accepted).toBe(false);
  expect(state.switches).toEqual([]);

  await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
  const switchGuest = page.getByRole('button', { name: 'Switch to Guest studio', exact: true });
  await expect(switchGuest).toBeVisible();
  expect(state.accepted).toBe(true);
  expect(state.switches).toEqual([]);
  await switchGuest.click();
  await expect(page).toHaveURL(/\/app\/workspaces$/);
  await expect(page.locator('.account-context')).toContainText('studio-b');
  await expect(page.locator('.gateway-connected')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Invite member', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create team', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add key', exact: true })).toHaveCount(0);
  await navigation.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: `View generation ${studioJobs['studio-b']!.id}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', {
      name: `View generation ${studioJobs['studio-a']!.id}`,
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Private activity', exact: true }).getByRole('table'),
  ).not.toContainText('alibaba/wan-3.0');
  await expect(page.getByTestId('header-balance')).toContainText('$1.70');
  expect(state.switches).toEqual(['studio-b']);
  expect(
    state.requests.filter(
      ({ workspaceId, path }) =>
        workspaceId === 'studio-b' &&
        ['/api/members', '/api/keys', '/api/policies', '/api/connections'].includes(path),
    ),
  ).toEqual([]);
  expect(state.unexpected).toEqual([]);
});

test('overview console provides model search, integrated credit & recent generations, and refactored keys/activity', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await accountFixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/app#start');
  await expect(page.locator('.gateway-connected')).toHaveCount(0);

  // Model search finds catalog models, links to Playground, and exposes per-model Agent prompt action.
  const modelSearch = page.getByRole('combobox', { name: 'Search models', exact: true });
  await modelSearch.click();
  await modelSearch.fill('GPT Image 2.5');
  const resultsList = page.getByRole('listbox', { name: 'Matching models', exact: true });
  await expect(resultsList).toContainText('openai/gpt-image');
  const gptCopy = resultsList.getByRole('button', {
    name: 'Agent prompt (GPT Image 2.5 Flare)',
    exact: true,
  });
  const gptCompare = resultsList.getByRole('link', {
    name: 'Compare providers for GPT Image 2.5 Flare',
    exact: true,
  });
  await expect(gptCopy).toBeVisible();
  await expect(gptCopy).toHaveAttribute('data-variant', 'table');
  await expect(gptCopy).toHaveText('Agent prompt');
  const [searchCopyBox, searchCompareBox] = await Promise.all([
    gptCopy.boundingBox(),
    gptCompare.boundingBox(),
  ]);
  expect(searchCopyBox).not.toBeNull();
  expect(searchCompareBox).not.toBeNull();
  expect(Math.abs(searchCopyBox!.height - searchCompareBox!.height)).toBeLessThanOrEqual(1);
  await gptCopy.click();
  await expect(resultsList).toBeVisible();
  await expect(
    resultsList.getByRole('button', {
      name: 'Copied: Agent prompt (GPT Image 2.5 Flare)',
      exact: true,
    }),
  ).toHaveAttribute('data-copied', 'true');
  const searchCopied = await page.evaluate(() => navigator.clipboard.readText());
  expect(searchCopied).toContain('/llms.txt');
  expect(searchCopied).toContain('"openai/gpt-image-2.5-flare"');
  await page.keyboard.press('Escape');

  // Available credit integrates + Add credit and Manage billing cleanly (EE) or Provider keys & API keys (OSS).
  const creditCard = page.getByRole('region', { name: 'Available credit', exact: true });
  await expect(creditCard).toContainText('$9.60');
  if (isOss) {
    await expect(creditCard.getByRole('link', { name: /Provider keys \(BYOK\)/ })).toHaveAttribute(
      'href',
      '/app/providers',
    );
    await expect(creditCard.getByRole('link', { name: /API keys/ })).toHaveAttribute(
      'href',
      '/app/keys',
    );
  } else {
    await expect(creditCard.getByRole('link', { name: /Add credit/ })).toHaveAttribute(
      'href',
      '/billing',
    );
    await expect(creditCard.getByRole('link', { name: /Manage billing/ })).toHaveAttribute(
      'href',
      '/billing',
    );
  }

  // Deduplicated quick launch panel replaces bottom bar and duplicate header buttons.
  await expect(page.locator('.account-header-actions a')).toHaveCount(0);
  const quickLaunch = page.getByRole('navigation', { name: 'Quick launch', exact: true });
  await expect(quickLaunch.getByRole('link', { name: /Playground/ })).toHaveCount(1);

  // Recent generations integrates count badge and removes redundant Inspect buttons.
  const recent = page.getByRole('region', { name: 'Recent generations', exact: true });
  await expect(recent).toContainText('alibaba/wan-3.0');
  await expect(recent).toContainText('$0.40');
  await expect(recent.getByRole('link', { name: /View activity/ })).toHaveAttribute(
    'href',
    '/app/activity',
  );
  await expect(recent.getByRole('button', { name: 'Inspect', exact: true })).toHaveCount(0);
  expect(state.unexpected).toEqual([]);

  // Verify /app#keys opens on fal-style API keys with integrated Authorized apps and Routing profiles tab.
  await page.goto('/app#keys');
  await expect(page.getByRole('button', { name: 'Add key', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Authorized apps', exact: true })).toBeVisible();
  const keyTabs = page.getByRole('tablist', { name: 'API key sections', exact: true });
  await expect(keyTabs.getByRole('tab', { name: /API keys/ })).toBeVisible();
  await expect(keyTabs.getByRole('tab', { name: /Routing profiles/ })).toBeVisible();
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({ path: path.join(evidenceDir, 'keys-1440.png'), fullPage: true });
  await keyTabs.getByRole('tab', { name: /Routing profiles/ }).click();
  await expect(page.getByRole('region', { name: 'Routing profiles', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add profile', exact: true }).first(),
  ).toBeVisible();
  await keyTabs.getByRole('tab', { name: /API keys/ }).click();
  await expect(page.getByRole('button', { name: 'Add key', exact: true }).first()).toBeVisible();

  // Verify running generation shows Pending instead of reserved/held noise, and /app#ledger lands cleanly on Activity.
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...compactActivity(studioJobs['studio-a']!),
            id: '00000000-0000-4000-8000-000000000199',
            status: 'running',
            settledMicros: null,
            heldMicros: null,
            ledgerReservedMicros: null,
            reservedMicros: 500000,
            accountingState: 'unknown',
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.goto('/app#start');
  await page.reload();
  await expect(recent).toContainText('Pending');
  await expect(recent).not.toContainText('$0.50 held');
  await expect(recent).not.toContainText('reserved');
  await page.goto('/app#ledger');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Activity', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Usage ledger' })).toHaveCount(0);
  const activityRegion = page.getByRole('region', { name: 'Private activity', exact: true });
  await expect(activityRegion).toContainText('Pending');
  await expect(activityRegion).not.toContainText('$0.50 reserved');
  await expect(activityRegion).not.toContainText('Still held');

  // Empty $0 workspace renders cleanly across desktop, split-pane, and mobile widths with zero overflow.
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({ json: { items: [], nextCursor: null } }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { data: { availableMicros: 0, reservedMicros: 0 } } }),
  );
  for (const width of [1440, 800, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/app#start');
    await page.reload();
    await expect(creditCard).toContainText('$0.00');
    await expect(recent).toContainText('npx @opengen-dev/cli login');
    await expect(recent.getByRole('link', { name: 'Open Playground', exact: true })).toBeVisible();
    await expect(recent.getByRole('button', { name: 'Agent prompt', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 1440 || width === 800) {
      await page.screenshot({
        path: path.join(evidenceDir, `start-empty-${width}.png`),
        fullPage: true,
      });
    }
  }
  expect(state.unexpected).toEqual([]);
});

test('switching browser tabs, /app hash tabs, and routes never flashes signed-out or checking placeholders', async ({
  page,
}) => {
  let authenticated = true;
  let holdSession = false;
  let releaseSessions: Array<() => void> = [];
  let holdBalance = false;
  let releaseBalances: Array<() => void> = [];
  let sessionGets = 0;

  const recoveryScope = createHash('sha256')
    .update(
      JSON.stringify(['studio-a', '00000000-0000-4000-8000-000000000201', [...adminScopes].sort()]),
    )
    .digest('hex');

  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === '/api/session') {
      sessionGets++;
      if (holdSession) {
        await new Promise<void>((resolve) => {
          releaseSessions.push(resolve);
        });
      }
      await route.fulfill({
        json: authenticated
          ? {
              authenticated: true,
              workspaceId: 'studio-a',
              scopes: adminScopes,
              membershipId: '00000000-0000-4000-8000-000000000201',
              recoveryScope,
              oidcEnabled: true,
              canSwitchWorkspace: true,
              role: 'admin',
            }
          : { authenticated: false, oidcEnabled: true },
      });
      return;
    }
    if (pathname === '/api/balance') {
      if (holdBalance) {
        await new Promise<void>((resolve) => {
          releaseBalances.push(resolve);
        });
      }
      if (!authenticated) {
        await route.fulfill({ status: 401, json: { error: 'Sign-in required.' } });
        return;
      }
      await route.fulfill({ json: { data: { availableMicros: 12_500_000, reservedMicros: 0 } } });
      return;
    }
    if (pathname === '/api/activity') {
      if (!authenticated) {
        await route.fulfill({ status: 401, json: { error: 'Sign-in required.' } });
        return;
      }
      await route.fulfill({
        json: { items: [compactActivity(studioJobs['studio-a']!)], nextCursor: null },
      });
      return;
    }
    if (pathname === '/api/ledger') {
      if (!authenticated) {
        await route.fulfill({ status: 401, json: { error: 'Sign-in required.' } });
        return;
      }
      await route.fulfill({ json: { data: [] } });
      return;
    }
    if (pathname === '/api/keys' || pathname === '/api/governance/keys') {
      await route.fulfill({ json: { data: [] } });
      return;
    }
    if (
      pathname === '/api/governance/policies' ||
      pathname === '/api/policies' ||
      pathname === '/api/oauth/grants'
    ) {
      await route.fulfill({ json: { data: [] } });
      return;
    }
    if (pathname === '/api/billing/access') {
      await route.fulfill({
        json: {
          workspaceId: 'studio-a',
          recoveryScope,
          capabilities: { read: true, manage: true, setup: true },
        },
      });
      return;
    }
    if (pathname === '/api/billing') {
      await route.fulfill({
        json: {
          enabled: true,
          cancelEnabled: true,
          saveCardOnCheckout: true,
          workspaceId: 'studio-a',
          currency: 'USD',
          minAmountCents: 1000,
          maxAmountCents: 999900,
          billingHold: false,
          orders: [],
        },
      });
      return;
    }
    if (pathname === '/api/billing/policy') {
      await route.fulfill({
        json: {
          workspaceId: 'studio-a',
          automaticRechargeAvailable: true,
          setupAvailable: true,
          portalAvailable: false,
          recoveryAvailable: false,
          hasCustomer: false,
          ownerAuthorityVersion: 1,
          terms: { version: 'hosted-terms-2026-11-16', text: 'Terms' },
          mandate: null,
          policy: {
            workspaceId: 'studio-a',
            enabled: false,
            thresholdMicros: 5_000_000,
            amountCents: 2500,
            monthlyCapCents: 10000,
            maxAttemptsPerMonth: 4,
            cooldownSeconds: 86400,
            failureLimit: 3,
            mandateId: null,
            ownerAuthorityVersion: 1,
            version: 0,
            updatedAt: null,
          },
        },
      });
      return;
    }
    if (pathname === '/api/billing/recharges' || pathname === '/api/billing/documents') {
      await route.fulfill({ json: { workspaceId: 'studio-a', data: [], nextCursor: null } });
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'Not found' } });
  });

  await page.goto('/app#start');
  const sidebar = page.getByRole('navigation', { name: 'Account navigation', exact: true });
  const creditCard = page.getByRole('region', { name: 'Available credit', exact: true });
  await expect(sidebar).toBeVisible();
  await expect(creditCard).toContainText('$12.50');
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toContainText('$12.50');
  }

  // 1. Passive browser-tab switch (visibilitychange + focus) keeps sidebar, credit card, and header mounted while /api/session is in flight.
  const getsBeforeTabSwitch = sessionGets;
  holdSession = true;
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect.poll(() => releaseSessions.length).toBeGreaterThanOrEqual(1);
  await expect(sidebar).toBeVisible();
  await expect(creditCard).toContainText('$12.50');
  await expect(page.getByText('Checking access to')).toHaveCount(0);
  await expect(page.getByTestId('header-checking')).toHaveCount(0);
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toContainText('$12.50');
  }
  // Coalescing ensures GatewayAccess + header-session each issue at most 1 GET (2 total, not 4).
  expect(sessionGets - getsBeforeTabSwitch).toBeLessThanOrEqual(2);

  holdSession = false;
  for (const release of releaseSessions.splice(0)) release();
  await page.waitForTimeout(100);
  await expect(sidebar).toBeVisible();

  // 2. Switching /app routes (/app -> /app/keys -> /app) preserves same-authority balance without flashing "—".
  await sidebar.getByRole('link', { name: 'API keys', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'API keys', level: 1 })).toBeVisible();
  holdBalance = true;
  await sidebar.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(creditCard).toContainText('$12.50');
  holdBalance = false;
  for (const release of releaseBalances.splice(0)) release();

  // 3. Soft client-side navigation /app -> /billing -> /app keeps the unified sidebar and never flashes signed-out or session-checking placeholders.
  if (!isOss) {
    holdSession = true;
    await sidebar.getByRole('link', { name: 'Credit & billing', exact: true }).click();
    await expect(page).toHaveURL(/\/billing$/);
    await expect(sidebar).toBeVisible();
    await expect(page.getByText('Checking your session…')).toHaveCount(0);
    await expect(page.getByText('Sign in to add credit')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add credit', exact: true })).toBeVisible();
    await expect(page.getByTestId('header-checking')).toHaveCount(0);

    await sidebar.getByRole('link', { name: 'Dashboard', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(sidebar).toBeVisible();
    await expect(page.getByText('Welcome to OpenGen.')).toHaveCount(0);
    await expect(page.getByText('Checking available sign-in…')).toHaveCount(0);

    holdSession = false;
    for (const release of releaseSessions.splice(0)) release();
  }

  // 4. If workspace access is revoked while staying focused and switching /app/keys -> /app,
  // the 401 clears preserved private data immediately and triggers session revalidation.
  await sidebar.getByRole('link', { name: 'API keys', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'API keys', level: 1 })).toBeVisible();
  // Revoke after the click: /app/keys may still be checking its session, and a signed-out reply
  // would remove the sidebar before the click.
  holdBalance = true;
  await sidebar.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect.poll(() => releaseBalances.length).toBeGreaterThan(0);
  authenticated = false;
  holdBalance = false;
  for (const release of releaseBalances.splice(0)) release();
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByText('$12.50')).toHaveCount(0);
  await expect(page.getByText('Welcome to OpenGen.')).toBeVisible();
});

test('team page modals support pasting Member ID JSON, role updates, and confirmed removal', async ({
  page,
}) => {
  test.skip(isOss, 'Teams are EE-only.');
  const state = await accountFixture(page);
  const invites: unknown[] = [];
  const roleChanges: { id: string; role: string }[] = [];
  const removals: string[] = [];
  await page.route('**/api/members', async (route) => {
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      invites.push(payload);
      await route.fulfill({
        status: 201,
        json: { id: '00000000-0000-4000-8000-000000000299', role: payload.role, status: 'invited' },
      });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api/members/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    if (route.request().method() === 'PATCH') {
      const payload = route.request().postDataJSON();
      roleChanges.push({ id, role: payload.role });
      await route.fulfill({ json: { id, role: payload.role } });
      return;
    }
    if (route.request().method() === 'DELETE') {
      removals.push(id);
      await route.fulfill({ json: { id, removed: true } });
      return;
    }
    await route.fallback();
  });

  await page.goto('/app#workspaces');
  await expect(page.getByRole('heading', { name: 'Personal Profile', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Team Details', exact: true })).toHaveCount(0);

  // Create team modal opens cleanly, traps Tab/Shift+Tab with inert background, and dismisses on Escape restoring focus.
  const createTrigger = page.getByRole('button', { name: 'Create team', exact: true });
  await createTrigger.click();
  const createDialog = page.getByRole('dialog', { name: 'New team', exact: true });
  await expect(createDialog).toBeVisible();
  await expect(createDialog.getByLabel('Team name', { exact: true })).toBeFocused();
  expect(
    await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      const main = document.querySelector('main');
      return {
        mainInert: Boolean(main?.closest('[inert]') || main?.inert),
        dialogInert: Boolean(dialog?.closest('[inert]')),
      };
    }),
  ).toEqual({ mainInert: true, dialogInert: false });
  // Cycle Tab through every control in the dialog and confirm focus never leaves the modal.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() =>
        Boolean(document.querySelector('[role="dialog"]')?.contains(document.activeElement)),
      ),
    ).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(
    await page.evaluate(() =>
      Boolean(document.querySelector('[role="dialog"]')?.contains(document.activeElement)),
    ),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(createDialog).toHaveCount(0);
  await expect(createTrigger).toBeFocused();
  expect(
    await page.evaluate(() => Boolean(document.querySelector('main')?.closest('[inert]'))),
  ).toBe(false);

  // Members shortcut on the active team row opens /app/members.
  await page.getByRole('link', { name: /3 members/ }).click();
  await expect(page).toHaveURL(/\/app\/members$/);
  await expect(
    page.getByRole('heading', { name: 'Team members', exact: true, level: 2 }),
  ).toBeVisible();
  await expect(page.getByText('alex-designer', { exact: true })).toBeVisible();
  await expect(page.getByText('Signs in via Google', { exact: true })).toBeVisible();

  // Invite modal traps focus, restores focus on Escape, and auto-parses a copied Member ID JSON blob.
  const inviteTrigger = page.getByRole('button', { name: 'Invite member', exact: true });
  await inviteTrigger.click();
  let dialog = page.getByRole('dialog', { name: 'Invite member', exact: true });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() =>
        Boolean(document.querySelector('[role="dialog"]')?.contains(document.activeElement)),
      ),
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(inviteTrigger).toBeFocused();

  await inviteTrigger.click();
  dialog = page.getByRole('dialog', { name: 'Invite member', exact: true });
  await expect(dialog).toBeVisible();
  const memberIdTab = dialog.getByRole('tab', { name: 'Member ID', exact: true });
  if (await memberIdTab.isVisible()) {
    await memberIdTab.click();
  }
  await dialog
    .getByLabel('Member ID or subject', { exact: true })
    .fill(JSON.stringify({ issuer: 'https://github.com', subject: 'dana-dev' }));
  await expect(dialog.getByText('Detected GitHub Member ID', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Member ID or subject', { exact: true })).toHaveValue('dana-dev');
  await dialog.getByRole('radio', { name: /Admin/ }).check();
  await dialog.getByRole('button', { name: 'Send invite', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText('Invitation sent. Your teammate can accept it from Workspaces.', {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => Boolean(document.querySelector('main')?.closest('[inert]'))),
  ).toBe(false);
  expect(invites).toEqual([{ issuer: 'https://github.com', subject: 'dana-dev', role: 'admin' }]);

  // Role dropdown updates member role inline.
  await page
    .getByRole('combobox', { name: 'Role for alex-designer', exact: true })
    .selectOption('admin');
  await expect
    .poll(() => roleChanges)
    .toEqual([{ id: '00000000-0000-4000-8000-000000000203', role: 'admin' }]);

  // Removal uses a two-step inline confirmation before issuing DELETE.
  const alexRow = page.locator('tr', { hasText: 'alex-designer' });
  await alexRow.getByRole('button', { name: 'Remove', exact: true }).click();
  expect(removals).toEqual([]);
  await alexRow.getByRole('button', { name: 'Confirm remove', exact: true }).click();
  await expect.poll(() => removals).toEqual(['00000000-0000-4000-8000-000000000203']);
  expect(state.unexpected).toEqual([]);
});

test('personal workspace hides conditional Members sidebar entry and lists teams with roles', async ({
  page,
}) => {
  test.skip(isOss, 'Teams are EE-only.');
  const personalId = 'user-fixture-personal';
  const membershipId = '00000000-0000-4000-8000-000000000301';
  const recoveryScope = createHash('sha256')
    .update(JSON.stringify([personalId, membershipId, [...adminScopes].sort()]))
    .digest('hex');
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: personalId,
        scopes: adminScopes,
        membershipId,
        recoveryScope,
        oidcEnabled: true,
        canSwitchWorkspace: true,
        role: 'admin',
        identity: { issuer: 'https://accounts.google.com', subject: 'designer-solo' },
      },
    }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { data: { availableMicros: 5_000_000, reservedMicros: 0 } } }),
  );
  await page.route('**/api/workspaces', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: personalId,
            name: 'Personal workspace',
            role: 'admin',
            accepted_at: '2026-11-03T00:00:00Z',
          },
          {
            id: 'team-studio-alpha',
            name: 'Studio Alpha',
            role: 'admin',
            accepted_at: '2026-11-04T00:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**/api/members', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: membershipId,
            issuer: 'https://accounts.google.com',
            subject: 'designer-solo',
            role: 'admin',
            accepted_at: '2026-11-03T00:00:00Z',
            removed_at: null,
          },
        ],
      },
    }),
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/app#workspaces');
  await expect(page.getByRole('heading', { name: 'Personal Profile', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Team Details', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Team members', exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Account navigation', exact: true })
      .getByRole('link', { name: 'Members', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Switch to Studio Alpha', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy workspace ID for Studio Alpha', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open members for Studio Alpha', exact: true }),
  ).toBeVisible();
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({
    path: path.join(evidenceDir, 'team-personal-1440.png'),
    fullPage: true,
    animations: 'disabled',
  });
});

test('multi-team accounts list all teams with roles, jump straight to another team members page, and switch teams inline', async ({
  page,
}) => {
  test.skip(isOss, 'Teams are EE-only.');
  let activeWorkspaceId = 'team-studio-alpha';
  const workspaceMap: Record<
    string,
    { id: string; name: string; role: 'admin' | 'member'; scopes: KeyScope[]; membershipId: string }
  > = {
    'user-multi-owner': {
      id: 'user-multi-owner',
      name: 'Personal workspace',
      role: 'admin',
      scopes: adminScopes,
      membershipId: '00000000-0000-4000-8000-000000000401',
    },
    'team-studio-alpha': {
      id: 'team-studio-alpha',
      name: 'Studio Alpha',
      role: 'admin',
      scopes: adminScopes,
      membershipId: '00000000-0000-4000-8000-000000000402',
    },
    'team-design-sys': {
      id: 'team-design-sys',
      name: 'Design Systems',
      role: 'admin',
      scopes: adminScopes,
      membershipId: '00000000-0000-4000-8000-000000000403',
    },
    'team-client-beta': {
      id: 'team-client-beta',
      name: 'Client Beta',
      role: 'member',
      scopes: ['read', 'generate'],
      membershipId: '00000000-0000-4000-8000-000000000404',
    },
  };
  const switches: string[] = [];

  await page.route('**/api/session', (route) => {
    const active = workspaceMap[activeWorkspaceId]!;
    const recoveryScope = createHash('sha256')
      .update(JSON.stringify([active.id, active.membershipId, [...active.scopes].sort()]))
      .digest('hex');
    return route.fulfill({
      json: {
        authenticated: true,
        workspaceId: active.id,
        scopes: active.scopes,
        membershipId: active.membershipId,
        recoveryScope,
        oidcEnabled: true,
        canSwitchWorkspace: true,
        role: active.role,
        identity: { issuer: 'https://accounts.google.com', subject: 'lx@a2blabs.io' },
      },
    });
  });
  await page.route('**/api/session/workspace', async (route) => {
    const payload = route.request().postDataJSON() as { workspaceId: string };
    activeWorkspaceId = payload.workspaceId;
    switches.push(payload.workspaceId);
    const active = workspaceMap[activeWorkspaceId]!;
    const recoveryScope = createHash('sha256')
      .update(JSON.stringify([active.id, active.membershipId, [...active.scopes].sort()]))
      .digest('hex');
    await route.fulfill({
      json: {
        authenticated: true,
        workspaceId: active.id,
        scopes: active.scopes,
        membershipId: active.membershipId,
        recoveryScope,
      },
    });
  });
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { data: { availableMicros: 12_500_000, reservedMicros: 0 } } }),
  );
  await page.route('**/api/workspaces', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'user-multi-owner',
            name: 'Personal workspace',
            role: 'admin',
            accepted_at: '2026-11-01T00:00:00Z',
          },
          {
            id: 'team-studio-alpha',
            name: 'Studio Alpha',
            role: 'admin',
            accepted_at: '2026-11-02T00:00:00Z',
          },
          {
            id: 'team-design-sys',
            name: 'Design Systems',
            role: 'admin',
            accepted_at: '2026-11-03T00:00:00Z',
          },
          {
            id: 'team-client-beta',
            name: 'Client Beta',
            role: 'member',
            accepted_at: '2026-11-04T00:00:00Z',
          },
          {
            id: 'team-agency-gamma',
            name: 'Agency Gamma',
            role: 'member',
            accepted_at: null,
          },
        ],
      },
    }),
  );
  await page.route('**/api/members', (route) => {
    const active = workspaceMap[activeWorkspaceId]!;
    if (!active.scopes.includes('members:write')) {
      return route.fulfill({ status: 403, json: { error: 'Admin role required.' } });
    }
    const membersByWorkspace: Record<string, unknown[]> = {
      'team-studio-alpha': [
        {
          id: '00000000-0000-4000-8000-000000000402',
          issuer: 'https://accounts.google.com',
          subject: 'lx@a2blabs.io',
          role: 'admin',
          accepted_at: '2026-11-02T00:00:00Z',
          removed_at: null,
        },
        {
          id: '00000000-0000-4000-8000-000000000412',
          issuer: 'https://github.com',
          subject: 'maya-director',
          role: 'member',
          accepted_at: '2026-11-03T00:00:00Z',
          removed_at: null,
        },
      ],
      'team-design-sys': [
        {
          id: '00000000-0000-4000-8000-000000000403',
          issuer: 'https://accounts.google.com',
          subject: 'lx@a2blabs.io',
          role: 'admin',
          accepted_at: '2026-11-03T00:00:00Z',
          removed_at: null,
        },
        {
          id: '00000000-0000-4000-8000-000000000413',
          issuer: 'https://accounts.google.com',
          subject: 'devon-systems',
          role: 'admin',
          accepted_at: '2026-11-04T00:00:00Z',
          removed_at: null,
        },
        {
          id: '00000000-0000-4000-8000-000000000414',
          issuer: 'https://github.com',
          subject: 'priya-motion',
          role: 'member',
          accepted_at: null,
          removed_at: null,
        },
      ],
    };
    return route.fulfill({ json: { data: membersByWorkspace[active.id] ?? [] } });
  });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/app#workspaces');
  await expect(
    page.getByRole('heading', { name: 'Workspaces', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Personal Profile', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Team Details', exact: true })).toHaveCount(0);
  await expect(page.locator('.account-nav-team-badge')).toHaveText('Studio Alpha');
  await expect(
    page.getByRole('button', { name: 'Copy workspace ID for Design Systems', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy workspace ID for Client Beta', exact: true }),
  ).toBeVisible();
  await expect(page.locator('li', { hasText: 'Client Beta' })).toContainText('member');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({
    path: path.join(evidenceDir, 'team-multiteam-1440.png'),
    fullPage: true,
    animations: 'disabled',
  });

  // One-click Members shortcut on an inactive team switches workspace and lands directly on /app/members.
  await page.getByRole('button', { name: 'Open members for Design Systems', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/members$/);
  await expect(
    page.getByRole('region', { name: 'Active team details', exact: true }),
  ).toContainText('Design Systems');
  await expect(page.locator('.account-nav-team-badge')).toHaveText('Design Systems');
  await expect(page.getByText('devon-systems', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  await page.screenshot({
    path: path.join(evidenceDir, 'members-multiteam-1440.png'),
    fullPage: true,
    animations: 'disabled',
  });

  // Inline team switcher on /app/members switches directly to another team while staying on /app/members.
  await page
    .getByRole('combobox', { name: 'Switch active team', exact: true })
    .selectOption('team-studio-alpha');
  await expect(page).toHaveURL(/\/app\/members$/);
  await expect(
    page.getByRole('region', { name: 'Active team details', exact: true }),
  ).toContainText('Studio Alpha');
  await expect(page.getByText('maya-director', { exact: true })).toBeVisible();
  expect(switches).toEqual(['team-design-sys', 'team-studio-alpha']);

  // Mobile 390px overflow check on multi-team Members & legacy #team alias.
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.goto('/app#team');
  await expect(page.getByRole('heading', { name: 'Your workspaces', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('invited co-admin viewing another user personal workspace protects the authoritative owner instead of self', async ({
  page,
}) => {
  test.skip(isOss, 'Teams are EE-only.');
  const personalId = 'user-alice-personal';
  const bobMembershipId = '00000000-0000-4000-8000-000000000502';
  const recoveryScope = createHash('sha256')
    .update(JSON.stringify([personalId, bobMembershipId, [...adminScopes].sort()]))
    .digest('hex');
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: personalId,
        scopes: adminScopes,
        membershipId: bobMembershipId,
        recoveryScope,
        oidcEnabled: true,
        canSwitchWorkspace: true,
        role: 'admin',
        identity: { issuer: 'https://accounts.google.com', subject: 'bob-coadmin' },
      },
    }),
  );
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { data: { availableMicros: 5_000_000, reservedMicros: 0 } } }),
  );
  await page.route('**/api/workspaces', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: personalId,
            name: 'Personal workspace',
            role: 'admin',
            accepted_at: '2026-11-03T00:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**/api/members', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: '00000000-0000-4000-8000-000000000501',
            issuer: 'https://accounts.google.com',
            subject: 'alice-owner',
            role: 'admin',
            accepted_at: '2026-11-01T00:00:00Z',
            removed_at: null,
            is_personal_owner: true,
          },
          {
            id: bobMembershipId,
            issuer: 'https://accounts.google.com',
            subject: 'bob-coadmin',
            role: 'admin',
            accepted_at: '2026-11-03T00:00:00Z',
            removed_at: null,
            is_personal_owner: false,
          },
        ],
      },
    }),
  );

  await page.goto('/app#members');
  const aliceRow = page.locator('tr', { hasText: 'alice-owner' });
  const bobRow = page.locator('tr', { hasText: 'bob-coadmin' });
  await expect(aliceRow).toContainText('Owner');
  await expect(aliceRow.getByRole('combobox')).toHaveCount(0);
  await expect(aliceRow.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(bobRow).toContainText('You');
  await expect(
    bobRow.getByRole('combobox', { name: 'Role for bob-coadmin', exact: true }),
  ).toBeVisible();
  await expect(bobRow.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
});

test('sidebar inline workspace switcher loads workspaces on demand and switches cleanly', async ({
  page,
}) => {
  test.skip(isOss, 'Workspace switcher is EE-only.');
  const state = await accountFixture(page);
  state.accepted = true;
  await page.goto('/app');
  await expect(page.locator('.account-context')).toContainText('studio-a');
  // Workspaces are NOT fetched eagerly on mount.
  expect(state.requests.filter(({ path }) => path === '/api/workspaces')).toEqual([]);

  const trigger = page.getByRole('button', { name: 'Switch workspace', exact: true });
  await trigger.click();
  const listbox = page.getByRole('listbox', { name: 'Switch workspace', exact: true });
  await expect(listbox).toBeVisible();
  await expect(listbox.getByRole('option', { name: /Original studio/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Pressing Escape closes the workspace switcher and restores focus to the trigger button.
  await listbox.getByRole('option', { name: /Guest studio/ }).focus();
  await page.keyboard.press('Escape');
  await expect(listbox).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Clicking outside dismisses the switcher without pulling focus back to the trigger.
  await trigger.click();
  await expect(listbox).toBeVisible();
  await listbox.getByRole('option', { name: /Guest studio/ }).focus();
  await page.locator('main h1').click();
  await expect(listbox).toHaveCount(0);
  await expect(trigger).not.toBeFocused();

  await trigger.click();
  await expect(listbox).toBeVisible();
  await listbox.getByRole('option', { name: /Guest studio/ }).click();
  await expect(page.locator('.account-context')).toContainText('studio-b');
  expect(state.switches).toEqual(['studio-b']);
  expect(state.unexpected).toEqual([]);
});

test('routing profile creation is reachable on /app/keys, supports policies:write-only users, and legacy redirects are prototype-safe', async ({
  page,
}) => {
  const state = await accountFixture(page);
  const createdPolicies: Array<{
    id: string;
    name: string;
    policy: { preference: string; endpointRegions?: string[] };
    max_cost_micros: string | null;
  }> = [];

  await page.route('**/api/policies', async (route) => {
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON() as {
        name: string;
        policy: { preference: string; endpointRegions?: string[] };
        maxCostMicros?: number;
      };
      const record = {
        id: `policy-${createdPolicies.length + 1}`,
        name: payload.name,
        policy: payload.policy,
        max_cost_micros: payload.maxCostMicros !== undefined ? String(payload.maxCostMicros) : null,
      };
      createdPolicies.push(record);
      await route.fulfill({ status: 201, json: record });
      return;
    }
    await route.fulfill({ json: { data: createdPolicies } });
  });

  // Legacy /dashboard#policies routes to /app/keys; prototype keys fall back cleanly to /app.
  await page.goto('/dashboard#__proto__');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/dashboard#constructor');
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/dashboard#policies');
  await expect(page).toHaveURL(/\/app\/keys$/);

  const keyTabs = page.getByRole('tablist', { name: 'API key sections', exact: true });
  await keyTabs.getByRole('tab', { name: /Routing profiles/ }).click();
  await page.getByRole('button', { name: 'Add profile', exact: true }).first().click();
  const profileDialog = page.getByRole('dialog', { name: 'Create routing profile', exact: true });
  await profileDialog.getByLabel('Profile name', { exact: true }).fill('EU production');
  await profileDialog.getByRole('button', { name: 'Save routing profile', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Routing profile saved.' }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Routing profiles', exact: true })).toContainText(
    'EU production',
  );

  // A user with only policies:write (and read) lands directly on Routing profiles creation without keys:write.
  state.scopes = ['read', 'policies:write'];
  await page.reload();
  await expect(page.getByRole('region', { name: 'Routing profiles', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add profile', exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add key', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tablist', { name: 'API key sections', exact: true })).toHaveCount(0);
  expect(state.unexpected).toEqual([]);
});

test('sidebar workspace switcher fences stale /api/workspaces completions across authority changes', async ({
  page,
}) => {
  test.skip(isOss, 'Workspace switcher is EE-only.');
  const state = await accountFixture(page);
  state.accepted = true;
  let holdWorkspaces = true;
  const releaseFirstFetches: Array<() => void> = [];
  let workspaceFetches = 0;

  await page.route('**/api/workspaces', async (route) => {
    workspaceFetches++;
    const fetchNumber = workspaceFetches;
    if (fetchNumber === 1 && holdWorkspaces) {
      await new Promise<void>((resolve) => {
        releaseFirstFetches.push(resolve);
      });
      try {
        await route.fulfill({
          json: {
            data: [
              {
                id: 'stale-workspace-a',
                name: 'Stale identity studio',
                role: 'admin',
                accepted_at: '2026-11-03T00:00:00Z',
              },
            ],
          },
        });
      } catch (error) {
        if (!route.request().failure() && !page.isClosed()) throw error;
      }
      return;
    }
    await route.fulfill({
      json: {
        data: [
          {
            id: 'studio-b',
            name: 'Fresh studio B',
            role: 'member',
            accepted_at: '2026-11-03T00:00:00Z',
          },
        ],
      },
    });
  });

  try {
    await page.goto('/app');
    const trigger = page.getByRole('button', { name: 'Switch workspace', exact: true });
    await trigger.click();
    await expect.poll(() => releaseFirstFetches.length).toBe(1);

    // Switch active session authority before the first /api/workspaces response settles.
    state.workspaceId = 'studio-b';
    holdWorkspaces = false;
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('opengen:session-changed', { detail: { source: 'other-tab' } }),
      ),
    );
    await expect(page.locator('.account-context')).toContainText('studio-b');

    // Release the stale response and confirm it cannot populate the new workspace switcher.
    for (const release of releaseFirstFetches.splice(0)) release();
    await page.waitForTimeout(50);
    await trigger.click();
    const listbox = page.getByRole('listbox', { name: 'Switch workspace', exact: true });
    await expect(listbox).toContainText('Fresh studio B');
    await expect(listbox).not.toContainText('Stale identity studio');
    expect(state.unexpected).toEqual([]);
  } finally {
    for (const release of releaseFirstFetches.splice(0)) release();
  }
});

test('clicking Dashboard from /app#activity or inspected generation resets to Dashboard cleanly', async ({
  page,
}) => {
  const state = await accountFixture(page);
  await page.goto('/app#activity');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Activity', exact: true }),
  ).toBeVisible();

  const sidebar = page.getByRole('navigation', { name: 'Account navigation', exact: true });
  await sidebar.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Dashboard', exact: true }),
  ).toBeVisible();

  // Browser Back returns to the Activity view cleanly via popstate synchronization.
  await page.goBack();
  await expect(page).toHaveURL(/\/app#activity$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Activity', exact: true }),
  ).toBeVisible();

  // Clicking Dashboard again resets from inspected job detail back to Dashboard.
  await sidebar.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Dashboard', exact: true }),
  ).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test('dashboard available and reserved credit display at most 2 decimal places', async ({
  page,
}) => {
  const state = await accountFixture(page);
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { data: { availableMicros: 109_174_770, reservedMicros: 5_970 } } }),
  );

  await page.goto('/app');
  const creditCard = page.getByRole('region', { name: 'Available credit', exact: true });
  await expect(creditCard).toContainText('$109.17');
  await expect(creditCard).not.toContainText('$109.174');
  await expect(creditCard).toContainText('<$0.01 reserved for running jobs');
  await expect(creditCard).not.toContainText('$0.00597');
  if (!isOss) {
    await expect(page.getByTestId('header-balance')).toHaveText('$109.17');
  }
  expect(state.unexpected).toEqual([]);
});

test('API keys surfaces grants and cap-metadata load errors, modal errors, and keeps Authorized apps reachable for policy-only admins', async ({
  page,
}) => {
  const state = await accountFixture(page);
  await page.route('**/api/keys', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 400, json: { error: 'Duplicate key name.' } });
    }
    return route.fulfill({
      json: {
        data: [
          {
            id: 'key-cap-check',
            name: 'Capped worker',
            scopes: ['read', 'generate'],
            policy_id: null,
            expires_at: null,
            revoked_at: null,
            created_at: '2026-11-03T12:00:00Z',
          },
        ],
      },
    });
  });
  await page.route('**/api/governance/keys', (route) =>
    route.fulfill({ status: 503, json: { error: 'Governance backend unavailable.' } }),
  );
  await page.route('**/api/oauth/grants', (route) =>
    route.fulfill({ status: 503, json: { error: 'OAuth grants unavailable.' } }),
  );

  await page.goto('/app/keys');
  const keysCard = page.getByRole('region', { name: 'API keys', exact: true });
  await expect(keysCard.getByRole('alert')).toContainText('Governance backend unavailable.');
  const keyRow = keysCard.locator('tr', { hasText: 'Capped worker' });
  await expect(keyRow).toContainText('Unavailable');
  await expect(keyRow).not.toContainText('No cap');

  const appsCard = page.getByRole('region', { name: 'Authorized apps', exact: true });
  await expect(appsCard.getByRole('alert')).toContainText('OAuth grants unavailable.');
  await expect(appsCard).not.toContainText('No authorized apps yet');

  await page.getByRole('button', { name: 'Add key', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create API key', exact: true });
  await dialog.getByLabel('Key name', { exact: true }).fill('Capped worker');
  await dialog.getByRole('button', { name: 'Create API key', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Duplicate key name.');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // Policy-only admin (read + policies:write, no keys:write) can still reach Authorized apps.
  state.scopes = ['read', 'policies:write'];
  await page.route('**/api/oauth/grants', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'grant-policy-admin',
            client_name: 'Codex CLI',
            scopes: ['read', 'generate'],
            created_at: '2026-11-03T12:00:00Z',
            expires_at: '2099-01-01T00:00:00Z',
            revoked_at: null,
          },
        ],
      },
    }),
  );
  await page.reload();
  await expect(page.getByRole('region', { name: 'Routing profiles', exact: true })).toBeVisible();
  await expect(appsCard).toContainText('Codex CLI');
  await expect(
    appsCard.getByRole('button', { name: 'Revoke Codex CLI', exact: true }),
  ).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test('Activity CSV export follows X-Next-Cursor pagination and Manage key blocks dismissal during pending rotation', async ({
  page,
}) => {
  const state = await accountFixture(page);
  const cursor1 = '00000000-0000-4000-8000-000000000901';
  const exportUrls: string[] = [];
  await page.route('**/api/ledger/export**', (route) => {
    const url = new URL(route.request().url());
    exportUrls.push(`${url.pathname}${url.search}`);
    if (!url.searchParams.get('after')) {
      return route.fulfill({
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'x-next-cursor': cursor1,
        },
        body: 'id,kind,amount_micros\r\n"row-1","settle","100000"',
      });
    }
    expect(url.searchParams.get('after')).toBe(cursor1);
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/csv; charset=utf-8' },
      body: 'id,kind,amount_micros\r\n"row-2","settle","200000"',
    });
  });

  await page.goto('/app/activity');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export ledger CSV', exact: true }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString('utf8');
  expect(exportUrls).toEqual([
    '/api/ledger/export?format=csv&limit=1000',
    `/api/ledger/export?format=csv&limit=1000&after=${cursor1}`,
  ]);
  expect(csv).toBe(
    'id,kind,amount_micros\r\n"row-1","settle","100000"\r\n"row-2","settle","200000"',
  );

  // Verify Manage key dialog cannot be dismissed while secret rotation is pending.
  const rotateKeyId = '10000000-0000-4000-8000-000000000777';
  const rotatedToken = `og_sk_${'9'.repeat(64)}`;
  let releaseRotate: (() => void) | null = null;
  await page.route('**/api/keys', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: rotateKeyId,
            name: 'Rotation guarded key',
            scopes: ['read', 'generate'],
            policy_id: null,
            expires_at: null,
            revoked_at: null,
            created_at: '2026-11-03T12:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**/api/governance/keys', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: rotateKeyId,
            name: 'Rotation guarded key',
            secretVersion: 1,
            monthlyCapMicros: null,
            revokedAt: null,
          },
        ],
      },
    }),
  );
  await page.route(`**/api/keys/${rotateKeyId}/rotate`, async (route) => {
    await new Promise<void>((resolve) => {
      releaseRotate = resolve;
    });
    await route.fulfill({
      json: { id: rotateKeyId, token: rotatedToken, secretVersion: 2 },
    });
  });

  await page.goto('/app/keys');
  await page
    .locator('tr', { hasText: 'Rotation guarded key' })
    .getByRole('button', { name: 'Manage', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Manage key', exact: true });
  await dialog
    .getByRole('button', { name: 'Rotate secret and revoke sourced apps', exact: true })
    .click();
  await expect.poll(() => Boolean(releaseRotate)).toBe(true);
  await expect(
    dialog.getByRole('button', { name: 'Close manage key dialog', exact: true }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  releaseRotate!();
  await expect(dialog.getByLabel('New key secret', { exact: true })).toHaveValue(rotatedToken);
  await expect(
    dialog.getByRole('button', { name: 'Close manage key dialog', exact: true }),
  ).toBeEnabled();
  expect(state.unexpected).toEqual([]);
});

test('a key can be extended from Manage without replacing it, and an expired key cannot', async ({
  page,
}) => {
  const day = 86_400_000;
  const activeId = '10000000-0000-4000-8000-000000000881';
  const expiredId = '10000000-0000-4000-8000-000000000882';
  const names: Record<string, string> = { [activeId]: 'Active key', [expiredId]: 'Ended key' };
  const expiry: Record<string, string> = {
    [activeId]: new Date(Date.now() + 2 * day).toISOString(),
    [expiredId]: '2020-01-01T00:00:00.000Z',
  };
  const changes: Record<string, unknown>[] = [];
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/session')
      return route.fulfill({
        json: {
          authenticated: true,
          workspaceId: 'key-expiry',
          recoveryScope: 'key-expiry-owner',
          role: 'admin',
          scopes: adminScopes,
          canSwitchWorkspace: true,
          oidcEnabled: true,
          identity: { issuer: 'https://accounts.google.com', subject: 'fixture-owner' },
        },
      });
    if (request.method() === 'PATCH' && path === `/api/keys/${activeId}`) {
      const body = request.postDataJSON() as { name: string; expiresAt?: string };
      changes.push(body);
      names[activeId] = body.name;
      if (body.expiresAt) expiry[activeId] = body.expiresAt;
      return route.fulfill({ json: { id: activeId } });
    }
    if (path === '/api/keys')
      return route.fulfill({
        json: {
          data: Object.keys(names).map((id) => ({
            id,
            name: names[id],
            scopes: ['read', 'generate'],
            policy_id: null,
            expires_at: expiry[id],
            revoked_at: null,
            created_at: '2019-12-01T00:00:00Z',
          })),
        },
      });
    if (path === '/api/governance/keys')
      return route.fulfill({
        json: {
          data: Object.keys(names).map((id) => ({
            id,
            name: names[id],
            secretVersion: 1,
            monthlyCapMicros: null,
            revokedAt: null,
            expiresAt: expiry[id],
          })),
        },
      });
    if (path === '/api/oauth/grants')
      return route.fulfill({
        json: {
          data: [
            ['Idle editor', -10, 20],
            ['Old editor', -170, 10],
          ].map(([client_name, approved, ends]) => ({
            id: `grant-${client_name}`,
            client_name,
            scopes: ['read'],
            created_at: new Date(Date.now() + Number(approved) * day).toISOString(),
            expires_at: new Date(Date.now() + Number(ends) * day).toISOString(),
            revoked_at: null,
          })),
        },
      });
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto('/app/keys');
  await expect(page.locator('tr', { hasText: 'Idle editor' })).toContainText('if not used');
  await expect(page.locator('tr', { hasText: 'Old editor' })).toContainText('Reconnect by');

  await page
    .locator('tr', { hasText: 'Active key' })
    .getByRole('button', { name: 'Manage', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Manage key', exact: true });
  const select = dialog.getByRole('combobox', { name: 'Key expiry', exact: true });
  const save = dialog.getByRole('button', { name: 'Save key settings', exact: true });

  // Saving another setting leaves the expiry out of the request.
  await expect(select).toHaveValue('keep');
  await dialog.getByLabel('Key name', { exact: true }).fill('Renamed key');
  await save.click();
  await expect.poll(() => changes.length).toBe(1);
  expect(changes[0]).toEqual({ name: 'Renamed key', monthlyCapMicros: null });

  await select.selectOption('90');
  const before = Date.now();
  await save.click();
  await expect.poll(() => changes.length).toBe(2);
  const extended = Date.parse(String(changes[1]!.expiresAt));
  expect(Math.abs(extended - (before + 90 * day))).toBeLessThan(60_000);
  await expect(select).toHaveValue('keep');
  await expect(select.locator('option').first()).toContainText(
    String(new Date(extended).getFullYear()),
  );

  await select.selectOption('custom');
  await dialog.getByLabel(/^Expiry date/).fill('2020-01-01T00:00');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('in the future');
  expect(changes).toHaveLength(2);

  await dialog.getByRole('button', { name: 'Close manage key dialog', exact: true }).click();
  await page
    .locator('tr', { hasText: 'Ended key' })
    .getByRole('button', { name: 'Manage', exact: true })
    .click();
  await expect(select).toBeDisabled();
  await expect(dialog).toContainText('Create a new key instead');
});

test('expired credentials, combobox activedescendant, modal focus management, and stale provider reload behave accurately', async ({
  page,
}) => {
  const state = await accountFixture(page);

  // 1. Model search combobox exposes aria-activedescendant on ArrowDown.
  await page.goto('/app');
  const searchInput = page.getByRole('combobox', { name: 'Search models', exact: true });
  await searchInput.click();
  await page.keyboard.press('ArrowDown');
  const activeDescendant = await searchInput.getAttribute('aria-activedescendant');
  expect(activeDescendant).toMatch(/-opt-1$/);

  // 2. Activity drawer moves focus in on open and restores focus to View button on Escape.
  await page.goto('/app/activity');
  const viewBtn = page.getByRole('button', {
    name: `View generation ${studioJobs['studio-a']!.id}`,
    exact: true,
  });
  await viewBtn.focus();
  await viewBtn.click();
  const drawer = page.getByRole('dialog', { name: 'Generation details', exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Close details', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(viewBtn).toBeFocused();

  // 3. Expired API keys and OAuth grants display Expired (excluded from active counts) while keeping Revoke available.
  await page.route('**/api/keys', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'expired-key-1',
            name: 'Expired script key',
            scopes: ['read'],
            policy_id: null,
            expires_at: '2020-01-01T00:00:00Z',
            revoked_at: null,
            created_at: '2019-01-01T00:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**/api/oauth/grants', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'expired-grant-1',
            client_name: 'Old Claude Code',
            scopes: ['read'],
            created_at: '2019-01-01T00:00:00Z',
            expires_at: '2020-01-01T00:00:00Z',
            revoked_at: null,
          },
        ],
      },
    }),
  );
  await page.goto('/app/keys');
  const expiredKeyRow = page.locator('tr', { hasText: 'Expired script key' });
  await expect(expiredKeyRow).toContainText('Expired');
  await expect(expiredKeyRow.getByRole('button', { name: 'Revoke', exact: true })).toBeVisible();
  const expiredGrantRow = page.locator('tr', { hasText: 'Old Claude Code' });
  await expect(expiredGrantRow).toContainText('Expired');
  await expect(
    expiredGrantRow.getByRole('button', { name: 'Revoke Old Claude Code', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('tab', { name: /API keys/ })).toContainText('0');

  // 4. Provider keys uses aria-pressed filters, supports ArrowDown in Alibaba's regional radiogroup,
  // and marks status stale with Retry if reload fails after DELETE.
  let connectionReads = 0;
  await page.route('**/api/connections', (route) => {
    connectionReads += 1;
    if (connectionReads === 1) {
      return route.fulfill({
        json: {
          data: [{ deployment_id: 'openai-undisclosed', created_at: '2026-11-01T00:00:00Z' }],
        },
      });
    }
    return route.fulfill({ status: 503, json: { error: 'Connections temporarily unavailable.' } });
  });
  await page.route('**/api/connections/openai-undisclosed', (route) =>
    route.fulfill({ status: 200, json: { deleted: true } }),
  );
  await page.goto('/app/providers');
  const filterGroup = page.getByRole('group', { name: 'Filter providers', exact: true });
  await expect(filterGroup.getByRole('button', { name: /All/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Configure Alibaba Cloud', exact: true }).click();
  const alibabaDialog = page.getByRole('dialog', { name: 'Alibaba Cloud', exact: true });
  const radios = alibabaDialog.getByRole('radio');
  await radios.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(radios.nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(alibabaDialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Manage OpenAI', exact: true }).click();
  const openaiDialog = page.getByRole('dialog', { name: 'OpenAI', exact: true });
  await openaiDialog.getByRole('button', { name: 'Remove key', exact: true }).click();
  await expect(openaiDialog).toHaveCount(0);
  const providerRegion = page.getByRole('region', { name: 'Provider keys (BYOK)', exact: true });
  await expect(providerRegion.getByRole('alert')).toContainText(
    'Connection status may be out of date',
  );
  await expect(providerRegion.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  expect(state.unexpected).toEqual([]);
});

test('dashboard search scrolls all models, shows user profile/avatar, consistent agent & provider icons, quick prompts, and custom Playground pickers', async ({
  page,
}) => {
  const personalId = 'user-920f4a70-8b49-44e3-ba4c-fccd362b54ee';
  const sessionBody = {
    authenticated: true,
    workspaceId: personalId,
    membershipId: '00000000-0000-4000-8000-000000000999',
    recoveryScope: 'c'.repeat(64),
    scopes: ['read', 'generate', 'keys:write', 'connections:write'],
    role: 'admin',
    identity: { issuer: 'https://github.com', subject: '123456' },
    profile: {
      handle: 'octodev',
      email: 'octodev@example.com',
      avatarUrl: 'https://avatars.githubusercontent.com/u/123456?s=80',
    },
    oidcEnabled: true,
    canSwitchWorkspace: true,
  };
  await page.route('https://avatars.githubusercontent.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#d9ec80"/></svg>',
    }),
  );
  await page.route('**/api/session', (route) => route.fulfill({ json: sessionBody }));
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { data: { availableMicros: 25_000_000, reservedMicros: 0 } } }),
  );
  await page.route(/\/api\/activity(?:\?|$)/, (route) =>
    route.fulfill({
      json: { items: [compactActivity(studioJobs['studio-a']!)], nextCursor: null },
    }),
  );
  await page.route('**/api/workspaces', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: personalId,
            name: 'Personal workspace',
            role: 'admin',
            accepted_at: '2026-11-01T00:00:00Z',
          },
        ],
      },
    }),
  );
  await page.route('**/api/oauth/grants', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/api/connections', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/api/notifications**', (route) =>
    route.fulfill({ json: { items: [], unreadCount: 0 } }),
  );

  // 1. Header & sidebar show GitHub handle + email + avatar instead of raw user UUID.
  await page.goto('/app');
  const accountBtn = page.getByRole('button', { name: 'Account menu for @octodev', exact: true });
  await expect(accountBtn).toBeVisible();
  await expect(accountBtn).not.toContainText(personalId);
  await expect(accountBtn.locator('img')).toHaveAttribute(
    'src',
    'https://avatars.githubusercontent.com/u/123456?s=80',
  );
  await expect(page.locator('.account-context')).toContainText('@octodev');
  await expect(page.locator('.account-context')).toContainText('octodev@example.com');
  await expect(page.locator('.account-context')).not.toContainText('user-920f4a70');

  // Everything that names the person stays out of click capture and session recordings.
  const keptPrivate = /(?=.*\bog-private-content\b)(?=.*\bph-no-capture\b)/;
  await expect(accountBtn).toHaveClass(keptPrivate);
  await expect(page.locator('.account-context-wrap')).toHaveClass(keptPrivate);
  await accountBtn.click();
  const identity = page.locator('.header-menu-identity');
  await expect(identity).toContainText('octodev@example.com');
  await expect(identity).toHaveClass(keptPrivate);
  await page.keyboard.press('Escape');

  // 2. Dashboard search scrolls through all catalog models (> 8) and shows bottom View activity row.
  const searchInput = page.getByRole('combobox', { name: 'Search models', exact: true });
  await searchInput.click();
  const matchingModels = page.getByRole('listbox', { name: 'Matching models' });
  await expect(matchingModels).toBeVisible();
  const optionsCount = await matchingModels.getByRole('option').count();
  expect(optionsCount).toBeGreaterThan(20);
  await page.keyboard.press('Escape');

  const recent = page.getByRole('region', { name: 'Recent generations', exact: true });
  await expect(recent.getByRole('link', { name: 'View activity', exact: true })).toHaveAttribute(
    'href',
    '/app/activity',
  );

  // 3. Agents & AI Tools starts with universal prompt, all 12 cards have SVG icons, and modal starts with tailored prompt.
  await page
    .getByRole('navigation', { name: 'Account navigation', exact: true })
    .getByRole('link', { name: 'Agents & AI Tools', exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/apps$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Agents & AI Tools', exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('agents-quickstart-prompt')).toContainText('llms.txt');
  const toolImgs = page.locator('article img[src^="/agent-icons/"]');
  await expect(toolImgs).toHaveCount(agentClients.length);
  await expect(page.locator('article img[src="/agent-icons/instinct.png"]')).toBeVisible();
  await page
    .locator('article', { hasText: 'ChatGPT' })
    .getByRole('button', { name: 'Setup', exact: true })
    .click();
  const setupDialog = page.getByRole('dialog', { name: 'Connect ChatGPT', exact: true });
  await expect(setupDialog.getByTestId('agent-modal-prompt')).toContainText('ChatGPT');
  await expect(setupDialog.getByTestId('agent-modal-prompt')).toContainText(
    '/docs/clients/chatgpt',
  );
  await page.keyboard.press('Escape');

  // The steps say "Select Add to Claude above", so the dialog has to have that button.
  await page
    .locator('article', { has: page.getByRole('heading', { name: 'Claude', exact: true }) })
    .getByRole('button', { name: 'Setup', exact: true })
    .click();
  await expect(
    page
      .getByRole('dialog', { name: 'Connect Claude', exact: true })
      .getByRole('link', { name: 'Add to Claude ↗', exact: true }),
  ).toHaveAttribute('href', /^https:\/\/claude\.ai\/customize\/connectors\?.*%2Fmcp$/);
  await page.keyboard.press('Escape');

  // 4. Provider keys uses SVG icons for all 15 BYOK providers.
  await page
    .getByRole('navigation', { name: 'Account navigation', exact: true })
    .getByRole('link', { name: 'Provider keys', exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/providers$/);
  const providerImgs = page.locator('li img[src^="/provider-icons/"]');
  await expect(providerImgs).toHaveCount(15);

  // 5. Playground custom searchable model selector & feature selector work cleanly.
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare');
  const modelTrigger = page.getByRole('combobox', { name: 'Choose generation model', exact: true });
  await expect(modelTrigger).toHaveAttribute('data-value', 'openai/gpt-image-2.5-flare');
  await modelTrigger.click();
  await page
    .getByRole('group', { name: 'Filter models by modality' })
    .getByRole('button', { name: 'Video' })
    .click();
  const modelFilter = page.getByLabel('Filter models', { exact: true });
  await modelFilter.fill('seedance 2.5');
  await page
    .getByRole('listbox', { name: 'Generation models', exact: true })
    .locator('[role="option"][data-value="bytedance/seedance-2.5"]')
    .click();
  await expect(modelTrigger).toHaveAttribute('data-value', 'bytedance/seedance-2.5');
  const opTrigger = page.getByRole('group', { name: 'Operation', exact: true });
  await page.locator('[data-operation="image-to-video"]').click();
  await expect(opTrigger).toHaveAttribute('data-value', 'image-to-video');
});

test('cold /app/activity load preserves account-layout, avoids signed-out flash, and stays below CLS 0.05 for populated and empty history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.addInitScript(() => {
    const target = window as unknown as { __ogCls?: number };
    target.__ogCls = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<
          PerformanceEntry & { hadRecentInput?: boolean; value?: number }
        >) {
          if (!entry.hadRecentInput && typeof entry.value === 'number') {
            target.__ogCls = (target.__ogCls ?? 0) + entry.value;
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      // LayoutShift observer unsupported in browser build.
    }
  });

  const membershipId = '00000000-0000-4000-8000-000000000201';
  const workspaceId = 'studio-a';
  const recoveryScope = createHash('sha256')
    .update(JSON.stringify([workspaceId, membershipId, [...adminScopes].sort()]))
    .digest('hex');

  const populatedItems: ActivityItem[] = Array.from({ length: 15 }, (_, index) => ({
    ...compactActivity(studioJobs['studio-a']!),
    id: `00000000-0000-4000-8000-00000000${String(1000 + index)}`,
    modelId: index % 2 === 0 ? 'bytedance/seedance-2.5' : 'alibaba/wan-3.0',
    routeId:
      index % 2 === 0
        ? 'byteplus-modelark-ap-southeast-1/seedance-2.5'
        : 'alibaba/ap-southeast-1/wan-3.0',
    deploymentId: index % 2 === 0 ? 'byteplus-modelark-ap-southeast-1' : 'alibaba/ap-southeast-1',
    createdAt: `2026-12-16T22:${String(40 - index).padStart(2, '0')}:00Z`,
    updatedAt: `2026-12-16T22:${String(40 - index).padStart(2, '0')}:30Z`,
  }));

  for (const mode of ['populated', 'empty'] as const) {
    let releaseSession!: () => void;
    let releaseActivity!: () => void;
    const sessionGate = new Promise<void>((resolve) => {
      releaseSession = resolve;
    });
    const activityGate = new Promise<void>((resolve) => {
      releaseActivity = resolve;
    });
    let sessionRequested = false;
    let activityRequested = false;

    await page.unroute('**/api/**');
    await page.route('**/api/**', async (route) => {
      const reqPath = new URL(route.request().url()).pathname;
      if (reqPath === '/api/session') {
        sessionRequested = true;
        await sessionGate;
        await route.fulfill({
          json: {
            authenticated: true,
            workspaceId,
            membershipId,
            recoveryScope,
            scopes: adminScopes,
            oidcEnabled: true,
            canSwitchWorkspace: false,
            role: 'admin',
            profile: { email: 'creator@example.com', handle: 'creator' },
          },
        });
        return;
      }
      if (reqPath === '/api/balance') {
        await route.fulfill({ json: { availableMicros: 12_500_000, reservedMicros: 0 } });
        return;
      }
      if (reqPath === '/api/activity') {
        activityRequested = true;
        await activityGate;
        await route.fulfill({
          json: {
            workspaceId,
            items: mode === 'populated' ? populatedItems : [],
            nextCursor: null,
          },
        });
        return;
      }
      await route.fulfill({ json: { data: [] } });
    });

    await page.goto('/app/activity', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => sessionRequested).toBe(true);

    // Phase 1: account-layout + activity skeleton stay mounted while /api/session is in flight.
    await expect(page.getByTestId('activity-loading-skeleton')).toBeVisible();
    await expect(page.locator('.account-layout')).toBeVisible();
    await expect(page.locator('.account-sidebar')).toBeVisible();
    await expect(page.getByText('Welcome to OpenGen.')).toHaveCount(0);
    await expect(page.getByText('Checking available sign-in…')).toHaveCount(0);
    const headerBefore = await page.locator('.account-view-header').boundingBox();
    expect(headerBefore).not.toBeNull();

    // Release /api/session -> Phase 2 activity table skeleton mounts while /api/activity is in flight.
    releaseSession();
    await expect.poll(() => activityRequested).toBe(true);
    await expect(page.getByTestId('activity-skeleton-row')).toHaveCount(3);
    const headerDuringActivityLoad = await page.locator('.account-view-header').boundingBox();
    expect(Math.abs((headerDuringActivityLoad?.x ?? 0) - (headerBefore?.x ?? 0))).toBeLessThan(1);

    // Release /api/activity -> final rows or empty state render with near-zero CLS.
    releaseActivity();
    if (mode === 'populated') {
      await expect(page.locator('tbody tr')).toHaveCount(15);
    } else {
      await expect(
        page.getByRole('heading', { name: 'No generations in this view.' }),
      ).toBeVisible();
    }
    const headerAfter = await page.locator('.account-view-header').boundingBox();
    expect(Math.abs((headerAfter?.x ?? 0) - (headerBefore?.x ?? 0))).toBeLessThan(1);

    await page.waitForTimeout(150);
    const cls = await page.evaluate(() => (window as unknown as { __ogCls?: number }).__ogCls ?? 0);
    expect(cls).toBeLessThan(0.05);
  }
});

test('revoking an API key on /app/keys revalidates immediately on 401 without stranding the user', async ({
  page,
}) => {
  const membershipId = '00000000-0000-4000-8000-000000000301';
  const workspaceId = 'studio-a';
  const recoveryScope = createHash('sha256')
    .update(JSON.stringify([workspaceId, membershipId, [...adminScopes].sort()]))
    .digest('hex');

  for (const scenario of ['reload-401-after-self-revoke', 'direct-delete-401'] as const) {
    let authenticated = true;
    let sessionChecks = 0;
    let deleteCalls = 0;
    const keyId =
      scenario === 'reload-401-after-self-revoke'
        ? '00000000-0000-4000-8000-000000000511'
        : '00000000-0000-4000-8000-000000000512';

    await page.unroute('**/api/**');
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const reqPath = url.pathname;
      const method = route.request().method();

      if (reqPath === '/api/session') {
        sessionChecks += 1;
        await route.fulfill({
          json: authenticated
            ? {
                authenticated: true,
                workspaceId,
                membershipId,
                recoveryScope,
                scopes: adminScopes,
                oidcEnabled: true,
                canSwitchWorkspace: false,
                role: 'admin',
                profile: { email: 'creator@example.com', handle: 'creator' },
              }
            : { authenticated: false, oidcEnabled: true },
        });
        return;
      }
      if (reqPath === `/api/keys/${keyId}` && method === 'DELETE') {
        deleteCalls += 1;
        if (scenario === 'reload-401-after-self-revoke') {
          authenticated = false;
          await route.fulfill({ json: { revoked: true } });
        } else {
          await route.fulfill({ status: 401, json: { error: 'Sign-in required.' } });
        }
        return;
      }
      if (!authenticated) {
        await route.fulfill({ status: 401, json: { error: 'Sign-in required.' } });
        return;
      }
      if (reqPath === '/api/keys') {
        await route.fulfill({
          json: {
            data: [
              {
                id: keyId,
                name: 'CLI Key',
                scopes: ['read', 'generate'],
                policy_id: null,
                expires_at: null,
                revoked_at: null,
                created_at: '2026-12-17T02:10:00Z',
              },
            ],
          },
        });
        return;
      }
      if (reqPath === '/api/governance/keys') {
        await route.fulfill({
          json: {
            data: [
              {
                id: keyId,
                name: 'CLI Key',
                scopes: ['read', 'generate'],
                policyId: null,
                expiresAt: null,
                revokedAt: null,
                createdAt: '2026-12-17T02:10:00Z',
                secretVersion: 1,
                rotatedAt: null,
                monthlyCapMicros: null,
                coverageStartedAt: '2026-12-17T02:10:00Z',
                admissionMonth: '2026-12-01',
                grossDebitMicros: 0,
                heldMicros: 0,
                legacyCoverage: 'since_cutover',
              },
            ],
          },
        });
        return;
      }
      if (reqPath === '/api/balance') {
        await route.fulfill({ json: { data: { availableMicros: 0, reservedMicros: 0 } } });
        return;
      }
      await route.fulfill({ json: { data: [] } });
    });

    await page.goto('/app/keys');
    const revokeBtn = page.getByRole('button', { name: 'Revoke', exact: true });
    await expect(revokeBtn).toBeVisible();
    const checksBefore = sessionChecks;

    if (scenario === 'direct-delete-401') {
      authenticated = false;
    }
    await revokeBtn.click();

    await expect(page.getByText('Welcome to OpenGen.')).toBeVisible();
    await expect(revokeBtn).toHaveCount(0);
    expect(deleteCalls).toBe(1);
    expect(sessionChecks).toBeGreaterThan(checksBefore);
  }
});

test('workspace revalidation preserves the account column without exposing stale account data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  let suspend = false;
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/session') {
      if (suspend) await gate;
      return route.fulfill({
        json: {
          authenticated: true,
          workspaceId: 'team-layout',
          recoveryScope: 'layout-owner',
          role: 'admin',
          scopes: adminScopes,
          canSwitchWorkspace: true,
          oidcEnabled: true,
          identity: { issuer: 'https://accounts.google.com', subject: 'fixture-owner' },
        },
      });
    }
    if (path === '/api/workspaces')
      return route.fulfill({
        json: {
          data: [
            {
              id: 'team-layout',
              name: 'Layout team',
              role: 'admin',
              accepted_at: '2026-12-01T00:00:00Z',
            },
          ],
        },
      });
    if (path === '/api/balance')
      return route.fulfill({ json: { availableMicros: 100000, reservedMicros: 0 } });
    return route.fulfill({ json: { data: [] } });
  });
  await page.goto('/app/workspaces');
  await expect(
    page.getByRole('navigation', { name: 'Account navigation', exact: true }),
  ).toBeVisible();
  const box = page.locator('.account-content');
  const start = await box.boundingBox();
  expect(start).not.toBeNull();
  suspend = true;
  try {
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('opengen:session-changed', { detail: { source: 'other-tab' } }),
      ),
    );
    await expect(page.getByTestId('workspace-loading-skeleton')).toBeVisible();
    await expect(page.locator('.account-sidebar[aria-hidden="true"]')).toBeAttached();
    await expect(
      page.getByRole('navigation', { name: 'Account navigation', exact: true }),
    ).toHaveCount(0);
    expect((await box.boundingBox())?.x).toEqual(start?.x);
  } finally {
    resume();
  }
  await expect(
    page.getByRole('navigation', { name: 'Account navigation', exact: true }),
  ).toBeVisible();
  expect((await box.boundingBox())?.x).toBe(start?.x);
});
