import { expect, type Page } from '@playwright/test';

export async function expectPlaygroundModel(page: Page, modelId: string) {
  await expect(
    page.getByRole('combobox', { name: 'Choose generation model', exact: true }),
  ).toHaveAttribute('data-value', modelId);
}

export async function selectPlaygroundModel(page: Page, modelId: string) {
  const trigger = page.getByRole('combobox', { name: 'Choose generation model', exact: true });
  await trigger.click();
  await page
    .getByRole('listbox', { name: 'Generation models', exact: true })
    .locator(`[role="option"][data-value="${modelId}"]`)
    .click();
}

export async function expectPlaygroundOperation(page: Page, operation: string) {
  await expect(page.getByRole('combobox', { name: 'Operation', exact: true })).toHaveAttribute(
    'data-value',
    operation,
  );
}

export async function selectPlaygroundOperation(page: Page, operation: string) {
  const trigger = page.getByRole('combobox', { name: 'Operation', exact: true });
  await trigger.click();
  await page
    .getByRole('listbox', { name: 'Operation', exact: true })
    .locator(`[role="option"][data-value="${operation}"]`)
    .click();
}
