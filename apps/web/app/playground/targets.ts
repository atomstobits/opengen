import { catalog } from '@media-router/catalog/data';
import { selectModelRoutes } from '@media-router/catalog/route-order';

// Only canonical public pairs (and single-param canonical models resolved to
// their default active operation) have a prerendered target. Keep aliases,
// pinned routes, duplicate keys and all other validation on the request renderer.
const targets = new Map<string, { provider: string; model: string; operation: string }>();
const defaultTargets = new Map<string, { provider: string; model: string; operation: string }>();
for (const route of catalog.routes) {
  if (route.status === 'retired') continue;
  const [provider, model, extra] = route.modelId.split('/');
  if (!provider || !model || extra !== undefined) continue;
  for (const operation of route.operations) {
    targets.set(route.modelId + ':' + operation, { provider, model, operation });
  }
  if (!defaultTargets.has(route.modelId)) {
    const defaultOperation = selectModelRoutes(route.modelId, catalog).find(
      (item) => item.status !== 'retired',
    )?.operations[0];
    if (defaultOperation) {
      defaultTargets.set(route.modelId, { provider, model, operation: defaultOperation });
    }
  }
}

export function playgroundTargets() {
  return [...targets.values()];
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
  if (query.getAll('model').length === 1 && !keys.slice(2).some((key) => query.has(key))) {
    const model = query.get('model');
    if (query.getAll('operation').length === 1) {
      const target = targets.get(model + ':' + query.get('operation'));
      if (target)
        return (
          '/playground/selection/' + target.provider + '/' + target.model + '/' + target.operation
        );
    } else if (!query.has('operation') && model) {
      const target = defaultTargets.get(model);
      if (target)
        return (
          '/playground/selection/' + target.provider + '/' + target.model + '/' + target.operation
        );
    }
  }
  return '/playground/selection';
}
