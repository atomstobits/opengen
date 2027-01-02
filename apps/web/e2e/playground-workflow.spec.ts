import { expect, test, type Page } from '@playwright/test';
import type { GenerateInput } from '@media-router/contracts';
import { hydrated } from './hydration-helpers';
import {
  expectPlaygroundModel,
  selectPlaygroundModel,
  selectPlaygroundOperation,
} from './playground-selector-helpers';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const evidenceDir = path.resolve(import.meta.dirname, '../../..', 'docs/evidence');

async function stubGateway(page: Page) {
  const submissions: string[] = [];
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          Object.assign(window, { opengenCopiedText: text });
        },
      },
    });
  });
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: false } }),
  );
  for (const endpoint of ['**/api/generations**', '**/v1/generations**']) {
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'POST') submissions.push(route.request().url());
      await route.fulfill({
        status: 503,
        json: { error: 'Generation is disabled in this read-only browser fixture.' },
      });
    });
  }
  return { submissions };
}

async function gotoPlayground(page: Page, url: string) {
  await page.goto(url);
  await expect(
    page.getByRole('region', { name: 'OpenGen account' }).getByRole('status'),
  ).toContainText('Account sign-in is not configured on this installation.');
  await hydrated(page.getByRole('textbox', { name: 'Prompt', exact: true }));
}

async function copiedText(page: Page) {
  return page.evaluate(() => (window as Window & { opengenCopiedText?: string }).opengenCopiedText);
}

test('API & Agent tab exports the pinned image-to-video request and updates with routing edits', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await gotoPlayground(
    page,
    '/playground?model=alibaba%2Fwan-3.0&route=alibaba%2Fap-southeast-1%2Fwan-3.0',
  );
  await expect(page.getByTestId('playground-code-tabs')).toHaveCount(0);
  await selectPlaygroundOperation(page, 'image-to-video');
  const prompt = "A producer's scene: $(touch /tmp/never-run); `id`\nKeep this as ordinary text.";
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill(prompt);
  await page
    .getByLabel('First frame URL', { exact: false })
    .fill('https://assets.example/frame.png');
  await expect(
    page.getByRole('spinbutton', { name: 'Maximum spend, USD', exact: true }),
  ).toHaveCount(0);

  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  const codeTabs = page.getByTestId('playground-code-tabs');
  await codeTabs.getByRole('tab', { name: 'Request JSON', exact: true }).click();
  const exported = JSON.parse(await codeTabs.locator('pre code').innerText()) as GenerateInput;
  expect(exported).toMatchObject({
    modelId: 'alibaba/wan-3.0',
    operation: 'image-to-video',
    routeId: 'alibaba/ap-southeast-1/wan-3.0',
    billing: 'managed',
    input: { prompt, firstFrame: { url: 'https://assets.example/frame.png' } },
  });
  expect(exported.maxCostMicros).toBeUndefined();

  await codeTabs.getByRole('tab', { name: 'cURL', exact: true }).click();
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  const publicOrigin = new URL(canonical!).origin;
  const curlCode = await codeTabs.locator('pre code').innerText();
  expect(curlCode).toContain(`OPENGEN_API_URL="\${OPENGEN_API_URL:-${publicOrigin}}"`);
  expect(curlCode).not.toContain('/v1/quotes');
  expect(curlCode).toContain('/v1/generations');
  expect(curlCode).toContain('Idempotency-Key: ${OPENGEN_REQUEST_ID:?');
  expect(curlCode).toContain('OPENGEN_JOB_ID');
  expect(curlCode).toContain('Authorization: Bearer ${OPENGEN_API_KEY:?');
  expect(curlCode).toContain("<<'OPENGEN_REQUEST'");
  expect(curlCode).toContain('--data-binary @request.json');
  expect(curlCode).not.toContain('MEDIA_ROUTER_API_URL');

  await page.getByRole('tab', { name: 'Playground', exact: true }).click();

  const updatedPrompt = `${prompt}\nA softer afternoon light.`;
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill(updatedPrompt);
  await page.getByLabel('Provider route', { exact: true }).selectOption('auto');
  const prioritySelect = page.getByRole('combobox', {
    name: 'Smart routing priority',
    exact: true,
  });
  await expect(prioritySelect).toBeVisible();
  await prioritySelect.selectOption('speed');
  await page.locator('details').filter({ hasText: 'Routing & limits' }).locator('summary').click();
  await expect(
    page.getByRole('spinbutton', { name: 'Maximum spend, USD', exact: true }),
  ).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Maximum spend, USD', exact: true }).fill('0.42');

  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await codeTabs.getByRole('tab', { name: 'Request JSON', exact: true }).click();
  const updatedJson = await codeTabs.locator('pre code').innerText();
  await codeTabs.getByRole('button', { name: 'Copy request JSON', exact: true }).click();
  await expect.poll(() => copiedText(page)).toBe(updatedJson);
  const parsedUpdated = JSON.parse(updatedJson) as GenerateInput;
  expect(parsedUpdated).toMatchObject({
    input: { prompt: updatedPrompt },
    routing: { preference: 'speed' },
    maxCostMicros: 420000,
  });
  expect(parsedUpdated.routeId).toBeUndefined();

  await page.getByRole('tab', { name: 'Playground', exact: true }).click();
  await page
    .getByLabel('Provider route', { exact: true })
    .selectOption('alibaba/ap-southeast-1/wan-3.0');
  await expect(prioritySelect).toHaveCount(0);
  await expect(
    page.getByRole('spinbutton', { name: 'Maximum spend, USD', exact: true }),
  ).toHaveValue('0.42');
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await codeTabs.getByRole('tab', { name: 'Request JSON', exact: true }).click();
  const repinned = JSON.parse(await codeTabs.locator('pre code').innerText()) as GenerateInput;
  expect(repinned.routeId).toBe('alibaba/ap-southeast-1/wan-3.0');
  expect(repinned.maxCostMicros).toBe(420000);
  expect(gateway.submissions).toEqual([]);
});

