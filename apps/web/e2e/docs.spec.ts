import { expect, test, type Page } from '@playwright/test';
import { firstImage } from '../app/agent-setup-prompt';
import { connectActions, otherAppAction } from '../app/docs/clients/connect-actions';

const isOss = process.env.OPENGEN_EDITION === 'oss';

// The keyboard listener attaches during hydration. Retry only while the
// modal is closed because the same shortcut also closes an open search.
async function openDocsSearch(page: Page) {
  const input = page.getByTestId('docs-search-input');
  await expect(async () => {
    if (!(await input.isVisible())) {
      await page.keyboard.press('Control+k');
    }
    await expect(input).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  return input;
}

async function readJsonLdGraphs(page: Page): Promise<unknown[]> {
  const texts = await page.locator('script[type="application/ld+json"]').allTextContents();
  return texts.flatMap((raw) => {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
  });
}

test('docs hub, quickstart CodeTabs, AgentPromptBox, DocsSearch Cmd+K, and OpenAPI spec work cleanly', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: baseURL!,
  });
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/v1/'))
      writes.push(request.url());
  });

  await page.goto('/docs');
  await expect(page.getByRole('heading', { level: 1, name: 'Start with OpenGen' })).toBeVisible();

  // Verify JSON-LD on Docs Hub
  const hubGraph = await readJsonLdGraphs(page);
  expect(
    hubGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'CollectionPage'),
  ).toBe(true);
  expect(
    hubGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'BreadcrumbList'),
  ).toBe(true);

  // Verify AgentPromptBox on /docs
  const hubPrompt = page.getByTestId('agent-prompt-box');
  await expect(hubPrompt).toBeVisible();
  await expect(hubPrompt.getByRole('link', { name: 'View raw .md ↗' })).toHaveAttribute(
    'href',
    '/docs.md',
  );
  await hubPrompt.getByRole('button', { name: 'Copy prompt', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/docs/llms.txt');
  await hubPrompt.getByRole('button', { name: 'Copy page as Markdown', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/openapi.json');

  // Verify DocsShell sidebar scrollable containment on desktop
  const docsSidebar = page.getByRole('complementary', { name: 'Documentation navigation' });
  await expect(docsSidebar).toBeVisible();
  const sidebarMetrics = await docsSidebar.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      height: el.getBoundingClientRect().height,
      viewportHeight: window.innerHeight,
      overflowY: style.overflowY,
      overscrollBehaviorY: style.overscrollBehaviorY,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    };
  });
  expect(sidebarMetrics.overflowY).toBe('auto');
  expect(sidebarMetrics.overscrollBehaviorY).toBe('contain');
  expect(sidebarMetrics.height).toBeLessThanOrEqual(sidebarMetrics.viewportHeight - 40 + 1);
  expect(sidebarMetrics.scrollHeight).toBeGreaterThan(sidebarMetrics.clientHeight);

  // Verify DocsSearch modal via Ctrl+K (Cmd+K / Ctrl+K) and Escape close
  await page.keyboard.press('Control+k');
  const searchModal = page.getByTestId('docs-search-modal');
  await expect(searchModal).toBeVisible();
  const searchInput = page.getByTestId('docs-search-input');
  await expect(searchInput).toBeFocused();
  await searchInput.fill('image-to-video');
  await expect(searchModal.locator('a[href="/docs/guides/image-to-video"]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(searchModal).toHaveCount(0);

  // Re-open DocsSearch via sidebar trigger and navigate to /docs/quickstart
  await page.getByTestId('docs-search-trigger').click();
  await expect(searchModal).toBeVisible();
  await searchInput.fill('quickstart');
  await searchModal.locator('a[href="/docs/quickstart"]').first().click();
  await expect(page).toHaveURL(/\/docs\/quickstart$/);

  // Verify unified DocsConnectBridge (Agent prompt + MCP client tabs + API key CTA + readonly strip) on /docs/quickstart
  const quickstartBridge = page.getByTestId('docs-connect-bridge');
  await expect(quickstartBridge).toBeVisible();
  await expect(quickstartBridge.getByTestId('docs-bridge-api-key-cta')).toHaveAttribute(
    'href',
    /^(\/auth\/login\?returnTo=%2Fapp%2Fkeys|\/app\/keys)$/,
  );
  await expect(quickstartBridge.getByTestId('docs-bridge-readonly-strip')).toContainText(
    '/mcp/readonly',
  );

  const quickstartPrompt = quickstartBridge.getByTestId('agent-prompt-box');
  await expect(quickstartPrompt).toBeVisible();
  await expect(page.getByTestId('agent-prompt-box')).toHaveCount(1);
  await expect(quickstartPrompt.getByRole('link', { name: 'View raw .md ↗' })).toHaveAttribute(
    'href',
    '/docs/quickstart.md',
  );
  await quickstartPrompt.getByRole('button', { name: 'Copy prompt', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/docs/quickstart');

  await quickstartPrompt.getByRole('tab', { name: 'Claude Code', exact: true }).click();
  await quickstartPrompt.getByRole('button', { name: 'Copy commands', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^claude mcp add .* opengen \S+\/mcp\nclaude mcp login opengen$/);
  await quickstartPrompt
    .getByRole('button', { name: 'Copy Claude Code prompt', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/docs/clients/claude-code');
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/docs/quickstart');
  const quickstartGraph = await readJsonLdGraphs(page);
  expect(
    quickstartGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'HowTo'),
  ).toBe(true);

  const codeTabGroups = page.getByTestId('docs-code-tabs');
  expect(await codeTabGroups.count()).toBeGreaterThanOrEqual(2);
  const firstTabs = codeTabGroups.first();
  const secondTabs = codeTabGroups.nth(1);
  await firstTabs.getByRole('tab', { name: 'TypeScript', exact: true }).click();
  await expect(firstTabs.getByRole('tab', { name: 'TypeScript', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(secondTabs.getByRole('tab', { name: 'TypeScript', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  expect(await page.evaluate(() => window.localStorage.getItem('opengen_docs_lang'))).toBe(
    'TypeScript',
  );

  await firstTabs.getByRole('tab', { name: 'cURL', exact: true }).click();
  await firstTabs.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('/v1/');
  expect(writes).toEqual([]);

  const specification = await page.request.get('/openapi.json');
  expect(specification.ok()).toBe(true);
  const schema = await specification.json();
  expect(schema.openapi).toBe('3.1.0');
  expect(schema.paths['/v1/generations'].post.requestBody.content).toHaveProperty(
    'application/json',
  );
  expect(schema.paths['/v1/images/edits']).toBeUndefined();

  // Verify permanent redirects from retired /agents* and /guides/image-to-video* URLs.
  for (const [legacyPath, targetPath] of [
    ['/agents', '/docs/clients'],
    ['/agents/claude-code', '/docs/clients/claude-code'],
    ['/guides/image-to-video', '/docs/guides/image-to-video'],
  ] as const) {
    const redirectRes = await page.request.get(legacyPath, { maxRedirects: 0 });
    expect(redirectRes.status(), legacyPath).toBe(308);
    expect(redirectRes.headers().location, legacyPath).toContain(targetPath);
  }
});

test('docs, guides, about, and contact remain readable on a 390px phone without JavaScript', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  try {
    await page.goto('/');
    await expect(page.locator('footer a[href="/docs/clients"]')).toBeVisible();
    await expect(page.locator('footer a[href="/docs/llms.txt"]')).toBeVisible();
    await expect(page.locator('footer a[href="/llms.txt"]')).toBeVisible();
    await expect(page.locator('footer a[href="/skill.md"]')).toBeVisible();
    await expect(page.locator('footer a[href="/about"]')).toBeVisible();
    await expect(page.locator('footer a[href="/contact"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto('/docs');
    await expect(page.getByTestId('agent-prompt-box')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Choose your workflow' }).or(page.locator('#workflows')),
    ).toBeVisible();
    const docsOnThisPageToggle = page.locator('summary', { hasText: 'On this page' });
    await expect(docsOnThisPageToggle).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await docsOnThisPageToggle.click();
    const docsOnThisPageNav = page.getByRole('navigation', { name: 'On this page' }).first();
    await expect(
      docsOnThisPageNav.getByRole('link', { name: 'Guides & cookbooks', exact: true }),
    ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto('/docs/mcp');
    await expect(page.getByTestId('docs-connect-bridge')).toBeVisible();
    await expect(page.getByTestId('docs-bridge-readonly-strip')).toContainText('/mcp/readonly');
    await expect(page.getByTestId('agent-prompt-box')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto('/docs/quickstart');
    await expect(page.getByTestId('docs-connect-bridge')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto('/docs/guides/image-to-video');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('image into video');
    await expect(page.getByTestId('agent-prompt-box')).toBeVisible();
    await expect(
      page.getByTestId('agent-prompt-box').getByRole('link', { name: 'View raw .md ↗' }),
    ).toHaveAttribute('href', '/docs/guides/image-to-video.md');
    await expect(page.locator('main')).toContainText('/v1/assets');
    await expect(page.locator('main')).toContainText('/v1/pricing/estimate');
    await expect(page.locator('main')).toContainText('opengen job recover --idempotency-key');
    await expect(page.getByTestId('supported-models-section')).toBeVisible();
    await expect(
      page
        .getByTestId('supported-models-section')
        .locator('a[href^="/bytedance/seedance-2.5"]')
        .first(),
    ).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/docs\/guides\/image-to-video$/,
    );
    const guideGraph = await readJsonLdGraphs(page);
    expect(guideGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'HowTo')).toBe(
      true,
    );
    const guideOnThisPageToggle = page.locator('summary', { hasText: 'On this page' });
    await expect(guideOnThisPageToggle).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await guideOnThisPageToggle.click();
    await expect(
      page
        .getByRole('navigation', { name: 'On this page' })
        .first()
        .locator('a[href^="#"]')
        .first(),
    ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto('/about');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Transparent routing for image, video, and audio models.',
    );
    const aboutGraph = await readJsonLdGraphs(page);
    expect(
      aboutGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'AboutPage'),
    ).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.goto('/contact');
    await expect(page.getByRole('heading', { level: 1, name: 'Contact OpenGen.' })).toBeVisible();
    if (isOss) {
      await expect(
        page.locator('a[href="https://github.com/atomstobits/opengen"]').first(),
      ).toBeVisible();
      await expect(page.locator('a[href="mailto:support@opengen.dev"]')).toHaveCount(0);
    } else {
      await expect(page.locator('a[href="mailto:support@opengen.dev"]')).toBeVisible();
      await expect(page.locator('a[href="mailto:legal@opengen.dev"]')).toBeVisible();
    }
    const contactGraph = await readJsonLdGraphs(page);
    expect(
      contactGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'ContactPage'),
    ).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await context.close();
  }
});

test('interactive OpenAPI explorer filters live spec endpoints, switches CodeTabs, and stays inside 390px viewport', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: baseURL!,
  });
  await page.route('**/openapi.json', (route) =>
    route.fulfill({
      json: {
        openapi: '3.1.0',
        info: { title: 'OpenGen API', version: '0.1.6' },
        paths: {
          '/v1/models': {
            get: {
              operationId: 'models.list',
              summary: 'List exact model variants',
              tags: ['models'],
              security: [],
              responses: { 200: { description: 'Catalog models' } },
            },
          },
          '/v1/generations': {
            post: {
              operationId: 'media.generate',
              summary: 'Submit one generation',
              tags: ['generations'],
              parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }],
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: Object.fromEntries(
                        Array.from({ length: 40 }, (_, i) => [
                          `field_${i}`,
                          { type: 'string', description: 'Sample schema property' },
                        ]),
                      ),
                    },
                  },
                },
              },
              responses: { 202: { description: 'Job accepted' } },
            },
          },
          '/v1/generations/{id}/cancel': {
            post: {
              operationId: 'jobs.cancel',
              summary: 'Request cancellation of an existing job',
              tags: ['generations'],
              parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
              responses: { 200: { description: 'Cancellation requested' } },
            },
          },
        },
        components: {
          parameters: {
            IdempotencyKey: {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              description: 'Persist this key before submission.',
              schema: { type: 'string' },
            },
          },
        },
      },
    }),
  );

  await page.goto('/docs/api');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Interactive API reference.' }),
  ).toBeVisible();
  await expect(page.getByTestId('agent-prompt-box')).toBeVisible();
  await expect(
    page.getByTestId('agent-prompt-box').getByRole('link', { name: 'View raw .md ↗' }),
  ).toHaveAttribute('href', '/docs/api.md');
  const apiGraph = await readJsonLdGraphs(page);
  expect(
    apiGraph.some((node) => (node as Record<string, unknown>)['@type'] === 'TechArticle'),
  ).toBe(true);
  await expect(page.getByTestId('openapi-status')).toContainText('OpenAPI 3.1.0');
  await expect(page.getByTestId('openapi-endpoint')).toHaveCount(3);

  // Public GET catalog endpoint uses honest auth label and omits Authorization header.
  const modelsCard = page.getByTestId('openapi-endpoint').first();
  await modelsCard.locator('summary').click();
  await expect(modelsCard).toContainText('Public (no auth required)');
  await modelsCard.getByRole('tab', { name: 'cURL', exact: true }).click();
  await modelsCard.getByRole('button', { name: 'Copy', exact: true }).click();
  const modelsCurl = await page.evaluate(() => navigator.clipboard.readText());
  expect(modelsCurl).toContain('/v1/models');
  expect(modelsCurl).not.toContain('Authorization: Bearer');

  // Large JSON Schema stays vertically bounded (<= 422px) and includes Idempotency-Key.
  await page.getByLabel('Filter endpoints').fill('media.generate');
  await expect(page.getByTestId('openapi-endpoint')).toHaveCount(1);
  const card = page.getByTestId('openapi-endpoint').first();
  await card.locator('summary').click();
  await expect(card).toContainText('Idempotency-Key');
  const schemaBox = await card.getByLabel('Request JSON Schema').boundingBox();
  expect(schemaBox).not.toBeNull();
  expect(schemaBox!.height).toBeLessThanOrEqual(422);
  await card.getByRole('tab', { name: 'cURL', exact: true }).click();
  await card.getByRole('button', { name: 'Copy', exact: true }).click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain('OPENGEN_API_URL');
  expect(curl).toContain('OPENGEN_API_KEY');
  expect(curl).toContain('Idempotency-Key: $OPENGEN_IDEMPOTENCY_KEY');
  expect(curl).toContain('--data-binary @request.json');

  // Bodyless POST omits Content-Type and --data-binary, and TS/Python preserve job ID interpolation.
  await page.getByLabel('Filter endpoints').fill('jobs.cancel');
  await expect(page.getByTestId('openapi-endpoint')).toHaveCount(1);
  const cancelCard = page.getByTestId('openapi-endpoint').first();
  await cancelCard.locator('summary').click();
  await cancelCard.getByRole('tab', { name: 'cURL', exact: true }).click();
  await cancelCard.getByRole('button', { name: 'Copy', exact: true }).click();
  const cancelCurl = await page.evaluate(() => navigator.clipboard.readText());
  expect(cancelCurl).toContain('-X POST');
  expect(cancelCurl).not.toContain('--data-binary');
  expect(cancelCurl).not.toContain('Content-Type');
  await cancelCard.getByRole('tab', { name: 'TypeScript', exact: true }).click();
  await cancelCard.getByRole('button', { name: 'Copy', exact: true }).click();
  const cancelTs = await page.evaluate(() => navigator.clipboard.readText());
  expect(cancelTs).toContain('const jobId =');
  expect(cancelTs).toContain('/v1/generations/${jobId}/cancel');
  expect(cancelTs).not.toContain('$<jobId>');
  await cancelCard.getByRole('tab', { name: 'Python', exact: true }).click();
  await cancelCard.getByRole('button', { name: 'Copy', exact: true }).click();
  const cancelPy = await page.evaluate(() => navigator.clipboard.readText());
  expect(cancelPy).toContain('job_id =');
  expect(cancelPy).toContain('/v1/generations/{job_id}/cancel');
  expect(cancelPy).not.toContain('<job_id>');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Verify contracts fallback parity when /openapi.json is unreachable (503).
  await page.unroute('**/openapi.json');
  await page.route('**/openapi.json', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/docs/api');
  await expect(page.getByTestId('openapi-status')).toContainText('Public Developer API baseline');
  // Group filter shows the 6 Public Developer API groups and scopes search cleanly.
  const groupFilter = page.getByRole('group', { name: 'Filter by API group', exact: true });
  await expect(
    groupFilter.getByRole('button', { name: 'All groups', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await groupFilter.getByRole('button', { name: 'Generations & Jobs', exact: true }).click();
  await expect(
    groupFilter.getByRole('button', { name: 'Generations & Jobs', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Filter endpoints').fill('models.list');
  await expect(page.getByTestId('openapi-endpoint')).toHaveCount(0);
  await groupFilter.getByRole('button', { name: 'All groups', exact: true }).click();
  await expect(page.getByTestId('openapi-endpoint')).toHaveCount(1);
  await expect(page.getByTestId('openapi-endpoint').first()).toContainText('models.list');
  const fallbackModels = page.getByTestId('openapi-endpoint').first();
  await fallbackModels.locator('summary').click();
  await fallbackModels.getByRole('tab', { name: 'cURL', exact: true }).click();
  await expect(fallbackModels).toContainText('Public (no auth required)');
  await fallbackModels.getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain(
    'Authorization: Bearer',
  );
  await page.getByLabel('Filter endpoints').fill('assets.create');
  const fallbackReuse = page.getByTestId('openapi-endpoint').first();
  await fallbackReuse.locator('summary').click();
  await expect(fallbackReuse).toContainText('Idempotency-Key');
  await page.getByLabel('Filter endpoints').fill('jobs.cancel');
  const fallbackCancel = page.getByTestId('openapi-endpoint').first();
  await fallbackCancel.locator('summary').click();
  await fallbackCancel.getByRole('tab', { name: 'cURL', exact: true }).click();
  await fallbackCancel.getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain('--data-binary');
});

test('client setup pages avoid 390px overflow, expose AgentPromptBox, first-prompt copy, billing links and per-model agent copy', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: baseURL!,
  });
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto('/docs/clients');
  await expect(page.getByTestId('agent-prompt-box')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(
    'a guide is not a claim that the public service is ready',
  );
  if (process.env.OPENGEN_EDITION === 'oss') {
    await expect(page.getByRole('link', { name: 'Add workspace credit ↗' })).toHaveCount(0);
  } else {
    await expect(
      page.getByRole('link', { name: 'Add workspace credit ↗' }).first(),
    ).toHaveAttribute('href', '/billing');
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  for (const slug of ['cli', 'codex', 'cursor', 'claude-code', 'muse', 'grok-bot', 'pi']) {
    await page.goto(`/docs/clients/${slug}`);
    await expect(page.getByTestId('agent-prompt-box')).toBeVisible();
    await expect(page.getByTestId('first-prompt')).toBeVisible();
    if (process.env.OPENGEN_EDITION === 'oss') {
      await expect(page.getByRole('link', { name: 'Add workspace credit ↗' })).toHaveCount(0);
    } else {
      await expect(
        page.getByRole('link', { name: 'Add workspace credit ↗' }).first(),
      ).toHaveAttribute('href', '/billing');
    }
    await expect(page.locator('main')).not.toContainText('/absolute/private/opengen-client');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `/docs/clients/${slug} mobile overflow`,
    ).toBeLessThanOrEqual(390);
  }

  await page.goto('/docs/clients/cli');
  await expect(page.locator('main')).toContainText('OPENGEN_API_URL');
  await expect(page.locator('main')).not.toContainText('opengen quote');
  await expect(page.locator('main')).toContainText('opengen generate --input request.json');
  await page.getByRole('button', { name: 'Copy first prompt', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    isOss ? 'openai/gpt-image-2.5-flare' : firstImage.modelId,
  );

  await page.goto('/bytedance/seedance-2.5');
  const variantSection = page.locator(
    '[data-testid="series-variant"][data-model-id="bytedance/seedance-2.5"]',
  );
  await variantSection.getByRole('button', { name: 'Agent prompt', exact: true }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('/llms.txt');
  expect(copied).toContain('bytedance/seedance-2.5');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('docs and guide pages inside DocsShell align with the sidebar and preserve lead intro sizing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto('/docs');
  const docsSidebar = page.getByRole('complementary', { name: 'Documentation navigation' });
  const docsMain = page.locator('main.docs-page');
  const docsIntro = page.locator('main.docs-page p.docs-intro');

  await expect(docsSidebar).toBeVisible();
  await expect(docsMain).toBeVisible();
  await expect(docsIntro).toBeVisible();

  const [sidebarBox, mainBox] = await Promise.all([
    docsSidebar.boundingBox(),
    docsMain.boundingBox(),
  ]);
  expect(sidebarBox).not.toBeNull();
  expect(mainBox).not.toBeNull();
  expect(Math.abs(mainBox!.y - sidebarBox!.y)).toBeLessThanOrEqual(2);
  expect(
    await docsIntro.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThanOrEqual(17.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);

  await page.goto('/docs/guides/image-to-video');
  const guideSidebar = page.getByRole('complementary', { name: 'Documentation navigation' });
  const guideMain = page.locator('main.docs-page');
  const guideBody = page.locator('main.docs-page article.docs-body');
  const guideIntro = page.locator('main.docs-page > p.docs-intro');

  await expect(guideSidebar).toBeVisible();
  await expect(guideBody).toBeVisible();

  const [guideSidebarBox, guideMainBox] = await Promise.all([
    guideSidebar.boundingBox(),
    guideMain.boundingBox(),
  ]);
  expect(guideSidebarBox).not.toBeNull();
  expect(guideMainBox).not.toBeNull();
  expect(Math.abs(guideMainBox!.y - guideSidebarBox!.y)).toBeLessThanOrEqual(2);
  expect(
    await guideIntro.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThanOrEqual(17.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
});

test('a free comparison carries exact settings and selected provider into MCP, API and the model page', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  const submissions: string[] = [];
  await page.route('**/v1/generations', (r) => {
    if (r.request().method() === 'POST') submissions.push('generation');
    return r.abort();
  });
  await page.goto('/docs');
  const lab = page.getByTestId('docs-price-lab');
  await lab.getByRole('button', { name: 'Video', exact: true }).click();
  const model = lab.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveText('Seedance 2.5');
  await lab.getByLabel('Sample settings').selectOption({ label: '720p · 5s' });
  await lab
    .getByRole('group', { name: 'Provider estimates' })
    .getByRole('button', { name: /Replicate/ })
    .click();
  await lab.getByRole('button', { name: 'Copy cURL estimate' }).click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain('/v1/pricing/estimate');
  expect(curl).not.toMatch(/Authorization|OPENGEN_API_KEY/);
  await expect(lab.locator('pre')).toHaveText(curl);
  const body = JSON.parse(curl.split("<<'JSON'\n")[1]!.split('\nJSON')[0]!);
  expect(body.routeId).toContain('replicate');
  expect(body.input).toMatchObject({ duration: 5, resolution: '720p' });
  await lab.getByRole('button', { name: 'Copy MCP estimate' }).click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain('/mcp/readonly');
  expect(JSON.parse(prompt.split('\n\n')[1]!)).toEqual(body);
  await expect(lab.locator('pre')).toHaveText(prompt);
  await lab.getByRole('link', { name: 'Model & settings' }).click();
  const connect = page.getByTestId('series-connect');
  await expect(connect).toHaveAttribute('data-model-id', body.modelId);
  await expect(connect).toContainText('Replicate');
  const link = page.locator('#estimate').getByRole('link', { name: 'Playground' });
  // The settings from the URL replace the page's cheapest estimate after hydration.
  const linkParam = async (name: string) =>
    new URL((await link.getAttribute('href'))!, page.url()).searchParams.get(name);
  await expect.poll(() => linkParam('sample')).toContain('720p:5');
  expect(await linkParam('route')).toBe(body.routeId);
  expect(submissions).toEqual([]);
});

test('single-model comparison links omit ?variant= and restore non-default provider and settings directly and via legacy 308 redirect', async ({
  page,
}) => {
  await page.goto('/docs');
  const lab = page.getByTestId('docs-price-lab');
  const model = lab.getByRole('combobox', { name: 'Model' });
  await expect(model).toHaveText('GPT Image 2.5 Flare');
  await model.click();
  await lab.getByRole('option', { name: 'Nano Banana 3', exact: true }).click();
  await lab.getByLabel('Sample settings').selectOption({ label: '4K' });
  await lab
    .getByRole('group', { name: 'Provider estimates' })
    .getByRole('button', { name: /Replicate/ })
    .click();

  const detailsHref = await lab
    .getByRole('link', { name: 'Model & settings' })
    .getAttribute('href');
  const detailsUrl = new URL(detailsHref!, 'https://opengen.dev');
  expect(detailsUrl.pathname).toBe('/google/nano-banana-3');
  expect(detailsUrl.searchParams.has('variant')).toBe(false);
  expect(detailsUrl.searchParams.get('operation')).toBe('text-to-image');
  expect(detailsUrl.searchParams.get('route')).toBe('replicate-undisclosed/google-nano-banana-3');
  expect(detailsUrl.searchParams.get('sample')).toContain('4K');

  await lab.getByRole('link', { name: 'Model & settings' }).click();
  await expect(page).toHaveURL(/\/google\/nano-banana-3\?operation=text-to-image/);
  expect(new URL(page.url()).searchParams.has('variant')).toBe(false);
  const connect = page.getByTestId('series-connect');
  await expect(connect).toHaveAttribute('data-model-id', 'google/nano-banana-3');
  await expect(connect).toContainText('Replicate');
  const pgLink = page.locator('#estimate').getByRole('link', { name: 'Playground' });
  // The page starts with its cheapest estimate, which can be this route in another
  // resolution. The settings from the URL replace it after hydration.
  const pgParam = async (name: string) =>
    new URL((await pgLink.getAttribute('href'))!, page.url()).searchParams.get(name);
  await expect.poll(() => pgParam('sample')).toBe(detailsUrl.searchParams.get('sample'));
  expect(await pgParam('route')).toBe('replicate-undisclosed/google-nano-banana-3');

  // Legacy single-model ?variant= sample URLs 308-redirect without variant and still restore the pinned sample.
  const legacyParams = new URLSearchParams(detailsUrl.searchParams);
  legacyParams.set('variant', 'google/nano-banana-3');
  await page.goto(`/google/nano-banana-3?${legacyParams.toString()}#connect`);
  expect(new URL(page.url()).pathname).toBe('/google/nano-banana-3');
  expect(new URL(page.url()).searchParams.has('variant')).toBe(false);
  await expect(connect).toHaveAttribute('data-model-id', 'google/nano-banana-3');
  await expect(connect).toContainText('Replicate');
  await expect.poll(() => pgParam('sample')).toBe(detailsUrl.searchParams.get('sample'));
  expect(await pgParam('route')).toBe('replicate-undisclosed/google-nano-banana-3');
});
test('guide links and model actions preserve the requested operation', async ({ page }) => {
  for (const [op, id] of [
    ['image-to-video', 'bytedance/seedance-2.5'],
    ['image-edit', 'google/nano-banana-3'],
    ['image-to-video', 'minimax/h3-max'],
  ] as const) {
    await page.goto('/docs/guides/' + op + '?model=' + encodeURIComponent(id));
    const picker = page.getByRole('region', { name: 'Choose an exact model' });
    await expect(picker).toContainText(id);
    const direct = picker.getByRole('link', { name: 'MCP & API' });
    await expect(direct).toHaveAttribute('href', new RegExp('operation=' + op + '#connect'));
    await page
      .getByTestId('supported-models-section')
      .locator('a[href$="#variant-' + id.replaceAll('/', '-') + '"]')
      .first()
      .click();
    const c = page.getByTestId('series-connect');
    await expect(c).toHaveAttribute('data-model-id', id);
    await expect(c).toHaveAttribute('data-operation', op);
    const entry = page.locator('[data-testid="series-variant"][data-model-id="' + id + '"]');
    await entry.locator('a[href="#connect"]').first().click();
    await expect(c).toHaveAttribute('data-model-id', id);
    await expect(c).toHaveAttribute('data-operation', op);
    await expect(entry.getByRole('link', { name: /^Try / }).first()).toHaveAttribute(
      'href',
      new RegExp('operation=' + op),
    );
  }
});
test('docs search marks the words it repeats as private', async ({ page }) => {
  await page.goto('/docs');
  const input = await openDocsSearch(page);
  await input.fill('Ada Lovelace zzqx');
  const empty = page.getByTestId('docs-search-modal').getByRole('status');
  await expect(empty).toHaveText(/^No matches for “Ada Lovelace zzqx”\. Try a model ID/);
  await expect(empty.locator('.og-private-text')).toHaveText('Ada Lovelace zzqx');
});

test('docs search puts exact model names first and links to fields, tools and error answers', async ({
  page,
}) => {
  await page.goto('/docs');
  for (const [term, path] of [
    ['Seedance 2.5', '/bytedance/seedance-2.5?variant=bytedance%2Fseedance-2.5'],
    ['MiniMax H3', '/minimax/h3?variant=minimax%2Fh3'],
    ['maxCostMicros', '/docs/pricing-and-analytics#what-do-the-estimate-and-spending-limit-mean'],
    ['compare providers', '/docs/pricing-and-analytics#compare'],
    ['estimate_cost', '/docs/mcp#estimate_cost'],
    ['429', '/docs/errors#429'],
  ] as const) {
    const input = await openDocsSearch(page);
    await input.fill(term);
    await expect(
      page.getByTestId('docs-search-modal').locator('[data-result-index="0"] a'),
    ).toHaveAttribute('href', path);
    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
  }
});

test('one click copies a capped generation for the selected route, previews it and never submits it', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  const writes: string[] = [];
  await page.route('**/v1/**', (route) => {
    if (route.request().method() === 'POST') {
      writes.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  await page.goto('/docs');
  const lab = page.getByTestId('docs-price-lab');
  const generate = lab.getByRole('region', { name: 'Generate with MCP and API' });
  await lab.getByRole('button', { name: 'Video', exact: true }).click();
  await lab.getByLabel('Sample settings').selectOption({ label: '720p · 5s' });
  await lab
    .getByRole('group', { name: 'Provider estimates' })
    .getByRole('button', { name: /Replicate/ })
    .click();
  const preview = generate.locator('pre');
  const copyMcpBtn = generate.getByRole('button', { name: 'Copy MCP prompt', exact: true });
  const copyBtnBefore = (await copyMcpBtn.boundingBox())!;
  await copyMcpBtn.click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  await expect(preview).toHaveText(prompt);
  // CopyButton reserves idle/copied label width so toggling "Copied" <-> "Copy MCP prompt" never reflows .generationRow or shifts .generationPreview.
  const copyBtnCopied = (await generate
    .getByRole('button', { name: 'Copied', exact: true })
    .boundingBox())!;
  expect(Math.abs(copyBtnCopied.width - copyBtnBefore.width)).toBeLessThanOrEqual(1);
  const previewBoxWhileCopied = (await preview.boundingBox())!;
  await expect(
    generate.getByRole('button', { name: 'Copy MCP prompt', exact: true }),
  ).toBeVisible();
  const previewBoxAfterReset = (await preview.boundingBox())!;
  expect(Math.abs(previewBoxAfterReset.y - previewBoxWhileCopied.y)).toBeLessThanOrEqual(1);
  expect(prompt).toContain('Wait for my approval');
  const call = JSON.parse(prompt.split('\n\n')[1]!);
  expect(call.tool).toBe('generate');
  const { idempotencyKey, ...body } = call.arguments;
  expect(idempotencyKey).toBeTruthy();
  expect(body).toMatchObject({
    operation: 'text-to-video',
    modelId: 'bytedance/seedance-2.5',
    billing: 'managed',
    input: { duration: 5, resolution: '720p' },
  });
  expect(body.maxCostMicros).toBeGreaterThan(0);
  expect(body.routeId).toContain('replicate');
  await generate.getByRole('button', { name: 'Copy cURL', exact: true }).click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  await expect(preview).toHaveText(curl);
  expect(curl).toContain('/v1/generations');
  expect(curl).toContain('Idempotency-Key: ' + idempotencyKey);
  expect(JSON.parse(curl.split("<<'JSON'\n")[1]!.split('\nJSON')[0]!)).toEqual(body);
  const play = generate.getByRole('link', { name: 'Open in Playground' });
  const params = new URL((await play.getAttribute('href'))!, page.url()).searchParams;
  expect(params.get('model')).toBe(body.modelId);
  expect(params.get('route')).toBe(body.routeId);
  expect(params.get('sample')).toContain('720p:5');
  expect(params.has('prompt')).toBe(false);
  await lab.getByRole('button', { name: 'Speech', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await generate.getByRole('button', { name: 'Copy cURL', exact: true }).click();
  await expect(preview).toContainText('"text-to-speech"');
  await expect(preview).not.toContainText(idempotencyKey);
  expect(writes).toEqual([]);
});

test('a section link preserves a changed sample and a same-page MCP search opens its answer', async ({
  page,
}) => {
  await page.goto('/docs');
  const lab = page.getByTestId('docs-price-lab');
  await lab.getByRole('button', { name: 'Video', exact: true }).click();
  await lab.getByRole('link', { name: 'Quickstart', exact: true }).click();
  await expect(lab.getByLabel('Model', { exact: true })).toHaveText('Seedance 2.5');
  await lab.getByRole('button', { name: 'Image', exact: true }).click();
  await page.locator('aside a[href="#prerequisites"]').click();
  await expect(lab.getByLabel('Model', { exact: true })).toHaveText('GPT Image 2.5 Flare');
  await page.goto('/docs/mcp');
  const input = await openDocsSearch(page);
  await input.fill('job_get');
  await expect(
    page.getByTestId('docs-search-modal').locator('[data-result-index="0"] a'),
  ).toHaveAttribute('href', '/docs/mcp#job_get');
  await input.press('Enter');
  await expect(page.locator('article#job_get')).toBeVisible();
  await expect(page.locator('article#job_get')).toContainText('idempotencyKey');
});

test('guide controls cannot accept edits before hydration', async ({ page }) => {
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/_next/**/*.js*', async (route) => {
    await gate;
    await route.continue();
  });
  const guide = page.locator('#guide-example');
  const settings = guide.getByRole('combobox', { name: 'Settings', exact: true });
  try {
    await page.goto('/docs/guides/text-to-video', { waitUntil: 'commit' });
    await expect(settings).toBeDisabled();
    await expect(guide.getByRole('combobox', { name: 'Provider' })).toBeDisabled();
    await expect(guide.getByRole('textbox', { name: 'Prompt' })).toBeDisabled();
  } finally {
    resume();
  }
  await expect(settings).toBeEnabled({ timeout: 10000 });
  await settings.selectOption({ label: '720p · 5s' });
  await expect(guide.getByRole('link', { name: 'Open in Playground' })).toHaveAttribute(
    'href',
    /720p(%3A|:)5/,
  );
});

test('guide example updates the price, MCP and API requests and Playground together', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  const posts: string[] = [];
  await page.route('**/v1/**', (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  await page.goto('/docs/guides/text-to-video');
  const guide = page.getByRole('region', { name: 'Choose an exact model' });
  await expect(guide.getByRole('combobox', { name: 'Model', exact: true })).toHaveText(
    'Seedance 2.5',
  );
  await guide
    .getByRole('combobox', { name: 'Settings', exact: true })
    .selectOption({ label: '720p · 5s' });
  const provider = guide.getByRole('combobox', { name: 'Provider' });
  const route = await provider
    .locator('option')
    .filter({ hasText: 'Replicate' })
    .first()
    .getAttribute('value');
  await provider.selectOption(route!);
  await guide.getByRole('button', { name: 'Copy MCP prompt', exact: true }).click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  const { idempotencyKey, ...request } = JSON.parse(prompt.split('\n\n')[1]!).arguments;
  expect(request).toMatchObject({
    modelId: 'bytedance/seedance-2.5',
    routeId: route,
    operation: 'text-to-video',
    input: { duration: 5, resolution: '720p' },
  });
  expect(request.maxCostMicros).toBeGreaterThan(0);
  await guide.getByRole('button', { name: 'Copy cURL', exact: true }).click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain('Idempotency-Key: ' + idempotencyKey);
  expect(JSON.parse(curl.split("<<'JSON'\n")[1]!.split('\nJSON')[0]!)).toEqual(request);
  await expect(guide.getByRole('link', { name: 'Edit prompt & settings' })).toHaveCount(0);
  const link = guide.getByRole('link', { name: 'Open in Playground' });
  const url = new URL((await link.getAttribute('href'))!, page.url());
  expect(url.searchParams.get('route')).toBe(route);
  expect(url.searchParams.get('sample')).toContain('720p:5');
  expect(url.searchParams.get('operation')).toBe('text-to-video');
  await guide.getByRole('combobox', { name: 'Model', exact: true }).click();
  await guide.getByRole('option', { name: 'MiniMax H3 Max', exact: true }).click();
  await expect(guide.locator('pre')).toHaveCount(0);
  await expect(guide.getByRole('combobox', { name: 'Settings', exact: true })).toHaveValue(/\d+/);
  await expect(guide).toContainText('0.92s');
  await expect(guide).toContainText('minimax/h3-max');
  await page.goto('/docs/guides/image-to-video?model=minimax%2Fh3-max');
  await guide.getByRole('button', { name: 'Copy cURL template' }).click();
  const template = await page.evaluate(() => navigator.clipboard.readText());
  expect(template).toContain('REPLACE_WITH_OWNED_ASSET_KEY');
  expect(template).toContain('"maxCostMicros": 0');
  expect(template).toContain('"operation": "image-to-video"');
  expect(template).toContain('"modelId": "minimax/h3-max"');
  expect(posts).toEqual([]);
});

test('MCP directory filters tools, connects arguments to the API and restores a deep link', async ({
  page,
}) => {
  await page.goto('/docs/mcp#find_models');
  const tools = page.getByRole('region', { name: 'MCP tool directory' });
  const panel = tools.locator('article:visible');
  await expect(panel).toHaveAttribute('id', 'find_models');
  await expect(panel).toContainText('listCollections');
  await expect(panel.getByRole('link', { name: /GET.*v1\/models/ })).toHaveAttribute(
    'href',
    '/docs/api#models.list',
  );
  await tools.getByLabel('Search MCP tools').fill('idempotencyKey');
  const nav = tools.getByRole('navigation', { name: 'MCP tools' });
  await nav.getByRole('link', { name: /job_get/ }).click();
  await expect(panel).toHaveAttribute('id', 'job_get');
  await expect(panel).toContainText('idempotencyKey');
  await page.reload();
  await expect(panel).toHaveAttribute('id', 'job_get');
  await tools.getByLabel('Filter by access').selectOption('Destructive');
  await expect(nav.getByRole('link')).toHaveCount(2);
  await expect(panel).toHaveCount(1);
  await expect(panel).toContainText('generate');
  await tools.getByLabel('Search MCP tools').fill('nonexistent');
  await expect(tools.getByText('No matching tools.', { exact: false })).toBeVisible();
  await tools.getByRole('button', { name: 'Clear filters' }).click();
  await expect(nav.getByRole('link')).toHaveCount(26);
  await page.setViewportSize({ width: 390, height: 844 });
  await nav.getByRole('link', { name: /Start a generation/ }).click();
  await expect(panel).toHaveAttribute('id', 'generate');
  await expect(panel).toContainText('maxCostMicros');
  await expect(panel.getByRole('link', { name: /Build a generation/ })).toHaveAttribute(
    'href',
    '/docs/quickstart#compare',
  );
  await page.goBack();
  await expect(panel).toHaveAttribute('id', 'estimate_cost');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('an inline guide edit updates the exact request and opens a private Playground draft', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  const edits: string[] = [];
  const submitted: string[] = [];
  await page.route('**/v1/generations', (r) => {
    submitted.push(r.request().method());
    return r.abort();
  });
  await page.route('**/v1/pricing/estimate', (r) => {
    const { modelId, operation, routeId, input } = r.request().postDataJSON();
    edits.push(input.prompt);
    const rejected = input.prompt === 'bad route';
    return r.fulfill({
      json: {
        estimateOnly: true,
        modelId,
        operation,
        selectedRouteId: rejected ? null : routeId,
        recommendedMaxCostMicros: rejected ? null : 465000,
        candidates: [{ routeId, executable: !rejected, estimatedCostMicros: 423000, issues: [] }],
      },
    });
  });
  await page.goto('/docs/guides/text-to-video');
  const guide = page.getByRole('region', { name: 'Choose an exact model' });
  const field = guide.getByRole('textbox', { name: 'Prompt', exact: true });
  const mcp = guide.getByRole('button', { name: 'Copy MCP prompt', exact: true });
  const api = guide.getByRole('button', { name: 'Copy cURL', exact: true });
  const initial = await field.inputValue();
  await field.fill('bad route');
  await expect(mcp).toBeDisabled();
  await expect(guide).toContainText('Catalog estimate');
  await expect(guide).toContainText('Limit unavailable');
  await expect(guide.getByRole('button', { name: 'Open in Playground' })).toBeEnabled();
  await expect(api).toBeDisabled();
  await guide.getByRole('button', { name: 'Reset sample' }).click();
  await expect(field).toHaveValue(initial);
  const text = 'An observatory dome opens to reveal the northern lights.';
  await field.fill(text);
  await expect(guide).toContainText('$0.42');
  await expect(guide).toContainText('$0.47');
  await guide
    .getByRole('combobox', { name: 'Settings', exact: true })
    .selectOption({ label: '720p · 5s' });
  await expect(field).toHaveValue(text);
  await mcp.click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  const { idempotencyKey, ...body } = JSON.parse(prompt.split('\n\n')[1]!).arguments;
  expect(body).toMatchObject({
    input: { prompt: text, resolution: '720p', duration: 5 },
    maxCostMicros: 465000,
  });
  await api.click();
  const curl = await page.evaluate(() => navigator.clipboard.readText());
  expect(curl).toContain('Idempotency-Key: ' + idempotencyKey);
  expect(JSON.parse(curl.split("<<'JSON'\n")[1]!.split('\nJSON')[0]!)).toEqual(body);
  await expect(guide.locator('pre[data-og-private]')).toContainText(text);
  await guide.getByRole('button', { name: 'Open in Playground' }).click();
  await page.waitForURL('**/playground?**');
  await expect(page.getByLabel('Prompt', { exact: true })).toHaveValue(text);
  await expect(page.getByLabel('Provider route', { exact: true })).toHaveValue(body.routeId);
  await expect(page.getByRole('combobox', { name: 'Duration', exact: true })).toHaveValue('5');
  await expect(page.getByRole('combobox', { name: 'Resolution', exact: true })).toHaveValue('720p');
  expect(page.url()).not.toContain('observatory');
  expect(page.url()).not.toContain('#guide-');
  expect(
    await page.evaluate(() => sessionStorage.getItem('opengen.playground.v1:guide-text')),
  ).toBeNull();
  expect(submitted).toEqual([]);
  expect(edits).toContain(text);
});
test('speech guides retain the edited text per model and use its own character count', async ({
  page,
}) => {
  await page.route('**/v1/pricing/estimate', (r) => {
    const { modelId, operation, routeId } = r.request().postDataJSON();
    return r.fulfill({
      json: {
        estimateOnly: true,
        modelId,
        operation,
        selectedRouteId: routeId,
        recommendedMaxCostMicros: 9000,
        candidates: [{ routeId, executable: true, estimatedCostMicros: 7500, issues: [] }],
      },
    });
  });
  await page.goto('/docs/guides/text-to-speech');
  const guide = page.getByRole('region', { name: 'Choose an exact model' });
  const field = guide.getByRole('textbox', { name: 'Speech text' });
  const model = guide.getByRole('combobox', { name: 'Model', exact: true });
  await field.fill('Hello!');
  await expect(guide).toContainText('6 characters');
  await expect(guide).toContainText('$0.0075');
  await expect(guide.getByRole('combobox', { name: 'Text length' })).toHaveCount(0);
  await model.click();
  await guide.getByRole('option', { name: 'Eleven v4 Turbo', exact: true }).click();
  await expect(field).not.toHaveValue('Hello!');
  await model.click();
  await guide.getByRole('option', { name: 'Eleven v4', exact: true }).click();
  await expect(field).toHaveValue('Hello!');
  await field.fill('  ');
  await expect(guide.getByRole('button', { name: 'Copy cURL', exact: true })).toBeDisabled();
});

test('the guide outline is immediately visible and follows section links, scrolling and Back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/docs/guides/text-to-image');
  const rail = page.getByRole('complementary', { name: 'Page sections' });
  const nav = rail.getByRole('navigation', { name: 'On this page' });
  const prereq = nav.getByRole('link', { name: 'Prerequisites', exact: true });
  const fields = nav.getByRole('link', {
    name: 'Canonical text-to-image input fields',
    exact: true,
  });
  const example = nav.locator('a[href="#guide-example"]');
  await expect(prereq).toBeInViewport();
  await expect(fields).toHaveAttribute('data-level', '3');
  await expect(example).toHaveAttribute('aria-current', 'location');
  const old = page.getByRole('complementary', { name: 'Documentation navigation' });
  await expect(old.getByText('On this page')).toHaveCount(0);
  await page.getByLabel('Prompt', { exact: true }).fill('A marble arch at dawn.');
  await prereq.click();
  await expect(page).toHaveURL(/#prerequisites$/);
  await expect(prereq).toHaveAttribute('aria-current', 'location');
  await fields.click();
  await expect(fields).toHaveAttribute('aria-current', 'location');
  await expect(page.locator('h3#canonical-text-to-image-input-fields')).toBeInViewport();
  await page.goBack();
  await expect(prereq).toHaveAttribute('aria-current', 'location');
  await expect(page.locator('h2#prerequisites')).toBeInViewport();
  // Wait for smooth scroll from Back navigation to settle so compositor momentum
  // cannot pull #supported-models past the 64px outline threshold after scrollIntoView.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const start = window.scrollY;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => resolve(Math.abs(window.scrollY - start))),
            );
          }),
      ),
    )
    .toBe(0);
  await page
    .locator('#supported-models')
    .evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
  await expect(nav.locator('[aria-current="location"]')).toHaveText('Supported Models');
  await example.click();
  await expect(example).toHaveAttribute('aria-current', 'location');
  await expect(page.getByLabel('Prompt', { exact: true })).toHaveValue('A marble arch at dawn.');
});

test('the mobile section selector stays visible and scrolls to nested headings below the bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/docs/guides/text-to-image#prerequisites');
  const toggle = page.locator('summary').filter({ hasText: 'On this page' });
  await expect(toggle).toBeInViewport();
  await expect(toggle).toContainText('Prerequisites');
  await toggle.click();
  const menu = page.getByRole('navigation', { name: 'On this page' });
  await menu.getByRole('link', { name: 'Canonical text-to-image input fields' }).click();
  await expect(menu).not.toBeVisible();
  await expect(toggle).toContainText('Canonical text-to-image input fields');
  await expect(toggle).toBeInViewport();
  await expect
    .poll(() =>
      page
        .locator('h3#canonical-text-to-image-input-fields')
        .evaluate((el) => el.getBoundingClientRect().top),
    )
    .toBeGreaterThan(63);
  await expect(page.locator('h3#canonical-text-to-image-input-fields')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Instinct uses public discovery in its setup guide, copy buttons and Markdown', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/docs/clients/instinct');
  const main = page.locator('main');
  await expect(main).toContainText('VERIFICATION PENDING');
  await expect(main).not.toContainText('workspace balance');
  await main.getByRole('button', { name: 'Copy address for Instinct', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/\/mcp\/readonly$/);
  await main.getByRole('button', { name: 'Copy first prompt' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/mcp/readonly');
  const md = await page.request.get('/docs/clients/instinct.md');
  expect(md.ok()).toBeTruthy();
  const content = await md.text();
  expect(content).toContain('find_models');
  expect(content).toContain('/mcp/readonly');
  expect(content).not.toMatch(/workspace balance|\/mcp(?:\s|$)/);
});

test('docs above-the-fold conversion bridge copies inline with zero shift, syncs to floating bar, and keeps header clear', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.route('**/api/promotions', (route) =>
    route.fulfill({
      json: { data: { authenticated: false, enabled: false, promotions: [], banner: null } },
    }),
  );

  for (const vp of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    for (const path of ['/docs', '/docs/mcp', '/docs/quickstart', '/docs/guides/text-to-image']) {
      await page.goto(path);
      const strip = page.getByTestId('docs-conversion-strip');
      await expect(strip).toBeVisible();
      const box = (await strip.boundingBox())!;
      expect(box.y + box.height, `${path} strip fits above fold at ${vp.width}px`).toBeLessThan(
        vp.height,
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        vp.width,
      );
      if (vp.width >= 1280) {
        const clearance = await page.evaluate(() => {
          const docsLink = document.querySelector<HTMLElement>('.header-links .nav-docs');
          const searchBtn = document.querySelector<HTMLElement>(
            '[data-testid="docs-search-trigger"]',
          );
          if (!docsLink || !searchBtn) return null;
          return searchBtn.getBoundingClientRect().left - docsLink.getBoundingClientRect().right;
        });
        expect(clearance, `${path} header Docs/Search gap`).not.toBeNull();
        expect(clearance!).toBeGreaterThanOrEqual(8);
      }
    }
  }

  // Test nonblocking 1-click inline copy, zero layout shift, floating bar sync, and setup dialog on /docs
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/docs');
  const strip = page.getByTestId('docs-conversion-strip');
  const connectBtn = strip.getByTestId('docs-strip-connect-agent');
  const primaryCta = strip.getByTestId('docs-strip-primary-cta');
  await expect(primaryCta).toHaveAttribute('rel', 'nofollow');
  const beforeConnectBox = (await connectBtn.boundingBox())!;
  const beforePrimaryBox = (await primaryCta.boundingBox())!;
  const compareBeforeY = (await page.getByTestId('docs-price-lab').boundingBox())!.y;

  await connectBtn.click();
  await expect(connectBtn.getByText('Paste into your agent')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(connectBtn).toBeFocused();
  expect(await connectBtn.boundingBox()).toEqual(beforeConnectBox);
  expect(await primaryCta.boundingBox()).toEqual(beforePrimaryBox);
  // PostCopySignupBanner renders as a fixed overlay so #compare / PriceLab never shifts downward on copy.
  expect((await page.getByTestId('docs-price-lab').boundingBox())!.y).toBe(compareBeforeY);
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('/mcp/readonly');

  // Scroll past top strip -> floating bar mounts with synced inline copied confirmation
  await strip.evaluate((el) =>
    window.scrollBy({ top: el.getBoundingClientRect().bottom + 40, behavior: 'instant' }),
  );
  const floatingBar = page.getByTestId('docs-floating-bar');
  await expect(floatingBar).toBeVisible();
  await expect(floatingBar.getByText('Paste into your agent')).toBeVisible();
  await expect(floatingBar.getByTestId('docs-floating-primary-cta')).toHaveAttribute(
    'rel',
    'nofollow',
  );

  // DocsSearch modal hides the floating bar cleanly
  await openDocsSearch(page);
  await expect(floatingBar).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(floatingBar).toBeVisible();

  // Footer stays clear of the floating bar at the bottom of the page
  await expect
    .poll(async () => {
      await page.evaluate(() =>
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
      );
      const lastFooterBox = await page.locator('.site-footer a').last().boundingBox();
      const floatingBox = await floatingBar.boundingBox();
      if (!lastFooterBox || !floatingBox) return false;
      return lastFooterBox.y + lastFooterBox.height < floatingBox.y;
    })
    .toBe(true);

  // Scroll back to top -> floating bar unmounts; MCP setup link opens the client dialog
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(floatingBar).toHaveCount(0);
  const setupLink = strip.getByRole('link', { name: 'MCP setup', exact: true });
  await setupLink.click();
  const dialog = page.getByRole('dialog', { name: 'Connect agent' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(setupLink).toBeFocused();

  // Guide pages carry rel="nofollow" on compatible model+operation /playground links and load Playground HTTP 200
  for (const [guidePath, expectedModel, expectedOp] of [
    ['/docs/guides/text-to-image', 'openai/gpt-image-2.5-flare', 'text-to-image'],
    ['/docs/guides/text-to-video', 'bytedance/seedance-2.5', 'text-to-video'],
    ['/docs/guides/text-to-speech', 'elevenlabs/eleven-v4', 'text-to-speech'],
  ] as const) {
    await page.goto(guidePath);
    const guidePlayLink = page
      .getByTestId('docs-conversion-strip')
      .getByRole('link', { name: 'Try free in Playground →' });
    await expect(guidePlayLink).toHaveAttribute(
      'href',
      `/playground?model=${encodeURIComponent(expectedModel)}&operation=${expectedOp}`,
    );
    await expect(guidePlayLink).toHaveAttribute('rel', 'nofollow');
    if (expectedOp !== 'text-to-image') {
      const [navRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/playground' && res.request().isNavigationRequest(),
        ),
        guidePlayLink.click(),
      ]);
      expect(navRes.status(), `${guidePath} -> Playground status`).toBe(200);
      await expect(page).toHaveURL(
        new RegExp(
          `/playground\\?model=${encodeURIComponent(expectedModel)}&operation=${expectedOp}$`,
        ),
      );
      await expect(page.getByRole('heading', { level: 1 })).not.toContainText('404');
    }
  }
});

test('docs conversion bridge falls back to selectable prompt dialog when clipboard is blocked', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('Denied')) },
    }),
  );
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
  await page.goto('/docs/mcp');
  const connectBtn = page.getByTestId('docs-strip-connect-agent');
  await connectBtn.click();
  const dialog = page.getByRole('dialog', { name: 'Connect agent' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('status')).toContainText('Copy unavailable');
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(connectBtn).toBeFocused();
});

test('opening the MCP address in a browser leads to a connect button or command for every assistant', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/mcp');
    await expect(page).toHaveURL(/\/docs\/clients$/);
    // The first screen has the result, both large buttons and, on the hosted site, the offer.
    const first = page.getByTestId('guide-first-screen');
    for (const name of [/^Add to Claude/, /^Connect ChatGPT/])
      await expect(first.getByRole('link', { name })).toBeInViewport({ ratio: 1 });
    await expect(first.getByRole('img', { name: /Coffee dripping/ })).toBeInViewport();
    if (isOss) await expect(first.getByTestId('guide-free')).toHaveCount(0);
    else await expect(first.getByTestId('guide-free')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const address = `${new URL(page.url()).origin}/mcp`;
  const claude = new URL(
    (await page.getByRole('link', { name: /^Add to Claude/ }).getAttribute('href'))!,
  );
  expect(claude.origin + claude.pathname).toBe('https://claude.ai/customize/connectors');
  expect(claude.searchParams.get('connectorUrl')).toMatch(/\/mcp$/);

  // Every assistant, open or closed, ends in something to press or copy that names an MCP address.
  const cards = page.locator('[data-connect]');
  // The source must read "VS Code", not the icon's letters and then the name.
  expect(
    await cards.evaluateAll((els) =>
      els.filter(
        (el) =>
          el.querySelector('h3, summary')?.textContent?.trim() !== el.getAttribute('data-connect'),
      ),
    ),
  ).toEqual([]);
  // Every assistant but Claude and ChatGPT, which have the large buttons at the top.
  expect(await cards.count()).toBe(connectActions('').length - 2 + 1);
  const { origin } = new URL(claude.searchParams.get('connectorUrl')!);
  const actions = [...connectActions(origin), otherAppAction(origin)];
  for (const card of await cards.all()) {
    const name = await card.getAttribute('data-connect');
    if (await card.evaluate((el) => el instanceof HTMLDetailsElement))
      await card.locator('summary').click();
    const copy = card.getByRole('button', { name: /^Copy / });
    await expect(copy, name!).toBeVisible();
    // Clear it first, or a button that does nothing passes on the last card's text.
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await copy.click();
    const action = actions.find((item) => item.name === name);
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()), { message: name! })
      .toBe(action!.copy!.text);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Assistants use the same address and must keep getting the protocol's own answer.
  const assistant = await page.request.get(address, { headers: { accept: 'text/event-stream' } });
  expect(assistant.status()).toBe(405);
  expect(await assistant.json()).toEqual({ error: 'Use Streamable HTTP POST /mcp.' });

  // A guide with two ways to connect shows both and does not link to itself in the text.
  await page.goto('/docs/clients/grok-bot');
  const guide = page.getByTestId('guide-first-screen');
  await expect(
    guide.getByRole('button', { name: 'Copy address for Grok Bot', exact: true }),
  ).toBeVisible();
  await expect(
    guide.getByRole('button', { name: 'Copy command for Grok Build CLI', exact: true }),
  ).toBeVisible();
  await expect(page.locator('main a[href="/docs/clients/grok-bot"]')).toHaveCount(0);

  // A link to an app without a guide opens its card.
  await page.goto('/docs/clients/gemini');
  await expect(page).toHaveURL(/\/docs\/clients#gemini$/);
  await expect(page.locator('details#gemini')).toHaveAttribute('open', '');

  // On a phone the main button comes back at the bottom once the first one is out of sight.
  await page.goto('/docs/clients/claude');
  const bar = page.getByRole('group', { name: 'Get started' });
  await expect(bar).toHaveCount(0);
  await page.getByRole('heading', { name: 'Good to know' }).scrollIntoViewIfNeeded();
  await expect(bar.getByRole('link', { name: /^Add to Claude/ })).toBeInViewport();
});

test('a setup guide opens with a cut-off percent sign after the # in its address', async ({
  page,
}) => {
  for (const [path, block] of [
    ['/docs/clients#100%', 'gemini'],
    ['/docs/clients/claude#50%-off', 'evidence'],
  ] as const) {
    await page.goto(path);
    // Opening a block needs the page's scripts, so by then the address has been read.
    await expect(async () => {
      await page.evaluate((id) => {
        window.location.hash = '';
        window.location.hash = id;
      }, block);
      await expect(page.locator(`details#${block}`)).toHaveAttribute('open', '', { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await expect(page.getByTestId('guide-first-screen')).toBeVisible();
  }
});

test('a setup guide shows the text when the browser refuses to copy it', async ({
  page,
  context,
}) => {
  await context.route('https://chatgpt.com/**', (route) => route.fulfill({ body: 'ChatGPT' }));
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('Denied')) },
    }),
  );
  await page.goto('/docs/clients');
  const { origin } = new URL((await page.locator('link[rel=canonical]').getAttribute('href'))!);
  const first = page.getByTestId('guide-first-screen');
  const chatgpt = first.getByRole('link', { name: /^Connect ChatGPT/ });
  const opened = context.waitForEvent('page');
  await chatgpt.click();
  await (await opened).close();
  await expect(chatgpt).toContainText('Copy the address below');
  await expect(first.getByRole('textbox')).toHaveValue(`${origin}/mcp`);

  // These cards do not print what they copy. Two lines must stay two lines.
  for (const name of ['VS Code', 'Cursor']) {
    const card = page.locator(`[data-connect="${name}"]`);
    await card.getByRole('button', { name: `for ${name}` }).click();
    await expect(card.getByRole('textbox')).toHaveValue(
      connectActions(origin).find((action) => action.name === name)!.copy!.text,
    );
  }

  await page.goto('/docs/clients/claude');
  const example = page.getByTestId('guide-examples').getByRole('listitem').first();
  await example.getByRole('button', { name: /^Copy prompt/ }).click();
  await expect(example.getByRole('textbox')).toHaveValue(/^Use OpenGen to make this picture with /);
});
