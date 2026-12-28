import { expect, test, type Locator, type Page } from '@playwright/test';
import { holdScripts, hydrated } from './hydration-helpers';

// Synthetic sessions only. No provider traffic, credentials, or billable jobs.
const playground = '/playground?model=alibaba%2Fwan-3.0';
const signedIn = {
  authenticated: true,
  workspaceId: 'fixture-workspace-a',
  recoveryScope: 'fixture-identity-a',
  scopes: ['read', 'generate'],
  oidcEnabled: false,
  byokDeploymentIds: [] as string[],
};
const signedOut = { authenticated: false, oidcEnabled: true };

async function withSession(page: Page, session: object) {
  let answer = session;
  let ready = Promise.resolve();
  await page.route('https://media.opengen.dev/**', (route) => route.abort());
  await page.route('**/api/session', async (route) => {
    await ready;
    await route.fulfill({ json: answer });
  });
  return {
    change(next: object) {
      answer = next;
    },
    /** Leaves the page without an answer until the returned function is called. */
    delay() {
      let release!: () => void;
      ready = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}

/** Types into the page as the server sent it, before any of its scripts have run. */
async function typeBeforeScripts(page: Page, path: string, field: Locator, type: () => unknown) {
  const resume = await holdScripts(page);
  try {
    await page.goto(path, { waitUntil: 'commit' });
    await field.click();
    await type();
  } finally {
    resume();
  }
}

const prompt = (page: Page) => page.locator('#playground-input-form textarea[name="prompt"]');
const connected = (page: Page) => page.getByText('Connected to', { exact: false });
/** The saved draft shows what the page would generate, not only what the box shows. */
const savedDraft = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(
      (name) => name.startsWith('opengen.playground.v1:') && name.includes('draft'),
    );
    return key ? sessionStorage.getItem(key) : null;
  });

for (const { path, label, text, result } of [
  {
    path: '/skills/blender-video',
    label: 'What should the video show?',
    text: 'A paper boat on a blue sea',
    result: 'Prompt for your agent',
  },
  {
    path: '/skills/reverse-video',
    label: 'Creative direction',
    text: 'Keep the cuts, make it snow',
    result: 'Generated MCP prompt',
  },
  {
    path: '/skills',
    label: 'Source video URL or social post link',
    text: 'https://www.youtube.com/watch?v=early-typing',
    result: 'Generated MCP prompt',
  },
])
  test(`text typed before hydration in “${label}” reaches the prompt on ${path}`, async ({
    page,
  }) => {
    await withSession(page, signedOut);
    const box = page.getByLabel(label, { exact: true });
    await typeBeforeScripts(page, path, box, () => page.keyboard.type(text));
    await expect
      .poll(() => page.getByLabel(result, { exact: true }).inputValue(), { timeout: 10_000 })
      .toContain(text);
    await expect(box).toHaveValue(text);
  });

for (const last of ['Social post or video link for remix', 'Source video URL or social post link'])
  test(`the last of two early links on the Skills page wins: “${last}”`, async ({ page }) => {
    await withSession(page, signedOut);
    const fields = ['Social post or video link for remix', 'Source video URL or social post link'];
    const first = fields.find((label) => label !== last)!;
    const link = 'https://www.youtube.com/watch?v=';
    await typeBeforeScripts(page, '/skills', page.getByLabel(first, { exact: true }), async () => {
      await page.keyboard.type(link + 'typed-first');
      await page.getByLabel(last, { exact: true }).click();
      await page.keyboard.type(link + 'typed-last');
    });
    await expect
      .poll(() => page.getByLabel('Generated MCP prompt', { exact: true }).inputValue(), {
        timeout: 10_000,
      })
      .toContain(link + 'typed-last');
    for (const label of fields)
      await expect(page.getByLabel(label, { exact: true })).toHaveValue(link + 'typed-last');
  });

