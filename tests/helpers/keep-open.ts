import { vi } from 'vitest';
import { catalog } from '@media-router/catalog';

/**
 * Keeps a model that shuts down on a date open for the whole test file, on any day the tests run.
 * For tests about something else that need exactly this model, such as two routes at one price.
 */
export function keepOpen(modelId: string): void {
  const model = catalog.models.find(({ id }) => id === modelId)!;
  const parts = [model.lifecycle!, ...catalog.routes.filter((route) => route.modelId === modelId)];
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(model.lifecycle!.closesAt!) - 1 });
  const open = parts.map(({ status }) => status);
  vi.useRealTimers();
  for (const [index, part] of parts.entries())
    Object.defineProperty(part, 'status', { value: open[index], enumerable: true });
}
