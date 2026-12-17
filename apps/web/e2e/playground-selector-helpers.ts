import { catalog } from '@media-router/catalog';
import { expect, type Page } from '@playwright/test';

export async function expectPlaygroundModel(page: Page, modelId: string) {
  await expect(
    page.getByRole('combobox', { name: 'Choose generation model', exact: true }),
  ).toHaveAttribute('data-value', modelId);
}

export async function selectPlaygroundModel(page: Page, modelId: string) {
  const trigger = page.getByRole('combobox', { name: 'Choose generation model', exact: true });
  await trigger.click();
  const kind = catalog.models.find((m) => m.id === modelId)!.modality;
  await page
    .getByRole('group', { name: 'Filter models by modality' })
    .getByRole('button', { name: kind, exact: false })
    .click();
  await page
    .getByRole('listbox', { name: 'Generation models', exact: true })
    .locator(`[role="option"][data-value="${modelId}"]`)
    .click();
}

export async function expectPlaygroundOperation(page: Page, operation: string) {
  await expect(page.getByRole('group', { name: 'Operation', exact: true })).toHaveAttribute(
    'data-value',
    operation,
  );
}

export async function selectPlaygroundOperation(page: Page, operation: string) {
  await page.locator(`button[data-operation="${operation}"]`).click();
}
