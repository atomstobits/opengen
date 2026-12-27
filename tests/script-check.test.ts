import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MediaRunnerError,
  createEngine,
  createScriptChecker,
  validateMediaRunnerOutput,
  type MediaRunner,
  type MediaRunnerExecutionRequest,
} from '@media-router/engine';
import type { CheckScriptResult, MediaTask } from '@media-router/contracts';
import {
  codeVideoRunRequestSchema,
  codeVideoRunSchema,
  type CodeVideoRun,
} from '@media-router/contracts/code-video';
import { buildApp } from '../apps/server/src/app';
import { runWorkerLoop, workServerOnce } from '../apps/server/src/worker-turn';
import { runCommand } from '../apps/cli/src/index';
import { serializeCommandError } from '../apps/cli/src/recovery';
import { OpenGen } from '@media-router/sdk';
import { proxyUpstreamTimeoutMs } from '../apps/web/app/proxy';
import { privateStorageFixture } from './helpers/private-storage';

const script = 'import bpy\nprint("é")';
const taskId = '00000000-0000-4000-8000-000000000001';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z',
  'base64',
);
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const env = { OPENGEN_CODE_VIDEO_URL: 'http://127.0.0.1:4400' };

const usage = {
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  renderSeconds: 0,
};
const run = (change: Partial<CodeVideoRun> = {}): CodeVideoRun => ({
  id: taskId,
  status: 'running',
  stage: 'checking',
  frames: null,
  attempts: 0,
  usage,
  fault: null,
  error: null,
  outputs: [],
  ...change,
});
const picture = (name: string, kind: 'still' | 'sheet', bytes: Buffer, mediaType: string) => ({
  kind,
  url: `https://files.example/${name}`,
  mediaType,
  bytes: bytes.byteLength,
  sha256: sha256(bytes),
});
const passed = run({
  status: 'succeeded',
  outputs: [
    picture('sheet.jpg', 'sheet', JPEG, 'image/jpeg'),
    ...[1, 2, 3].map((index) => picture(`still${index}.png`, 'still', PNG, 'image/png')),
  ],
  look: {
    stillFrames: [10, 60],
    motionFrames: [36],
    notes: ['The words "Sale" are cut off at the edge in the last frame.'],
  },
});

