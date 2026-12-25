import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { GenerateInput } from '@media-router/contracts';
import { mapGenerationAssets } from '@media-router/contracts/generation';
import { playgroundExamples } from '../apps/web/app/playground-example-data';
import { refusals } from './helpers/route-refusals';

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
    if (operation === 'image-to-3d') input.references ??= [{ type: 'image', asset }];
    if (operation === '3d-retexture' || operation === '3d-rig') input.sourceMesh ??= asset;
    if (
      operation === '3d-retexture' &&
      (modelId === 'bytedance/seed3d-3.0' || modelId === 'microsoft/trellis-2')
    )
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
