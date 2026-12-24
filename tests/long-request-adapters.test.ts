import { afterEach, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';

const long = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('../packages/engine/src/long-request.js', () => ({ longRequestFetch: long }));

import { createMiniMaxImageAdapter } from '../packages/engine/src/minimax-image';
import { createOpenAIAdapter } from '../packages/engine/src/openai';

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

afterEach(() => {
  vi.unstubAllGlobals();
  long.mockReset();
});

function context(modelId: string, providerId: string, resolution: string) {
  const deployment = catalog.deployments.find((item) => item.providerId === providerId)!;
  const route = catalog.routes.find(
    (item) => item.modelId === modelId && item.deploymentId === deployment.id,
  )!;
  const input: GenerateInput = {
    modelId,
    operation: 'text-to-image',
    input: { prompt: 'A boat.', resolution, aspectRatio: '1:1' },
  };
  return { jobId: 'fixture-job', route, deployment, input };
}

it('makes OpenAI and MiniMax pictures without the built-in fetch, which stops after five minutes', async () => {
  const builtIn = vi.fn(async () => {
    throw new Error('The built-in fetch must not be used here.');
  });
  vi.stubGlobal('fetch', builtIn);
  long.mockImplementation(async (url) =>
    String(url).startsWith('https://api.openai.com/')
      ? Response.json({ data: [{ b64_json: PNG_1X1 }] })
      : Response.json({ error: { code: 'invalid_request', message: 'fixture refusal' } }),
  );
  await createOpenAIAdapter({
    env: { OPENAI_API_KEY: 'fixture' },
    storeOutput: async () => ({
      url: 'https://assets.example.com/result.png',
      mediaType: 'image/png',
      fidelity: 'unverified',
    }),
  }).submit(context('openai/gpt-image-2.6-flare', 'openai', '1K'));
  await createMiniMaxImageAdapter({ env: { MINIMAX_API_KEY: 'fixture' } })
    .submit(context('minimax/h3-image', 'minimax', '2K'))
    .catch(() => undefined);
  expect(long.mock.calls.map(([url]) => String(url))).toEqual([
    'https://api.openai.com/v1/images/generations',
    'https://api.minimax.io/v1/images/generations',
  ]);
  expect(builtIn).not.toHaveBeenCalled();
});
