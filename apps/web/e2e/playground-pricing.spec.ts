import { expect, test, type Page } from '@playwright/test';
import { catalog } from '@media-router/catalog';
import type { GenerateInput, Job } from '@media-router/contracts';
import { playgroundHref } from '../app/links';
import {
  expectPlaygroundModel,
  expectPlaygroundOperation,
  selectPlaygroundModel,
} from './playground-selector-helpers';

const wanRouteId = 'alibaba/ap-southeast-1/wan-3.0';
const imageModelId = 'openai/gpt-image-2.5-flare';
const wanModelId = 'alibaba/wan-3.0';
const cookbookInput =
  'https://raw.githubusercontent.com/openai/openai-cookbook/d310dfa05d20fb653caa9c1c4b89ac1a4aeeeae4/images/output_images/billboard_gpt-image-2.png';

async function stubGateway(page: Page) {
  const submissions: GenerateInput[] = [];
  let generateFailure = false;
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'fixture-workspace',
        recoveryScope: 'fixture-identity',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/api/generations', (route) => {
    expect(route.request().method()).toBe('POST');
    if (generateFailure)
      return route.fulfill({
        status: 503,
        json: { error: 'Fixture generation gateway unavailable.' },
      });
    const input = route.request().postDataJSON() as GenerateInput;
    submissions.push(input);
    const selected =
      catalog.routes.find((entry) => entry.id === input.routeId) ??
      catalog.routes.find((entry) => entry.modelId === input.modelId)!;
    const result: Job = {
      id: 'fixture-approved-job',
      workspaceId: 'fixture-workspace',
      status: 'succeeded',
      input,
      routeId: selected.id,
      deploymentId: selected.deploymentId,
      upstreamId: null,
      outputs: [],
      error: null,
      createdAt: '2026-11-06T00:00:00Z',
      updatedAt: '2026-11-06T00:00:00Z',
      reservedMicros: 100_000,
      settledMicros: 100_000,
      attemptCount: 1,
      deliveryStatus: 'available',
    };
    return route.fulfill({ json: result });
  });
  return {
    submissions,
    failGenerate: () => {
      generateFailure = true;
    },
  };
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${viewport.name}: Wan pricing, direct generation, private result and public setup link`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const gateway = await stubGateway(page);
    await page.goto(playgroundHref(wanModelId, wanRouteId, 'image-to-video'));
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await expectPlaygroundOperation(page, 'image-to-video');
    const pricing = page.getByRole('region', { name: 'Wan 3.0 pricing' });
    const generate = page.getByRole('button', { name: 'Generate', exact: true });
    await expect(page.getByRole('button', { name: /quote/i })).toHaveCount(0);
    if (viewport.name === 'phone') {
      await expect(generate).toBeInViewport();
      await expect(page.getByRole('link', { name: 'Result', exact: true })).toHaveCount(0);
    }
    await expect(pricing).toContainText('$0.10 USD / output second · 720p');
    await expect(pricing).toContainText('Alibaba Cloud · Model Studio · SG');
    await pricing.locator('summary').first().click();
    await expect(pricing.getByRole('link', { name: 'Price source ↗' })).toHaveAttribute(
      'href',
      /wan3-0-video/,
    );
    await pricing.locator('summary').first().click();
    await expect(generate).toBeDisabled();

    const example = page
      .locator('details')
      .filter({ hasText: 'Animate a roadside billboard scene' });
    await example.locator('summary').click();
    await expect(example.locator('summary')).toContainText('Input example');
    await expect(example.getByRole('img')).toHaveCount(1);
    await expect(example.getByRole('img')).toHaveAttribute(
      'src',
      '/playground-examples/billboard-sunset.webp',
    );
    await expect(example.getByText('Published result', { exact: true })).toHaveCount(0);
    await expect(example.locator('video')).toHaveCount(0);
    await page.getByRole('button', { name: 'Load all example inputs' }).click();
    await expect(page.getByRole('textbox', { name: 'First frame URL', exact: false })).toHaveValue(
      cookbookInput,
    );
    await expect(page.getByRole('combobox', { name: 'Duration', exact: true })).toHaveValue('2');
    await expect(page.getByRole('combobox', { name: 'Resolution', exact: true })).toHaveValue(
      '480p',
    );
    await expect(page.getByRole('combobox', { name: 'Aspect ratio', exact: true })).toHaveValue('');
    await expect(pricing).toContainText('$0.05 USD / output second · 480p');
    expect(gateway.submissions).toEqual([]);
    await expect(generate).toBeEnabled();
    await example.locator('summary').click();
    const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
    await prompt.fill('Private fixture prompt');
    await page
      .getByRole('textbox', { name: 'First frame URL', exact: false })
      .fill('https://media.example/reference.png');
    await expect(page).toHaveURL(playgroundHref(wanModelId, wanRouteId, 'image-to-video'));
    await expect(generate).toBeEnabled();
    await pricing.focus();
    for (let step = 0; step < 8; step++) {
      await page.keyboard.press('Tab');
      if (await generate.evaluate((element) => element === document.activeElement)) break;
    }
    await expect(generate).toBeFocused();
    await expect(generate).toHaveCSS('outline-style', 'solid');
    await pricing.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`wan-pricing-${viewport.name}.png`) });
    await page.keyboard.press('Enter');
    const result = page.locator('#playground-result');
    if (viewport.name === 'phone') {
      // Generate opens the result. Back at the form, the bar still links to it.
      await expect(result).toBeFocused();
      await expect(result).toBeInViewport();
      await page
        .getByRole('group', { name: 'Studio pane' })
        .getByRole('button', { name: 'Input', exact: true })
        .click();
      const resultLink = page.getByRole('link', { name: 'Result · succeeded' });
      await expect(resultLink).toBeInViewport();
      await resultLink.click();
      await expect(result).toBeFocused();
    }
    await expect(result).toContainText('$0.10');
    expect(gateway.submissions).toHaveLength(1);
    expect(gateway.submissions[0]!.input).toMatchObject({
      duration: 2,
      resolution: '480p',
      count: 1,
      aspectRatio: 'source',
    });
    await prompt.fill('Changed private draft');
    await expect(generate).toBeEnabled();
    await expect(result).toContainText('$0.10');
    expect(gateway.submissions).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  });

  test(`${viewport.name}: GPT Image 2.5 Flare edit displays published tariffs and surfaces submission errors`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const gateway = await stubGateway(page);
    await page.goto(playgroundHref(imageModelId, undefined, 'image-edit'));
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await expectPlaygroundOperation(page, 'image-edit');
    const pricing = page.getByRole('region', { name: 'GPT Image 2.5 Flare pricing' });
    const generate = page.getByRole('button', { name: 'Generate', exact: true });
    await expect(page.getByRole('combobox', { name: 'Endpoint region' })).toHaveCount(0);
    await expect(page.getByLabel('Provider route', { exact: true }).locator('option')).toHaveText([
      'Smart routing',
      'OpenAI',
      'fal',
      'Pika',
      'Replicate',
      'Runway',
      'Atlas Cloud · GPT Image 2.5 Flare',
      'Atlas Cloud · GPT Image 2.5 Flare (Developer)',
    ]);
    await expect(
      page.getByRole('combobox', { name: 'Smart routing priority', exact: true }).locator('option'),
    ).toHaveText(['Lowest price', 'Fastest', 'Most reliable']);
    await pricing.locator('summary', { hasText: 'View 7 regional route prices' }).click();
    await expect(pricing).toContainText('≈$0.01 USD / output image · 1K');
    await expect(pricing).toContainText('$0.05 USD / output image · 1K');
    await expect(pricing).not.toContainText(/not disclosed/i);
    await expect(
      pricing.locator('li', { hasText: 'OpenAI' }).getByRole('link', { name: 'Price source ↗' }),
    ).toHaveAttribute('href', /models\/gpt-image-2\.5-flare$/);
    await pricing.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`gpt-edit-pricing-${viewport.name}.png`) });

    // An editing example brings its reference picture along.
    await page.goto(playgroundHref('google/nano-banana-3', undefined, 'image-edit'));
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    const example = page.locator('details').filter({ hasText: 'Billboard winter twilight edit' });
    await example.locator('summary').click();
    await expect(example.getByRole('img')).toHaveAttribute(
      'src',
      '/playground-examples/billboard-sunset.webp',
    );
    await page.getByRole('button', { name: 'Load all example inputs' }).click();
    await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(
      /crisp winter twilight with soft snowfall/,
    );
    await expect(page.getByRole('textbox', { name: 'Reference 1 URL', exact: false })).toHaveValue(
      cookbookInput,
    );
    gateway.failGenerate();
    await generate.click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Fixture generation gateway unavailable.' }),
    ).toBeVisible();
    expect(gateway.submissions).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  });
}

test('a region setup link restores operation and narrows routing without a pinned provider', async ({
  page,
}) => {
  await stubGateway(page);
  const href = playgroundHref(wanModelId, undefined, 'image-to-video', 'eu-central-1');
  await page.goto(href);
  await expectPlaygroundOperation(page, 'image-to-video');
  await expect(page.getByRole('combobox', { name: 'Endpoint region' })).toHaveValue('eu-central-1');
  await expect(page.getByRole('combobox', { name: 'Provider route' })).toHaveValue('auto');
  await expect(page.getByRole('region', { name: 'Wan 3.0 pricing' })).toContainText(
    'Alibaba Cloud · Model Studio · DE',
  );
  await page.reload();
  await expect(page).toHaveURL(href);
  await expect(page.getByRole('combobox', { name: 'Endpoint region' })).toHaveValue('eu-central-1');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  const changed = await page.evaluate(() => {
    let changed = 0;
    for (const key of Object.keys(sessionStorage)) {
      if (!key.endsWith(':draft')) continue;
      const record = JSON.parse(sessionStorage.getItem(key)!);
      record.value.routing = {
        ...record.value.routing,
        providerIds: ['fal'],
        deploymentIds: ['fal-undisclosed'],
      };
      sessionStorage.setItem(key, JSON.stringify(record));
      changed++;
    }
    return changed;
  });
  expect(changed).toBeGreaterThan(0);
  await page.reload();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const restored = JSON.parse(await page.getByLabel('Canonical request JSON').inputValue());
  expect(restored.routing.endpointRegions).toEqual(['eu-central-1']);
  expect(restored.routing.providerIds).toBeUndefined();
  expect(restored.routing.deploymentIds).toBeUndefined();
});

test('a Playground left open shows the new price when a supplier offer ends', async ({ page }) => {
  const gateway = await stubGateway(page);
  await page.clock.install({ time: new Date('2026-12-31T23:50:00Z') });
  await page.goto(
    playgroundHref('minimax/h3-lite', 'replicate-undisclosed/minimax-h3-lite', 'text-to-video'),
  );
  await expectPlaygroundOperation(page, 'text-to-video');
  const pricing = page.getByRole('region', { name: 'MiniMax H3 Lite pricing' });
  await expect(pricing).toContainText('$0.10');
  await page.clock.fastForward('11:00');
  await expect(pricing).toContainText('$0.20');
  await expect(pricing).not.toContainText('$0.10');
  expect(gateway.submissions).toEqual([]);
});

test('published pricing follows the current model provider exception in both directions', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await page.goto(playgroundHref(wanModelId, undefined, 'text-to-video'));
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Canonical request JSON', exact: true });
  const apply = page.getByRole('button', { name: 'Apply JSON', exact: true });
  const pricing = page.getByRole('region', { name: 'Wan 3.0 pricing' });
  await pricing.locator('summary').first().click();
  const request: GenerateInput = {
    modelId: wanModelId,
    operation: 'text-to-video',
    input: { prompt: 'A synthetic routing restriction fixture.', resolution: '720p', duration: 5 },
    routing: {
      endpointRegions: ['ap-southeast-1'],
      providerIds: ['openai'],
      modelProviderExceptions: [{ modelId: wanModelId, providerIds: ['alibaba'] }],
    },
    billing: 'managed',
    maxCostMicros: 2_000_000,
  };
  await editor.fill(JSON.stringify(request, null, 2));
  await apply.click();
  await expect(page.getByRole('combobox', { name: 'Provider route' })).toHaveValue('auto');
  await expect(pricing).toContainText('Alibaba Cloud · Model Studio · SG');
  await expect(pricing).toContainText('$0.10 USD / output second · 720p');
  await expect(pricing.getByRole('link', { name: 'Price source ↗' })).toHaveAttribute(
    'href',
    /wan3-0-video/,
  );

  request.routing = {
    endpointRegions: ['ap-southeast-1'],
    providerIds: ['alibaba'],
    modelProviderExceptions: [{ modelId: wanModelId, providerIds: ['openai'] }],
  };
  await editor.fill(JSON.stringify(request, null, 2));
  await apply.click();
  await expect(pricing).toContainText('Price unavailable for these settings');
  await expect(pricing).not.toContainText('Alibaba Cloud · Model Studio · SG');
  await expect(pricing.getByRole('link', { name: 'Price source ↗' })).toHaveCount(0);

  request.routing = {
    endpointRegions: ['ap-southeast-1'],
    providerIds: ['alibaba'],
    modelProviderExceptions: [{ modelId: imageModelId, providerIds: ['openai'] }],
  };
  await editor.fill(JSON.stringify(request, null, 2));
  await apply.click();
  await expect(pricing).toContainText('Alibaba Cloud · Model Studio · SG');
  await expect(pricing).toContainText('$0.10 USD / output second · 720p');
  await expect(pricing.getByRole('link', { name: 'Price source ↗' })).toHaveAttribute(
    'href',
    /wan3-0-video/,
  );
  expect(gateway.submissions).toEqual([]);
});

test('a pinned route cannot show a published price when its provider is excluded', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await page.goto(playgroundHref(wanModelId, wanRouteId, 'text-to-video'));
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  const pricing = page.getByRole('region', { name: 'Wan 3.0 pricing' });
  await expect(pricing).toContainText('$0.10 USD / output second · 720p');
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const request: GenerateInput = {
    modelId: wanModelId,
    operation: 'text-to-video',
    routeId: wanRouteId,
    input: { prompt: 'A synthetic pinned route fixture.', resolution: '720p', duration: 5 },
    routing: {
      providerIds: ['alibaba'],
      modelProviderExceptions: [{ modelId: wanModelId, providerIds: ['openai'] }],
    },
    billing: 'managed',
    maxCostMicros: 2_000_000,
  };
  await page
    .getByRole('textbox', { name: 'Canonical request JSON', exact: true })
    .fill(JSON.stringify(request, null, 2));
  await page.getByRole('button', { name: 'Apply JSON', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Provider route' })).toHaveValue(wanRouteId);
  await expect(pricing).toContainText('Price unavailable for these settings');
  await expect(pricing).not.toContainText('USD / output second');
  await expect(pricing.getByRole('link', { name: 'Price source ↗' })).toHaveCount(0);
  await expect(pricing.locator('summary', { hasText: 'regional route prices' })).toHaveCount(0);

  request.routing = { providerIds: ['alibaba'], endpointRegions: ['eu-central-1'] };
  await page
    .getByRole('textbox', { name: 'Canonical request JSON', exact: true })
    .fill(JSON.stringify(request, null, 2));
  await page.getByRole('button', { name: 'Apply JSON', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Provider route' })).toHaveValue(wanRouteId);
  await expect(pricing).toContainText('Price unavailable for these settings');
  await expect(pricing).not.toContainText('USD / output second');
  await expect(pricing.getByRole('link', { name: 'Price source ↗' })).toHaveCount(0);
  await expect(pricing.locator('summary', { hasText: 'regional route prices' })).toHaveCount(0);
  expect(gateway.submissions).toEqual([]);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${viewport.name}: GPT Image 2.5 Flare places Prompt above Cost & Readiness with starter chips and honest flagship examples`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const gateway = await stubGateway(page);
    await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare');
    await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
    await expectPlaygroundModel(page, imageModelId);
    await expectPlaygroundOperation(page, 'text-to-image');

    const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
    const pricing = page.getByRole('region', { name: 'GPT Image 2.5 Flare pricing' });
    const generate = page.getByRole('button', { name: 'Generate', exact: true });
    await expect(generate).toBeDisabled();

    const promptBox = await prompt.boundingBox();
    const pricingBox = await pricing.boundingBox();
    expect(promptBox).not.toBeNull();
    expect(pricingBox).not.toBeNull();
    expect(promptBox!.y).toBeLessThan(pricingBox!.y);

    const starterGroup = page.getByRole('group', { name: 'Starter prompts' });
    await starterGroup.getByRole('button', { name: 'Ceramic studio', exact: true }).click();
    await expect(prompt).toHaveValue(/stoneware teapot/i);
    await expect(generate).toBeEnabled();
    expect(gateway.submissions).toEqual([]);

    const imageExample = page
      .locator('details')
      .filter({ hasText: 'Architectural elevation blueprint card' });
    await imageExample.locator('summary').click();
    await expect(imageExample.locator('summary')).toContainText('Starter example');
    await expect(imageExample.getByRole('img')).toHaveCount(0);
    await expect(imageExample.locator('video')).toHaveCount(0);
    await imageExample.getByRole('button', { name: 'Use this prompt' }).click();
    await expect(prompt).toHaveValue(/axonometric illustration/i);
    await expect(generate).toBeEnabled();
    expect(gateway.submissions).toEqual([]);

    for (const target of [
      {
        modelId: 'bytedance/seedream-5.0-pro',
        title: 'Sunlit glass botanical conservatory',
        expectedPrompt: /botanical conservatory/i,
      },
      {
        modelId: 'bytedance/seedance-2.5',
        title: 'Misty coastal cliff road at sunrise',
        expectedPrompt: /coastal cliff road/i,
      },
      {
        modelId: 'kling/kling-4.0',
        title: 'Lantern-lit stone alley after rain',
        expectedPrompt: /lantern-lit stone alley/i,
      },
    ]) {
      await selectPlaygroundModel(page, target.modelId);
      const disclosure = page.locator('details').filter({ hasText: target.title });
      await disclosure.locator('summary').click();
      await expect(disclosure.getByRole('img')).toHaveCount(0);
      await expect(disclosure.locator('video')).toHaveCount(0);
      await disclosure.getByRole('button', { name: 'Use this prompt' }).click();
      await expect(prompt).toHaveValue(target.expectedPrompt);
      await expect(generate).toBeEnabled();
    }

    expect(gateway.submissions).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
  });
}

