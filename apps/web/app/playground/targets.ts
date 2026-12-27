import { catalog } from '@media-router/catalog/data';
import { selectModelRoutes } from '@media-router/catalog/route-order';

/**
 * Only canonical public pairs have a prerendered target. Keep aliases, pinned routes, duplicate
 * keys and all other validation on the request renderer. A pair whose routes are all retired keeps
 * its page, which then says what to use instead.
 */
export function playgroundTargets() {
  const pairs = new Set(
    catalog.routes.flatMap((route) => route.operations.map((op) => route.modelId + '/' + op)),
  );
  return [...pairs].flatMap((pair) => {
    const [provider, model, operation, extra] = pair.split('/');
    return provider && model && operation && extra === undefined
      ? [{ provider, model, operation }]
      : [];
  });
}

export function playgroundDestination(query: URLSearchParams): string | undefined {
  const keys = [
    'model',
    'operation',
    'route',
    'region',
    'sample',
    'example',
    'worldSession',
    'worldSessionId',
  ];
  if (!keys.some((key) => query.has(key))) return;
  const [model, ...models] = query.getAll('model');
  const [operation, ...operations] = query.getAll('operation');
  if (
    model?.split('/').length === 2 &&
    !models.length &&
    !operations.length &&
    !keys.slice(2).some((key) => query.has(key))
  ) {
    // Read the routes on each request, so a long-running server stops offering a closed model.
    const open = selectModelRoutes(model, catalog).filter(
      (route) => route.modelId === model && route.status !== 'retired',
    );
    const target = operation ?? open[0]?.operations[0];
    if (target && open.some((route) => route.operations.some((op) => op === target)))
      return '/playground/selection/' + model + '/' + target;
  }
  return '/playground/selection';
}
