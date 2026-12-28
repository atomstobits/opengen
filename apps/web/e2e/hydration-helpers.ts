import { expect, type Locator, type Page } from '@playwright/test';

/** Keeps the page as the server sent it, without React, until the returned function is called. */
export async function holdScripts(page: Page) {
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/_next/**/*.js*', async (route) => {
    await gate;
    await route.continue();
  });
  return resume;
}

/** Waits until React has taken over an element that the server sent. */
export async function hydrated(element: Locator) {
  await expect
    .poll(
      () =>
        element.evaluate((node) => Object.keys(node).some((key) => key.startsWith('__reactProps'))),
      { timeout: 10_000 },
    )
    .toBe(true);
}
