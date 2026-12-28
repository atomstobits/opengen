import { expect, test, type Locator, type Page } from '@playwright/test';
import { holdScripts, hydrated } from './hydration-helpers';

// Public pages only. No provider traffic, credentials, or billable jobs.
test.beforeEach(async ({ page }) => {
  await page.route('https://media.opengen.dev/**', (route) => route.abort());
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { authenticated: false, oidcEnabled: true } }),
  );
});

/** Uses the page as the server sent it, before any of its scripts have run. */
async function beforeScripts(page: Page, path: string, act: () => Promise<unknown>) {
  const resume = await holdScripts(page);
  try {
    await page.goto(path, { waitUntil: 'commit' });
    await act();
  } finally {
    resume();
  }
}

const button = (page: Page, name: string | RegExp, group?: string) =>
  (group ? page.getByRole('group', { name: group }) : page).getByRole('button', {
    name,
    exact: true,
  });
const agentPrompt = (page: Page) => page.getByLabel('Prompt for your agent');
const wish = (page: Page) => page.getByLabel('What should the video show?');
const setup = (page: Page) => page.getByRole('dialog', { name: 'Connect agent' });
const connect = (page: Page) => button(page, 'Connect an agent').first();

for (const { path, group, name } of [
  { path: '/', group: 'Model type', name: 'Image' },
  { path: '/models', name: 'Video' },
  { path: '/models', group: 'Curated collections', name: /^Code to Video/ },
  { path: '/examples', group: 'Filter by modality', name: /^Video/ },
  { path: '/playground', group: 'Operation', name: 'Edit image' },
  { path: '/playground', name: 'JSON' },
  { path: '/skills/blender-video', group: 'Length', name: '10 s' },
  { path: '/skills/blender-video', group: 'Shape', name: '9:16' },
  { path: '/skills/blender-video', group: 'Choose an agent', name: 'Codex' },
  { path: '/skills/reverse-video', group: 'Video input', name: 'Chat attachment' },
  { path: '/skills/reverse-video', group: 'Creative mode', name: 'Match the original' },
  { path: '/docs', group: 'Media type', name: 'Video' },
  { path: '/docs', group: 'Request preview', name: 'API request' },
  { path: '/docs/api', group: 'Filter by HTTP method', name: 'POST' },
])
  test(`“${name}” clicked before hydration is chosen on ${path}`, async ({ page }) => {
    const choice = button(page, name, group).first();
    await beforeScripts(page, path, async () => {
      await expect(choice).toHaveAttribute('aria-pressed', 'false');
      await choice.click();
    });
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  });

for (const { path, list, name } of [
  { path: '/playground', list: 'Playground view', name: 'MCP & API' },
  { path: '/docs/quickstart', list: 'Code examples', name: 'Python' },
  { path: '/docs/quickstart', list: 'Choose agent prompt or MCP client', name: 'Codex' },
])
  test(`the tab “${name}” clicked before hydration opens in “${list}”`, async ({ page }) => {
    const tab = page.getByRole('tablist', { name: list }).first().getByRole('tab', { name });
    await beforeScripts(page, path, async () => {
      await expect(tab).toHaveAttribute('aria-selected', 'false');
      await tab.click();
    });
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  });

test('several early choices all count, and the last one in a group wins', async ({ page }) => {
  await beforeScripts(page, '/skills/blender-video', async () => {
    await button(page, '15 s').click();
    await button(page, '9:16').click();
    await button(page, '10 s').click();
  });
  await expect(button(page, '10 s')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, '9:16')).toHaveAttribute('aria-pressed', 'true');
  await expect(agentPrompt(page)).toHaveValue(/9:16/);
});

const seeAll = (page: Page) =>
  page
    .getByTestId('playground-gallery')
    .getByRole('button', { name: /^(See all \d+|Show fewer)$/ });

test('an impatient second click does not undo the first', async ({ page }) => {
  const more = seeAll(page);
  await beforeScripts(page, '/playground', async () => {
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await more.click();
  });
  await expect(more).toHaveAttribute('aria-expanded', 'true');
});

