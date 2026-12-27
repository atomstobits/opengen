import { expect, it } from 'vitest';
import { typicalDurationForOperation } from '@media-router/contracts';
import type { AccountStore } from '@media-router/engine';
import { buildApp, type EngineLike } from '../apps/server/src/app';

const id = '00000000-0000-4000-8000-000000000001';

/** What an assistant reads when it looks at a running job. */
async function running(job: Record<string, unknown>, minutesAgo: number) {
  const engine: EngineLike = {
    accounts: {
      authenticate: async () => ({ workspaceId: 'owner', scopes: ['read'] }),
    } as unknown as AccountStore,
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('Looking at a job must not order one.');
    },
    getJob: async () =>
      ({
        id,
        status: 'running',
        deliveryStatus: 'pending',
        createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
        outputs: [],
        ...job,
      }) as never,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('Looking at a job must not cancel it.');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
  };
  const app = await buildApp({ engine, env: { NODE_ENV: 'test' } });
  try {
    const reply = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: 'Bearer owner-fixture',
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'job_get', arguments: { id } },
      },
    });
    return reply.json().result.structuredContent as Record<string, unknown>;
  } finally {
    await app.close();
  }
}

it('gives a video that a model writes and Blender renders more time than other videos', () => {
  expect(typicalDurationForOperation('code-to-video', 'video').typicalDurationSeconds).toEqual({
    min: 180,
    max: 1200,
  });
  expect(typicalDurationForOperation('text-to-video', 'video').typicalDurationSeconds).toEqual({
    min: 120,
    max: 240,
  });
  expect(typicalDurationForOperation(undefined, 'image').typicalDurationSeconds).toEqual({
    min: 10,
    max: 35,
  });
});

it('does not tell an assistant that a video is late after fifteen minutes', async () => {
  const seen = await running(
    {
      routeId: 'opengen-render/anthropic-claude-opus-5.6',
      input: { modelId: 'anthropic/claude-opus-5.6', operation: 'code-to-video' },
    },
    15,
  );
  expect(seen).toMatchObject({ typicalDurationSeconds: { min: 180, max: 1200 } });
  expect(seen.pollGuidance).toContain('Do NOT call job_cancel while within typical duration');
  expect(seen.pollGuidance).not.toContain('longer than typical');
});

it('knows it from the route alone, because a short status names no operation', async () => {
  const seen = await running({ routeId: 'opengen-render/opengen-blender-render' }, 5);
  expect(seen).toMatchObject({ typicalDurationSeconds: { min: 180, max: 1200 } });
});
