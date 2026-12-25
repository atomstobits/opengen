import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Read when the lists are built, so it has to be set before anything is imported.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_OPENGEN_UNRELEASED = '1';
});

import { catalog, planGeneration } from '@media-router/catalog';
import { OWN_SCRIPT_MODEL, type GenerateInput } from '@media-router/contracts';
import type { CodeVideoRun, CodeVideoRunRequest } from '@media-router/contracts/code-video';
import { createCodeVideoAdapter, createEngine, type Engine } from '@media-router/engine';
import { isolatedEngineDatabase } from './helpers/isolated-engine';
import { privateInputBytesFixture, privateStorageFixture } from './helpers/private-storage';

const databaseUrl = process.env.TEST_DATABASE_URL;
const script = 'import bpy\nbpy.ops.mesh.primitive_cube_add()';
const files: Record<string, { mediaType: string; bytes: Buffer }> = {
  video: { mediaType: 'video/mp4', bytes: privateInputBytesFixture('video/mp4').bytes },
  script: { mediaType: 'text/x-python', bytes: Buffer.from(script) },
  scene: { mediaType: 'application/x-blender', bytes: Buffer.from('BLENDER17-01v0502 scene') },
};
const usage = {
  inputTokens: 5000,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 10_000,
  renderSeconds: 100,
};

/** The render service as the engine sees it: it starts an ID once and answers what became of it. */
function renderService(end: Partial<CodeVideoRun>) {
  const started: CodeVideoRunRequest[] = [];
  let looks = 0;
  const answer = (id: string, change: Partial<CodeVideoRun>) =>
    Response.json({
      id,
      status: 'running',
      stage: 'rendering',
      frames: { done: 60, total: 120 },
      attempts: 1,
      usage,
      fault: null,
      error: null,
      outputs: [],
      ...change,
    } satisfies CodeVideoRun);
  return {
    started,
    fetch: (async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const request = JSON.parse(String(init.body)) as CodeVideoRunRequest;
        started.push(request);
        return answer(request.id, {});
      }
      const id = String(url).split('/').at(-1)!;
      return answer(id, ++looks === 1 ? {} : { frames: null, ...end });
    }) as typeof fetch,
  };
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});
async function run(input: GenerateInput, end: Partial<CodeVideoRun>) {
  const database = await isolatedEngineDatabase(databaseUrl!, 'code_video');
  closers.push(database.close);
  const service = renderService(end);
  const engine: Engine = database.bind(
    createEngine({
      databaseUrl: database.databaseUrl,
      catalog,
      planGeneration,
      storage: privateStorageFixture(),
      adapters: [
        createCodeVideoAdapter({
          env: {
            OPENGEN_CODE_VIDEO_URL: 'https://render.example',
            OPENGEN_CODE_VIDEO_TOKEN: 'fixture',
          } as NodeJS.ProcessEnv,
          fetch: service.fetch,
        }),
      ],
      pollIntervalMs: 0,
      delivery: {
        download: async ({ url }) => Buffer.from(files[new URL(url).pathname.slice(1)]!.bytes),
      },
    }),
  );
  closers.push(() => engine.close());
  await engine.initialize();
  await engine.ensureWorkspace('owner', 10_000_000);
  const { id } = await engine.submit({
    workspaceId: 'owner',
    idempotencyKey: randomUUID(),
    input,
  });
  const held = await engine.getBalance('owner');
  const done = async (matches: (status: string, delivery?: string | null) => boolean) => {
    for (let step = 0; step < 12; step++) {
      // The engine waits 15 seconds between two looks at a run.
      await engine.pool.query('UPDATE mr_jobs SET next_poll_at=now() WHERE next_poll_at>now()');
      await engine.workOnce();
      const job = (await engine.getJob('owner', id))!;
      if (matches(job.status, job.deliveryStatus)) return job;
    }
    throw new Error('The job did not end.');
  };
  return { engine, service, held, done };
}

describe.skipIf(!databaseUrl)('a code to video job in the engine', () => {
  it('holds, renders once, delivers three files and charges exact usage', async () => {
    const { engine, service, held, done } = await run(
      {
        modelId: 'anthropic/claude-opus-5.6',
        operation: 'code-to-video',
        billing: 'managed',
        input: { prompt: 'A cube turns.', script },
      },
      {
        status: 'succeeded',
        outputs: (['video', 'script', 'scene'] as const).map((kind) => ({
          kind,
          url: `https://storage.example/${kind}`,
          mediaType: files[kind]!.mediaType,
          bytes: files[kind]!.bytes.length,
          sha256: 'a'.repeat(64),
        })),
      },
    );
    expect(held.reservedMicros).toBe(2_946_667);
    const job = await done(
      (status, delivery) => status === 'succeeded' && delivery === 'available',
    );
    expect(service.started).toHaveLength(1);
    expect(job.outputs.map(({ mediaType }) => mediaType)).toEqual([
      'video/mp4',
      'text/x-python',
      'application/x-blender',
    ]);
    // 5,000 tokens in at $4, 10,000 out at $20 and 100 seconds at $4.00 an hour.
    expect(job.settledMicros).toBe(20_000 + 200_000 + 111_112);
    expect(await engine.getBalance('owner')).toMatchObject({
      reservedMicros: 0,
      availableMicros: 10_000_000 - 331_112,
    });
  });
  it('charges tokens and gives the reason when the model found no working script', async () => {
    const { engine, service, done } = await run(
      {
        modelId: 'openai/gpt-6.3-astra',
        operation: 'code-to-video',
        billing: 'managed',
        input: { prompt: 'A cube turns.' },
      },
      {
        status: 'failed',
        fault: 'script',
        error: { code: 'script_error', message: 'It stopped.', detail: 'KeyError: Cube' },
      },
    );
    const job = await done((status) => status === 'failed');
    expect(service.started).toHaveLength(1);
    expect(job.settledMicros).toBe(40_000 + 400_000);
    expect(JSON.stringify(job.structuredError)).toContain('KeyError: Cube');
    expect(await engine.getBalance('owner')).toMatchObject({ reservedMicros: 0 });
  });
  it('charges nothing when the render machine broke', async () => {
    const { engine, done } = await run(
      {
        modelId: OWN_SCRIPT_MODEL,
        operation: 'code-to-video',
        billing: 'managed',
        input: { script },
      },
      {
        status: 'failed',
        fault: 'service',
        error: { code: 'machine', message: 'The render machine failed twice.', detail: '' },
      },
    );
    await done((status) => status === 'failed');
    expect(await engine.getBalance('owner')).toMatchObject({
      reservedMicros: 0,
      availableMicros: 10_000_000,
    });
  });
});