/** A render service that answers a start, then one state after the other. */
function service(states: Array<CodeVideoRun | number>, files: Record<string, Buffer> = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const left = [...states];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const { hostname, pathname } = new URL(String(url));
    if (hostname === 'files.example') {
      const stored = files[pathname] ?? (pathname.endsWith('.jpg') ? JPEG : PNG);
      return new Response(new Uint8Array(stored));
    }
    calls.push({
      method: init?.method ?? 'GET',
      path: pathname,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    if (init?.method === 'POST') return Response.json(run(), { status: 202 });
    const next = left.length > 1 ? left.shift()! : left[0]!;
    return typeof next === 'number'
      ? Response.json({ error: { code: 'internal', message: 'x' } }, { status: next })
      : Response.json(next);
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}
const order = (input: Record<string, unknown> = {}): MediaRunnerExecutionRequest => ({
  taskId,
  kind: 'check-script',
  input: { script, duration: 5, resolution: '1080p', aspectRatio: '16:9', ...input } as never,
  resolvedAssets: [],
  workspaceId: 'ws-1',
});
const checker = (fetch: typeof globalThis.fetch, options = {}) =>
  createScriptChecker(env, { fetch, pause: async () => {}, ...options })!;
const go = () => new AbortController().signal;

describe('the contract with a render service', () => {
  it('orders a check without a render, and reports what was seen', () => {
    const base = {
      id: taskId,
      account: 'a'.repeat(32),
      model: null,
      script,
      images: [],
      video: { width: 1920, height: 1080, fps: 24, seconds: 5 },
      limits: { inputTokens: 0, outputTokens: 0, renderSeconds: 10 },
    };
    expect(codeVideoRunRequestSchema.parse({ ...base, check: true }).check).toBe(true);
    expect(codeVideoRunRequestSchema.safeParse({ ...base, check: false }).success).toBe(false);
    expect(codeVideoRunSchema.parse(passed).look?.motionFrames).toEqual([36]);
    // A service from before this answers without it.
    expect(codeVideoRunSchema.parse(run()).look).toBeUndefined();
  });
});

describe('checking a script on the render service', () => {
  it('stops reading a picture that is longer than the service said', async () => {
    const { fetch } = service([passed]);
    let read = 0;
    const endless = async (url: string | URL | Request, init?: RequestInit) =>
      String(url).endsWith('/sheet.jpg')
        ? new Response(
            new ReadableStream<Uint8Array>({
              pull(stream) {
                read += 65_536;
                if (read > 4_000_000) stream.close();
                else stream.enqueue(new Uint8Array(65_536));
              },
            }),
          )
        : fetch(url as string, init);
    await expect(
      checker(endless as unknown as typeof globalThis.fetch).execute(order(), go()),
    ).rejects.toThrow('A picture of the check arrived damaged.');
    expect(read).toBeLessThan(500_000);
  });

  it('exists only where a render service is set up', () => {
    expect(createScriptChecker({})).toBeUndefined();
    expect(createScriptChecker({ OPENGEN_CODE_VIDEO_URL: 'ftp://x' })).toBeUndefined();
    expect(createScriptChecker(env)).toBeDefined();
  });

  it('starts one check under the ID of the task, without a model or GPU time', async () => {
    const { calls, fetch } = service([passed]);
    await checker(fetch).execute(order({ aspectRatio: '9:16', duration: 8 }), go());
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/v1/runs' });
    expect(codeVideoRunRequestSchema.parse(calls[0]!.body)).toMatchObject({
      id: taskId,
      check: true,
      model: null,
      script,
      images: [],
      video: { width: 1080, height: 1920, fps: 24, seconds: 8 },
      limits: { inputTokens: 0, outputTokens: 0 },
    });
    expect(JSON.stringify(calls[0]!.body)).not.toContain('ws-1');
  });

  it('returns the contact sheet, every picture with its time, and the notes', async () => {
    const { fetch } = service([run(), passed]);
    const { result, artifacts, telemetry } = await checker(fetch).execute(order(), go());
    expect(result).toEqual({
      passed: true,
      video: { width: 1920, height: 1080, fps: 24, durationSeconds: 5, frames: 120 },
      problem: null,
      notes: passed.look!.notes,
      contactSheetAssetIndex: 0,
      pictures: [
        { frame: 10, timeSeconds: 0.38, assetIndex: 1 },
        { frame: 60, timeSeconds: 2.46, assetIndex: 2 },
        { frame: 36, timeSeconds: 1.46, assetIndex: 3, movement: true },
      ],
    } satisfies CheckScriptResult);
    expect(artifacts.map(({ kind, mediaType, label }) => [kind, mediaType, label])).toEqual([
      ['contact-sheet', 'image/jpeg', 'contact-sheet'],
      ['image', 'image/png', 'frame-10'],
      ['image', 'image/png', 'frame-60'],
      ['image', 'image/png', 'frame-36'],
    ]);
    expect(telemetry.mode).toBe('check-script');
    expect(() => validateMediaRunnerOutput('check-script', result, artifacts)).not.toThrow();
  });

  it('answers a broken script with the reason, the line and what to do about it', async () => {
    const { fetch } = service([
      run({
        status: 'failed',
        fault: 'script',
        error: {
          code: 'no_camera',
          message: 'The scene has no camera. Add one and set bpy.context.scene.camera.',
          detail: 'File "scene.py", line 3',
        },
      }),
    ]);
    const { result, artifacts } = await checker(fetch).execute(order(), go());
    expect(result).toMatchObject({
      passed: false,
      notes: [],
      pictures: [],
      problem: { code: 'no_camera', detail: 'File "scene.py", line 3' },
    });
    expect((result as CheckScriptResult).problem!.advice).toMatch(/bpy\.context\.scene\.camera/);
    expect(artifacts).toEqual([]);
  });

  it('names the fonts of the machine when a script asks for a file that is not there', async () => {
    const missing = (message: string) =>
      service([
        run({
          status: 'failed',
          fault: 'script',
          error: { code: 'script_error', message, detail: 'File "scene.py", line 55, in <module>' },
        }),
      ]);
    const advice = async (message: string) => {
      const { result } = await checker(missing(message).fetch).execute(order(), go());
      return (result as CheckScriptResult).problem!.advice;
    };
    expect(
      await advice(
        "RuntimeError: Error: Cannot read '/x/Inter-Bold.ttf': No such file or directory",
      ),
    ).toContain('/usr/share/fonts/opentype/inter/Inter-Bold.otf');
    expect(await advice("NameError: name 'x' is not defined")).not.toContain('/usr/share/fonts');
  });

  it('does not blame the script when a machine of ours breaks', async () => {
    const { fetch } = service([
      run({
        status: 'failed',
        fault: 'service',
        error: { code: 'machine', message: 'The render machine failed twice.', detail: '' },
      }),
    ]);
    await expect(checker(fetch).execute(order(), go())).rejects.toMatchObject({
      name: 'MediaRunnerError',
      code: 'script_check_failed',
      retryable: true,
    });
  });

  it('passes on why the service turned a check away', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { code: 'too_many_checks', message: '60 checks were made today.' } },
        { status: 429 },
      ),
    );
    await expect(
      checker(fetch as unknown as typeof globalThis.fetch).execute(order(), go()),
    ).rejects.toMatchObject({
      code: 'script_check_limit',
      message: '60 checks were made today.',
      retryable: false,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sits through a short outage while it waits, and gives up a check that never ends', async () => {
    const short = service([503, 503, passed]);
    await expect(checker(short.fetch).execute(order(), go())).resolves.toBeDefined();

    let clock = 0;
    const endless = service([run()]);
    const slow = checker(endless.fetch, { now: () => (clock += 60_000) });
    await expect(slow.execute(order(), go())).rejects.toMatchObject({
      code: 'script_check_timeout',
    });
    expect(endless.calls.at(-1)).toMatchObject({
      method: 'POST',
      path: `/v1/runs/${taskId}/cancel`,
    });
  });

  it('refuses a picture that is not the one the service described', async () => {
    const { fetch } = service([passed], { '/still2.png': Buffer.concat([PNG, Buffer.from('x')]) });
    await expect(checker(fetch).execute(order(), go())).rejects.toBeInstanceOf(MediaRunnerError);
  });

  it('stops waiting, but not the check, when the worker shuts down', async () => {
    const { calls, fetch } = service([run()]);
    const stop = new AbortController();
    const waiting = createScriptChecker(env, {
      fetch,
      pause: async () => stop.abort(new Error('shutdown')),
    })!.execute(order(), stop.signal);
    await expect(waiting).rejects.toThrow('shutdown');
    expect(calls.some(({ path }) => path.endsWith('/cancel'))).toBe(false);
  });
});

