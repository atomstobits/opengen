import { expect, test } from '@playwright/test';

test.describe('agent setup flow', () => {
  test('serves setup instructions for direct links and Markdown clients', async ({ request }) => {
    for (const accept of ['text/markdown', 'text/html', '*/*']) {
      const response = await request.get('/setup.md', { headers: { Accept: accept } });
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain('text/markdown');
      const guide = await response.text();
      expect(guide).toContain('estimate_cost');
      expect(guide).toContain('Refresh tools');
      expect(guide).toContain('Stop.');
    }
    for (const path of ['/llms.txt', '/docs/llms.txt', '/docs/clients.md']) {
      const res = await request.get(path);
      expect(res.status()).toBe(200);
      expect(await res.text()).toContain('/setup.md');
    }
  });

  test('blocked clipboard selects the current prompt and handles unsupported workspace clients', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('Denied')) },
      }),
    );
    await page.goto('/');
    const trigger = page.locator('.hero .home-connect');
    const panel = page.getByRole('dialog', { name: 'Connect agent' });
    const field = panel.getByRole('textbox');
    // Cover both the first lazy load and a repeat attempt with cached instructions.
    for (const attempt of ['first', 'repeat']) {
      await trigger.click();
      await expect(panel.getByRole('status')).toContainText('Copy unavailable');
      await expect(field, attempt).toBeFocused();
      await expect(field).toHaveValue(/\/setup\.md/);
      expect(
        await field.evaluate((box: HTMLTextAreaElement) =>
          box.value.slice(box.selectionStart, box.selectionEnd),
        ),
      ).toBe(await field.inputValue());
      if (attempt === 'first') {
        await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
      }
    }
    const client = panel.getByLabel('Choose your agent');
    await client.selectOption('codex');
    await panel.getByRole('button', { name: 'Set up MCP' }).click();
    await expect(field).toHaveValue(/^codex mcp add opengen-prices --url .*\/mcp\/readonly$/);
    await panel.getByRole('button', { name: /Connect workspace/ }).click();
    await expect(field).toHaveValue(/codex mcp login opengen/);
    await client.selectOption('instinct');
    await expect(panel.getByRole('button', { name: /Compare prices/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await panel.getByRole('button', { name: 'Verify' }).click();
    await expect(field).toHaveValue(/find_models/);
    await client.selectOption('muse-web');
    await expect(field).toHaveValue(/v1\/pricing\/estimate/);
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });

  test('copy feedback follows the visitor to the floating bar and resets without a click', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto('/');
    const hero = page.locator('.hero');
    const button = hero.locator('.home-connect');
    const bar = page.getByRole('group', { name: 'Get started', exact: true });
    await button.click();
    await expect(button.getByText('Paste into your agent')).toBeVisible();
    await hero.evaluate((el) =>
      window.scrollBy({ top: el.getBoundingClientRect().bottom + 5, behavior: 'instant' }),
    );
    await expect(bar.getByText('Paste into your agent')).toBeVisible();
    await expect(bar.getByText('Paste into your agent')).toBeHidden({ timeout: 5500 });
    await expect(bar.getByText('Connect agent', { exact: false })).toBeVisible();
    await expect(button).not.toHaveAttribute('data-copied', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a failed copy from the floating bar offers the prompt for manual copy', async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', { value: undefined }),
    );
    await page.goto('/');
    await page
      .locator('.hero')
      .evaluate((el) =>
        window.scrollBy({ top: el.getBoundingClientRect().bottom + 5, behavior: 'instant' }),
      );
    const trigger = page
      .getByRole('group', { name: 'Get started', exact: true })
      .locator('.home-connect');
    await trigger.click();
    const panel = page.getByRole('dialog', { name: 'Connect agent' });
    await expect(panel.getByRole('status')).toContainText('Copy unavailable');
    await expect(panel.getByRole('textbox')).toBeFocused();
    await expect(page.locator('.home-copy-result')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });

  test('one copy per click and no stale text when switching instructions', async ({ page }) => {
    const writes: string[] = [];
    await page.exposeFunction('recordCopy', (text: string) => writes.push(text));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (text: string) =>
            (window as Window & { recordCopy?: (s: string) => Promise<number> }).recordCopy?.(text),
        },
      }),
    );
    await page.goto('/');
    const hero = page.locator('.hero');
    const button = hero.getByRole('button', { name: 'Connect agent' });
    await button.click();
    await expect(button.getByText('Paste into your agent')).toBeVisible();
    await expect(
      page.getByRole('status').filter({ hasText: 'Prompt copied. Paste it into your agent.' }),
    ).toHaveCount(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(button).toBeFocused();
    await hero.getByRole('link', { name: 'MCP setup' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect agent' });
    const field = dialog.getByRole('textbox');
    expect(writes).toEqual([await field.inputValue()]);
    await dialog.getByRole('button', { name: 'Verify' }).click();
    await expect(dialog.getByRole('status')).toContainText('Copy again');
    await dialog.getByRole('button', { name: 'Copy check' }).click();
    await expect(dialog.getByRole('status')).toContainText('Check copied');
    expect(writes).toHaveLength(2);
    expect(writes[1]).toBe(await field.inputValue());
    await dialog.getByText('Having trouble connecting?').click();
    await expect(dialog).toContainText('Refresh tools');
    await dialog.getByRole('link', { name: /See sample prices/ }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator('#compare-title')).toBeInViewport();
  });
});