test('inline Add-Credit callout appears on $0.00 balance and after 402 insufficient_balance', async ({
  page,
}) => {
  let availableMicros = 0;
  let connections: { deployment_id: string; created_at: string }[] = [];
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'fixture-workspace',
        recoveryScope: 'fixture-identity',
        scopes: ['read', 'generate', 'connections:write'],
      },
    }),
  );
  await page.route('**/api/connections', (route) => route.fulfill({ json: { data: connections } }));
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros, reservedMicros: 0 } }),
  );
  await page.route('**/api/generations', (route) =>
    route.fulfill({
      status: 402,
      json: {
        error: {
          code: 'insufficient_balance',
          message: 'Workspace balance is insufficient for this reservation.',
        },
      },
    }),
  );

  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare');
  const isOss = process.env.OPENGEN_EDITION === 'oss';
  const expectedBillingHref = `/billing?topup=1&returnTo=${encodeURIComponent('/playground?model=openai%2Fgpt-image-2.5-flare&operation=text-to-image')}`;
  const creditCallout = page.getByTestId('playground-credit-callout');
  await expect(creditCallout).toBeVisible();
  await expect(creditCallout).toContainText('$0.00 available credit');
  if (isOss) {
    await expect(
      creditCallout.getByRole('link', { name: 'Configure provider keys (BYOK) →', exact: true }),
    ).toHaveAttribute('href', '/app/providers');
  } else {
    await expect(creditCallout.getByRole('button', { name: 'Pay $10', exact: true })).toBeVisible();
    await expect(
      creditCallout.getByRole('link', { name: 'Choose other amount', exact: true }),
    ).toHaveAttribute('href', expectedBillingHref);
    await expect(creditCallout).not.toContainText('BYOK');
  }

  // Without BYOK configured, Pay with and Owned continuation job ID stay hidden,
  // and the zero-credit callout does not point users to the hidden Pay with control.
  await expect(creditCallout).not.toContainText('Pay with');
  await page.locator('details').filter({ hasText: 'Routing & limits' }).locator('summary').click();
  await expect(page.getByRole('combobox', { name: 'Pay with', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Owned continuation job ID')).toHaveCount(0);

  // When a BYOK connection is configured for the model, Pay with appears and BYOK hides the managed credit callout.
  connections = [{ deployment_id: 'openai-undisclosed', created_at: '2026-11-29T00:00:00.000Z' }];
  await page.reload();
  await expect(creditCallout).toBeVisible();
  await expect(creditCallout).toContainText('Pay with');
  await page.locator('details').filter({ hasText: 'Routing & billing' }).locator('summary').click();
  await page.getByRole('combobox', { name: 'Pay with', exact: true }).selectOption('byok');
  await expect(creditCallout).toHaveCount(0);

  // Removing the connection preserves explicit BYOK selection, warns, and blocks submission
  // until the user explicitly switches Pay with back to OpenGen workspace credit.
  connections = [];
  availableMicros = 25_000;
  await page.reload();
  await expect(creditCallout).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Pay with', exact: true })).toHaveValue('byok');
  await expect(
    page.getByRole('alert').filter({ hasText: 'No saved provider connection is configured' }),
  ).toBeVisible();
  await page
    .getByRole('group', { name: 'Starter prompts' })
    .getByRole('button', { name: 'Ceramic studio', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
  await page.getByRole('combobox', { name: 'Pay with', exact: true }).selectOption('managed');
  await expect(page.getByRole('combobox', { name: 'Pay with', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(creditCallout).toBeVisible();
  await expect(creditCallout).toContainText('Insufficient workspace credit');
  if (isOss) {
    await expect(
      creditCallout.getByRole('link', { name: 'Configure provider keys (BYOK) →', exact: true }),
    ).toHaveAttribute('href', '/app/providers');
  } else {
    await expect(creditCallout.getByRole('button', { name: 'Pay $10', exact: true })).toBeVisible();
    await expect(
      creditCallout.getByRole('link', { name: 'Choose other amount', exact: true }),
    ).toHaveAttribute('href', expectedBillingHref);
    await expect(page.getByTestId('playground-error-quick-topup-cta')).toHaveText('Pay $10');
    await expect(page.getByTestId('playground-error-choose-amount-cta')).toHaveAttribute(
      'href',
      expectedBillingHref,
    );
    await expect(creditCallout).not.toContainText('BYOK');
  }
});

test('narrow mobile viewport wraps $0 credit actions and 402 error actions cleanly without horizontal overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const freeModelId = 'kling/kling-image-4.0';
  const freeRouteId = 'kling-ap-southeast-1/kling-kling-image-4.0';
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'fixture-workspace',
        recoveryScope: 'fixture-identity',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/api/connections', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
  );
  await page.route('**/api/promotions', (route) =>
    route.fulfill({
      json: {
        data: {
          enabled: true,
          authenticated: true,
          promotions: [],
          banner: {
            eyebrow: 'Free offer',
            headline: '2 free Kling Image 4.0 generations left',
            detail: 'Try Kling Image 4.0 at $0.',
            ctaLabel: 'Generate free',
            ctaHref: `/playground?model=${encodeURIComponent(freeModelId)}&operation=text-to-image&route=${encodeURIComponent(freeRouteId)}`,
            requiresSignUp: false,
            freeQuotaLimit: 2,
            freeRemainingUnits: 2,
          },
        },
      },
    }),
  );
  await page.route('**/api/generations', (route) =>
    route.fulfill({
      status: 402,
      json: {
        error: {
          code: 'insufficient_balance',
          message: 'Workspace balance is insufficient for this reservation.',
          freeOffer: {
            modelId: freeModelId,
            operation: 'text-to-image',
            routeId: freeRouteId,
            remainingFreeUnits: 2,
          },
        },
      },
    }),
  );

  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare&operation=text-to-image');
  const isOss = process.env.OPENGEN_EDITION === 'oss';
  const expectedBillingHref = `/billing?topup=1&returnTo=${encodeURIComponent('/playground?model=openai%2Fgpt-image-2.5-flare&operation=text-to-image')}`;

  // Wait for $0 mobile credit strip with all actions (including cross-model free promo in EE).
  if (!isOss) {
    const mobilePayBtn = page.getByTestId('playground-mobile-credit-quick-topup-cta');
    const mobileChooseLink = page.getByTestId('playground-mobile-credit-choose-amount-cta');
    const mobileFreeLink = page.getByTestId('playground-mobile-credit-free-offer-cta');
    await expect(mobilePayBtn).toBeVisible();
    await expect(mobileChooseLink).toHaveAttribute('href', expectedBillingHref);
    await expect(mobileFreeLink).toBeVisible();
    for (const locator of [mobileFreeLink, mobilePayBtn, mobileChooseLink]) {
      const box = await locator.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }
  } else {
    const mobileByok = page.getByRole('link', { name: 'Use BYOK →', exact: true });
    await expect(mobileByok).toBeVisible();
    const box = await mobileByok.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  }
  const initialOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(initialOverflow).toBe(true);

  // Trigger 402 insufficient_balance and verify mobileDockError displays all actions inside viewport.
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Ceramic studio mug.');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();

  const mobileErrorFree = page.getByTestId('playground-mobile-error-free-offer-cta');
  await expect(mobileErrorFree).toBeVisible();
  if (!isOss) {
    const mobileErrorPay = page.getByTestId('playground-mobile-error-quick-topup-cta');
    const mobileErrorChoose = page.getByTestId('playground-mobile-error-choose-amount-cta');
    await expect(mobileErrorPay).toHaveText('Pay $10');
    await expect(mobileErrorChoose).toHaveAttribute('href', expectedBillingHref);
    for (const locator of [mobileErrorFree, mobileErrorPay, mobileErrorChoose]) {
      const box = await locator.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    }
  }
  const postErrorOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(postErrorOverflow).toBe(true);
});

test('402 insufficient_balance with freeOffer renders a clickable switch button that moves to the free model and keeps the prompt', async ({
  page,
}) => {
  const freeModelId = 'kling/kling-image-4.0';
  const freeRouteId = 'kling-ap-southeast-1/kling-kling-image-4.0';
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'fixture-workspace',
        recoveryScope: 'fixture-identity',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/api/connections', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/api/balance', (route) =>
    route.fulfill({ json: { availableMicros: 0, reservedMicros: 0 } }),
  );
  await page.route('**/api/promotions', (route) =>
    route.fulfill({
      json: { data: { enabled: false, authenticated: true, promotions: [], banner: null } },
    }),
  );
  await page.route('**/api/generations', (route) =>
    route.fulfill({
      status: 402,
      json: {
        error: {
          code: 'insufficient_balance',
          message:
            'This request needs credit. This workspace has 2 free Kling Image 4.0 generations left, only on the official Kling AI route. Check that the estimate is $0 before you use one.',
          freeOffer: {
            modelId: freeModelId,
            operation: 'text-to-image',
            routeId: freeRouteId,
            remainingFreeUnits: 2,
          },
        },
      },
    }),
  );

  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare&operation=text-to-image');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  const promptField = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await promptField.fill('Ceramic studio mug lit by morning sun.');
  const generateBtn = page.getByRole('button', { name: 'Generate', exact: true });
  await expect(generateBtn).toBeEnabled();
  await generateBtn.click();

  const errorCta = page.getByTestId('playground-error-free-offer-cta');
  await expect(errorCta).toBeVisible();
  await expect(errorCta).toContainText('Switch to free Kling Image 4.0 (2 left)');

  const creditCta = page.getByTestId('playground-credit-free-offer-cta');
  await expect(creditCta).toBeVisible();
  await expect(creditCta).toContainText('Switch to free Kling Image 4.0 (2 left)');

  await errorCta.click();

  await expect(page).toHaveURL(
    `/playground?model=${encodeURIComponent(freeModelId)}&operation=text-to-image&route=${encodeURIComponent(freeRouteId)}`,
  );
  await expect(errorCta).toHaveCount(0);
  const switchedPrompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await expect(switchedPrompt).toHaveValue('Ceramic studio mug lit by morning sun.');
  await expect(switchedPrompt).toBeFocused();
  await expect(page.getByText(/Switched to Kling Image 4\.0/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /Generate/i }).first()).toBeEnabled();

  // Same-model wrong-route case on mobile: pin a third-party route, hit 402 with freeOffer,
  // and verify the mobile dock error renders a clickable route-switch button that pins the official route.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `/playground?model=${encodeURIComponent(freeModelId)}&operation=text-to-image&route=${encodeURIComponent('fal-undisclosed/kling-kling-image-4.0')}`,
  );
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Sunlit ceramic teapot.');
  const mobileGenerateBtn = page.getByRole('button', { name: 'Generate', exact: true });
  await expect(mobileGenerateBtn).toBeEnabled();
  await mobileGenerateBtn.click();

  const mobileCta = page.getByTestId('playground-mobile-error-free-offer-cta');
  await expect(mobileCta).toBeVisible();
  await expect(mobileCta).toContainText('Use free official Kling AI route (2 left)');
  await mobileCta.click();

  await expect(page).toHaveURL(
    `/playground?model=${encodeURIComponent(freeModelId)}&operation=text-to-image&route=${encodeURIComponent(freeRouteId)}`,
  );
  await expect(mobileCta).toHaveCount(0);
  const mobileSwitchedPrompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await expect(mobileSwitchedPrompt).toHaveValue('Sunlit ceramic teapot.');
  await expect(mobileSwitchedPrompt).toBeFocused();
});

test('signed-out sign-in CTA passes returnTo and restores the sanitized draft once without cross-identity leakage', async ({
  page,
}) => {
  let session: Record<string, unknown> = {
    authenticated: false,
    oidcEnabled: true,
  };
  await page.route('**/api/session', (route) => {
    if (route.request().method() === 'DELETE') {
      session = { authenticated: false, oidcEnabled: true };
    }
    return route.fulfill({ json: session });
  });

  const isOss = process.env.OPENGEN_EDITION === 'oss';
  await page.route('**/api/promotions', (route) =>
    route.fulfill({
      json: { data: { enabled: false, authenticated: false, promotions: [], banner: null } },
    }),
  );
  // Exercise the no-output layout in both the standalone and hosted galleries.
  const targetHref = '/playground?model=openai%2Fgpt-image-2.5-sunburst&operation=text-to-image';
  const expectedLoginHref = `/auth/login?returnTo=${encodeURIComponent(targetHref)}`;
  await page.goto(targetHref);
  // Signed-out primary CTA replaces the disabled Generate button with an active register/sign-in link.
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toHaveCount(0);
  const signInCta = page.getByTestId('playground-signin-cta');
  await expect(signInCta).toHaveRole('link');
  await expect(signInCta).toHaveAccessibleName(isOss ? 'Sign up to generate' : 'Sign up free');
  if (!isOss) await expect(page.getByText('No card needed', { exact: true })).toBeVisible();
  await expect(signInCta).toHaveAttribute('href', expectedLoginHref);
  await expect(signInCta).toHaveAttribute('rel', 'nofollow');

  const signInCallout = page.getByTestId('playground-signin-callout');
  await expect(signInCallout).not.toContainText('BYOK');
  if (!isOss) {
    await expect(signInCallout).toContainText('No subscription · Pay as you go');
  } else {
    await expect(signInCallout).toContainText('0% markup on official routes');
  }
  await expect(page.getByTestId('playground-gallery')).toHaveCount(0);
  await expect(page.locator('.job-empty')).toHaveCount(0);
  await expect(
    page.locator('#playground-account').getByRole('link', { name: 'Sign in or create account' }),
  ).toHaveAttribute('href', expectedLoginHref);
  await expect(
    page.locator('#playground-account').getByRole('link', { name: 'Sign in or create account' }),
  ).toHaveAttribute('rel', 'nofollow');

  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await prompt.fill('Signed-out stoneware draft that should survive login.');
  await expect(signInCallout).toContainText('Your current draft is saved through sign-in.');

  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('opengen.playground.v1:signin-handoff')))
    .toContain('Signed-out stoneware draft that should survive login.');

  const storageDump = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(storageDump).not.toContain('og_sk_');
  expect(storageDump).not.toContain('Bearer');

  session = {
    authenticated: true,
    workspaceId: 'fixture-workspace-a',
    recoveryScope: 'fixture-identity-a',
    scopes: ['read', 'generate'],
    oidcEnabled: true,
  };
  await page.goto(targetHref);
  await expect(prompt).toHaveValue('Signed-out stoneware draft that should survive login.');
  await expect(
    page.getByRole('status').filter({ hasText: 'restored after sign-in' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem('opengen.playground.v1:signin-handoff')),
  ).toBeNull();

  await page
    .locator('#playground-account')
    .getByRole('button', { name: 'Sign out', exact: true })
    .click();
  await expect(prompt).toHaveValue('');
  session = {
    authenticated: true,
    workspaceId: 'fixture-workspace-b',
    recoveryScope: 'fixture-identity-b',
    scopes: ['read', 'generate'],
    oidcEnabled: true,
  };
  await page.reload();
  await expect(prompt).toHaveValue('');
});

