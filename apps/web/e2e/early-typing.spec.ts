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

const choice = (page: Page, label: string) => page.getByLabel(label, { exact: true });

/** Chooses in the page's dropdowns before any of its scripts have run. */
async function chooseBeforeScripts(page: Page, path: string, choices: Record<string, string>) {
  const resume = await holdScripts(page);
  try {
    await page.goto(path, { waitUntil: 'commit' });
    for (const [label, value] of Object.entries(choices)) {
      await choice(page, label).waitFor({ state: 'attached' });
      if (!(await choice(page, label).isVisible())) await advanced(page).click();
      await choice(page, label).selectOption(value);
    }
  } finally {
    resume();
  }
}

async function expectChoices(page: Page, choices: Record<string, string>) {
  for (const [label, value] of Object.entries(choices))
    await expect(choice(page, label)).toHaveValue(value);
}

for (const { state, session } of [
  { state: 'signed-out', session: signedOut },
  { state: 'signed-in', session: signedIn },
])
  for (const { path, choices } of [
    { path: playground, choices: { Duration: '8', Resolution: '1080p', 'Aspect ratio': '9:16' } },
    {
      path: playground,
      choices: { 'Endpoint region': 'ap-southeast-1', 'Smart routing priority': 'speed' },
    },
    { path: gptImage, choices: { Quality: '', 'Output format': 'webp' } },
    { path: '/playground?model=elevenlabs%2Feleven-v3', choices: { Voice: 'Sarah' } },
    {
      path: playground + '&operation=image-to-video',
      choices: { 'First frame source': 'owned', Duration: '8' },
    },
  ])
    test(`a ${state} Playground keeps early choices: ${Object.keys(choices).join(', ')}${
      path === playground ? '' : ' on ' + path.split('%2F')[1]
    }`, async ({ page }) => {
      await withSession(page, session);
      await chooseBeforeScripts(page, path, choices);
      if (session === signedIn) await expect(connected(page)).toBeVisible();
      await hydrated(limits(page));
      // An edit draws the form again, so the dropdowns show what the page would generate.
      await limits(page).click();
      await cap(page).fill('7');
      await expect(limits(page)).toContainText('Cap $7');
      await expectChoices(page, choices);
    });

for (const { source, address, box } of [
  { source: 'url', address: 'https://example.com/boat.png', box: 'First frame URL' },
  { source: 'owned', address: 'inputs/boat.png', box: 'First frame owned input key' },
])
  test(`an image address typed before hydration stays with its source: ${source}`, async ({
    page,
  }) => {
    await withSession(page, signedIn);
    const early = page.getByLabel('First frame URL', { exact: true });
    await typeBeforeScripts(page, playground + '&operation=image-to-video', early, async () => {
      if (source !== 'url') await choice(page, 'First frame source').selectOption(source);
      await early.fill(address);
    });
    await expect(connected(page)).toBeVisible();
    await expectChoices(page, { 'First frame source': source });
    await expect(page.getByLabel(box, { exact: true })).toHaveValue(address);
    await expect.poll(() => savedDraft(page)).toContain(address);
  });

/**
 * React takes over a part of the page as soon as somebody uses it, before it passes the event on.
 * This uses the page right after the code of the form has loaded and listens for early typing.
 */
async function useAtTakeover(page: Page, use: () => void) {
  await page.addInitScript(`(() => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ${use};
    const listen = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      // React's own listeners are bound functions.
      const own = typeof listener === 'function' && !listener.name.startsWith('bound ');
      if (type === 'keyup' && options === true && own) port2.postMessage(null);
      listen.call(this, type, listener, options);
    };
  })()`);
}

