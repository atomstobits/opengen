import { vi } from 'vitest';
import { catalog } from '@media-router/catalog';

/**
 * Keeps models that shut down on a date open for the whole test file, on any day the tests run.
 * For tests about something else that need exactly such a model, such as two routes at one price.
 * Without an ID it keeps every model and route open.
 */
export function keepOpen(...modelIds: string[]): void {
  const chosen = (id: string) => !modelIds.length || modelIds.includes(id);
  const parts = [
    ...catalog.models.flatMap(({ id, lifecycle }) =>
      lifecycle?.closesAt && chosen(id) ? [lifecycle] : [],
    ),
    ...catalog.routes.filter((route) => route.retirement && chosen(route.modelId)),
  ];
  const closings = catalog.routes.flatMap(({ retirement }) =>
    retirement ? [Date.parse(retirement.closesAt)] : [],
  );
  vi.useFakeTimers({ toFake: ['Date'], now: Math.min(...closings) - 1 });
  const open = parts.map(({ status }) => status);
  vi.useRealTimers();
  for (const [index, part] of parts.entries())
    Object.defineProperty(part, 'status', { value: open[index], enumerable: true });
}