test('Control+Enter submits when signed in and preserves draft to sign-in when signed out', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await prompt.fill('Shortcut submission stoneware bowl.');
  await prompt.press('Control+Enter');
  await expect.poll(() => gateway.submissions.length).toBe(1);
  expect(gateway.submissions[0]!.input.prompt).toBe('Shortcut submission stoneware bowl.');

  await page.unroute('**/api/session');
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  let navigatedLoginUrl = '';
  await page.route('**/auth/login**', (route) => {
    navigatedLoginUrl = route.request().url();
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><h1>Login handoff</h1></body></html>',
    });
  });

  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare&operation=text-to-image');
  await expect(page.getByTestId('playground-signin-cta')).toBeVisible();
  const signedOutPrompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await signedOutPrompt.fill('Signed-out shortcut stoneware draft.');
  await signedOutPrompt.press('Control+Enter');
  await expect(page.getByRole('heading', { name: 'Login handoff' })).toBeVisible();
  expect(navigatedLoginUrl).toContain(
    '/auth/login?returnTo=%2Fplayground%3Fmodel%3Dopenai%252Fgpt-image-2.5-flare%26operation%3Dtext-to-image',
  );
  expect(
    await page.evaluate(() => sessionStorage.getItem('opengen.playground.v1:signin-handoff')),
  ).toContain('Signed-out shortcut stoneware draft.');
});

