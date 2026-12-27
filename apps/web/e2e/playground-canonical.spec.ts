import { expect, test, type Page } from '@playwright/test';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Job } from '@media-router/contracts';
import { expectPlaygroundOperation } from './playground-selector-helpers';

// Synthetic gateway only. No provider traffic, credentials, or actual billable jobs.
const modelId = 'alibaba/wan-3.0';
const routeId = 'alibaba/ap-southeast-1/wan-3.0';
const playground = `/playground?model=${encodeURIComponent(modelId)}&route=${encodeURIComponent(routeId)}`;
const imagePlayground = '/playground?model=openai%2Fgpt-image-2.5-flare';
const authorizedSession = {
  authenticated: true,
  workspaceId: 'fixture-workspace-a',
  recoveryScope: 'fixture-identity-a',
  scopes: ['read', 'generate'],
  oidcEnabled: false,
  byokDeploymentIds: [] as string[],
};

function job(
  input: GenerateInput,
  workspaceId = authorizedSession.workspaceId,
  id = 'fixture-job-a',
): Job {
  const selectedRoute =
    catalog.routes.find((route) => route.id === input.routeId) ??
    catalog.routes.find((route) => route.modelId === input.modelId)!;
  return {
    id,
    workspaceId,
    status: 'succeeded',
    input,
    routeId: selectedRoute.id,
    deploymentId: selectedRoute.deploymentId,
    upstreamId: null,
    outputs: [
      {
        url: 'https://owned.example/private/fixture-output.png',
        mediaType: 'image/png',
        fidelity: 'unverified',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    ],
    error: null,
    createdAt: '2026-11-04T00:00:00.000Z',
    updatedAt: '2026-11-04T00:00:00.000Z',
    reservedMicros: input.billing === 'byok' ? 0 : 10000,
    settledMicros: input.billing === 'byok' ? 0 : 10000,
    attemptCount: 1,
    deliveryStatus: 'available',
  };
}

async function gateway(
  page: Page,
  options: { authenticated?: boolean; timeoutFirst?: boolean; frozenSnapshot?: boolean } = {},
) {
  const submissions: { input: GenerateInput; key: string | undefined }[] = [];
  const reads: string[] = [];
  const lookups: (string | undefined)[] = [];
  let session = { ...authorizedSession, authenticated: options.authenticated ?? true };
  let submissionGate: Promise<void> | undefined;
  let submissionEntered: (() => void) | undefined;
  await page.route('**/api/session', async (route) => {
    if (route.request().method() === 'DELETE') session = { ...session, authenticated: false };
    await route.fulfill({ json: session });
  });
  await page.route('**/api/generations**', async (route) => {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON() as GenerateInput;
      submissions.push({ input, key: route.request().headers()['idempotency-key'] });
      submissionEntered?.();
      if (submissionGate) await submissionGate;
      if (options.timeoutFirst && submissions.length === 1) {
        await route.fulfill({
          status: 503,
          json: {
            error: 'Synthetic submission timeout. Acceptance is unknown; retry the saved request.',
          },
        });
      } else {
        const snapshot: GenerateInput = options.frozenSnapshot
          ? {
              ...input,
              input: { ...input.input, firstFrame: { assetKey: 'inputs/frozen-first-frame.png' } },
              routing: { ...input.routing, endpointRegions: ['ap-southeast-1'] },
            }
          : input;
        await route.fulfill({
          json: job(
            snapshot,
            session.workspaceId,
            submissions.length > 1 ? 'fixture-job-b' : 'fixture-job-a',
          ),
        });
      }
    } else {
      const url = route.request().url();
      reads.push(url);
      const lookup = url.endsWith('/api/generations/lookup');
      const key = route.request().headers()['idempotency-key'];
      if (lookup) lookups.push(key);
      const last = lookup
        ? submissions.find((entry) => entry.key === key)?.input
        : submissions.at(-1)?.input;
      await route.fulfill({
        status: last ? 200 : 404,
        json: last ? job(last, session.workspaceId) : { error: 'No fixture job.' },
      });
    }
  });
  await page.route('https://owned.example/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZrJQAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
  return {
    submissions,
    reads,
    lookups,
    switchIdentity(identity: string, workspaceId = 'fixture-workspace-b') {
      session = { ...authorizedSession, workspaceId, recoveryScope: identity };
    },
    delaySubmission() {
      let release!: () => void;
      submissionGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        submissionEntered = resolve;
      });
      return { release, entered };
    },
  };
}