// These buttons are off in the server's HTML and come on by themselves while the page gets ready.
// A repeated click would switch them off again. The last early click shows that all were repeated.
test('an early click on the collection in the address leaves it chosen', async ({ page }) => {
  const collection = button(page, /^Code to Video/, 'Curated collections');
  await beforeScripts(page, '/models?collection=code-to-video', async () => {
    await expect(collection).toHaveAttribute('aria-pressed', 'false');
    await collection.click();
    await button(page, 'Video').click();
  });
  await expect(button(page, 'Video')).toHaveAttribute('aria-pressed', 'true');
  await expect(collection).toHaveAttribute('aria-pressed', 'true');
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`an early click turns Autoplay on with motion “${reducedMotion}”`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const autoplay = page.getByRole('switch', { name: 'Autoplay' });
    await beforeScripts(page, '/bytedance/seedance-2.6', async () => {
      await expect(autoplay).toHaveAttribute('aria-checked', 'false');
      await autoplay.click();
      await connect(page).click();
    });
    await expect(setup(page)).toBeVisible();
    await expect(autoplay).toHaveAttribute('aria-checked', 'true');
  });

  test(`an early click plays the previews with motion “${reducedMotion}”`, async ({ page }) => {
    test.skip(process.env.OPENGEN_EDITION !== 'ee', 'Hosted examples');
    await page.emulateMedia({ reducedMotion });
    await beforeScripts(page, '/skills/reverse-video', async () => {
      await button(page, 'Play previews').first().click();
      await button(page, 'Match the original').click();
    });
    await expect(button(page, 'Match the original')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Pause previews').first()).toBeVisible();
  });
}

test('a click after hydration counts once', async ({ page }) => {
  const more = seeAll(page);
  await page.goto('/playground');
  await hydrated(more);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
});

test('an early idea fills the wish, also over text typed before it', async ({ page }) => {
  await beforeScripts(page, '/skills/blender-video', async () => {
    await wish(page).fill('A paper boat');
    await button(page, 'Logo reveal').click();
  });
  await expect(wish(page)).toHaveValue(/NORTHWIND/);
  await expect(agentPrompt(page)).toHaveValue(/NORTHWIND/);
});

test('an early idea never replaces text typed after it', async ({ page }) => {
  await beforeScripts(page, '/skills/blender-video', async () => {
    await button(page, 'Logo reveal').click();
    await wish(page).fill('A paper boat');
    await button(page, '10 s').click();
  });
  await expect(button(page, '10 s')).toHaveAttribute('aria-pressed', 'true');
  await expect(wish(page)).toHaveValue('A paper boat');
  await expect(agentPrompt(page)).toHaveValue(/A paper boat/);
});

test('an early operation keeps a prompt typed before it', async ({ page }) => {
  const prompt = page.locator('#playground-input-form textarea[name="prompt"]');
  const edit = button(page, 'Edit image', 'Operation');
  await beforeScripts(page, '/playground', async () => {
    await prompt.fill('A red bicycle');
    await edit.click();
  });
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await expect(prompt).toHaveValue('A red bicycle');
});

test('an early click opens the agent setup', async ({ page }) => {
  await beforeScripts(page, '/skills/blender-video', () => connect(page).click());
  await expect(setup(page)).toBeVisible();
});

test('an early click opens the docs search', async ({ page }) => {
  await beforeScripts(page, '/docs', () => page.getByTestId('docs-search-trigger').first().click());
  await expect(page.getByRole('combobox', { name: /search/i })).toBeVisible();
});

test('an early click opens the example of a model', async ({ page }) => {
  await beforeScripts(page, '/minimax/h3', () =>
    button(page, /^View prompt/)
      .first()
      .click(),
  );
  await expect(page.getByRole('dialog').first()).toBeVisible();
});

for (const { next, act } of [
  { next: 'another click', act: (page: Page) => button(page, '10 s').click() },
  { next: 'typing', act: (page: Page) => wish(page).fill('A paper boat') },
])
  test(`no window opens late when ${next} followed the early click`, async ({ page }) => {
    await beforeScripts(page, '/skills/blender-video', async () => {
      await connect(page).click();
      await act(page);
      await button(page, '9:16').click();
    });
    await expect(button(page, '9:16')).toHaveAttribute('aria-pressed', 'true');
    await expect(setup(page)).toBeHidden();
  });