test('a choice stays when it makes React take over the form', async ({ page }) => {
  await withSession(page, signedIn);
  await useAtTakeover(page, () => {
    const region = document.querySelector<HTMLSelectElement>('[aria-label="Endpoint region"]')!;
    region.value = 'ap-southeast-1';
    region.dispatchEvent(new Event('input', { bubbles: true }));
    region.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await chooseBeforeScripts(page, playground, { Duration: '8' });
  await expect(connected(page)).toBeVisible();
  await expectChoices(page, { Duration: '8', 'Endpoint region': 'ap-southeast-1' });
  await expect.poll(() => savedDraft(page)).toContain('"endpointRegions":["ap-southeast-1"]');
});

test('early choices replace only these choices of a saved draft', async ({ page }) => {
  await withSession(page, signedIn);
  await page.goto(playground);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await choice(page, 'Duration').selectOption('8');
  await choice(page, 'Resolution').selectOption('1080p');
  await choice(page, 'Smart routing priority').selectOption('speed');
  await expect.poll(() => savedDraft(page)).toContain('"preference":"speed"');

  await chooseBeforeScripts(page, playground, {
    'Aspect ratio': '9:16',
    Resolution: '480p',
    'Endpoint region': 'ap-southeast-1',
  });
  await expect(connected(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('A long saved prompt');
  await expectChoices(page, {
    Duration: '8',
    Resolution: '480p',
    'Aspect ratio': '9:16',
    'Endpoint region': 'ap-southeast-1',
    'Provider route': 'auto',
    'Smart routing priority': 'speed',
  });
  await expect.poll(() => savedDraft(page)).toContain('"endpointRegions":["ap-southeast-1"]');
  const draft = await savedDraft(page);
  expect(draft).toContain('"duration":8');
  expect(draft).toContain('"resolution":"480p"');
});

test('an early resolution replaces the exact size of a saved draft', async ({ page }) => {
  await withSession(page, signedIn);
  await page.goto(gptImage);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await advanced(page).click();
  await page.getByLabel('Width (px)', { exact: true }).fill('1280');
  await page.getByLabel('Height (px)', { exact: true }).fill('720');
  await expect.poll(() => savedDraft(page)).toContain('"size":{"width":1280,"height":720}');

  await chooseBeforeScripts(page, gptImage, { Resolution: '2K' });
  await expect(connected(page)).toBeVisible();
  await expect.poll(() => savedDraft(page)).toContain('"resolution":"2K"');
  expect(await savedDraft(page)).not.toContain('"size"');
});

const wanIn = (region: string) => `alibaba/${region}/wan-3.0`;

for (const { name, choices, result } of [
  {
    name: 'an early provider replaces the provider and region',
    choices: { 'Provider route': wanIn('us-east-1') },
    result: { 'Provider route': wanIn('us-east-1'), 'Endpoint region': 'us-east-1' },
  },
  {
    name: 'an early region replaces the provider',
    choices: { 'Endpoint region': 'eu-central-1' },
    result: { 'Provider route': 'auto', 'Endpoint region': 'eu-central-1' },
  },
])
  test(`${name} of a saved draft, but no other limit`, async ({ page }) => {
    await withSession(page, signedIn);
    await page.goto(playground);
    await expect(connected(page)).toBeVisible();
    await prompt(page).fill('A long saved prompt');
    await choice(page, 'Endpoint region').selectOption('ap-northeast-1');
    await choice(page, 'Provider route').selectOption(wanIn('ap-northeast-1'));
    await expect.poll(() => savedDraft(page)).toContain(`"routeId":"${wanIn('ap-northeast-1')}"`);
    await page.evaluate(() => {
      for (const [key, value] of Object.entries(sessionStorage))
        if (value.includes('"routing":{'))
          sessionStorage.setItem(
            key,
            value.replace('"routing":{', '"routing":{"authorOnly":true,'),
          );
    });

    await chooseBeforeScripts(page, playground, choices);
    await expect(connected(page)).toBeVisible();
    await expect(prompt(page)).toHaveValue('A long saved prompt');
    await expectChoices(page, result);
    // The saved region would leave no provider for this choice.
    await expect.poll(() => savedDraft(page)).not.toContain('ap-northeast-1"]');
    expect(await savedDraft(page)).toContain('"authorOnly":true');
  });

test('the later of an early region and an early provider wins', async ({ page }) => {
  await withSession(page, signedIn);
  await chooseBeforeScripts(page, playground, {
    'Endpoint region': 'ap-northeast-1',
    'Provider route': wanIn('us-east-1'),
  });
  await expect(connected(page)).toBeVisible();
  await expectChoices(page, {
    'Provider route': wanIn('us-east-1'),
    'Endpoint region': 'us-east-1',
  });
  await expect.poll(() => savedDraft(page)).toContain(`"routeId":"${wanIn('us-east-1')}"`);
  expect(await savedDraft(page)).not.toContain('ap-northeast-1"]');
});

test('the later choice also wins when somebody went on to another field', async ({ page }) => {
  await withSession(page, signedIn);
  await typeBeforeScripts(page, playground, prompt(page), async () => {
    await choice(page, 'Provider route').selectOption(wanIn('us-east-1'));
    await choice(page, 'Endpoint region').selectOption('ap-northeast-1');
    await prompt(page).click();
    await page.keyboard.type('A paper sailboat');
  });
  await expect(connected(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('A paper sailboat');
  await expectChoices(page, { 'Provider route': 'auto', 'Endpoint region': 'ap-northeast-1' });
});

test('an early provider leaves the sample of the Playground in place', async ({ page }) => {
  await withSession(page, signedIn);
  const provider = 'fal-undisclosed/kling-kling-image-4.0';
  let sample = '';
  await typeBeforeScripts(page, '/playground', prompt(page), async () => {
    sample = await prompt(page).inputValue();
    await choice(page, 'Provider route').selectOption(provider);
  });
  expect(sample).not.toBe('');
  await expect(connected(page)).toBeVisible();
  await expectChoices(page, { 'Provider route': provider, 'Aspect ratio': '3:2' });
  await expect(prompt(page)).toHaveValue(sample);
});

for (const { name, choices } of [
  { name: 'provider', choices: { 'Provider route': wanIn('us-east-1'), Duration: '2' } },
  { name: 'duration', choices: { Duration: '8' } },
])
  test(`an early ${name} leaves the prompt and settings of a preset link in place`, async ({
    page,
  }) => {
    const preset =
      playground +
      '&operation=text-to-video&route=pika-undisclosed%2Falibaba-wan-3.0&sample=v1%3A480p%3A2%3A%3A';
    await withSession(page, signedIn);
    await page.goto(preset);
    await expect(connected(page)).toBeVisible();
    await expect(prompt(page)).not.toHaveValue('');
    await expectChoices(page, { Resolution: '480p', Duration: '2' });
    const sample = await prompt(page).inputValue();
    await page.evaluate(() => sessionStorage.clear());
    await page.evaluate(() => localStorage.clear());

    await chooseBeforeScripts(page, preset, choices);
    await expect(connected(page)).toBeVisible();
    await expect(prompt(page)).toHaveValue(sample);
    await expectChoices(page, { Resolution: '480p', ...choices });
  });

test('an early edit of the sample keeps the settings of a saved draft', async ({ page }) => {
  await withSession(page, signedIn);
  await page.goto('/playground');
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await choice(page, 'Resolution').selectOption('4K');
  await choice(page, 'Aspect ratio').selectOption('9:16');
  await expect.poll(() => savedDraft(page)).toContain('"aspectRatio":"9:16"');

  await typeBeforeScripts(page, '/playground', prompt(page), async () => {
    await prompt(page).fill('A new idea');
    await choice(page, 'Aspect ratio').selectOption('1:1');
  });
  await expect(connected(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('A new idea');
  await expectChoices(page, { Resolution: '4K', 'Aspect ratio': '1:1' });
});

test('early choices never reach the next account', async ({ page }) => {
  const session = await withSession(page, signedIn);
  await chooseBeforeScripts(page, playground, { Duration: '8', 'Smart routing priority': 'speed' });
  await expect(connected(page)).toBeVisible();
  await expectChoices(page, { Duration: '8', 'Smart routing priority': 'speed' });
  session.change({
    ...signedIn,
    workspaceId: 'fixture-workspace-b',
    recoveryScope: 'fixture-identity-b',
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
  await expect(connected(page)).toContainText('fixture-workspace-b');
  await expectChoices(page, { Duration: '5', 'Smart routing priority': 'cost' });
});

test('a choice that the browser puts back after a reload is not taken for an early one', async ({
  page,
}) => {
  await withSession(page, signedOut);
  await page.goto(playground);
  await hydrated(choice(page, 'Duration'));
  await choice(page, 'Duration').selectOption('8');
  await choice(page, 'Smart routing priority').selectOption('speed');
  await page.reload();
  await hydrated(choice(page, 'Duration'));
  await prompt(page).fill('A paper sailboat');
  await expectChoices(page, { Duration: '5', 'Smart routing priority': 'cost' });
});

const fallback = (page: Page) => page.getByLabel(/^Try another eligible provider/);
const tickFallback = (page: Page, path = playground) =>
  typeIntoBeforeScripts(page, path, limits(page), () => fallback(page).check());

for (const { state, session } of [
  { state: 'signed-out', session: signedOut },
  { state: 'signed-in', session: signedIn },
])
  test(`a ${state} Playground keeps a box ticked before hydration`, async ({ page }) => {
    await withSession(page, session);
    await tickFallback(page);
    if (session === signedIn) await expect(connected(page)).toBeVisible();
    await expect(limits(page)).toContainText('Fallback', { timeout: 10_000 });
    await expect(fallback(page)).toBeChecked();
    // The next click is the first one that the page hears of.
    await fallback(page).click();
    await expect(limits(page)).not.toContainText('Fallback');
    await expect(fallback(page)).not.toBeChecked();
  });

test('an early tick replaces only this setting of a saved draft', async ({ page }) => {
  await withSession(page, signedIn);
  await page.goto(playground);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await choice(page, 'Duration').selectOption('8');
  await choice(page, 'Endpoint region').selectOption('ap-southeast-1');
  await choice(page, 'Smart routing priority').selectOption('speed');
  await expect.poll(() => savedDraft(page)).toContain('"preference":"speed"');

  await tickFallback(page);
  await expect(connected(page)).toBeVisible();
  await expect(fallback(page)).toBeChecked();
  await expect(prompt(page)).toHaveValue('A long saved prompt');
  await expectChoices(page, {
    Duration: '8',
    'Endpoint region': 'ap-southeast-1',
    'Smart routing priority': 'speed',
  });
  await expect.poll(() => savedDraft(page)).toContain('"fallback":true');
});

test('a box that was ticked in a saved draft stays ticked after an early choice', async ({
  page,
}) => {
  await withSession(page, signedIn);
  await page.goto(playground);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await limits(page).click();
  await fallback(page).check();
  await expect.poll(() => savedDraft(page)).toContain('"fallback":true');

  await chooseBeforeScripts(page, playground, { Duration: '8' });
  await expect(connected(page)).toBeVisible();
  await expectChoices(page, { Duration: '8' });
  await expect(fallback(page)).toBeChecked();
  await expect.poll(() => savedDraft(page)).toContain('"duration":8');
  expect(await savedDraft(page)).toContain('"fallback":true');
});

test('an early tick never allows other providers than the one that a saved draft selects', async ({
  page,
}) => {
  await withSession(page, signedIn);
  await page.goto(playground);
  await expect(connected(page)).toBeVisible();
  await prompt(page).fill('A long saved prompt');
  await choice(page, 'Provider route').selectOption(wanIn('us-east-1'));
  await expect.poll(() => savedDraft(page)).toContain(`"routeId":"${wanIn('us-east-1')}"`);

  await tickFallback(page);
  await expect(connected(page)).toBeVisible();
  await expect(prompt(page)).toHaveValue('A long saved prompt');
  await expectChoices(page, { 'Provider route': wanIn('us-east-1') });
  await expect(fallback(page)).toBeDisabled();
  await expect(fallback(page)).not.toBeChecked();
  expect(await savedDraft(page)).toContain('"fallback":false');
});

for (const first of ['provider', 'tick'])
  test(`an early provider wins over an early tick, also with the ${first} first`, async ({
    page,
  }) => {
    await withSession(page, signedIn);
    const steps = [
      () => choice(page, 'Provider route').selectOption(wanIn('us-east-1')),
      () => fallback(page).check(),
    ];
    if (first === 'tick') steps.reverse();
    await typeIntoBeforeScripts(page, playground, limits(page), async () => {
      for (const step of steps) await step();
    });
    await expect(connected(page)).toBeVisible();
    await expectChoices(page, { 'Provider route': wanIn('us-east-1') });
    await expect(fallback(page)).toBeDisabled();
    await expect(fallback(page)).not.toBeChecked();
    await expect.poll(() => savedDraft(page)).toContain(`"routeId":"${wanIn('us-east-1')}"`);
    expect(await savedDraft(page)).toContain('"fallback":false');
  });

for (const { order, ticked } of [
  { order: ['provider', 'region', 'tick'], ticked: true },
  // The provider rules the tick out. The region takes the provider back, but not that.
  { order: ['tick', 'provider', 'region'], ticked: false },
])
  test(`early choices end like the same choices later on: ${order.join(', ')}`, async ({
    page,
  }) => {
    await withSession(page, signedIn);
    const steps: Record<string, () => Promise<unknown>> = {
      tick: () => fallback(page).check(),
      provider: () => choice(page, 'Provider route').selectOption(wanIn('us-east-1')),
      region: () => choice(page, 'Endpoint region').selectOption('ap-northeast-1'),
    };
    await typeIntoBeforeScripts(page, playground, limits(page), async () => {
      for (const step of order) await steps[step]!();
    });
    await expect(connected(page)).toBeVisible();
    await expectChoices(page, { 'Provider route': 'auto', 'Endpoint region': 'ap-northeast-1' });
    await expect(fallback(page)).toBeChecked({ checked: ticked });
    await expect.poll(() => savedDraft(page)).toContain(`"fallback":${ticked}`);
  });

test('an early tick never reaches the next account', async ({ page }) => {
  const session = await withSession(page, signedIn);
  await tickFallback(page);
  await expect(connected(page)).toBeVisible();
  await expect(fallback(page)).toBeChecked();
  session.change({
    ...signedIn,
    workspaceId: 'fixture-workspace-b',
    recoveryScope: 'fixture-identity-b',
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('opengen:session-changed')));
  await expect(connected(page)).toContainText('fixture-workspace-b');
  await expect(fallback(page)).not.toBeChecked();
  await expect(limits(page)).not.toContainText('Fallback');
});

test('a tick that the browser puts back after a reload is not taken for an early one', async ({
  page,
}) => {
  await withSession(page, signedOut);
  await page.goto(playground);
  await hydrated(fallback(page));
  await limits(page).click();
  await fallback(page).check();
  await expect(limits(page)).toContainText('Fallback');
  await page.reload();
  await hydrated(fallback(page));
  await prompt(page).fill('A paper sailboat');
  await expect(limits(page)).not.toContainText('Fallback');
  await expect(fallback(page)).not.toBeChecked();
});

test('a tick stays when it makes React take over the form', async ({ page }) => {
  await withSession(page, signedIn);
  await useAtTakeover(page, () =>
    document.querySelector<HTMLInputElement>('.fallback-setting input')!.click(),
  );
  await chooseBeforeScripts(page, playground, { Duration: '8' });
  await expect(connected(page)).toBeVisible();
  await expectChoices(page, { Duration: '8' });
  await expect.poll(() => savedDraft(page)).toContain('"fallback":true');
  await expect(fallback(page)).toBeChecked();
});

const reuse = (page: Page, part: string) =>
  page.getByRole('checkbox', { name: `Reuse all ${part}`, exact: true });
const agentPrompt = (page: Page) =>
  page.getByLabel('Generated MCP prompt', { exact: true }).inputValue();

for (const path of ['/skills', '/skills/reverse-video'])
  for (const { part, other } of [
    { part: 'visuals', other: 'audio' },
    { part: 'audio', other: 'visuals' },
  ])
    test(`“Reuse all ${part}” ticked before hydration reaches the prompt on ${path}`, async ({
      page,
    }) => {
      await withSession(page, signedOut);
      await page.goto(path);
      await hydrated(reuse(page, part));
      await reuse(page, part).check();
      const expected = await agentPrompt(page);

      const resume = await holdScripts(page);
      try {
        await page.goto(path, { waitUntil: 'commit' });
        await reuse(page, part).check();
      } finally {
        resume();
      }
      await expect.poll(() => agentPrompt(page), { timeout: 10_000 }).toBe(expected);
      await expect(reuse(page, part)).toBeChecked();
      await expect(reuse(page, other)).not.toBeChecked();
      await reuse(page, part).click();
      await expect(reuse(page, part)).not.toBeChecked();
      expect(await agentPrompt(page)).not.toBe(expected);
    });

for (const { last, kept } of [
  { last: 'tick', kept: true },
  { last: 'link', kept: false },
])
  for (const then of ['', ', and then another field'])
    test(`an early tick belongs to the early link before it: ${last} last${then}`, async ({
      page,
    }) => {
      await withSession(page, signedOut);
      const link = page.getByLabel('Source video URL or social post link', { exact: true });
      const address = 'https://www.youtube.com/watch?v=early-tick';
      const steps = [() => link.fill(address), () => reuse(page, 'visuals').check()];
      if (last === 'link') steps.reverse();
      if (then) steps.push(() => page.getByLabel('Creative direction', { exact: true }).click());
      const resume = await holdScripts(page);
      try {
        await page.goto('/skills', { waitUntil: 'commit' });
        for (const step of steps) await step();
      } finally {
        resume();
      }
      await expect.poll(() => agentPrompt(page), { timeout: 10_000 }).toContain(address);
      // Another video starts without permission to reuse its parts, as it does later on.
      await expect(reuse(page, 'visuals')).toBeChecked({ checked: kept });
    });