test('late admission rejection after a mid-flight prompt edit invalidates cached receipts so retrying the original prompt submits on the first click', async ({
  page,
}) => {
  const submissions: Array<{ key: string | undefined; prompt: string | undefined }> = [];
  let releaseFirst!: () => void;
  const firstHeld = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstReceived!: () => void;
  const firstArrived = new Promise<void>((resolve) => {
    firstReceived = resolve;
  });

  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        authenticated: true,
        workspaceId: 'fixture-workspace',
        recoveryScope: 'fixture-identity',
        scopes: ['read', 'generate'],
      },
    }),
  );
  await page.route('**/api/generations', async (route) => {
    const input = route.request().postDataJSON() as GenerateInput;
    const key = route.request().headers()['idempotency-key'];
    submissions.push({ key, prompt: input.input.prompt });
    if (submissions.length === 1) {
      firstReceived();
      await firstHeld;
      return route.fulfill({
        status: 402,
        json: {
          error: { code: 'insufficient_balance', message: 'Insufficient workspace credit.' },
        },
      });
    }
    const selected = catalog.routes.find((entry) => entry.modelId === input.modelId)!;
    const result: Job = {
      id: 'fixture-retried-job',
      workspaceId: 'fixture-workspace',
      status: 'succeeded',
      input,
      routeId: selected.id,
      deploymentId: selected.deploymentId,
      upstreamId: null,
      outputs: [],
      error: null,
      createdAt: '2026-11-06T00:00:00Z',
      updatedAt: '2026-11-06T00:00:00Z',
      reservedMicros: 100_000,
      settledMicros: 100_000,
      attemptCount: 1,
      deliveryStatus: 'available',
    };
    return route.fulfill({ json: result });
  });

  await page.goto('/playground?model=openai%2Fgpt-image-2.5-flare');
  await expect(page.getByText('Connected to', { exact: false })).toBeVisible();
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true });
  await prompt.fill('Original stoneware prompt.');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await firstArrived;

  // Edit the prompt while the first submission is in flight (clears busy before rejection arrives).
  await prompt.fill('Edited prompt while in flight.');
  releaseFirst();

  // Wait for the late rejection to be recorded in sessionStorage, then restore the original prompt.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const key = Object.keys(sessionStorage).find((name) => name.endsWith(':submission'));
        return key ? sessionStorage.getItem(key) : null;
      }),
    )
    .toContain('"rejected":true');

  await prompt.fill('Original stoneware prompt.');
  const generateBtn = page.getByRole('button', { name: 'Generate', exact: true });
  await expect(generateBtn).toBeVisible();
  await expect(generateBtn).toBeEnabled();
  await generateBtn.click();

  await expect.poll(() => submissions.length).toBe(2);
  expect(submissions[1]!.prompt).toBe('Original stoneware prompt.');
  expect(submissions[1]!.key).toBe(submissions[0]!.key);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const key = Object.keys(sessionStorage).find((name) => name.endsWith(':submission'));
        return key ? sessionStorage.getItem(key) : null;
      }),
    )
    .toContain('"jobId":"fixture-retried-job"');
});
