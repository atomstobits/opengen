import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createEngine } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { privateStorageFixture } from './helpers/private-storage';

describe.skipIf(!process.env.TEST_DATABASE_URL)('workspace-shared private idempotency', () => {
  it('retains the original actor and metadata when a different authorized key replays admission', async () => {
    const providerSubmit = vi.fn(async () => ({ upstreamId: 'synthetic' }));
    const routeId = 'alibaba/ap-southeast-1/wan-3.0';
    const engine = createEngine({
      databaseUrl: process.env.TEST_DATABASE_URL!,
      poolSize: 1,
      storage: privateStorageFixture(),
      adapters: [
        { id: 'alibaba', isConfigured: (route) => route.id === routeId, submit: providerSubmit },
      ],
    });
    await engine.initialize();
    const workspaceId = `private-replay-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 2_000_000);
    const original = await engine.accounts.createKey(workspaceId, {
      name: 'Original synthetic actor',
      scopes: ['generate'],
    });
    const teammate = await engine.accounts.createKey(workspaceId, {
      name: 'Authorized synthetic teammate',
      scopes: ['generate'],
    });
    const app = await buildApp({ engine, env: {} });
    const payload = {
      modelId: 'alibaba/wan-3.0',
      operation: 'text-to-video',
      routeId,
      input: { prompt: 'Synthetic private replay.', resolution: '720p', duration: 2 },
      metadata: { project: 'Original project', tags: { feature: 'original' } },
    };
    const request = (token: string, body = payload) =>
      app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'same-private-request' },
        payload: body,
      });
    try {
      const first = await request(original.token);
      const replay = await request(teammate.token);
      expect(first.statusCode).toBe(202);
      expect(replay.statusCode).toBe(202);
      expect(replay.json()).toMatchObject({
        id: first.json().id,
        attribution: { kind: 'api', keyId: original.id },
        metadata: payload.metadata,
      });
      const changed = await request(teammate.token, {
        ...payload,
        metadata: { project: 'Changed project', tags: { feature: 'changed' } },
      });
      expect(changed.statusCode).toBe(409);
      expect(changed.json().error.code).toBe('idempotency_conflict');
      expect(
        (
          await engine.pool.query('SELECT count(*) FROM mr_jobs WHERE workspace_id=$1', [
            workspaceId,
          ])
        ).rows[0].count,
      ).toBe('1');
      expect(
        (
          await engine.pool.query(
            "SELECT count(*) FROM mr_ledger WHERE job_id=$1 AND kind='reserve'",
            [first.json().id],
          )
        ).rows[0].count,
      ).toBe('1');
      expect(providerSubmit).not.toHaveBeenCalled();
    } finally {
      await app.close();
      await engine.close();
    }
  });

  it('counts one submission however often the same request is sent', async () => {
    const routeId = 'alibaba/ap-southeast-1/wan-3.0';
    const engine = createEngine({
      databaseUrl: process.env.TEST_DATABASE_URL!,
      storage: privateStorageFixture(),
      adapters: [
        {
          id: 'alibaba',
          isConfigured: (route) => route.id === routeId,
          submit: async () => ({ upstreamId: 'synthetic' }),
        },
      ],
    });
    await engine.initialize();
    const workspaceId = `counted-once-${randomUUID()}`;
    await engine.ensureWorkspace(workspaceId, 2_000_000);
    const key = await engine.accounts.createKey(workspaceId, {
      name: 'First image',
      scopes: ['generate'],
    });
    const events: string[] = [];
    const app = await buildApp({
      engine,
      env: {},
      extensions: [{ id: 'counted', onTelemetryEvent: ({ name }) => void events.push(name) }],
    });
    const send = (idempotencyKey: string, more: object = {}) =>
      app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${key.token}`, 'idempotency-key': idempotencyKey },
        payload: {
          modelId: 'alibaba/wan-3.0',
          operation: 'text-to-video',
          routeId,
          input: { prompt: 'Paper boat.', resolution: '720p', duration: 2 },
          ...more,
        },
      });
    const submitted = () => events.filter((name) => name === 'generation_submitted').length;
    try {
      const first = (await send('one')).json().id;
      for (let repeat = 0; repeat < 3; repeat += 1)
        expect((await send('one')).json().id).toBe(first);
      expect(submitted()).toBe(1);

      // Copies that arrive together find the job only while they are being admitted.
      const together = await Promise.all(Array.from({ length: 6 }, () => send('two')));
      const accepted = together.filter((reply) => reply.statusCode === 202);
      expect(accepted.length).toBeGreaterThan(0);
      expect(new Set(accepted.map((reply) => reply.json().id)).size).toBe(1);
      for (const reply of together)
        if (reply.statusCode !== 202)
          expect(reply.json().error.code).toBe('input_preparation_in_progress');
      expect(submitted()).toBe(2);

      // A refused request made no job. Sending it again with its key asks again, and makes none.
      for (let repeat = 0; repeat < 2; repeat += 1)
        expect((await send('refused', { maxCostMicros: 0 })).json().error.code).toBe(
          'budget_exceeded',
        );
      expect(await engine.lookupJob(workspaceId, 'refused')).toBeNull();
      expect(submitted()).toBe(2);
      expect(await engine.listJobs(workspaceId)).toHaveLength(2);
    } finally {
      await app.close();
      await engine.close();
    }
  });
});
