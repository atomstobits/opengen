import { catalog } from '@media-router/catalog';
import type { GenerateInput, Operation } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { createDefaultAdapters, createDefaultWorldSessionAdapters } from '@media-router/engine';

const adapters = createDefaultAdapters({ env: {} });
const worldAdapters = createDefaultWorldSessionAdapters({ env: {} });

export function liveRoutes(modelId: string, operation: Operation) {
  return catalog.routes.filter(
    (route) =>
      route.modelId === modelId &&
      route.status !== 'retired' &&
      route.operations.includes(operation),
  );
}

/** Why each route that the request can go to would refuse it. Null for a route that takes it. */
export function refusals(request: GenerateInput): (string | null)[] {
  const input = parseGenerationRequest(request);
  return liveRoutes(input.modelId, input.operation)
    .filter((route) => !input.routeId || route.id === input.routeId)
    .map((route) => {
      const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
      if (input.operation === 'world-session') {
        const worldAdapter = worldAdapters.find(({ id }) => id === route.adapter);
        const issue =
          validateRouteInput(input, route)[0]?.message ??
          worldAdapter?.preflight?.({ workspaceId: 'a', input, route, deployment });
        return issue ? `${route.id}: ${issue}` : null;
      }
      const adapter = adapters.find(({ id }) => id === route.adapter);
      const issue =
        validateRouteInput(input, route)[0]?.message ??
        adapter?.preflight?.({ workspaceId: 'a', input, route, deployment });
      return issue ? `${route.id}: ${issue}` : null;
    });
}
