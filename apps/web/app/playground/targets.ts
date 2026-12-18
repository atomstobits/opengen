import { catalog } from '@media-router/catalog/data';

// Only canonical public pairs have a prerendered target. Keep aliases, pinned
// routes, duplicate keys and all other validation on the request renderer.
const targets = new Map<string, { provider: string; model: string; operation: string }>();
for (const route of catalog.routes) {
  if (route.status === 'retired') continue;
  const [provider, model, extra] = route.modelId.split('/');
  if (!provider || !model || extra !== undefined) continue;
  for (const operation of route.operations) {
    targets.set(route.modelId + ':' + operation, { provider, model, operation });
  }
}

export function playgroundTargets() {
  return [...targets.values()];
}

export function playgroundDestination(query: URLSearchParams): string | undefined {
  const keys = ['model', 'operation', 'route', 'region', 'sample', 'example'];
  if (!keys.some((key) => query.has(key))) return;
  if (
    query.getAll('model').length === 1 &&
    query.getAll('operation').length === 1 &&
    !keys.slice(2).some((key) => query.has(key))
  ) {
    const target = targets.get(query.get('model') + ':' + query.get('operation'));
    if (target)
      return (
        '/playground/selection/' + target.provider + '/' + target.model + '/' + target.operation
      );
  }
  return '/playground/selection';
}