async function jsonEditor(page: Page) {
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  return page.getByRole('textbox', { name: 'Canonical request JSON', exact: true });
}

async function applyJson(page: Page, request: GenerateInput) {
  const editor = await jsonEditor(page);
  await editor.fill(JSON.stringify(request, null, 2));
  await page.getByRole('button', { name: 'Apply JSON', exact: true }).click();
}

async function exportedRequest(page: Page): Promise<GenerateInput> {
  const apiTab = page.getByRole('tab', { name: 'MCP & API', exact: true });
  const playgroundTab = page.getByRole('tab', { name: 'Playground', exact: true });
  await apiTab.click();
  const codeTabs = page.getByTestId('playground-code-tabs');
  await codeTabs.getByRole('tab', { name: 'Request JSON', exact: true }).click();
  const content = await codeTabs.locator('pre code').innerText();
  await playgroundTab.click();
  return JSON.parse(content) as GenerateInput;
}

const videoRequest: GenerateInput = {
  modelId,
  operation: 'image-to-video',
  input: {
    firstFrame: { url: 'https://assets.example/first.png' },
    lastFrame: { url: 'https://assets.example/last.png' },
    resolution: '720p',
    duration: 5,
    aspectRatio: '16:9',
    seed: 42,
    audio: false,
    watermark: false,
  },
  routeId,
  billing: 'managed',
  maxCostMicros: 2000000,
};

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${viewport.name}: canonical JSON/form parity keeps explicit model options and regional pin`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const stub = await gateway(page);
    await page.goto(playground);
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await applyJson(page, videoRequest);
    await page.getByRole('button', { name: 'Form', exact: true }).click();
    await expectPlaygroundOperation(page, 'image-to-video');
    await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(routeId);
    const exported = await exportedRequest(page);
    expect(exported).toEqual(videoRequest);
    await expect(page.getByRole('button', { name: /quote/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
    expect(stub.submissions).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    await page.screenshot({
      path: test.info().outputPath(`canonical-parity-${viewport.name}.png`),
      fullPage: true,
    });
  });
}

test('invalid JSON import is atomic and valid advanced image settings survive form edits', async ({
  page,
}) => {
  const stub = await gateway(page);
  await page.goto(imagePlayground);
  const request: GenerateInput = {
    modelId: 'openai/gpt-image-2.5-flare',
    operation: 'text-to-image',
    input: {
      prompt: 'A private paper garden.',
      resolution: '1K',
      aspectRatio: '1:1',
      quality: 'high',
      count: 3,
      outputFormat: 'png',
      background: 'transparent',
    },
    billing: 'managed',
    maxCostMicros: 1500000,
  };
  await applyJson(page, request);
  const editor = await jsonEditor(page);
  await editor.fill('{ "modelId": "openai/gpt-image-2.5-flare", "input":');
  await page.getByRole('button', { name: 'Apply JSON', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Generation workspace' }).getByRole('alert'),
  ).toContainText(/JSON|valid|parse|unexpected/i);
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(
    request.input.prompt!,
  );
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  await page.getByRole('button', { name: 'Discard JSON edits', exact: true }).click();
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('A revised private paper garden.');
  const exported = await exportedRequest(page);
  expect(exported).toEqual({
    ...request,
    input: { ...request.input, prompt: 'A revised private paper garden.' },
  });
  expect(stub.submissions).toEqual([]);
});

test('submission timeout and reload retain the immutable idempotency key', async ({ page }) => {
  const stub = await gateway(page, { timeoutFirst: true });
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('The same private request survives a timeout.');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Generation workspace' }).getByRole('alert'),
  ).toContainText('Synthetic submission timeout');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(
    'The same private request survives a timeout.',
  );
  await page.getByRole('button', { name: 'Recover same request', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();
  expect(stub.submissions).toHaveLength(1);
  expect(stub.submissions[0]!.key).toBeTruthy();
  expect(stub.lookups).toEqual([stub.submissions[0]!.key]);
});

test('logout clears private inputs and outputs and a different identity cannot restore them', async ({
  page,
}) => {
  const stub = await gateway(page);
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('Workspace A private idea.');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();
  await expect(page.getByAltText('Generated output', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toHaveCount(0);
  await expect(page.getByAltText('Generated output', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('');
  stub.switchIdentity('fixture-identity-b');
  await page.reload();
  await expect(page.getByText('Connected to', { exact: false })).toContainText(
    'fixture-workspace-b',
  );
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('');
  await expect(page.getByText('fixture-job-a', { exact: true })).toHaveCount(0);
});

test('unattributed model-only browser keys are retired without restoring private data', async ({
  page,
}) => {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      'opengen:draft:alibaba/wan-3.0',
      JSON.stringify({ prompt: 'Unsafe legacy private prompt.' }),
    );
    sessionStorage.setItem('media-router:job:alibaba/wan-3.0', 'foreign-old-job');
    sessionStorage.setItem(
      'media-router:submission:alibaba/wan-3.0',
      JSON.stringify({ key: 'foreign-key', fingerprint: '{}' }),
    );
  });
  const stub = await gateway(page);
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(page.getByText('Connected to', { exact: false })).toContainText(
    'fixture-workspace-a',
  );
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('');
  expect(
    await page.evaluate(() => [
      sessionStorage.getItem('opengen:draft:alibaba/wan-3.0'),
      sessionStorage.getItem('media-router:job:alibaba/wan-3.0'),
      sessionStorage.getItem('media-router:submission:alibaba/wan-3.0'),
    ]),
  ).toEqual([null, null, null]);
  expect(stub.reads).toEqual([]);
  expect(stub.submissions).toEqual([]);
});

test('late submission response cannot restore private output after logout', async ({ page }) => {
  const stub = await gateway(page);
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('A private pending request.');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  const delayed = stub.delaySubmission();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await delayed.entered;
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  const received = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/generations') && response.request().method() === 'POST',
  );
  delayed.release();
  await received;
  await expect(page.getByText('fixture-job-a', { exact: true })).toHaveCount(0);
  await expect(page.getByAltText('Generated output', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('');
  expect(stub.submissions).toHaveLength(1);
});

test('another authorized identity in the same workspace cannot restore a private tab draft', async ({
  page,
}) => {
  const stub = await gateway(page);
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('Private to the original browser identity.');
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(sessionStorage).some(
          (key) =>
            key.startsWith('opengen.playground.v1:') &&
            sessionStorage.getItem(key)?.includes('Private to the original browser identity.'),
        ),
      ),
    )
    .toBe(true);
  stub.switchIdentity('fixture-identity-b', authorizedSession.workspaceId);
  await page.reload();
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('');
  expect(stub.submissions).toEqual([]);
  expect(stub.reads).toEqual([]);
});

test('copying existing job settings restores a form without another submission', async ({
  page,
}) => {
  const stub = await gateway(page);
  await page.goto(playground);
  await applyJson(page, videoRequest);
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Copy settings to form', exact: true }).click();
  await expect(
    page.getByText('Job settings copied to this draft. Review settings before generating.', {
      exact: true,
    }),
  ).toBeVisible();
  expect(await exportedRequest(page)).toEqual(videoRequest);
  expect(stub.submissions).toHaveLength(1);
});

test('a private result survives a new draft and preparing a new attempt uses a new idempotency key', async ({
  page,
}) => {
  const stub = await gateway(page, { frozenSnapshot: true });
  await page.goto(playground);
  await applyJson(page, videoRequest);
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await prompt.fill('Original private render.');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();

  await prompt.fill('Edited private draft.');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Response JSON', exact: true }).click();
  const response = page.getByLabel('Private response JSON', { exact: true });
  await expect(response).toContainText('Original private render.');
  await expect(response).not.toContainText('owned.example');
  await expect(response).not.toContainText('Edited private draft.');

  await page.getByRole('button', { name: 'Prepare a new attempt', exact: true }).click();
  await expect(prompt).toHaveValue('Original private render.');
  const generate = page.getByRole('button', { name: 'Generate new attempt', exact: true });
  await expect(generate).toBeEnabled();
  expect(stub.submissions).toHaveLength(1);
  await generate.click();
  await expect(page.getByText('fixture-job-b', { exact: true })).toBeVisible();
  expect(stub.submissions).toHaveLength(2);
  expect(stub.submissions[1]?.input).toMatchObject({
    input: {
      prompt: 'Original private render.',
      firstFrame: { assetKey: 'inputs/frozen-first-frame.png' },
    },
    routing: { endpointRegions: ['ap-southeast-1'] },
  });
  expect(stub.submissions[1]?.key).not.toBe(stub.submissions[0]?.key);
});

async function submitImageFixture(page: Page) {
  await page.goto(imagePlayground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Pay with', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Owned continuation job ID')).toHaveCount(0);
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('A private studio still life.');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();
  const reuseRole = page.getByRole('combobox', { name: 'Reuse output as', exact: true });
  await expect(reuseRole).toBeVisible();
  await reuseRole.selectOption({ label: 'image-edit · image reference' });
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${viewport.name}: owned output reuse registers an input with private lineage without regenerating`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const stub = await gateway(page);
    const registrations: { body: unknown; key: string | undefined }[] = [];
    await page.route('**/api/assets', async (route) => {
      registrations.push({
        body: route.request().postDataJSON(),
        key: route.request().headers()['idempotency-key'],
      });
      await route.fulfill({
        json: {
          assetKey: 'inputs/fixture-reused.png',
          state: 'ready',
          mediaType: 'image/png',
          expiresAt: null,
          deletionPending: false,
        },
      });
    });
    await submitImageFixture(page);
    await page.getByRole('button', { name: 'Use output as input', exact: true }).click();
    await expectPlaygroundOperation(page, 'image-edit');
    const reuseConfirmation = page
      .getByRole('status')
      .filter({ hasText: 'Private parent job fixture-job-a, output 1.' });
    await expect(reuseConfirmation).toBeVisible();
    await expect(reuseConfirmation).toContainText('Settings restored; review before generating.');
    const request = await exportedRequest(page);
    expect(request.input.references).toEqual([
      { type: 'image', asset: { assetKey: 'inputs/fixture-reused.png' } },
    ]);
    expect(JSON.stringify(request.input)).not.toContain('owned.example');
    expect(JSON.stringify(request.input)).not.toContain('storageKey');
    expect(registrations).toHaveLength(1);
    expect(registrations[0]!.body).toEqual({
      source: 'job_output',
      sourceJobId: 'fixture-job-a',
      outputIndex: 0,
    });
    expect(registrations[0]!.key).toMatch(/^browser-reuse-[a-f0-9]{64}$/);
    expect(stub.submissions).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    await page.screenshot({
      path: test.info().outputPath(`owned-reuse-${viewport.name}.png`),
      fullPage: true,
    });
  });
}

