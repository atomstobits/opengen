import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { catalog } from '@media-router/catalog';
import { operationTargets, type GenerateInput } from '@media-router/contracts';
import { createEngine, keyScopes } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { openApiDocument } from '../apps/server/src/openapi.js';
import { callSchema } from '../apps/server/src/operations.js';
import { registeredBackendPath } from '../apps/web/app/registered-http.js';
import { isolatedEngineDatabase } from './helpers/isolated-engine.js';
import { privateStorageFixture } from './helpers/private-storage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const repoRoot = resolve(import.meta.dirname, '..');

function deferred<T = void>() {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

describe('worker PID-1 entrypoint and real SIGTERM graceful drain', () => {
  it('invokes node --import tsx directly in Dockerfile and deploy/compose.yaml instead of npm run', () => {
    const dockerfile = readFileSync(resolve(repoRoot, 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain(
      'CMD ["node", "--env-file-if-exists=.env", "--import", "tsx", "apps/server/src/index.ts"]',
    );
    expect(dockerfile).not.toContain('CMD ["npm", "run", "dev:api"]');

    const compose = readFileSync(resolve(repoRoot, 'deploy/compose.yaml'), 'utf8');
    expect(compose).toContain(
      "command: ['node', '--env-file-if-exists=.env', '--import', 'tsx', 'apps/server/src/worker.ts']",
    );
    expect(compose).not.toContain("command: ['npm', 'run', 'worker']");
  });

  it('registers operator worker drain endpoints in shared contracts, callSchema, and operator-only OpenAPI', () => {
    expect(operationTargets['operator.workerDrain.get']).toEqual({
      method: 'GET',
      path: '/v1/operator/worker/drain',
    });
    expect(operationTargets['operator.workerDrain.set']).toEqual({
      method: 'POST',
      path: '/v1/operator/worker/drain',
    });
    expect(registeredBackendPath('/v1/operator/worker/drain', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/operator/worker/drain', 'POST')).toBe(true);
    expect(registeredBackendPath('/v1/operator/worker/drain', 'DELETE')).toBe(false);

    expect(
      callSchema.safeParse({ operationId: 'operator.workerDrain.get', input: {} }).success,
    ).toBe(true);
    expect(
      callSchema.safeParse({
        operationId: 'operator.workerDrain.set',
        input: { action: 'drain', ttlSeconds: 180, reason: 'deploy' },
      }).success,
    ).toBe(true);
    expect(
      callSchema.safeParse({
        operationId: 'operator.workerDrain.set',
        input: { action: 'resume', ttlSeconds: 60 },
      }).success,
    ).toBe(false);

    const publicSpec = openApiDocument();
    expect(publicSpec.paths).not.toHaveProperty('/v1/operator/worker/drain');

    const fullSpec = openApiDocument({ surface: 'all' });
    const drainPath = fullSpec.paths['/v1/operator/worker/drain'] as Record<
      string,
      Record<string, unknown>
    >;
    expect(drainPath).toBeDefined();
    expect(drainPath.get).toMatchObject({
      operationId: 'operator.workerDrain.get',
      'x-opengen-operator-only': true,
      security: [{ operatorToken: [] }],
      responses: {
        '200': {
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/WorkerDrainState' } },
          },
        },
      },
    });
    expect(drainPath.post).toMatchObject({
      operationId: 'operator.workerDrain.set',
      'x-opengen-operator-only': true,
      security: [{ operatorToken: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['action'],
              properties: {
                action: { enum: ['drain', 'resume'] },
                ttlSeconds: { type: 'integer', minimum: 1, maximum: 300 },
                reason: { type: 'string', minLength: 1, maxLength: 200 },
              },
            },
          },
        },
      },
      responses: {
        '200': {
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/WorkerDrainState' } },
          },
        },
      },
    });
    expect(fullSpec.components.schemas).toHaveProperty('WorkerDrainState');
  });

  it('catches SIGTERM directly as node --import tsx, drains the in-flight turn, and logs structured shutdown events', async () => {
    const childScript = `
      import { installWorkerShutdownHandlers, runWorkerLoop } from './apps/server/src/worker-turn.ts';
      const shutdown = installWorkerShutdownHandlers();
      let calls = 0;
      const engine = {
        async workOnce() {
          calls += 1;
          if (calls === 1) {
            console.log(JSON.stringify({ event: 'in_flight_started' }));
            await new Promise((r) => {
              if (shutdown.signal.aborted) {
                r(undefined);
              } else {
                shutdown.signal.addEventListener('abort', () => r(undefined), { once: true });
              }
            });
            await new Promise((r) => setTimeout(r, 100));
            console.log(JSON.stringify({ event: 'in_flight_finished' }));
            return true;
          }
          return false;
        },
        events: {
          async workOnce() { return false; },
          async scanAlerts() {},
        },
      };
      try {
        await runWorkerLoop(engine, {
          signal: shutdown.signal,
          concurrency: 1,
          idleDelayMs: 50,
          maintenanceIntervalMs: 500,
        });
      } finally {
        shutdown.complete();
      }
      console.log(JSON.stringify({ event: 'total_calls', calls }));
    `;

    const child = spawn(
      process.execPath,
      ['--env-file-if-exists=.env', '--import', 'tsx', '--input-type=module', '-e', childScript],
      {
        cwd: repoRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const stdoutLines: string[] = [];
    let stderr = '';
    const startedInFlight = deferred<void>();
    let buffer = '';

    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let idx = buffer.indexOf('\n');
      while (idx !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) {
          stdoutLines.push(line);
          if (line.includes('"in_flight_started"')) {
            startedInFlight.resolve();
          }
        }
        idx = buffer.indexOf('\n');
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolveExit, rejectExit) => {
        child.once('error', rejectExit);
        child.once('close', (code, signal) => resolveExit({ code, signal }));
      },
    );

    await Promise.race([
      startedInFlight.promise,
      new Promise<never>((_, rej) =>
        setTimeout(
          () => rej(new Error(`Timed out waiting for child start. stderr=${stderr}`)),
          10_000,
        ),
      ),
    ]);

    child.kill('SIGTERM');
    const result = await exited;
    expect(stderr.replace('.env not found. Continuing without it.', '').trim()).toBe('');
    expect(result).toEqual({ code: 0, signal: null });

    const events = stdoutLines
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is Record<string, unknown> => entry !== null);

    expect(events.map((e) => e.event)).toEqual([
      'in_flight_started',
      'worker_shutdown_started',
      'in_flight_finished',
      'worker_shutdown_completed',
      'total_calls',
    ]);
    const startedEvent = events.find((e) => e.event === 'worker_shutdown_started')!;
    const completedEvent = events.find((e) => e.event === 'worker_shutdown_completed')!;
    const totalCallsEvent = events.find((e) => e.event === 'total_calls')!;
    expect(startedEvent.signal).toBe('SIGTERM');
    expect(completedEvent.signal).toBe('SIGTERM');
    expect(typeof completedEvent.drainDurationMs).toBe('number');
    expect(completedEvent.drainDurationMs as number).toBeGreaterThanOrEqual(50);
    expect(totalCallsEvent.calls).toBe(1);
  });
});