// React has taken over here, but the early clicks are not repeated yet.
test.describe('in the moment before the early clicks are repeated', () => {
  const release = (page: Page) =>
    page.evaluate(() => (window as unknown as { runTimers(): void }).runTimers());
  test.beforeEach(({ page }) =>
    page.addInitScript(() => {
      const held: (() => void)[] = [];
      const real = window.setTimeout;
      const hold = (run: () => void, ms?: number, ...args: unknown[]) =>
        ms ? real(run, ms, ...args) : held.push(run);
      Object.assign(window, {
        setTimeout: hold,
        runTimers: () => held.splice(0).forEach((run) => run()),
      });
    }),
  );

  test('a newer choice wins', async ({ page }) => {
    await beforeScripts(page, '/skills/blender-video', () => button(page, '10 s').click());
    await hydrated(button(page, '15 s'));
    await button(page, '15 s').click();
    await release(page);
    await expect(button(page, '15 s')).toHaveAttribute('aria-pressed', 'true');
  });

  test('another click still cancels a window', async ({ page }) => {
    await beforeScripts(page, '/skills/blender-video', () => connect(page).click());
    await hydrated(button(page, '10 s'));
    await button(page, '10 s').click();
    await release(page);
    await expect(button(page, '10 s')).toHaveAttribute('aria-pressed', 'true');
    await expect(setup(page)).toBeHidden();
  });

  test('typing still protects the text from an idea', async ({ page }) => {
    await beforeScripts(page, '/skills/blender-video', () => button(page, 'Logo reveal').click());
    await hydrated(wish(page));
    await wish(page).fill('A paper boat');
    await release(page);
    await expect(wish(page)).toHaveValue('A paper boat');
  });
});

test('a number typed after an early preset cancels it', async ({ page }) => {
  // These stand in a folded section, which opens without scripts.
  const preset = page.locator('[aria-label="Size presets"] button').first();
  const section = page.locator('details', { has: page.locator('[aria-label="Size presets"]') });
  await beforeScripts(page, '/playground?model=minimax%2Fh3-image', async () => {
    await section.locator('summary').first().click();
    await preset.click();
    await page.getByLabel('Width (px)').fill('700');
    await button(page, 'JSON').click();
  });
  await expect(button(page, 'JSON')).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Input mode').getByRole('button', { name: 'Form' }).click();
  await expect(preset).toHaveAttribute('aria-pressed', 'false');
});

for (const { how, act } of [
  { how: 'mouse', act: (trigger: Locator) => trigger.click() },
  { how: 'keyboard', act: (trigger: Locator) => trigger.press('Enter') },
])
  test(`a route menu opened early by ${how} puts the focus where it belongs`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const trigger = page
      .getByRole('button', { name: /^Try / })
      .and(page.locator('[aria-haspopup=menu]'))
      .first();
    await beforeScripts(page, '/minimax/h3', () => act(trigger));
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const first = page.getByRole('menuitem').first();
    if (how === 'keyboard') await expect(first).toBeFocused();
    else await expect(first).not.toBeFocused();
  });

test('only buttons that change what the page shows take early clicks', async ({ page }) => {
  for (const path of [
    '/',
    '/models',
    '/examples',
    '/playground',
    '/playground/compare',
    '/minimax/h3',
    '/skills',
    '/skills/blender-video',
    '/docs',
    '/docs/quickstart',
    '/docs/api',
  ]) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    const names = await page
      // “Generate” on the hosted home page only opens the comparison.
      .locator('button[data-early-click], [data-early-click] button:not(.hero-prompt-generate)')
      .evaluateAll((all) => all.map((item) => item.getAttribute('aria-label') ?? item.textContent));
    expect(names.length, path).toBeGreaterThan(0);
    // A repeated click must never start a job, sign in, pay, upload, or write to the clipboard.
    expect(
      names.filter((name) =>
        /^(generate|run|submit|create|continue|sign|log|pay|buy|add credit|top|upload|copy)\b/i.test(
          name!.trim(),
        ),
      ),
      path,
    ).toEqual([]);
  }
});

test('an early click on any other button is not repeated', async ({ page }) => {
  await page.addInitScript(() => {
    // Counts the clicks that a script makes, in whatever way.
    const repeated: string[] = [];
    Object.assign(window, { repeated });
    addEventListener(
      'click',
      ({ isTrusted, target }) => {
        if (!isTrusted) repeated.push((target as Element).textContent!);
      },
      true,
    );
  });
  await beforeScripts(page, '/skills/blender-video', async () => {
    await button(page, 'Copy prompt').click();
    await button(page, '10 s').click();
  });
  await expect(button(page, '10 s')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => (window as unknown as { repeated: string[] }).repeated)).toEqual(
    ['10 s'],
  );
});
