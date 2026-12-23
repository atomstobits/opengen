import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import {
  mapGenerationAssets,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import { createDefaultAdapters } from '@media-router/engine';
import { playgroundExamples } from '../apps/web/app/playground-example-data';

const adapters = createDefaultAdapters({ env: {} });
/** Why each route that the request can go to would refuse it. Null for a route that takes it. */
function refusals(request: GenerateInput): (string | null)[] {
  const input = parseGenerationRequest(request);
  return catalog.routes
    .filter(
      (route) =>
        route.modelId === input.modelId &&
        route.status !== 'retired' &&
        route.operations.includes(input.operation) &&
        (!input.routeId || route.id === input.routeId),
    )
    .map((route) => {
      const deployment = catalog.deployments.find(({ id }) => id === route.deploymentId)!;
      const adapter = adapters.find(({ id }) => id === route.adapter);
      const issue =
        validateRouteInput(input, route)[0]?.message ??
        adapter?.preflight?.({ workspaceId: 'a', input, route, deployment });
      return issue ? `${route.id}: ${issue}` : null;
    });
}

it('has a supplier for every example of the Playground', () => {
  const asset = { url: 'https://example.com/file' };
  for (const [key, example] of Object.entries(playgroundExamples)) {
    const [, modelId, operation] = /^(.*):(.*)$/.exec(key)! as unknown as [
      string,
      string,
      GenerateInput['operation'],
    ];
    const input = { ...example!.input };
    // The visitor adds these files.
    if (/^video-(edit|extend)/.test(operation)) input.sourceVideo ??= asset;
    if (operation === 'image-to-video' && !input.keyframes) input.firstFrame ??= asset;
    if (operation === 'reference-to-video' && !input.elements)
      input.references ??= [{ type: 'image', asset }];
    const found = refusals({ modelId, operation, input });
    // A model without routes is there for people who host it themselves.
    if (found.length) expect(found, key).toContain(null);
  }
});

const guides = new URL('../packages/docs/content/guides/', import.meta.url);
it('prints only requests in the guides that a route takes', async () => {
  let checked = 0;
  for (const guide of readdirSync(guides)) {
    const requests = [
      ...readFileSync(new URL(guide, guides), 'utf8').matchAll(/^```json.*\n([^`]*)^```/gm),
    ]
      .map(([, json]) => JSON.parse(json!))
      .map((value) => value.arguments ?? value)
      .filter((value) => value.modelId && value.operation && value.input);
    // The MCP tool also takes a key and a wait.
    for (const { input, idempotencyKey: _key, waitMs: _wait, ...request } of requests) {
      // Our own files get an address before they go to a supplier.
      const sent = await mapGenerationAssets(input, async () => ({
        url: 'https://example.com/file',
      }));
      const found = refusals({ ...request, input: sent });
      expect(found, `${guide}: ${JSON.stringify(input)}`).toContain(null);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(20);
});
