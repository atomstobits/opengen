import { expect, test, type Page } from '@playwright/test';
import type { ComparisonJob, ComparisonRun, ComparisonSummary } from '@media-router/contracts';
import { recoveryContext, recoveryKey } from '../app/playground-recovery';

const ids = [
  'xai-undisclosed/xai-grok-imagine-image-2.0',
  'byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5',
] as const;
const privatePrompt = 'A miniature stone sculpture in the sun.';
const runId = 'e1bf67ee-603e-423f-8b37-e5dbb70df276';
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

function comparisonRun(
  id = runId,
  prompt = privatePrompt,
  admittedAt = new Date().toISOString(),
  includeJobs = true,
): ComparisonRun {
  const child = (
    routeId: (typeof ids)[number],
    index: number,
  ): ComparisonRun['children'][number] => ({
    input: {
      modelId: index === 0 ? 'xai/grok-imagine-image-2.0' : 'bytedance/seedream-5.5',
      operation: 'text-to-image',
      routeId,
      billing: 'managed',
      input: { prompt, count: 1, resolution: index === 0 ? '1K' : '2K' },
    },
    estimatedMicros: index === 0 ? 40_000 : 45_000,
    ceilingMicros: index === 0 ? 40_000 : 45_000,
    endpointRegion: index === 0 ? 'undisclosed' : 'ap-southeast-1',
    providerId: index === 0 ? 'xai' : 'byteplus',
    notices: [],
  });
  const children: ComparisonRun['children'] = [child(ids[0], 0), child(ids[1], 1)];
  const jobs: ComparisonJob[] = includeJobs
    ? children.map((entry, index) => ({
        id:
          index === 0
            ? 'e2708cbb-2ae9-4365-b1a8-c8878a2d0137'
            : '3a70d69b-48b7-4f94-aa88-d89a73e7ba4c',
        workspaceId: 'private-test',
        status: index === 0 ? 'succeeded' : 'failed',
        routeId: entry.input.routeId!,
        deploymentId: entry.input.routeId!.split('/')[0]!,
        upstreamId: null,
        deliveryStatus: index === 0 ? 'available' : 'failed',
        outputs: index === 0 ? [{ url: png, mediaType: 'image/png', fidelity: 'unverified' }] : [],
        reservedMicros: entry.ceilingMicros,
        settledMicros: index === 0 ? 33_000 : 0,
        createdAt: admittedAt,
        updatedAt: admittedAt,
        error: null,
        attemptCount: 1,
        input: entry.input,
        executionTiming: { durationMs: 4123, source: 'gateway' },
      }))
    : [];
  return {
    id,
    admittedAt,
    estimatedMicros: 85_000,
    ceilingMicros: 85_000,
    children,
    jobs,
  };
}

// Public and authenticated controls have the same labels. Scope submission
// tests to the workspace so a session response cannot replace a field mid-edit.
const workspaceSettings = (page: Page) =>
  page.getByRole('group', { name: 'Comparison settings', exact: true });
const workspacePrompt = (page: Page) =>
  workspaceSettings(page).getByRole('textbox', { name: 'Shared prompt' });

test('carries preview edits into the workspace when the session resolves without submitting', async ({
  page,
}) => {
  let releaseSession!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseSession = resolve;
  });
  await page.route('**/api/session', async (route) => {
    await pending;
    await route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'private-test',
        recoveryScope: 'fixture-authority',
        scopes: ['read', 'generate'],
      },
    });
  });
  let submissions = 0;
  await page.route('**/v1/comparisons', (route) => {
    if (route.request().method() === 'POST') submissions++;
    return route.fulfill({ json: { data: [] } });
  });

  try {
    await page.goto('/playground/compare', { waitUntil: 'domcontentloaded' });
    const preview = page.getByRole('group', { name: 'Comparison preview settings', exact: true });
    await preview.getByLabel('Model 1 and route').selectOption(ids[0]);
    await preview.getByLabel('Model 2 and route').selectOption(ids[1]);
    const prompt = preview.getByRole('textbox', { name: 'Shared prompt' });
    await prompt.fill(privatePrompt);
    await expect(prompt).toHaveValue(privatePrompt);
  } finally {
    releaseSession();
  }

  await expect(workspacePrompt(page)).toHaveValue(privatePrompt);
  await expect(workspaceSettings(page).getByLabel('Model 1 and route')).toHaveValue(ids[0]);
  await expect(workspaceSettings(page).getByLabel('Model 2 and route')).toHaveValue(ids[1]);
  await expect(page.getByRole('button', { name: 'Run comparison', exact: true })).toBeEnabled();
  expect(submissions).toBe(0);
});