test('an edit of a model page sample before hydration stays, with the caret in its place', async ({
  page,
}) => {
  await withSession(page, signedOut);
  const editor = page.locator('#connect').getByLabel('Prompt', { exact: true });
  let sample = '';
  await typeBeforeScripts(page, '/minimax/h3', editor, async () => {
    sample = await editor.inputValue();
    await editor.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(0, 0));
    await page.keyboard.type('Early, ');
  });
  expect(sample).not.toBe('');
  await expect(page.locator('#connect').getByRole('button', { name: 'Reset sample' })).toBeEnabled({
    timeout: 10_000,
  });
  await page.keyboard.type('then late. ');
  await expect(editor).toHaveValue('Early, then late. ' + sample);
});

test('an early prompt follows the variant that the link of a model page selects', async ({
  page,
}) => {
  await withSession(page, signedOut);
  const connect = page.locator('#connect');
  const editor = connect.getByLabel('Prompt', { exact: true });
  let sample = '';
  await typeBeforeScripts(page, '/minimax/h3?variant=minimax%2Fh3-max', editor, async () => {
    sample = await editor.inputValue();
    await editor.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(0, 0));
    await page.keyboard.type('Early, ');
  });
  await expect(connect.getByRole('combobox', { name: 'Exact variant' })).toContainText('H3 Max', {
    timeout: 10_000,
  });
  await expect(editor).toHaveValue('Early, ' + sample);
  await connect.getByRole('button', { name: 'Reset sample' }).click();
  await expect(editor).not.toHaveValue(/^Early/);
});

for (const { path, name, box } of [
  {
    path: '/minimax/h3',
    name: 'a model page',
    box: (page: Page) => page.locator('#connect').getByLabel('Prompt', { exact: true }),
  },
  { path: '/playground', name: 'the Playground', box: prompt },
])
  test(`the caret stays where somebody put it in the sample of ${name} before hydration`, async ({
    page,
  }) => {
    await withSession(page, signedIn);
    const field = box(page);
    let sample = '';
    let caret = 0;
    await typeBeforeScripts(page, path, field, async () => {
      sample = await field.inputValue();
      await page.keyboard.press('End');
      caret = await field.evaluate((node: HTMLTextAreaElement) => node.selectionStart);
    });
    expect(caret).toBeGreaterThan(0);
    await hydrated(field);
    await page.keyboard.type('!');
    await expect(field).toHaveValue(sample.slice(0, caret) + '!' + sample.slice(caret));
  });

test('a signed-out Playground keeps a prompt typed before hydration', async ({ page }) => {
  await withSession(page, signedOut);
  await typeBeforeScripts(page, playground, prompt(page), () =>
    page.keyboard.type('A paper sailboat'),
  );
  await expect(page.locator('#playground-input-form').getByText(/^16\s*\//)).toBeVisible({
    timeout: 10_000,
  });
  await page.keyboard.type(' on still water');
  await expect(prompt(page)).toHaveValue('A paper sailboat on still water');
});

test('a signed-in Playground keeps the prompt, focus and caret while the page finds the account', async ({
  page,
}) => {
  const session = await withSession(page, signedIn);
  const answer = session.delay();
  await typeBeforeScripts(page, playground, prompt(page), () => page.keyboard.type('A sailboat'));
  await expect(page.locator('#playground-input-form').getByText(/^10\s*\//)).toBeVisible({
    timeout: 10_000,
  });
  // The page works now, but it does not know yet whose draft this is.
  await prompt(page).evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(2, 2));
  await page.keyboard.type('paper ');
  await expect(prompt(page)).toHaveValue('A paper sailboat');
  answer();
  await expect(connected(page)).toBeVisible();
  await page.keyboard.type('red ');
  await expect(prompt(page)).toHaveValue('A paper red sailboat');
  await expect.poll(() => savedDraft(page)).toContain('A paper red sailboat');
});