for (const state of ['expired', 'deleted'] as const) {
  test(`${state} owned reuse leaves the original request intact`, async ({ page }) => {
    const stub = await gateway(page);
    await page.route('**/api/assets', (route) =>
      route.fulfill({
        json: {
          assetKey: 'inputs/unusable.png',
          state,
          mediaType: 'image/png',
          expiresAt: state === 'expired' ? '2020-01-01T00:00:00.000Z' : null,
          deletionPending: state === 'deleted',
        },
      }),
    );
    await submitImageFixture(page);
    const original = await exportedRequest(page);
    await page.getByRole('button', { name: 'Use output as input', exact: true }).click();
    await expect(
      page.getByRole('region', { name: 'Generation workspace' }).getByRole('alert'),
    ).toContainText(`Owned input is ${state}`);
    expect(await exportedRequest(page)).toEqual(original);
    await expectPlaygroundOperation(page, 'text-to-image');
    expect(stub.submissions).toHaveLength(1);
  });
}

test('same-operation owned reuse retains a pinned route that conflicts with draft region filters', async ({
  page,
}) => {
  const stub = await gateway(page);
  const registrations: unknown[] = [];
  await page.route('**/api/assets', (route) => {
    registrations.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        assetKey: 'inputs/fixture-pinned-frame.png',
        state: 'ready',
        mediaType: 'image/png',
        expiresAt: null,
        deletionPending: false,
      },
    });
  });
  await page.goto(playground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await applyJson(page, videoRequest);
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();

  const routing = { endpointRegions: ['eu-central-1'], fallback: false };
  await applyJson(page, { ...videoRequest, routing });
  await page
    .getByRole('combobox', { name: 'Reuse output as', exact: true })
    .selectOption({ label: 'image-to-video · first frame' });
  await page.getByRole('button', { name: 'Use output as input', exact: true }).click();
  await expect(
    page.getByRole('textbox', { name: 'First frame owned input key', exact: true }),
  ).toHaveValue('inputs/fixture-pinned-frame.png');
  await expect(page.getByRole('combobox', { name: 'Provider route', exact: true })).toHaveValue(
    routeId,
  );
  expect(await exportedRequest(page)).toMatchObject({
    modelId,
    operation: 'image-to-video',
    routeId,
    routing,
    input: { firstFrame: { assetKey: 'inputs/fixture-pinned-frame.png' } },
  });
  expect(registrations).toEqual([
    { source: 'job_output', sourceJobId: 'fixture-job-a', outputIndex: 0 },
  ]);
  expect(stub.submissions).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
});