for (const width of [1440, 390]) {
  test(`submits once with idempotency recovery and resumes private children at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const admittedAt = new Date().toISOString();
    const admitted = comparisonRun(runId, privatePrompt, admittedAt, true);
    let submissions = 0;
    let submittedKey = '';
    let reads = 0;
    let lookups = 0;
    await page.route('**/api/session', (route) =>
      route.fulfill({
        json: {
          authenticated: true,
          workspaceId: 'private-test',
          recoveryScope: 'fixture-authority',
          scopes: ['read', 'generate'],
        },
      }),
    );
    await page.route('**/v1/comparisons/lookup**', (route) => {
      lookups += 1;
      const url = new URL(route.request().url());
      expect(url.searchParams.get('idempotencyKey')).toBe(submittedKey);
      return route.fulfill({ json: admitted });
    });
    await page.route(`**/v1/comparisons/${runId}`, (route) => {
      reads += 1;
      return route.fulfill({ json: admitted });
    });
    await page.route('**/v1/comparisons', (route) => {
      if (route.request().method() === 'POST') {
        submissions += 1;
        expect(route.request().headers()['x-opengen-recovery-scope']).toBe('fixture-authority');
        submittedKey = route.request().headers()['idempotency-key'] ?? '';
        expect(submittedKey.length).toBeGreaterThan(0);
        expect(route.request().postDataJSON()).toEqual({ prompt: privatePrompt, routeIds: ids });
        return route.fulfill({
          status: 503,
          json: { error: 'Lost response after fixture admission.' },
        });
      }
      const recent: ComparisonSummary[] = submissions
        ? [{ id: runId, admittedAt, routeIds: [...ids] }]
        : [];
      return route.fulfill({ json: { data: recent } });
    });

    await page.goto('/playground/compare');
    await workspaceSettings(page).getByLabel('Model 1 and route').selectOption(ids[0]);
    await workspaceSettings(page).getByLabel('Model 2 and route').selectOption(ids[1]);
    await expect(workspaceSettings(page).getByLabel('Model 1 and route')).not.toContainText(
      /not disclosed/i,
    );
    await expect(page.locator('main')).toContainText('BytePlus · SG');
    await expect(page.locator('main')).not.toContainText(/not disclosed/i);
    const prompt = workspacePrompt(page);
    await prompt.fill(privatePrompt);
    await expect(page.getByText('Combined listed rate')).toBeVisible();
    await expect(page.getByRole('button', { name: /quote/i })).toHaveCount(0);
    const runButton = page.getByRole('button', { name: 'Run comparison', exact: true });
    await runButton.click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Submission could not be confirmed' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Recover original comparison' }).click();
    await expect(page.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Image from Grok Imagine Image 2.0' }),
    ).toBeVisible();
    await expect(page.getByText('failed · delivery failed')).toBeVisible();
    await expect(page.locator('dt:text-is("Actual settled charge") + dd')).toHaveText('$0.033');
    await expect(page.locator('dt:text-is("Actual settlement") + dd')).toHaveText([
      '$0.033',
      '$0.00',
    ]);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
    await page.getByRole('button', { name: 'Check same job' }).last().click();
    await expect(page.getByText('Existing job status: failed.')).toBeVisible();
    expect(submissions).toBe(1);
    expect(lookups).toBe(1);
    expect(reads).toBe(2);
    expect(page.url()).not.toContain(encodeURIComponent(privatePrompt));
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(privatePrompt);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );

    await page.getByRole('button', { name: 'Copy comparison settings' }).click();
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(privatePrompt);
    await expect(runButton).toBeEnabled();
    expect(submissions).toBe(1);

    const firstJob = admitted.jobs[0]!;
    await page.route(`**/api/generations/${firstJob.id}`, (route) => {
      expect(route.request().headers()['x-opengen-recovery-scope']).toBe('fixture-authority');
      return route.fulfill({ json: firstJob });
    });
    await page.getByText('Recent comparisons', { exact: true }).click();
    await page.getByRole('button', { name: /Grok Imagine Image 2.0.*Seedream 5\.5/ }).click();
    await page.getByRole('button', { name: 'Open in Playground' }).first().click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/playground' &&
        url.searchParams.get('route') === ids[0] &&
        url.searchParams.get('operation') === 'text-to-image' &&
        !url.search.includes(firstJob.id),
    );
    await expect(page.locator('.job-id').filter({ hasText: firstJob.id })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Copy settings to form' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Prepare a new attempt' })).toHaveCount(0);
    expect(submissions).toBe(1);
  });
}

test('an uncertain submission survives edits, missing lookup and reload without a replacement pair', async ({
  page,
}) => {
  const admitted = comparisonRun(runId, privatePrompt);
  const keys: string[] = [];
  const bodies: { prompt: string; routeIds: [string, string] }[] = [];
  const lookupKeys: string[] = [];
  let recovery: 'missing' | 'admitted' = 'missing';
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'private-test',
        recoveryScope: 'fixture-authority',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/v1/comparisons/lookup**', (route) => {
    const key = new URL(route.request().url()).searchParams.get('idempotencyKey') ?? '';
    lookupKeys.push(key);
    expect(key.length).toBeGreaterThan(0);
    expect(key).toBe(keys[0]);
    return recovery === 'missing'
      ? route.fulfill({
          status: 404,
          json: { error: { code: 'comparison_not_found', message: 'Comparison not found.' } },
        })
      : route.fulfill({ json: admitted });
  });
  await page.route('**/v1/comparisons', (route) => {
    if (route.request().method() === 'POST') {
      const key = route.request().headers()['idempotency-key'] ?? '';
      expect(key.length).toBeGreaterThan(0);
      keys.push(key);
      bodies.push(route.request().postDataJSON() as { prompt: string; routeIds: [string, string] });
      return route.fulfill({
        status: 503,
        json: { error: 'Lost submission response.' },
      });
    }
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto('/playground/compare');
  const prompt = workspacePrompt(page);
  const runButton = page.getByRole('button', { name: 'Run comparison', exact: true });
  await prompt.fill(privatePrompt);
  await runButton.click();
  await expect(page.locator('.error-notice[role="alert"]')).toContainText(
    'Submission could not be confirmed',
  );
  // Leave the edited prompt in the form so retry proves it sends the original persisted body.
  await prompt.fill('A different draft.');
  await expect(runButton).toBeDisabled();

  const recover = page.getByRole('button', { name: 'Recover original comparison' });
  await recover.click();
  await expect(page.getByRole('button', { name: 'Retry original submission' })).toBeEnabled();
  await expect(runButton).toBeDisabled();
  await page.getByRole('button', { name: 'Retry original submission' }).click();
  await expect(page.locator('.error-notice[role="alert"]')).toContainText(
    'Submission could not be confirmed',
  );
  expect(keys).toHaveLength(2);
  expect(keys[0]!.length).toBeGreaterThan(0);
  expect(keys[1]).toBe(keys[0]);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toEqual(bodies[0]);
  expect(bodies[1]!.prompt).toBe(privatePrompt);
  expect(lookupKeys).toEqual([keys[0]]);

  await page.reload();
  await expect(recover).toBeVisible();
  await expect(runButton).toBeDisabled();

  recovery = 'admitted';
  await recover.click();
  await expect(page.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
  await expect(recover).toHaveCount(0);
  await page.getByRole('button', { name: 'Copy comparison settings' }).click();
  await expect(runButton).toBeEnabled();
  expect(keys).toHaveLength(2);
});

test('another preopened tab cannot erase an uncertain submission in this tab', async ({
  page,
  context,
}) => {
  const secondId = '83f775e6-e4a5-48ed-abd1-f53d04f62242';
  const firstPrompt = 'Private comparison in tab A.';
  const secondPrompt = 'Private comparison in tab B.';
  const first = comparisonRun(runId, firstPrompt);
  const second = comparisonRun(secondId, secondPrompt);
  const keysByPrompt = new Map<string, string>();
  const submissions: string[] = [];
  const lookups: string[] = [];
  let firstAdmitted = false;
  await context.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'private-test',
        recoveryScope: 'fixture-authority',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await context.route('**/v1/comparisons/lookup**', (route) => {
    const key = new URL(route.request().url()).searchParams.get('idempotencyKey') ?? '';
    lookups.push(key);
    if (key === keysByPrompt.get(firstPrompt)) {
      return firstAdmitted
        ? route.fulfill({ json: first })
        : route.fulfill({
            status: 404,
            json: { error: { code: 'comparison_not_found', message: 'Not found yet.' } },
          });
    }
    return route.fulfill({ json: second });
  });
  await context.route('**/v1/comparisons', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { prompt: string };
      const key = route.request().headers()['idempotency-key'] ?? '';
      expect(key.length).toBeGreaterThan(0);
      submissions.push(body.prompt);
      keysByPrompt.set(body.prompt, key);
      return body.prompt === firstPrompt
        ? route.fulfill({ status: 503, json: { error: 'Lost tab A submission response.' } })
        : route.fulfill({ status: 202, json: second });
    }
    return route.fulfill({ json: { data: [] } });
  });
  const other = await context.newPage();
  // Both tabs restore before A saves its unknown paid intent.
  await Promise.all([page.goto('/playground/compare'), other.goto('/playground/compare')]);
  await workspacePrompt(page).fill(firstPrompt);
  await page.getByRole('button', { name: 'Run comparison', exact: true }).click();
  await expect(page.locator('.error-notice[role="alert"]')).toContainText(
    'Submission could not be confirmed',
  );
  await workspacePrompt(other).fill(secondPrompt);
  await other.getByRole('button', { name: 'Run comparison', exact: true }).click();
  await expect(other.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Recover original comparison' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Recover original comparison' })).toBeVisible();
  await expect(workspacePrompt(page)).toHaveValue(firstPrompt);
  await expect(page.getByRole('button', { name: 'Run comparison', exact: true })).toBeDisabled();
  expect(lookups.at(-1)).toBe(keysByPrompt.get(firstPrompt));
  expect(keysByPrompt.get(firstPrompt)?.length).toBeGreaterThan(0);
  expect(keysByPrompt.get(secondPrompt)?.length).toBeGreaterThan(0);
  expect(keysByPrompt.get(secondPrompt)).not.toBe(keysByPrompt.get(firstPrompt));
  expect(submissions).toEqual([firstPrompt, secondPrompt]);
  firstAdmitted = true;
  await page.getByRole('button', { name: 'Recover original comparison' }).click();
  await expect(page.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy comparison settings' }).click();
  await expect(page.getByRole('button', { name: 'Run comparison', exact: true })).toBeEnabled();
  expect(submissions).toEqual([firstPrompt, secondPrompt]);
  await other.close();
});

test('recovers legacy pre-upgrade pending comparison approvals before permitting a new submission', async ({
  page,
}) => {
  const admitted = comparisonRun(runId, privatePrompt);
  const legacyContext = recoveryContext(
    {
      authenticated: true,
      workspaceId: 'private-test',
      recoveryScope: 'fixture-authority',
      scopes: ['read', 'generate'],
    },
    'comparison',
    'text-to-image',
  )!;
  const legacyStorageKey = recoveryKey(legacyContext, 'comparison-approval');
  let posts = 0;
  let reads = 0;
  let available = false;

  await page.addInitScript(
    ({ key, value }) => {
      sessionStorage.setItem(key, JSON.stringify({ version: 1, namespace: key, value }));
    },
    { key: legacyStorageKey, value: runId },
  );
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'private-test',
        recoveryScope: 'fixture-authority',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/v1/comparisons', (route) => {
    if (route.request().method() === 'POST') {
      posts += 1;
      return route.fulfill({
        status: 500,
        json: { error: 'Must never create a replacement pair.' },
      });
    }
    return route.fulfill({ json: { data: [] } });
  });
  await page.route(`**/v1/comparisons/${runId}`, (route) => {
    reads += 1;
    return available
      ? route.fulfill({ json: admitted })
      : route.fulfill({
          status: 404,
          json: { error: { code: 'comparison_not_found', message: 'Not yet visible.' } },
        });
  });

  await page.goto('/playground/compare');
  const runButton = page.getByRole('button', { name: 'Run comparison', exact: true });
  const recover = page.getByRole('button', { name: 'Recover original comparison' });
  await workspacePrompt(page).fill('Another prompt draft.');
  await expect(recover).toBeVisible();
  await expect(runButton).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Retry original submission' })).toHaveCount(0);
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), legacyStorageKey),
  ).not.toBeNull();

  await recover.click();
  await expect(runButton).toBeDisabled();
  expect(posts).toBe(0);
  expect(reads).toBe(2);

  available = true;
  await recover.click();
  await expect(page.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
  await expect(recover).toHaveCount(0);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), legacyStorageKey)).toBeNull();
  await page.getByRole('button', { name: 'Copy comparison settings' }).click();
  await expect(runButton).toBeEnabled();
  expect(posts).toBe(0);
});

test('preserves an unresolved submission key when a retry receives 401 or 403', async ({
  page,
}) => {
  const admitted = comparisonRun(runId, privatePrompt);
  const submissionContext = recoveryContext(
    {
      authenticated: true,
      workspaceId: 'private-test',
      recoveryScope: 'fixture-authority',
      scopes: ['read', 'generate'],
    },
    'comparison',
    'text-to-image',
  )!;
  const submissionStorageKey = recoveryKey(submissionContext, 'comparison-submission');
  const keys: string[] = [];
  let lookupAvailable = false;
  let attempts = 0;

  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'private-test',
        recoveryScope: 'fixture-authority',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/v1/comparisons/lookup**', (route) => {
    const key = new URL(route.request().url()).searchParams.get('idempotencyKey') ?? '';
    expect(key).toBe(keys[0]);
    return lookupAvailable
      ? route.fulfill({ json: admitted })
      : route.fulfill({
          status: 404,
          json: { error: { code: 'comparison_not_found', message: 'Not yet visible.' } },
        });
  });
  await page.route('**/v1/comparisons', (route) => {
    if (route.request().method() === 'POST') {
      attempts += 1;
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (attempts === 1) {
        return route.fulfill({ status: 503, json: { error: 'Lost first submission response.' } });
      }
      return route.fulfill({
        status: 401,
        json: { error: { code: 'unauthorized', message: 'Session expired during replay.' } },
      });
    }
    return route.fulfill({ json: { data: [] } });
  });

  await page.goto('/playground/compare');
  const prompt = workspacePrompt(page);
  const runButton = page.getByRole('button', { name: 'Run comparison', exact: true });
  const recover = page.getByRole('button', { name: 'Recover original comparison' });
  const retry = page.getByRole('button', { name: 'Retry original submission' });

  await prompt.fill(privatePrompt);
  await runButton.click();
  await expect(page.locator('.error-notice[role="alert"]')).toContainText(
    'Submission could not be confirmed',
  );
  await recover.click();
  await expect(retry).toBeEnabled();
  await retry.click();

  await expect(page.locator('.error-notice[role="alert"]')).toContainText(
    'The original submission key was preserved',
  );
  await expect(runButton).toBeDisabled();
  await expect(retry).toBeDisabled();
  const savedAfterReject = await page.evaluate(
    (key) => sessionStorage.getItem(key),
    submissionStorageKey,
  );
  expect(savedAfterReject).toContain(keys[0]!);
  expect(keys).toEqual([keys[0], keys[0]]);

  lookupAvailable = true;
  await recover.click();
  await expect(page.getByRole('heading', { name: 'One comparison run' })).toBeVisible();
  expect(
    await page.evaluate((key) => sessionStorage.getItem(key), submissionStorageKey),
  ).toBeNull();
  expect(keys).toHaveLength(2);
});

test('comparison 402 free-offer CTA transfers a clean managed draft and overrides a previously saved BYOK draft', async ({
  page,
}) => {
  const freeModelId = 'kling/kling-image-4.0';
  const freeRouteId = 'kling-ap-southeast-1/kling-kling-image-4.0';
  const session = {
    authenticated: true,
    workspaceId: 'private-test',
    recoveryScope: 'fixture-authority',
    scopes: ['read', 'generate'],
  };
  const klingContext = recoveryContext(session, freeModelId, 'text-to-image')!;
  const klingDraftKey = recoveryKey(klingContext, 'draft');
  const staleByokDraft = {
    modelId: freeModelId,
    operation: 'text-to-image',
    routeId: freeRouteId,
    billing: 'byok',
    routing: { preference: 'cost', fallback: true },
    input: { prompt: 'Stale BYOK draft prompt that must not survive.', count: 1 },
  };

  await page.route('**/api/session', (route) => route.fulfill({ json: session }));
  await page.route('**/api/connections', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
  );
  await page.route('**/api/promotions', (route) =>
    route.fulfill({
      json: { data: { enabled: false, authenticated: true, promotions: [], banner: null } },
    }),
  );
  await page.route('**/v1/comparisons', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 402,
        json: {
          error: {
            code: 'insufficient_balance',
            message:
              'This request needs credit. This workspace has 2 free Kling Image 4.0 generations left, only on the official Kling AI route.',
            freeOffer: {
              modelId: freeModelId,
              operation: 'text-to-image',
              routeId: freeRouteId,
              remainingFreeUnits: 2,
            },
          },
        },
      });
    }
    return route.fulfill({ json: { data: [] } });
  });

  const submittedPayloads: Array<Record<string, unknown>> = [];
  await page.route('**/api/generations', (route) => {
    submittedPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({
      status: 202,
      json: {
        id: '8c12a1d0-6f35-46ec-880f-5b3f827c5e71',
        workspaceId: session.workspaceId,
        status: 'queued',
        routeId: freeRouteId,
        deploymentId: 'kling-ap-southeast-1',
        upstreamId: null,
        deliveryStatus: 'pending',
        outputs: [],
        reservedMicros: 0,
        settledMicros: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        error: null,
        attemptCount: 1,
        input: route.request().postDataJSON(),
      },
    });
  });

  await page.goto('/playground/compare');
  const prompt = workspacePrompt(page);
  await expect(prompt).toBeVisible();

  // Seed stale BYOK drafts in both sessionStorage and localStorage for Kling text-to-image.
  await page.evaluate(
    ({ key, value }) => {
      sessionStorage.setItem(key, JSON.stringify({ version: 1, namespace: key, value }));
      const backupKey = `${key}:backup`;
      localStorage.setItem(
        backupKey,
        JSON.stringify({
          version: 1,
          namespace: backupKey,
          expiresAt: Date.now() + 10 * 60_000,
          value,
        }),
      );
    },
    { key: klingDraftKey, value: staleByokDraft },
  );

  await prompt.fill('Handcrafted ceramic pitcher in soft window light.');
  await page.getByRole('button', { name: 'Run comparison', exact: true }).click();

  const cta = page.getByTestId('comparison-error-free-offer-cta');
  await expect(cta).toBeVisible();
  await expect(cta).toContainText('Switch to free Kling Image 4.0 (2 left)');
  await cta.click();

  await expect(page).toHaveURL(
    `/playground?model=${encodeURIComponent(freeModelId)}&operation=text-to-image&route=${encodeURIComponent(freeRouteId)}`,
  );
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(
    'Handcrafted ceramic pitcher in soft window light.',
  );
  await expect(page.getByText(/Switched to Kling Image 4\.0/i)).toBeVisible();

  // Generate must be enabled (not blocked by missing BYOK key) and submit as managed with fallback: false.
  const generateBtn = page.getByRole('button', { name: 'Generate', exact: true });
  await expect(generateBtn).toBeEnabled();
  await generateBtn.click();
  await expect.poll(() => submittedPayloads.length).toBe(1);
  expect(submittedPayloads[0]).toMatchObject({
    modelId: freeModelId,
    operation: 'text-to-image',
    routeId: freeRouteId,
    billing: 'managed',
    routing: expect.objectContaining({ fallback: false }),
    input: expect.objectContaining({
      prompt: 'Handcrafted ceramic pitcher in soft window light.',
    }),
  });
});