test('Agent / MCP view carries the selected variant and request without API credentials', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await gotoPlayground(
    page,
    '/playground?model=minimax%2Fh3-max&route=fal-undisclosed%2Ffal-h3-max',
  );
  await page
    .getByRole('textbox', { name: 'Prompt', exact: true })
    .fill('A paper sailboat on a quiet lake.');
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  const codeTabs = page.getByTestId('playground-code-tabs');
  await codeTabs.getByRole('tab', { name: 'Agent / MCP', exact: true }).click();
  await expect(codeTabs.getByRole('link', { name: /Agent guides/ })).toHaveAttribute(
    'href',
    '/docs/clients',
  );
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  const publicOrigin = new URL(canonical!).origin;
  await codeTabs.getByRole('button', { name: 'Copy MCP address', exact: true }).click();
  await expect.poll(() => copiedText(page)).toBe(`${publicOrigin}/mcp`);

  await codeTabs.getByRole('button', { name: 'Copy agent brief', exact: true }).click();
  const brief = (await copiedText(page))!;
  expect(brief).toContain(`${publicOrigin}/llms.txt`);
  expect(brief).toContain(`${publicOrigin}/mcp`);
  expect(brief).toContain('authorized OpenGen workspace');
  expect(brief).toContain('ask before submitting a billable generation');
  expect(brief).not.toContain('OPENGEN_API_KEY');
  expect(brief).not.toContain('Authorization: Bearer');
  const request = JSON.parse(brief.slice(brief.indexOf('{'))) as GenerateInput;
  expect(request).toMatchObject({
    modelId: 'minimax/h3-max',
    routeId: 'fal-undisclosed/minimax-h3-max',
    input: { prompt: 'A paper sailboat on a quiet lake.' },
  });

  await selectPlaygroundModel(page, 'openai/gpt-image-2.5-sunburst');
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await codeTabs.getByRole('tab', { name: 'Agent / MCP', exact: true }).click();
  await expect(codeTabs).toContainText('requires a nonempty prompt');
  await expect(codeTabs.getByRole('button', { name: 'Copy agent brief', exact: true })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Back to Playground', exact: true }).click();
  const nextPrompt = 'A sunlit still life of a paper sailboat.';
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill(nextPrompt);
  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  await codeTabs.getByRole('tab', { name: 'Agent / MCP', exact: true }).click();
  await codeTabs.getByRole('button', { name: 'Copy agent brief', exact: true }).click();
  const nextBrief = (await copiedText(page))!;
  expect(nextBrief).not.toContain('minimax/h3-max');
  const nextRequest = JSON.parse(nextBrief.slice(nextBrief.indexOf('{'))) as GenerateInput;
  expect(nextRequest.modelId).toBe('openai/gpt-image-2.5-sunburst');
  expect(nextRequest.operation).toBe('text-to-image');
  expect(nextRequest.input.prompt).toBe(nextPrompt);
  expect(nextRequest.input).not.toHaveProperty('duration');
  expect(nextRequest.routeId).toBeUndefined();
  expect(gateway.submissions).toEqual([]);
});