test('foreign output reuse fails without replacing the current request or submitting work', async ({
  page,
}) => {
  const stub = await gateway(page);
  await page.route('**/api/assets', (route) =>
    route.fulfill({
      status: 403,
      json: { error: 'Owned output is unavailable in this workspace.' },
    }),
  );
  await submitImageFixture(page);
  const original = await exportedRequest(page);
  await page.getByRole('button', { name: 'Use output as input', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Generation workspace' }).getByRole('alert'),
  ).toContainText('Owned output is unavailable in this workspace.');
  expect(await exportedRequest(page)).toEqual(original);
  expect(stub.submissions).toHaveLength(1);
});

test('a private GPT Image output can prepare a Wan first-frame draft', async ({ page }) => {
  const stub = await gateway(page);
  await page.route('**/api/assets', (route) =>
    route.fulfill({
      json: {
        assetKey: 'inputs/fixture-wan-frame.png',
        state: 'ready',
        mediaType: 'image/png',
        expiresAt: null,
        deletionPending: false,
      },
    }),
  );
  await submitImageFixture(page);
  const routing: GenerateInput['routing'] = {
    providerIds: ['alibaba'],
    deploymentIds: ['alibaba-model-studio-ap-southeast-1'],
    endpointRegions: ['ap-southeast-1'],
    processingScopes: ['international'],
    fidelity: 'any',
    fallback: false,
  };
  await applyJson(page, { ...(await exportedRequest(page)), routing });
  await page
    .getByRole('combobox', { name: 'Destination model', exact: true })
    .selectOption(modelId);
  await page
    .getByRole('combobox', { name: 'Reuse output as', exact: true })
    .selectOption({ label: 'image-to-video · first frame' });
  await page
    .getByRole('combobox', { name: 'Destination provider route', exact: true })
    .selectOption(routeId);
  await page.getByRole('button', { name: 'Use output as input', exact: true }).click();
  await expectPlaygroundOperation(page, 'image-to-video');
  await expect(
    page.getByRole('textbox', { name: 'First frame owned input key', exact: true }),
  ).toHaveValue('inputs/fixture-wan-frame.png');
  await expect(page.getByText('fixture-job-a', { exact: true })).toBeVisible();
  expect(await exportedRequest(page)).toMatchObject({
    modelId,
    operation: 'image-to-video',
    routeId,
    routing,
    input: { firstFrame: { assetKey: 'inputs/fixture-wan-frame.png' } },
  });
  expect(page.url()).not.toContain('fixture-wan-frame');
  expect(stub.submissions).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
});

test('cross-model reuse cannot remove draft processing or fidelity requirements', async ({
  page,
}) => {
  const stub = await gateway(page);
  let registrations = 0;
  await page.route('**/api/assets', (route) => {
    registrations++;
    return route.fulfill({ status: 500, json: { error: 'Registration should remain disabled.' } });
  });
  await submitImageFixture(page);
  const defaultDraft = await exportedRequest(page);
  await page
    .getByRole('combobox', { name: 'Destination model', exact: true })
    .selectOption('alibaba/qwen-image-2.1-pro');
  await page
    .getByRole('combobox', { name: 'Reuse output as', exact: true })
    .selectOption({ label: 'image-edit · image reference' });
  await expect(
    page.getByRole('button', { name: 'Use output as input', exact: true }),
  ).toBeDisabled();
  await expect(page.getByText('No destination route satisfies', { exact: false })).toBeVisible();
  expect(await exportedRequest(page)).toEqual(defaultDraft);
  const routing: GenerateInput['routing'] = {
    endpointRegions: ['ap-southeast-1'],
    processingRegions: ['ap-southeast-1'],
    processingScopes: ['international'],
    fidelity: 'native',
    fallback: false,
  };
  const original = { ...defaultDraft, routing };
  await applyJson(page, original);
  await page
    .getByRole('combobox', { name: 'Destination model', exact: true })
    .selectOption(modelId);
  await page
    .getByRole('combobox', { name: 'Reuse output as', exact: true })
    .selectOption({ label: 'image-to-video · first frame' });
  await expect(
    page.getByRole('button', { name: 'Use output as input', exact: true }),
  ).toBeDisabled();
  await expect(page.getByText('No destination route satisfies', { exact: false })).toBeVisible();
  expect(await exportedRequest(page)).toEqual(original);
  expect(registrations).toBe(0);
  expect(stub.submissions).toHaveLength(1);
});

test('phone uploads and pasted images append ordered, named private references', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stub = await gateway(page);
  let uploadCount = 0;
  await page.route('**/api/assets', (route) => {
    const key = `inputs/fixture-reference-${++uploadCount}.png`;
    return route.fulfill({
      json: { key, uploadUrl: `https://upload.example/${key}`, headers: {} },
    });
  });
  await page.route('https://upload.example/**', (route) => route.fulfill({ status: 200 }));
  await page.route('**/api/assets/complete', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        assetKey: route.request().postDataJSON().key,
        expiresAt: null,
        deletionPending: false,
      },
    }),
  );
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare&operation=image-edit');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('Edit these private references.');
  const upload = page.getByLabel('Upload new reference image', { exact: true });
  await upload.setInputFiles({
    name: 'first-reference.png',
    mimeType: 'image/png',
    buffer: Buffer.from('fixture'),
  });
  await expect(page.getByText('first-reference.png', { exact: true })).toBeVisible();
  await upload.evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(['fixture'], 'pasted-reference.png', { type: 'image/png' }));
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }));
  });
  await expect(page.getByText('pasted-reference.png', { exact: true })).toBeVisible();
  expect((await exportedRequest(page)).input.references).toEqual([
    { type: 'image', asset: { assetKey: 'inputs/fixture-reference-1.png' } },
    { type: 'image', asset: { assetKey: 'inputs/fixture-reference-2.png' } },
  ]);
  expect(stub.submissions).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('operation picker and asset shortcuts protect pending JSON and structured edits', async ({
  page,
}) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: authorizedSession }));
  await page.route('**/v1/generations', (route) => route.abort());
  await page.goto(imagePlayground);
  const picker = page.locator('button[data-operation="image-edit"]');
  const shortcut = page
    .getByRole('group', { name: 'Add assets' })
    .getByRole('button', { name: /Edit/ });
  const editor = await jsonEditor(page);
  const pending = '{ "modelId": "openai/gpt-image-2.5-flare", "input":';
  await editor.fill(pending);
  await picker.click();
  await expectPlaygroundOperation(page, 'text-to-image');
  await expect(
    page.getByText('Apply or discard your JSON edits before switching operations.'),
  ).toBeVisible();
  await expect(editor).toHaveValue(pending);
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await shortcut.click();
  await expectPlaygroundOperation(page, 'text-to-image');
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  await expect(editor).toHaveValue(pending);
  await page.getByRole('button', { name: 'Discard JSON edits' }).click();
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await page
    .locator('details')
    .filter({ hasText: 'Additional settings' })
    .locator('summary')
    .click();
  const width = page.getByRole('spinbutton', { name: 'Width (px)', exact: true });
  await width.fill('1024');
  for (const action of [shortcut, picker]) {
    await action.click();
    await expectPlaygroundOperation(page, 'text-to-image');
    await expect(
      page.getByText('Apply or discard the structured field edits before switching operations.'),
    ).toBeVisible();
    await expect(width).toHaveValue('1024');
  }
  await page.getByRole('button', { name: 'Discard edit', exact: true }).click();
  await shortcut.click();
  await expectPlaygroundOperation(page, 'image-edit');
});