function createPglitePool(db: PGlite): Pool {
  const query = async (sql: string, values?: unknown[]) => {
    if (!values?.length) {
      const last = (await db.exec(sql)).at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const result = await db.query(sql, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  return {
    query,
    connect: async () => ({ query, release() {} }),
    end: async () => {},
  } as unknown as Pool;
}

describe('the free script check of a workspace', () => {
  let db: PGlite;
  let pool: Pool;
  beforeAll(async () => {
    db = new PGlite();
    pool = createPglitePool(db);
    const boot = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage: privateStorageFixture(),
    });
    await boot.initialize();
    await boot.close();
  }, 90_000);
  beforeEach(() => db.exec('TRUNCATE mr_workspaces CASCADE'));
  afterAll(() => db.close());

  const good: MediaRunner = {
    execute: async (request) => checker(service([passed]).fetch).execute(request, go()),
  };
  async function gateway(
    options: { scriptChecker?: MediaRunner; mediaRunner?: MediaRunner; funded?: boolean } = {},
  ) {
    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage: privateStorageFixture(),
      publicUrl: 'https://opengen.dev',
      mediaSigningSecret: 'm'.repeat(40),
      providerEnv: {},
      ...('scriptChecker' in options
        ? { scriptChecker: options.scriptChecker }
        : { scriptChecker: good }),
      mediaRunner: options.mediaRunner,
      mediaTaskQuotas: {
        requireFundedWorkspace: true,
        maxActivePerWorkspace: 2,
        maxDailyPerWorkspace: 50,
      },
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.dev',
      apiToken: 'check-token',
      workspaceId: 'ws-check',
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'm'.repeat(40) },
    });
    await engine.ensureWorkspace('ws-check', options.funded === false ? 0 : 5_000_000);
    const post = (key: string, payload: object = { script }) =>
      app.inject({
        method: 'POST',
        url: '/v1/media/check-script',
        headers: { authorization: 'Bearer check-token', 'idempotency-key': key },
        payload,
      });
    const get = async (id: string) =>
      (
        await app.inject({
          url: `/v1/media/tasks/${id}`,
          headers: { authorization: 'Bearer check-token' },
        })
      ).json() as MediaTask;
    const tool = async (name: string, args: object) =>
      (
        await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            authorization: 'Bearer check-token',
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        })
      ).json().result as {
        isError?: boolean;
        structuredContent?: unknown;
        content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      };
    const close = async () => {
      await app.close();
      await engine.close();
    };
    return { engine, app, post, get, tool, close };
  }

  it('takes a script, checks it and hands over private pictures, for no money', async () => {
    const { engine, post, get, close } = await gateway();
    try {
      const accepted = await post('check-1');
      expect(accepted.statusCode, accepted.body).toBe(202);
      expect(await engine.mediaTasks.workOnce(undefined, 'scripts')).toBe(true);
      const task = await get(accepted.json().id);
      expect(task).toMatchObject({ kind: 'check-script', status: 'succeeded' });
      expect(task.result).toMatchObject({ passed: true, contactSheetAssetIndex: 0 });
      expect(task.outputs).toHaveLength(4);
      expect(task.outputs[0]!.url).toMatch(/^https:\/\/opengen\.dev\/media\//);
      expect(task.telemetry.billingMode).toBe('included-utility');
      const { rows } = await db.query(
        "SELECT available_micros::int AS left, (SELECT count(*)::int FROM mr_jobs) AS jobs FROM mr_workspaces WHERE id='ws-check'",
      );
      expect(rows).toEqual([{ left: 5_000_000, jobs: 0 }]);

      // The same key returns the same check. Another script under it is a mistake.
      expect((await post('check-1')).json().id).toBe(task.id);
      expect((await post('check-1', { script: 'import bpy' })).statusCode).toBe(409);
    } finally {
      await close();
    }
  });

  it('fills in the format that a render uses, and refuses what no render takes', async () => {
    const { post, close } = await gateway();
    try {
      const { id } = (await post('defaults')).json();
      const { rows } = await db.query('SELECT input FROM mr_media_tasks WHERE id=$1', [id]);
      expect(rows).toEqual([
        { input: { script, duration: 5, resolution: '1080p', aspectRatio: '16:9' } },
      ]);
      for (const wrong of [
        {},
        { script: '  ' },
        { script: 'x'.repeat(200_001) },
        { script: 'a\u0000b' },
        { script, duration: 31 },
        { script, duration: 2.5 },
        { script, resolution: '4k' },
        { script, aspectRatio: '2:1' },
        { script, prompt: 'no' },
      ])
        expect((await post('wrong', wrong)).statusCode, JSON.stringify(wrong).slice(0, 80)).toBe(
          400,
        );
    } finally {
      await close();
    }
  });

  it('never makes a video inspection wait for a script, or a script for an inspection', async () => {
    const mediaRunner: MediaRunner = { execute: vi.fn() };
    const { engine, post, get, close } = await gateway({ mediaRunner });
    try {
      const { id } = (await post('lane')).json();
      expect(await engine.mediaTasks.workOnce()).toBe(false);
      expect((await get(id)).status).toBe('queued');
      expect(await engine.mediaTasks.workOnce(undefined, 'scripts')).toBe(true);
      expect((await get(id)).status).toBe('succeeded');
      expect(mediaRunner.execute).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it('says plainly when this gateway has no render service', async () => {
    const { engine, post, close } = await gateway({
      scriptChecker: undefined,
      mediaRunner: { execute: vi.fn() },
    });
    try {
      expect(engine.mediaTasks.isConfigured()).toBe(true);
      expect(engine.mediaTasks.isConfigured('check-script')).toBe(false);
      const answer = await post('none');
      expect(answer.statusCode).toBe(503);
      expect(answer.json().error.code).toBe('media_runner_not_configured');
    } finally {
      await close();
    }
  });

  it('gives a workspace without credit ten checks, apart from its video inspections', async () => {
    const { engine, post, close } = await gateway({ funded: false });
    try {
      for (let index = 1; index <= 10; index += 1) {
        expect((await post(`free-${index}`)).statusCode).toBe(202);
        expect(await engine.mediaTasks.workOnce(undefined, 'scripts')).toBe(true);
      }
      const refused = await post('free-11');
      expect(refused.statusCode).toBe(402);
      expect(refused.json().error.message).toMatch(
        /check_blender_script.*10\/10.*create_topup_link/,
      );
      await db.query("UPDATE mr_workspaces SET available_micros=1000000 WHERE id='ws-check'");
      expect((await post('free-11')).statusCode).toBe(202);
    } finally {
      await close();
    }
  }, 60_000);

  it('counts the checks of a day with credit, but none that broke on our side', async () => {
    let broken = true;
    const { engine, post, get, close } = await gateway({
      scriptChecker: {
        execute: async (request, signal) => {
          if (broken) throw new MediaRunnerError('script_check_failed', 'broke', 502, false);
          return good.execute(request, signal);
        },
      },
    });
    try {
      const { id } = (await post('broken')).json();
      expect(await engine.mediaTasks.workOnce(undefined, 'scripts')).toBe(true);
      expect((await get(id)).status).toBe('failed');
      broken = false;
      for (let index = 1; index <= 50; index += 1) {
        expect((await post(`day-${index}`)).statusCode, `check ${index}`).toBe(202);
        expect(await engine.mediaTasks.workOnce(undefined, 'scripts')).toBe(true);
      }
      const refused = await post('day-51');
      expect(refused.statusCode).toBe(429);
      expect(refused.json().error.code).toBe('media_daily_quota_exceeded');
    } finally {
      await close();
    }
  }, 60_000);

  // Bytes on the wire, as in mcp-reply-size.test.ts. Real sheets had 59 to 99 KB in December 2026.
  it('keeps the largest reply small enough for an assistant', async () => {
    const KB = 1024;
    const notes = Array.from({ length: 20 }, () => 'n'.repeat(400));
    const frames = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    // A valid JPEG of an exact size: comments of up to 64 KB after its first two bytes.
    const sheetOf = (bytes: number) => {
      const parts = [JPEG.subarray(0, 2)];
      for (let left = bytes - JPEG.byteLength; left > 0;) {
        const size = left > 65_000 + 4 ? 65_000 : left;
        const comment = Buffer.alloc(size, 'c');
        comment.writeUInt16BE(0xfffe, 0);
        comment.writeUInt16BE(size - 2, 2);
        parts.push(comment);
        left -= size;
      }
      return Buffer.concat([...parts, JPEG.subarray(2)]);
    };
    const largest = (sheet: Buffer) =>
      run({
        status: 'succeeded',
        outputs: [
          picture('sheet.jpg', 'sheet', sheet, 'image/jpeg'),
          ...frames.map((index) => picture(`still${index}.png`, 'still', PNG, 'image/png')),
        ],
        look: { stillFrames: frames.slice(0, 8), motionFrames: frames.slice(8), notes },
      });
    const problem = run({
      status: 'failed',
      fault: 'script',
      error: { code: 'script_error', message: 'm'.repeat(4000), detail: 'd'.repeat(8000) },
    });
    const refusal = (status: number) => async () =>
      Response.json({ error: { code: 'x', message: 'r'.repeat(900_000) } }, { status });
    const cases: Array<[string, CodeVideoRun | typeof fetch, Buffer, string[], number]> = [
      // Measured: 693 KB, of which the picture is 683 KB.
      ['picture', largest(sheetOf(512 * KB)), sheetOf(512 * KB), ['text', 'image'], 704 * KB],
      // Measured: 19 KB. A larger sheet comes as a link.
      ['link', largest(sheetOf(512 * KB + 1)), sheetOf(512 * KB + 1), ['text'], 22 * KB],
      // Measured: 24 KB.
      ['problem', problem, JPEG, ['text'], 28 * KB],
      // Measured: 8 KB, cut from 1.8 MB.
      ['refused', refusal(400), JPEG, ['text'], 10 * KB],
      ['limit', refusal(429), JPEG, ['text'], 10 * KB],
    ];
    const answers = [...cases];
    const { engine, tool, close } = await gateway({
      scriptChecker: {
        execute: async (request) => {
          const [, state, sheet] = answers.shift()!;
          const answer =
            typeof state === 'function' ? state : service([state], { '/sheet.jpg': sheet }).fetch;
          return checker(answer).execute(request, go());
        },
      },
    });
    try {
      for (const [name, , , types, limit] of cases) {
        const args = { script, idempotencyKey: `size-${name}` };
        await tool('check_blender_script', args);
        await engine.mediaTasks.workOnce(undefined, 'scripts');
        const first = await tool('check_blender_script', args);
        const { id } = (first.structuredContent ?? JSON.parse(first.content[0]!.text!)) as {
          id: string;
        };
        for (const reply of [first, await tool('media_task_get', { id })]) {
          expect(
            reply.content.map(({ type }) => type),
            name,
          ).toEqual(types);
          expect(Buffer.byteLength(JSON.stringify(reply)), name).toBeLessThan(limit);
        }
      }
    } finally {
      await close();
    }
  }, 30_000);

  it('shows the pictures to an assistant inside the reply', async () => {
    const { engine, tool, close } = await gateway();
    try {
      const args = { script, idempotencyKey: 'mcp-1' };
      const waiting = await tool('check_blender_script', args);
      const { id, status } = waiting.structuredContent as { id: string; status: string };
      expect(status).toBe('queued');
      expect(waiting.content).toEqual([
        { type: 'text', text: expect.stringMatching(/^Script check [0-9a-f-]{36} is queued\.\n/) },
      ]);
      expect(waiting.content[0]!.text).toContain('Call media_task_get');
      await engine.mediaTasks.workOnce(undefined, 'scripts');

      for (const reply of [
        await tool('check_blender_script', args),
        await tool('media_task_get', { id }),
      ]) {
        expect(reply.isError).not.toBe(true);
        expect(reply.content.map(({ type }) => type)).toEqual(['text', 'image']);
        expect(reply.content[1]).toEqual({
          type: 'image',
          mimeType: 'image/jpeg',
          data: JPEG.toString('base64'),
        });
        // Codex reads only structured content when a reply has it, and would never see the picture.
        expect(reply.structuredContent).toBeUndefined();
        const body = JSON.parse(reply.content[0]!.text!);
        expect(body).toMatchObject({ id, status: 'succeeded', passed: true, problem: null });
        expect(body.notes).toEqual(passed.look!.notes);
        expect(body.pictures.map(({ frame }: { frame: number }) => frame)).toEqual([10, 60, 36]);
        expect(body.pictures[0].url).toMatch(/^https:\/\/opengen\.dev\/media\//);
        expect(body.next).toMatch(/estimate_cost.*opengen\/blender-render/);
        expect(reply.content[0]!.text).not.toContain(script);
      }
    } finally {
      await close();
    }
  });

  it('tells an assistant what to repair, and still answers when a picture cannot be read', async () => {
    const outcomes = [
      run({
        status: 'failed',
        fault: 'script',
        error: { code: 'script_error', message: "NameError: name 'x'", detail: 'line 4' },
      }),
      passed,
    ];
    const { engine, tool, close } = await gateway({
      scriptChecker: {
        execute: async (request) =>
          checker(service([outcomes.shift()!]).fetch).execute(request, go()),
      },
    });
    try {
      const broken = { script, idempotencyKey: 'broken' };
      await tool('check_blender_script', broken);
      await engine.mediaTasks.workOnce(undefined, 'scripts');
      const reply = await tool('check_blender_script', broken);
      expect(reply.structuredContent).toMatchObject({
        passed: false,
        problem: { code: 'script_error', message: "NameError: name 'x'", detail: 'line 4' },
        next: expect.stringMatching(/new idempotencyKey/),
      });
      expect(reply.content).toHaveLength(1);
      expect(reply.content[0]!.text).toMatch(
        /needs a repair[^]*script_error: NameError: name 'x'\nline 4\n[^]*new idempotencyKey/,
      );

      const lost = { script, idempotencyKey: 'lost' };
      await tool('check_blender_script', lost);
      await engine.mediaTasks.workOnce(undefined, 'scripts');
      vi.spyOn(engine.mediaTasks, 'readContactSheet').mockRejectedValue(new Error('gone'));
      const without = await tool('check_blender_script', lost);
      const { contactSheetUrl } = without.structuredContent as { contactSheetUrl: string };
      expect(contactSheetUrl).toMatch(/^https:/);
      expect(without.content).toHaveLength(1);
      expect(without.content[0]!.text).toContain(contactSheetUrl);
      expect(without.content[0]!.text).toContain('- The words "Sale" are cut off');
    } finally {
      await close();
    }
  });
});

describe('the command line tool', () => {
  it('checks a script file in one command and waits for the pictures', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'check-'));
    const file = join(folder, 'scene.py');
    await writeFile(file, script);
    const sent: Array<{ path: string; body?: unknown; key: string | null }> = [];
    const fetch = async (url: string | URL | Request, init?: RequestInit) => {
      const { pathname, search } = new URL(String(url));
      sent.push({
        path: pathname + search,
        key: new Headers(init?.headers).get('idempotency-key'),
        ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      const done = sent.length === 3;
      return Response.json(
        { id: taskId, kind: 'check-script', status: done ? 'succeeded' : 'running' },
        { status: done ? 200 : 202 },
      );
    };
    const client = new OpenGen({
      baseUrl: 'https://opengen.dev',
      token: 'check-token',
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    try {
      const args = ['media', 'check-script', '--script', file, '--duration', '8'];
      const task = await runCommand([...args, '--aspect-ratio', '9:16'], { client });
      expect(task).toMatchObject({ id: taskId, status: 'succeeded' });
      expect(sent[0]).toMatchObject({
        path: '/v1/media/check-script',
        body: { script, duration: 8, aspectRatio: '9:16' },
        key: expect.stringMatching(/^[\w-]{20,}$/),
      });
      expect(sent.slice(1).map(({ path }) => path)).toEqual(
        Array(2).fill(`/v1/media/tasks/${taskId}?waitMs=25000`),
      );
      await expect(runCommand(['media', 'check-script'], { client })).rejects.toThrow('--script');
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it('names the check when the connection breaks while it waits', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'check-'));
    const file = join(folder, 'scene.py');
    await writeFile(file, script);
    const client = new OpenGen({
      baseUrl: 'https://opengen.dev',
      token: 'check-token',
      fetch: (async (_url: string, init?: RequestInit) => {
        if (init?.method !== 'POST') throw new TypeError('fetch failed');
        return Response.json(
          { id: taskId, kind: 'check-script', status: 'queued' },
          { status: 202 },
        );
      }) as unknown as typeof globalThis.fetch,
    });
    try {
      const args = ['media', 'check-script', '--script', file, '--idempotency-key', 'my-check'];
      const error = await runCommand(args, { client }).catch((reason: unknown) => reason);
      const { error: told } = serializeCommandError(error, { baseUrl: 'https://opengen.dev' });
      expect(told).toMatchObject({ jobId: taskId, idempotencyKey: 'my-check' });
      expect(JSON.stringify(told.resume)).toContain(taskId);
      expect(JSON.stringify(told.resume)).toMatch(/media\W+task/);
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});

describe('workers', () => {
  const idle = { workOnce: async () => false, scanAlerts: async () => {} };
  it('keep places of their own for scripts, which wait on a machine elsewhere', async () => {
    const lanes: string[] = [];
    const stop = new AbortController();
    const turn = (configured: string[]) => ({
      workOnce: async () => false,
      events: idle as never,
      mediaTasks: {
        isConfigured: (kind = 'inspect') => configured.includes(kind),
        workOnce: async (_signal?: AbortSignal, lane = 'media') => {
          lanes.push(lane);
          if (lanes.length > 20) stop.abort();
          return false;
        },
      },
    });
    const only = async (configured: string[]) => {
      lanes.length = 0;
      await workServerOnce(turn(configured));
      return lanes.join(' ');
    };
    expect(await only(['inspect'])).toBe('media');
    expect(await only(['inspect', 'check-script'])).toBe('media scripts');

    lanes.length = 0;
    await runWorkerLoop(turn(['check-script']), {
      signal: stop.signal,
      idleDelayMs: 0,
      maintenanceIntervalMs: 1,
      worldReaperIntervalMs: 1,
    });
    expect(new Set(lanes)).toEqual(new Set(['scripts']));
  });
});

it('gives a waiting check as much time as other media tasks on its way through the website', () => {
  const at = (path: string) =>
    proxyUpstreamTimeoutMs(
      { method: 'POST', headers: new Headers({ prefer: 'wait=25' }) },
      path as never,
    );
  expect(at('/v1/media/check-script')).toBe(at('/v1/media/inspect'));
});