describe.skipIf(!databaseUrl)('operator worker drain coordination and pre-dispatch abort', () => {
  it('pauses new generation and media task claims while polling running jobs, counting in-flight submits, and resuming cleanly', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'worker_drain');
    const route = catalog.routes.find((r) => r.id === 'alibaba/ap-southeast-1/wan-3.0')!;
    const input: GenerateInput = {
      modelId: route.modelId,
      routeId: route.id,
      operation: 'text-to-video',
      input: { resolution: '720p', duration: 2, prompt: 'Synthetic worker drain fixture.' },
    };

    const submitEntered = deferred<void>();
    const releaseSubmit = deferred<void>();
    const submitCalls: string[] = [];
    const pollCalls: string[] = [];
    const mediaRunnerExecute = vi.fn(async () => ({
      result: {
        kind: 'inspect' as const,
        durationSeconds: 2,
        width: 320,
        height: 240,
        hasAudio: false,
        frames: [],
      },
      artifacts: [],
    }));

    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        mediaRunner: { execute: mediaRunnerExecute },
        adapters: [
          {
            id: 'alibaba',
            isConfigured: (candidate) => candidate.id === route.id,
            submit: async (ctx) => {
              submitCalls.push(ctx.jobId);
              if (submitCalls.length === 1) {
                submitEntered.resolve();
                await releaseSubmit.promise;
                return { upstreamId: 'upstream-running-1' };
              }
              return { upstreamId: `upstream-later-${submitCalls.length}` };
            },
            poll: async (ctx) => {
              pollCalls.push(ctx.jobId);
              return { status: 'running' };
            },
          },
        ],
      }),
    );

    const app = await buildApp({
      engine,
      workspaceId: 'operator-ws',
      apiToken: 'operator-bootstrap-token',
    });

    try {
      await engine.initialize();
      const ws = `customer-${randomUUID()}`;
      await engine.ensureWorkspace('operator-ws');
      await engine.ensureWorkspace(ws, 2_000_000);
      const nonOpKey = await engine.accounts.createKey(ws, {
        name: 'Workspace admin',
        scopes: [...keyScopes],
      });

      // Route registration and operator-only auth boundaries
      expect(registeredBackendPath('/v1/operator/worker/drain', 'GET')).toBe(true);
      expect(registeredBackendPath('/v1/operator/worker/drain', 'POST')).toBe(true);
      expect(registeredBackendPath('/v1/operator/worker/drain', 'DELETE')).toBe(false);

      expect((await app.inject({ url: '/v1/operator/worker/drain' })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            url: '/v1/operator/worker/drain',
            headers: { authorization: `Bearer ${nonOpKey.token}` },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/operator/worker/drain',
            headers: { authorization: `Bearer ${nonOpKey.token}` },
            payload: { action: 'drain', ttlSeconds: 60 },
          })
        ).statusCode,
      ).toBe(403);

      // Validation errors
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/operator/worker/drain',
            headers: { authorization: 'Bearer operator-bootstrap-token' },
            payload: { action: 'drain', ttlSeconds: 301 },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/operator/worker/drain',
            headers: { authorization: 'Bearer operator-bootstrap-token' },
            payload: { action: 'resume', ttlSeconds: 60 },
          })
        ).statusCode,
      ).toBe(400);

      // Default state
      const initialGet = await app.inject({
        url: '/v1/operator/worker/drain',
        headers: { authorization: 'Bearer operator-bootstrap-token' },
      });
      expect(initialGet.statusCode).toBe(200);
      expect(initialGet.headers['cache-control']).toBe('no-store');
      expect(initialGet.json()).toMatchObject({
        draining: false,
        drainUntil: null,
        reason: null,
        inFlight: { submittingJobs: 0, runningMediaTasks: 0, total: 0 },
      });

      // Start job 1 so it is actively inside adapter.submit() (status='submitting')
      const job1 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'drain-job-1',
        input,
      });
      const job1WorkPromise = engine.workOnce();
      await submitEntered.promise;

      // Submit job 2 and a queued media task while job 1 is in-flight
      const job2 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'drain-job-2',
        input,
      });
      await engine.pool.query(
        `INSERT INTO mr_media_tasks (id, workspace_id, idempotency_key, request_hash, kind, status, input)
         VALUES ($1, $2, 'drain-media-1', repeat('a', 64), 'inspect', 'queued', '{}'::jsonb)`,
        [randomUUID(), ws],
      );

      // Enable operator drain while job 1 is mid-flight
      const drainRes = await app.inject({
        method: 'POST',
        url: '/v1/operator/worker/drain',
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: { action: 'drain', ttlSeconds: 120, reason: 'cloud-run-deploy' },
      });
      expect(drainRes.statusCode).toBe(200);
      expect(drainRes.headers['cache-control']).toBe('no-store');
      expect(drainRes.json()).toMatchObject({
        draining: true,
        reason: 'cloud-run-deploy',
        inFlight: { submittingJobs: 1, runningMediaTasks: 0, total: 1 },
      });

      // While draining, neither job 2 nor the queued media task is claimed
      expect(await engine.workOnce()).toBe(false);
      expect(await engine.mediaTasks.workOnce()).toBe(false);
      expect(submitCalls).toEqual([job1.id]);
      expect(mediaRunnerExecute).not.toHaveBeenCalled();
      expect((await engine.inspectJob(ws, job2.id))?.status).toBe('queued');

      // Let in-flight job 1 finish submitting cleanly; inFlight drops to 0
      releaseSubmit.resolve();
      expect(await job1WorkPromise).toBe(true);
      expect((await engine.inspectJob(ws, job1.id))?.status).toBe('running');

      const drainedGet = await app.inject({
        url: '/v1/operator/worker/drain',
        headers: { authorization: 'Bearer operator-bootstrap-token' },
      });
      expect(drainedGet.json()).toMatchObject({
        draining: true,
        inFlight: { submittingJobs: 0, runningMediaTasks: 0, total: 0 },
      });

      // Accepted polling of running job 1 STILL runs while draining, while queued job 2 stays paused
      expect(await engine.workOnce()).toBe(true);
      expect(pollCalls).toEqual([job1.id]);
      expect(submitCalls).toEqual([job1.id]);
      expect((await engine.inspectJob(ws, job2.id))?.status).toBe('queued');

      // Active running media tasks are counted in inFlight.runningMediaTasks & total
      const activeMediaId = randomUUID();
      await engine.pool.query(
        `INSERT INTO mr_media_tasks (id, workspace_id, idempotency_key, request_hash, kind, status, input, lease_owner, lease_until)
         VALUES ($1, $2, 'drain-media-running', repeat('b', 64), 'inspect', 'running', '{}'::jsonb, 'worker-1', clock_timestamp() + interval '60 seconds')`,
        [activeMediaId, ws],
      );
      expect((await engine.getWorkerDrainState()).inFlight).toEqual({
        submittingJobs: 0,
        runningMediaTasks: 1,
        total: 1,
      });
      await engine.pool.query(`DELETE FROM mr_media_tasks WHERE id = $1`, [activeMediaId]);

      // Resume claiming -> job 2 immediately gets submitted
      const resumeRes = await app.inject({
        method: 'POST',
        url: '/v1/operator/worker/drain',
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: { action: 'resume' },
      });
      expect(resumeRes.statusCode).toBe(200);
      expect(resumeRes.json()).toMatchObject({
        draining: false,
        drainUntil: null,
        reason: null,
      });

      // Push job 1's next poll into the future so workOnce claims queued job 2 immediately
      await engine.pool.query(
        "UPDATE mr_jobs SET next_poll_at = clock_timestamp() + interval '10 minutes' WHERE id = $1",
        [job1.id],
      );
      expect(await engine.workOnce()).toBe(true);
      expect(submitCalls).toEqual([job1.id, job2.id]);
      expect((await engine.inspectJob(ws, job2.id))?.status).toBe('running');

      // Expired drain_until automatically stops pausing new claims
      await engine.pool.query(
        "UPDATE mr_worker_control SET drain_until = clock_timestamp() - interval '5 seconds', drain_reason = 'stale' WHERE id = 1",
      );
      expect((await engine.getWorkerDrainState()).draining).toBe(false);
      const job3 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'drain-job-3',
        input,
      });
      await engine.pool.query(
        "UPDATE mr_jobs SET next_poll_at = clock_timestamp() + interval '10 minutes' WHERE id = $1",
        [job2.id],
      );
      expect(await engine.workOnce()).toBe(true);
      expect(submitCalls).toEqual([job1.id, job2.id, job3.id]);
    } finally {
      await app.close();
      await engine.close();
      await isolated.close();
    }
  });

  it('aborts cleanly before provider dispatch when SIGTERM arrives during pre-dispatch preparation', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'predispatch_abort');
    const route = catalog.routes.find((r) => r.id === 'alibaba/ap-southeast-1/wan-3.0')!;
    const input: GenerateInput = {
      modelId: route.modelId,
      routeId: route.id,
      operation: 'text-to-video',
      input: { resolution: '720p', duration: 2, prompt: 'Pre-dispatch abort fixture.' },
    };
    const submitSpy = vi.fn(async () => ({ upstreamId: 'should-not-submit' }));
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        adapters: [
          {
            id: 'alibaba',
            isConfigured: (candidate) => candidate.id === route.id,
            submit: submitSpy,
            poll: async () => ({ status: 'running' }),
          },
        ],
      }),
    );

    try {
      await engine.initialize();
      const ws = `customer-${randomUUID()}`;
      await engine.ensureWorkspace(ws, 1_000_000);
      const job = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'pre-abort-job',
        input,
      });

      // Pre-aborted signal returns immediately without claiming
      const alreadyAborted = new AbortController();
      alreadyAborted.abort('SIGTERM');
      expect(await engine.workOnce({ signal: alreadyAborted.signal })).toBe(false);
      expect(submitSpy).not.toHaveBeenCalled();

      // Abort arriving while resolveInput runs leaves job untouched in queued with attempt_count=0
      const shutdown = new AbortController();
      const originalResolve = engine.resolveInput.bind(engine);
      vi.spyOn(engine, 'resolveInput').mockImplementationOnce(async (...args) => {
        const prepared = await originalResolve(...args);
        shutdown.abort('SIGTERM');
        return prepared;
      });

      expect(await engine.workOnce({ signal: shutdown.signal })).toBe(false);
      expect(submitSpy).not.toHaveBeenCalled();
      const inspected = await engine.inspectJob(ws, job.id);
      expect(inspected).toMatchObject({
        status: 'queued',
        attemptCount: 0,
      });

      // Abort arriving INSIDE the claim transaction (after mr_worker_control check and
      // during dispatch/credential queries, right before COMMIT) rolls back the entire
      // claim atomically: job stays queued with attempt_count=0, 0 attempts, 0 occupied slots.
      const txShutdown = new AbortController();
      const engineInternal = engine as unknown as {
        freezeAttemptCredentials: (client: unknown, row: unknown) => Promise<void>;
      };
      const originalFreeze = engineInternal.freezeAttemptCredentials.bind(engine);
      vi.spyOn(engineInternal, 'freezeAttemptCredentials').mockImplementationOnce(
        async (client, row) => {
          await originalFreeze(client, row);
          txShutdown.abort('SIGTERM');
        },
      );

      expect(await engine.workOnce({ signal: txShutdown.signal })).toBe(false);
      expect(submitSpy).not.toHaveBeenCalled();
      expect(await engine.inspectJob(ws, job.id)).toMatchObject({
        status: 'queued',
        attemptCount: 0,
      });
      const attemptCountRows = await engine.pool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM mr_attempts WHERE job_id = $1',
        [job.id],
      );
      expect(Number(attemptCountRows.rows[0]?.count ?? -1)).toBe(0);
      const occupiedSlotRows = await engine.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM mr_dispatch_slots WHERE job_id = $1 AND state IN ('occupied', 'unknown')",
        [job.id],
      );
      expect(Number(occupiedSlotRows.rows[0]?.count ?? -1)).toBe(0);
    } finally {
      await engine.close();
      await isolated.close();
    }
  });

  it('keeps an expired-lease in-flight submission in the drain count until adapter.submit() completes', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'expired_lease_drain');
    const route = catalog.routes.find((r) => r.id === 'alibaba/ap-southeast-1/wan-3.0')!;
    const input: GenerateInput = {
      modelId: route.modelId,
      routeId: route.id,
      operation: 'text-to-video',
      input: { resolution: '720p', duration: 2, prompt: 'Expired-lease in-flight drain fixture.' },
    };
    const submitEntered = deferred<void>();
    const releaseSubmit = deferred<void>();

    const workerEngine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        adapters: [
          {
            id: 'alibaba',
            isConfigured: (candidate) => candidate.id === route.id,
            submit: async () => {
              submitEntered.resolve();
              await releaseSubmit.promise;
              return { upstreamId: 'upstream-slow-1' };
            },
            poll: async () => ({ status: 'running' }),
          },
        ],
      }),
    );
    // Second engine simulates a separate API / sibling worker process querying the shared DB.
    const observerEngine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        adapters: [],
      }),
    );

    try {
      await workerEngine.initialize();
      await observerEngine.initialize();
      const ws = `customer-${randomUUID()}`;
      await workerEngine.ensureWorkspace(ws, 1_000_000);
      const job = await workerEngine.submit({
        workspaceId: ws,
        idempotencyKey: 'expired-lease-submit-1',
        input,
      });

      const inFlightWork = workerEngine.workOnce();
      await submitEntered.promise;

      // Activate operator drain, then simulate the submission lease expiring while adapter.submit() is still blocked.
      await observerEngine.setWorkerDrain({ action: 'drain', ttlSeconds: 120, reason: 'deploy' });
      await observerEngine.pool.query(
        "UPDATE mr_jobs SET lease_until = clock_timestamp() - interval '5 minutes' WHERE id = $1",
        [job.id],
      );

      // Neither the active worker nor a sibling worker during drain flips the live submission to submission-unknown.
      await workerEngine.workOnce();
      await observerEngine.workOnce();
      expect((await observerEngine.inspectJob(ws, job.id))?.status).toBe('submitting');

      // Both worker and external API observer still count the expired-lease submission as in-flight.
      expect((await observerEngine.getWorkerDrainState()).inFlight).toEqual({
        submittingJobs: 1,
        runningMediaTasks: 0,
        total: 1,
      });
      expect((await workerEngine.getWorkerDrainState()).inFlight).toEqual({
        submittingJobs: 1,
        runningMediaTasks: 0,
        total: 1,
      });

      // Even if status was already externally moved to submission-unknown before drain started,
      // the active worker still counts its live submission until adapter.submit() exits.
      await observerEngine.pool.query(
        "UPDATE mr_jobs SET status = 'submission-unknown', lease_until = NULL WHERE id = $1",
        [job.id],
      );
      expect((await workerEngine.getWorkerDrainState()).inFlight).toEqual({
        submittingJobs: 1,
        runningMediaTasks: 0,
        total: 1,
      });

      // Restore submitting status so the completed submit settles normally, then release adapter.submit().
      await observerEngine.pool.query("UPDATE mr_jobs SET status = 'submitting' WHERE id = $1", [
        job.id,
      ]);
      releaseSubmit.resolve();
      expect(await inFlightWork).toBe(true);

      expect((await observerEngine.getWorkerDrainState()).inFlight).toEqual({
        submittingJobs: 0,
        runningMediaTasks: 0,
        total: 0,
      });
      expect((await workerEngine.getWorkerDrainState()).inFlight).toEqual({
        submittingJobs: 0,
        runningMediaTasks: 0,
        total: 0,
      });
    } finally {
      await observerEngine.close();
      await workerEngine.close();
      await isolated.close();
    }
  });
});
