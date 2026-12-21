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
    await trigger.click();
    const panel = page.getByRole('dialog', { name: 'Connect agent' });
    const field = panel.getByRole('textbox');
    await expect(panel.getByRole('status')).toContainText('Copy unavailable');
    await expect(field).toBeFocused();
    expect(
      await field.evaluate((el) => {
        const box = el as HTMLTextAreaElement;
        return box.value.slice(box.selectionStart, box.selectionEnd);
      }),
    ).toContain('/setup.md');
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
    await page.locator('.hero .home-connect').click();
    const notice = page.getByRole('dialog', { name: 'Setup prompt copied' });
    await expect(notice).toContainText('Paste it into your agent');
    await expect(notice.getByRole('textbox')).toHaveCount(0);
    await expect(notice.getByRole('combobox')).toHaveCount(0);
    await notice.getByRole('button', { name: 'View setup instructions' }).click();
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