test('members without connections:write can select configured BYOK and pending structured edits survive tab switches', async ({
  page,
}) => {
  const submissions: GenerateInput[] = [];
  let sessionBody: Record<string, unknown> = {
    authenticated: true,
    workspaceId: 'fixture-workspace-member',
    recoveryScope: 'fixture-member-identity',
    scopes: ['read', 'generate'],
    oidcEnabled: false,
    byokDeploymentIds: ['openai-undisclosed'],
  };
  await page.route('**/api/session', (route) => route.fulfill({ json: sessionBody }));
  await page.route('**/api/generations', async (route) => {
    const input = route.request().postDataJSON() as GenerateInput;
    submissions.push(input);
    await route.fulfill({ json: job(input, 'fixture-workspace-member') });
  });

  await page.goto(imagePlayground);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('Member BYOK studio still life.');

  // Non-admin member without connections:write can still pick BYOK when session reports a configured deployment.
  await page.locator('details').filter({ hasText: 'Routing & billing' }).locator('summary').click();
  await page.getByRole('combobox', { name: 'Pay with', exact: true }).selectOption('byok');

  // Pending structured field edits must survive switching to API & Agent and back without falsely enabling Generate.
  await page
    .locator('details')
    .filter({ hasText: 'Additional settings' })
    .locator('summary')
    .click();
  const widthInput = page.getByRole('spinbutton', { name: 'Width (px)', exact: true });
  await widthInput.fill('1024');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();

  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await expect(page.getByTestId('playground-code-tabs')).toContainText(
    'Apply or discard the structured field edits before continuing.',
  );
  await page.getByRole('tab', { name: 'Playground', exact: true }).click();
  await expect(widthInput).toHaveValue('1024');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();

  await page.getByRole('button', { name: 'Discard edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]?.billing).toBe('byok');

  // When a server omits byokDeploymentIds and the member lacks connections:write, do not assume BYOK is unavailable.
  sessionBody = {
    authenticated: true,
    workspaceId: 'fixture-workspace-legacy',
    recoveryScope: 'fixture-legacy-identity',
    scopes: ['read', 'generate'],
    oidcEnabled: false,
  };
  await page.reload();
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page.locator('details').filter({ hasText: 'Routing & billing' }).locator('summary').click();
  await expect(page.getByRole('combobox', { name: 'Pay with', exact: true })).toBeVisible();
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${viewport.name}: Seedance 2.5 surfaces asset-mode shortcuts and clickable per-type reference tags`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.route('**/api/session', (route) => route.fulfill({ json: authorizedSession }));
    await page.goto(
      `/playground?model=${encodeURIComponent('bytedance/seedance-2.5')}&operation=text-to-video`,
    );
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await expectPlaygroundOperation(page, 'text-to-video');

    const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
    await prompt.fill('Follow the subject walking into frame.');

    const addAssets = page.getByRole('group', { name: 'Add assets' });
    await expect(addAssets.getByRole('button', { name: '+ First / last frame' })).toBeVisible();
    await expect(
      addAssets.getByRole('button', { name: '+ References · image/video/audio' }),
    ).toBeVisible();
    await addAssets.getByRole('button', { name: '+ References · image/video/audio' }).click();

    await expectPlaygroundOperation(page, 'reference-to-video');
    await expect(prompt).toHaveValue('Follow the subject walking into frame.');
    await expect(page.getByRole('group', { name: 'Add assets' })).toHaveCount(0);
    await expect(page.getByText('@Image1, @Video1, @Audio1')).toBeVisible();

    await page.getByRole('button', { name: '+ Add image URL', exact: true }).click();
    await page.getByRole('button', { name: '+ Add video URL', exact: true }).click();
    await page.getByRole('button', { name: '+ Add image URL', exact: true }).click();
    await page.getByRole('button', { name: '+ Add audio URL', exact: true }).click();

    const refPromptGroup = page.getByRole('group', { name: 'Insert reference tag into prompt' });
    await expect(refPromptGroup.getByRole('button')).toHaveText([
      '@Image1',
      '@Video1',
      '@Image2',
      '@Audio1',
    ]);
    await expect(
      page.getByRole('button', { name: 'Insert @Video1 in prompt', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Insert @Image2 in prompt', exact: true }),
    ).toBeVisible();

    await refPromptGroup.getByRole('button', { name: '@Image1', exact: true }).click();
    await expect(prompt).toHaveValue('Follow the subject walking into frame. @Image1');
    await expect(
      refPromptGroup.getByRole('button', { name: '@Image1', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      refPromptGroup.getByRole('button', { name: '@Video1', exact: true }),
    ).toHaveAttribute('aria-pressed', 'false');

    await page.getByRole('button', { name: 'Insert @Video1 in prompt', exact: true }).click();
    await expect(prompt).toHaveValue('Follow the subject walking into frame. @Image1 @Video1');
    await expect(
      refPromptGroup.getByRole('button', { name: '@Video1', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
  });
}

test('Kling and Google Omni keep reference prompt tags accurate with frames, source video, and Smart routing', async ({
  page,
}) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: authorizedSession }));

  // Native Kling with firstFrame assigns Image1 to the frame and @Image2 to the first image reference.
  const klingNativeRoute = catalog.routes.find(
    (route) => route.modelId === 'kling/kling-4.0' && route.adapter === 'kling',
  )!;
  await Promise.all([
    page.waitForResponse('**/api/session'),
    page.goto(
      `/playground?model=${encodeURIComponent('kling/kling-4.0')}&operation=reference-to-video&route=${encodeURIComponent(klingNativeRoute.id)}`,
    ),
  ]);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Provider route', exact: true })).toHaveValue(
    klingNativeRoute.id,
  );
  await expect(page.locator('[data-operation="reference-to-video"]')).toHaveAccessibleName(
    'References',
  );
  await page.locator('[data-operation-help="reference-to-video"]').click();
  await expect(page.getByRole('dialog')).toContainText('First frame');
  await page.keyboard.press('Escape');
  await page
    .getByRole('textbox', { name: 'First frame URL', exact: false })
    .fill('https://media.example.com/first.png');
  await page.getByRole('button', { name: '+ Add image URL', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Insert @Image2 in prompt', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Insert @Image1 in prompt', exact: true }),
  ).toHaveCount(0);

  // Under Smart routing on Kling with a firstFrame, do not insert an ambiguous @Image1/@Image2 tag.
  await page.getByRole('combobox', { name: 'Provider route', exact: true }).selectOption('auto');
  await expect(page.getByRole('button', { name: /Insert @Image\d+ in prompt/ })).toHaveCount(0);
  await expect(page.getByText(/Pin a provider route to insert exact prompt tags/i)).toBeVisible();

  // Under Smart routing on Google Omni with firstFrame, emit <IMAGE_REF_0> rather than @Image1.
  // Google combines a frame with references only for image-to-video.
  await Promise.all([
    page.waitForResponse('**/api/session'),
    page.goto(
      `/playground?model=${encodeURIComponent('google/gemini-omni-1.2-flash')}&operation=image-to-video`,
    ),
  ]);
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expectPlaygroundOperation(page, 'image-to-video');
  await page
    .getByRole('textbox', { name: 'First frame URL', exact: false })
    .fill('https://media.example.com/first.png');
  await page.getByRole('button', { name: '+ Add image URL', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Insert <IMAGE_REF_0> in prompt', exact: true }),
  ).toBeVisible();
});

test('a cold signed-in visit keeps the welcome prompt until a saved draft takes precedence', async ({
  page,
}) => {
  await gateway(page);
  await page.goto('/playground');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  const prompt = page.locator('textarea[name="prompt"]');
  await expect(prompt).toHaveValue(/Kyoto ceramics/);
  await prompt.fill('A saved workspace draft');
  await page.reload();
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await expect(prompt).toHaveValue('A saved workspace draft');
});

test('a pinned operation switch keeps the stricter current or recovered spending cap', async ({
  page,
}) => {
  const stub = await gateway(page);
  await page.goto(playground);
  const cap = page.getByLabel('Maximum spend, USD', { exact: true });
  await applyJson(page, videoRequest);
  await page.getByRole('button', { name: 'Form', exact: true }).click();
  await page.locator('[data-operation="text-to-video"]').click();
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(routeId);
  await expect(cap).toHaveValue('2');
  await expect(cap).toBeVisible();
  await cap.fill('1.23');
  await page.locator('[data-operation="image-to-video"]').click();
  await expect(page.getByText(/Your private draft was restored/)).toBeVisible();
  await expect(cap).toHaveValue('1.23');
  expect(await exportedRequest(page)).toMatchObject({
    routeId,
    maxCostMicros: 1230000,
    input: { firstFrame: videoRequest.input.firstFrame },
  });
  expect(stub.submissions).toEqual([]);
});

test('a delayed cancellation cannot replace the job now selected in History', async ({ page }) => {
  await gateway(page);
  const queued: Job = { ...job(videoRequest), status: 'queued', outputs: [] };
  const other: Job = {
    ...job(videoRequest, authorizedSession.workspaceId, 'other-job'),
    outputs: [],
  };
  await page.route('**/api/generations?**', (route) => route.fulfill({ json: [queued, other] }));
  await page.route('**/api/generations/fixture-job-a', (route) => route.fulfill({ json: queued }));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/generations/fixture-job-a/cancel', async (route) => {
    await gate;
    await route.fulfill({ json: { ...queued, status: 'cancelled' } });
  });
  await page.goto(playground);
  const history = page.getByRole('button', { name: 'History', exact: true });
  await history.click();
  const open = page.getByRole('button', { name: 'Open job', exact: true });
  await open.first().click();
  const received = page.waitForRequest('**/fixture-job-a/cancel');
  await page.getByRole('button', { name: 'Cancel queued generation' }).click();
  await received;
  await history.click();
  await open.nth(1).click();
  const receipt = page.locator('.job-id');
  await expect(receipt).toHaveText(other.id);
  const completed = page.waitForResponse('**/fixture-job-a/cancel');
  release();
  await (await completed).finished();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(receipt).toHaveText(other.id);
});