test('phone users can switch between Playground and API & Agent without losing their inputs', async ({
  page,
}) => {
  const gateway = await stubGateway(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoPlayground(page, '/playground?model=bytedance%2Fseedance-2.0-fast');
  const prompt = `A studio portrait with a carefully composed backdrop. ${'x'.repeat(240)}`;
  await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill(prompt);
  await page.locator('details').filter({ hasText: 'Routing & limits' }).locator('summary').click();
  await page.getByRole('spinbutton', { name: 'Maximum spend, USD', exact: true }).fill('1.25');

  await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
  const codeTabs = page.getByTestId('playground-code-tabs');
  await codeTabs.getByRole('tab', { name: 'Request JSON', exact: true }).click();
  const requestJson = await codeTabs.locator('pre code').innerText();

  await codeTabs.getByRole('tab', { name: 'Agent / MCP', exact: true }).click();
  await codeTabs.getByRole('button', { name: 'Copy agent brief', exact: true }).click();
  const agentBrief = (await copiedText(page))!;
  expect(JSON.parse(agentBrief.slice(agentBrief.indexOf('{')))).toEqual(JSON.parse(requestJson));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await mkdir(evidenceDir, { recursive: true });
  await page.screenshot({
    path: path.join(evidenceDir, 'playground-agent-instructions-phone.png'),
    fullPage: true,
  });

  await page.getByRole('tab', { name: 'Playground', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue(prompt);
  await expect(
    page.getByRole('spinbutton', { name: 'Maximum spend, USD', exact: true }),
  ).toHaveValue('1.25');
  await expectPlaygroundModel(page, 'bytedance/seedance-2.0-fast');
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue('auto');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({
    path: path.join(evidenceDir, 'playground-api-instructions-phone.png'),
    fullPage: true,
  });
  expect(gateway.submissions).toEqual([]);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${viewport.name}: zero-SDK raw-HTTP and Agent/MCP code tabs stay synced with the validated request`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const gateway = await stubGateway(page);
    await gotoPlayground(page, '/playground?model=openai%2Fgpt-image-2.5-flare');
    await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
    const codeTabs = page.getByTestId('playground-code-tabs');
    await expect(codeTabs).toContainText('requires a nonempty prompt');

    await page.getByRole('tab', { name: 'Playground', exact: true }).click();
    const prompt = "A ceramicist's teapot: $(touch /tmp/never-run); `id`\nMorning light.";
    await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill(prompt);

    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    const publicOrigin = new URL(canonical!).origin;

    await page.getByRole('tab', { name: 'MCP & API', exact: true }).click();
    const curlCode = await codeTabs.locator('pre code').innerText();
    expect(curlCode).toContain(`OPENGEN_API_URL="\${OPENGEN_API_URL:-${publicOrigin}}"`);
    expect(curlCode).toContain('OPENGEN_API_KEY');
    expect(curlCode).toContain("<<'OPENGEN_REQUEST'");
    expect(curlCode).not.toContain('/v1/quotes');
    expect(curlCode).toContain('/v1/generations');
    expect(curlCode).toContain('Idempotency-Key');
    expect(curlCode).not.toContain('MEDIA_ROUTER_API_URL');
    await codeTabs.getByRole('button', { name: 'Copy cURL', exact: true }).click();
    await expect.poll(() => copiedText(page)).toBe(curlCode);

    await codeTabs.getByRole('tab', { name: 'JavaScript', exact: true }).click();
    const jsCode = await codeTabs.locator('pre code').innerText();
    expect(jsCode).toContain('process.env.OPENGEN_API_URL');
    expect(jsCode).toContain('process.env.OPENGEN_API_KEY');
    expect(jsCode).toContain('process.env.OPENGEN_REQUEST_ID');
    expect(jsCode).not.toContain('randomUUID');
    expect(jsCode).not.toContain('/v1/quotes');
    expect(jsCode).toContain('await fetch(`${apiUrl}/v1/generations`');
    expect(jsCode).not.toMatch(/import\s+.*opengen/i);
    await codeTabs.getByRole('button', { name: 'Copy JavaScript', exact: true }).click();
    await expect.poll(() => copiedText(page)).toBe(jsCode);

    await codeTabs.getByRole('tab', { name: 'Python', exact: true }).click();
    const urllibCode = await codeTabs.locator('pre code').innerText();
    expect(urllibCode).toContain('import urllib.request');
    expect(urllibCode).toContain('OPENGEN_API_URL');
    expect(urllibCode).toContain('OPENGEN_API_KEY');
    expect(urllibCode).toContain('OPENGEN_REQUEST_ID');
    expect(urllibCode).not.toContain('uuid4');
    expect(urllibCode).not.toContain('import uuid');
    expect(urllibCode).not.toContain('import opengen');

    await codeTabs.getByRole('button', { name: 'httpx', exact: true }).click();
    const httpxCode = await codeTabs.locator('pre code').innerText();
    expect(httpxCode).toContain('import httpx');
    expect(httpxCode).toContain('OPENGEN_API_URL');
    expect(httpxCode).toContain('OPENGEN_API_KEY');
    expect(httpxCode).toContain('OPENGEN_REQUEST_ID');
    expect(httpxCode).not.toContain('uuid4');
    expect(httpxCode).not.toContain('import uuid');

    await codeTabs.getByRole('tab', { name: 'Agent / MCP', exact: true }).click();
    await codeTabs.getByRole('button', { name: 'Copy MCP JSON', exact: true }).click();
    const mcpCode = (await copiedText(page))!;
    const parsedMcp = JSON.parse(mcpCode) as {
      mcpEndpoint: string;
      steps: Array<{ tool: string; arguments: Record<string, unknown> }>;
    };
    expect(parsedMcp.mcpEndpoint).toBe(`${publicOrigin}/mcp`);
    expect(parsedMcp.steps).toHaveLength(1);
    expect(parsedMcp.steps[0]?.tool).toBe('call');
    expect(parsedMcp.steps[0]?.arguments).toMatchObject({
      operationId: 'media.generate',
      input: {
        modelId: 'openai/gpt-image-2.5-flare',
        operation: 'text-to-image',
        input: { prompt },
      },
    });
    expect(typeof parsedMcp.steps[0]?.arguments.idempotencyKey).toBe('string');

    expect(gateway.submissions).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
  });
}