test('an early prompt replaces only the prompt of a saved draft, which can be restored', async ({
  page,
}) => {
  await withSession(page, signedIn);
  await page.goto(playground);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  const duration = page.getByLabel('Duration', { exact: true });
  await duration.selectOption('8');
  await expect.poll(() => savedDraft(page)).toContain('"duration":8');

  await typeBeforeScripts(page, playground, prompt(page), () => page.keyboard.type('A new idea'));
  await expect(connected(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('A new idea');
  await expect(duration).toHaveValue('8');
  await page.keyboard.type(' with rain');
  await expect(prompt(page)).toHaveValue('A new idea with rain');
  const restore = page.getByRole('button', { name: 'Restore earlier text', exact: true });
  await restore.click();
  await expect(prompt(page)).toHaveValue('A long saved prompt');
  await expect(duration).toHaveValue('8');
  await expect(restore).toHaveCount(0);
});

test('an early prompt stays with the first account and never reaches the next one', async ({
  page,
}) => {
  const session = await withSession(page, signedIn);
  await typeBeforeScripts(page, playground, prompt(page), () =>
    page.keyboard.type('Only for the first account'),
  );
  await expect(connected(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('Only for the first account');
  session.change({
    ...signedIn,
    workspaceId: 'fixture-workspace-b',
    recoveryScope: 'fixture-identity-b',
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
  await expect(connected(page)).toContainText('fixture-workspace-b');
  await expect(prompt(page)).toHaveValue('');
});

const gptImage = '/playground?model=openai%2Fgpt-image-2';
const cap = (page: Page) => page.getByLabel('Maximum spend, USD', { exact: true });
const count = (page: Page) => page.getByLabel('Output count', { exact: true });
const limits = (page: Page) => page.locator('summary', { hasText: 'Routing & ' });
const advanced = (page: Page) => page.locator('#playground-input-form summary').first();

/** Opens a closed part of the form and types into it before any of the page's scripts have run. */
async function typeIntoBeforeScripts(
  page: Page,
  path: string,
  section: Locator,
  type: () => Promise<unknown>,
) {
  const resume = await holdScripts(page);
  try {
    await page.goto(path, { waitUntil: 'commit' });
    await section.click();
    await type();
  } finally {
    resume();
  }
}

test('a signed-out Playground keeps a spending cap typed before hydration', async ({ page }) => {
  await withSession(page, signedOut);
  await typeIntoBeforeScripts(page, playground, limits(page), () => cap(page).fill('7'));
  await expect(limits(page)).toContainText('Cap $7', { timeout: 10_000 });
  await expect(cap(page)).toHaveValue('7');
});

test('a spending cap that is half typed at hydration never loses its first digits', async ({
  page,
}) => {
  const session = await withSession(page, signedIn);
  const answer = session.delay();
  await typeIntoBeforeScripts(page, playground, limits(page), async () => {
    await cap(page).click();
    await page.keyboard.type('0.');
  });
  await hydrated(cap(page));
  await page.keyboard.type('5');
  await expect(cap(page)).toHaveValue('0.5');
  // The page works now, but it does not know yet whose draft this is.
  answer();
  await expect(connected(page)).toBeVisible();
  await page.keyboard.type('5');
  await expect(cap(page)).toHaveValue('0.55');
  await expect.poll(() => savedDraft(page)).toContain('"maxCostMicros":550000');
});

test('early numbers replace only these numbers of a saved draft', async ({ page }) => {
  await withSession(page, signedIn);
  await page.goto(playground);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await page.getByLabel('Duration', { exact: true }).selectOption('8');
  await limits(page).click();
  await cap(page).fill('9');
  await expect.poll(() => savedDraft(page)).toContain('"maxCostMicros":9000000');

  await typeIntoBeforeScripts(page, playground, limits(page), async () => {
    await cap(page).fill('2');
    await advanced(page).click();
    await page.getByLabel('Seed', { exact: true }).fill('42');
  });
  await expect(connected(page)).toBeVisible();
  await expect(cap(page)).toHaveValue('2');
  await expect(page.getByLabel('Seed', { exact: true })).toHaveValue('42');
  await expect(prompt(page)).toHaveValue('A long saved prompt');
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('8');
  await expect.poll(() => savedDraft(page)).toContain('"maxCostMicros":2000000');
  await expect.poll(() => savedDraft(page)).toContain('"seed":42');
});

test('an early spending cap never reaches the next account', async ({ page }) => {
  const session = await withSession(page, signedIn);
  await typeIntoBeforeScripts(page, playground, limits(page), () => cap(page).fill('7'));
  await expect(connected(page)).toBeVisible();
  await expect(cap(page)).toHaveValue('7');
  session.change({
    ...signedIn,
    workspaceId: 'fixture-workspace-b',
    recoveryScope: 'fixture-identity-b',
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
  await expect(connected(page)).toContainText('fixture-workspace-b');
  await expect(limits(page)).not.toContainText('Cap');
  await expect(cap(page)).toHaveValue('');
});

for (const { how, set } of [
  { how: 'typed', set: (page: Page) => count(page).fill('3') },
  {
    how: 'set with its slider',
    set: async (page: Page) => {
      await page.getByLabel('Output count slider', { exact: true }).focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
    },
  },
])
  test(`a signed-in Playground keeps the number of images ${how} before hydration`, async ({
    page,
  }) => {
    await withSession(page, signedIn);
    await typeIntoBeforeScripts(page, gptImage, advanced(page), () => set(page));
    await expect(connected(page)).toBeVisible();
    await expect(count(page)).toHaveValue('3');
    await expect(page.getByLabel('Output count slider', { exact: true })).toHaveValue('3');
    await expect.poll(() => savedDraft(page)).toContain('"count":3');
  });

test('an early number leaves the sample prompt of the Playground in place', async ({ page }) => {
  await withSession(page, signedIn);
  let sample = '';
  await typeIntoBeforeScripts(page, '/playground', advanced(page), async () => {
    sample = await prompt(page).inputValue();
    await count(page).fill('3');
  });
  expect(sample).not.toBe('');
  await expect(connected(page)).toBeVisible();
  await expect(count(page)).toHaveValue('3');
  await expect(prompt(page)).toHaveValue(sample);
});

test('an exact size typed before hydration replaces the resolution', async ({ page }) => {
  await withSession(page, signedIn);
  await typeIntoBeforeScripts(page, gptImage, advanced(page), async () => {
    await page.getByLabel('Width (px)', { exact: true }).fill('1280');
    await page.getByLabel('Height (px)', { exact: true }).fill('720');
  });
  await expect(connected(page)).toBeVisible();
  await expect(page.getByLabel('Width (px)', { exact: true })).toHaveValue('1280');
  await expect(page.getByLabel('Height (px)', { exact: true })).toHaveValue('720');
  await expect.poll(() => savedDraft(page)).toContain('"size":{"width":1280,"height":720}');
  expect(await savedDraft(page)).not.toContain('"resolution"');
});

test('a width typed before hydration waits for its height', async ({ page }) => {
  await withSession(page, signedOut);
  const width = page.getByLabel('Width (px)', { exact: true });
  await typeIntoBeforeScripts(page, gptImage, advanced(page), async () => {
    await width.click();
    await page.keyboard.type('12');
  });
  await hydrated(width);
  await page.keyboard.type('80');
  await expect(width).toHaveValue('1280');
  await page.getByLabel('Height (px)', { exact: true }).fill('720');
  await expect(page.getByText('1280 × 720 px', { exact: false })).toBeVisible();
});

test('a number that the browser puts back after a reload is not taken for an early one', async ({
  page,
}) => {
  await withSession(page, signedOut);
  await page.goto(playground);
  await hydrated(cap(page));
  await limits(page).click();
  await cap(page).fill('7');
  await expect(limits(page)).toContainText('Cap $7');
  await page.reload();
  await hydrated(cap(page));
  await expect(limits(page)).not.toContainText('Cap');
  await expect(cap(page)).toHaveValue('');
});
