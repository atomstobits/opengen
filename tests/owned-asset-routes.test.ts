import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { registerOwnedAssetRoutes } from '../apps/server/src/owned-assets.js';
it('binds all asset operations to authenticated workspace/scopes and marks private responses no-store', async () => {
  const methods = [
    'get',
    'list',
    'prepareUpload',
    'completeUpload',
    'delete',
    'reuse',
    'importAsset',
  ];
  const assets = Object.fromEntries(
    methods.map((name) => [name, vi.fn(async () => ({ state: 'ready' }))]),
  );
  const authenticate = vi.fn(async (_request, scope) => ({
    workspaceId: 'trusted',
    scopes: [scope],
  }));
  const app = Fastify();
  app.setErrorHandler((error: { name?: string; statusCode?: number }, _request, reply) =>
    reply.code(error.name === 'ZodError' ? 400 : (error.statusCode ?? 500)).send({ error: 'safe' }),
  );
  await app.register(async (child) => {
    registerOwnedAssetRoutes(child, { assets: assets as never, authenticate });
  });
  const routes = [
    {
      method: 'POST',
      url: '/v1/assets',
      payload: { mediaType: 'image/png', size: 100 },
      fn: 'prepareUpload',
    },
    { method: 'GET', url: '/v1/assets?key=inputs%2Ftrusted%2Ffixture.png', fn: 'get' },
    { method: 'GET', url: '/v1/assets?limit=10', fn: 'list' },
    {
      method: 'POST',
      url: '/v1/assets/complete',
      payload: { key: 'inputs/trusted/fixture.png' },
      fn: 'completeUpload',
    },
    {
      method: 'DELETE',
      url: '/v1/assets',
      payload: { key: 'inputs/trusted/fixture.png' },
      fn: 'delete',
    },
    {
      method: 'DELETE',
      url: '/v1/assets?key=inputs%2Ftrusted%2Ffixture.png',
      fn: 'delete',
    },
    {
      method: 'POST',
      url: '/v1/assets',
      payload: { source: 'url', url: 'https://public.example/media', type: 'audio' },
      fn: 'importAsset',
    },
    {
      method: 'POST',
      url: '/v1/assets',
      payload: {
        source: 'job_output',
        sourceJobId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        outputIndex: 0,
      },
      fn: 'reuse',
    },
  ] as const;
  try {
    for (const route of routes) {
      const response = await app.inject({
        ...route,
        headers: { 'idempotency-key': 'stable' },
      } as never);
      expect(response.statusCode, route.url).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(assets[route.fn]).toHaveBeenCalledWith(
        'trusted',
        ...assets[route.fn]!.mock.calls[0]!.slice(1),
      );
    }
    expect(authenticate.mock.calls.map((args) => args[1])).toEqual([
      'generate',
      'read',
      'read',
      'generate',
      'generate',
      'generate',
      'generate',
      'generate',
    ]);
    expect(assets.delete).toHaveBeenNthCalledWith(1, 'trusted', 'inputs/trusted/fixture.png');
    expect(assets.delete).toHaveBeenNthCalledWith(2, 'trusted', 'inputs/trusted/fixture.png');

    // Matching query + JSON body key succeeds idempotently.
    const matchingDelete = await app.inject({
      method: 'DELETE',
      url: '/v1/assets?key=inputs%2Ftrusted%2Ffixture.png',
      payload: { key: 'inputs/trusted/fixture.png' },
    });
    expect(matchingDelete.statusCode).toBe(200);
    expect(matchingDelete.headers['cache-control']).toBe('no-store');
    expect(assets.delete).toHaveBeenCalledTimes(3);

    // Missing, conflicting, duplicate, or malformed delete keys are rejected with 400 before store access.
    for (const badDelete of [
      { url: '/v1/assets' },
      { url: '/v1/assets', payload: {} },
      { url: '/v1/assets?key=' },
      { url: '/v1/assets?key=inputs%2Ftrusted%2Fa.png&key=inputs%2Ftrusted%2Fb.png' },
      { url: '/v1/assets?key=inputs%2Ftrusted%2Fa.png&extra=1' },
      {
        url: '/v1/assets?key=inputs%2Ftrusted%2Fa.png',
        payload: { key: 'inputs/trusted/b.png' },
      },
      {
        url: '/v1/assets?key=inputs%2Ftrusted%2Fa.png',
        payload: { workspaceId: 'foreign' },
      },
    ]) {
      const res = await app.inject({ method: 'DELETE', ...badDelete });
      expect(res.statusCode, JSON.stringify(badDelete)).toBe(400);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect(assets.delete).toHaveBeenCalledTimes(3);
    for (const removed of [
      { method: 'POST', url: '/v1/assets/multipart' },
      { method: 'POST', url: '/v1/assets/multipart/part' },
      { method: 'GET', url: '/v1/assets/multipart' },
      { method: 'POST', url: '/v1/assets/multipart/complete' },
      { method: 'POST', url: '/v1/assets/multipart/abort' },
      { method: 'POST', url: '/v1/assets/upload' },
      { method: 'POST', url: '/v1/assets/import' },
      { method: 'POST', url: '/v1/assets/reuse' },
      { method: 'GET', url: '/v1/assets/list' },
    ] as const) {
      expect((await app.inject(removed)).statusCode, removed.url).toBe(404);
    }
    const forged = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      payload: {
        source: 'job_output',
        workspaceId: 'foreign',
        sourceJobId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        outputIndex: 0,
      },
    });
    expect(forged.statusCode).toBe(400);
    expect(assets.reuse).toHaveBeenCalledTimes(1);
  } finally {
    await app.close();
  }
});
it('refuses unauthenticated requests before service access', async () => {
  const app = Fastify();
  app.setErrorHandler((error: { name?: string; statusCode?: number }, _request, reply) =>
    reply.code(error.name === 'ZodError' ? 400 : (error.statusCode ?? 500)).send({ error: 'safe' }),
  );
  const get = vi.fn();
  const del = vi.fn();
  await app.register(async (child) => {
    registerOwnedAssetRoutes(child, {
      assets: { get, delete: del } as never,
      authenticate: async () => {
        throw Object.assign(new Error('Unauthorized'), { statusCode: 401 });
      },
    });
  });
  try {
    expect((await app.inject('/v1/assets?key=anything')).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'DELETE', url: '/v1/assets?key=anything' })).statusCode,
    ).toBe(401);
    expect(get).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
