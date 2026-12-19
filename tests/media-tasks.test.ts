import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HttpMediaRunner,
  MediaRunnerError,
  assertSafeCompositionHtml,
  createEngine,
  createHttpMediaRunnerFromEnv,
  type MediaRunner,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { privateStorageFixture } from './helpers/private-storage';

const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);

function sampleMp4(width = 1080, height = 1920, durationSeconds = 6): Buffer {
  const box = (type: string, payload: Buffer) => {
    const out = Buffer.alloc(8 + payload.length);
    out.writeUInt32BE(out.length, 0);
    out.write(type, 4, 'ascii');
    payload.copy(out, 8);
    return out;
  };
  const ftyp = box('ftyp', Buffer.concat([Buffer.from('isom', 'ascii'), Buffer.alloc(4)]));
  const mvhdPayload = Buffer.alloc(100);
  mvhdPayload.writeUInt32BE(1000, 12);
  mvhdPayload.writeUInt32BE(durationSeconds * 1000, 16);
  const tkhdPayload = Buffer.alloc(84);
  tkhdPayload.writeUInt32BE(width << 16, 76);
  tkhdPayload.writeUInt32BE(height << 16, 80);
  const hdlrPayload = Buffer.alloc(24);
  hdlrPayload.write('vide', 8, 'ascii');
  const mdhdPayload = Buffer.alloc(24);
  mdhdPayload.writeUInt32BE(1000, 12);
  mdhdPayload.writeUInt32BE(durationSeconds * 1000, 16);
  const sttsPayload = Buffer.alloc(16);
  sttsPayload.writeUInt32BE(1, 4);
  sttsPayload.writeUInt32BE(durationSeconds, 8);
  sttsPayload.writeUInt32BE(1000, 12);
  const mdia = box(
    'mdia',
    Buffer.concat([
      box('mdhd', mdhdPayload),
      box('hdlr', hdlrPayload),
      box('minf', box('stbl', box('stts', sttsPayload))),
    ]),
  );
  const trak = box('trak', Buffer.concat([box('tkhd', tkhdPayload), mdia]));
  const moov = box('moov', Buffer.concat([box('mvhd', mvhdPayload), trak]));
  const mdat = box('mdat', Buffer.from([0x00, 0x01, 0x02, 0x03]));
  return Buffer.concat([ftyp, moov, mdat]);
}

function createPglitePool(db: PGlite): Pool {
  const query = async (sql: string, values?: unknown[]) => {
    if (!values || values.length === 0) {
      const results = await db.exec(sql);
      const last = results[results.length - 1];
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

describe('composition HTML guardrails & HttpMediaRunner wire contract', () => {
  it('allows pure CSS/WAAPI/SVG HTML and blocks GSAP and external network tags', () => {
    expect(() =>
      assertSafeCompositionHtml(
        '<!doctype html><html><head><style>@keyframes fade{from{opacity:0}to{opacity:1}}</style></head><body><video src="./assets/shot_1.mp4"></video></body></html>',
      ),
    ).not.toThrow();

    expect(() =>
      assertSafeCompositionHtml('<script>gsap.to(".title", { opacity: 1 });</script>'),
    ).toThrow(/GSAP is not permitted/i);

    expect(() =>
      assertSafeCompositionHtml('<script src="https://cdn.example.com/lib.js"></script>'),
    ).toThrow(/cannot load external scripts/i);

    expect(() =>
      assertSafeCompositionHtml(
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      ),
    ).toThrow(/cannot load external scripts/i);
  });

  it('calls isolated HTTP media runner with Bearer token or GCP metadata ID token', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const target = String(url);
      if (target.startsWith('http://metadata.google.internal/')) {
        expect((init?.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
        return new Response('gcp-id-token-synthetic', { status: 200 });
      }
      expect(target).toBe('https://opengen-media-runner-abc.a.run.app/v1/execute');
      expect((init?.headers as Record<string, string>).authorization).toBe(
        'Bearer gcp-id-token-synthetic',
      );
      return new Response(
        JSON.stringify({
          result: {
            probe: { durationSeconds: 6, width: 1080, height: 1920, fps: 30, hasAudio: true },
            shots: [
              { index: 0, startSeconds: 0, endSeconds: 6, durationSeconds: 6, midSeconds: 3 },
            ],
            contactSheetAssetIndex: 0,
          },
          artifacts: [
            {
              kind: 'contact-sheet',
              label: 'contact-sheet',
              mediaType: 'image/png',
              bytesBase64: SAMPLE_PNG.toString('base64'),
              width: 1,
              height: 1,
            },
          ],
          telemetry: { wallMs: 420, outputSeconds: 6, mode: 'inspect' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const runner = createHttpMediaRunnerFromEnv(
      { OPENGEN_MEDIA_RUNNER_URL: 'https://opengen-media-runner-abc.a.run.app/' },
      { fetch: fetchMock },
    );
    expect(runner).toBeInstanceOf(HttpMediaRunner);
    const out = await runner!.execute(
      {
        taskId: '00000000-0000-4000-8000-000000000001',
        kind: 'inspect',
        input: { asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' } },
        resolvedAssets: [],
      },
      new AbortController().signal,
    );
    expect(out.artifacts).toHaveLength(1);
    expect(Buffer.from(out.artifacts[0]!.bytes)).toEqual(SAMPLE_PNG);
    expect(out.telemetry.wallMs).toBe(420);

    const errRunner = new HttpMediaRunner({
      baseUrl: 'http://127.0.0.1:4390',
      authToken: 'runner-secret',
      fetch: vi.fn(async (_u, init) => {
        expect((init?.headers as Record<string, string>).authorization).toBe(
          'Bearer runner-secret',
        );
        return new Response(
          JSON.stringify({
            error: { code: 'ffmpeg_failed', message: 'Corrupt stream', retryable: false },
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        );
      }),
    });
    await expect(
      errRunner.execute(
        {
          taskId: '00000000-0000-4000-8000-000000000001',
          kind: 'inspect',
          input: { asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' } },
          resolvedAssets: [],
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'ffmpeg_failed', statusCode: 422, retryable: false });
  });
});

describe('mr_media_tasks lifecycle, Option A quotas, REST routes, and MCP media tools', () => {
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

  beforeEach(async () => {
    await db.exec('TRUNCATE mr_workspaces CASCADE');
  });

  afterAll(async () => {
    await db.close();
  });

  it('executes inspect, prepare-clip, render (composition), and diff via REST and MCP with private /media capabilities and Option A quotas', async () => {
    const storage = privateStorageFixture();
    const mp4Bytes = sampleMp4(1080, 1920, 6);
    const runnerExecute = vi.fn<MediaRunner['execute']>(async (req) => {
      expect(req.resolvedAssets.length).toBeGreaterThanOrEqual(1);
      if (req.kind === 'inspect') {
        return {
          result: {
            probe: { durationSeconds: 6, width: 1080, height: 1920, fps: 30, hasAudio: true },
            shots: [
              { index: 0, startSeconds: 0, endSeconds: 3, durationSeconds: 3, midSeconds: 1.5 },
              { index: 1, startSeconds: 3, endSeconds: 6, durationSeconds: 3, midSeconds: 4.5 },
            ],
            beats: { bpm: 120, timestamps: [0.5, 1.0, 1.5] },
            contactSheetAssetIndex: 0,
          },
          artifacts: [
            {
              kind: 'contact-sheet',
              label: 'contact-sheet',
              mediaType: 'image/png',
              bytes: SAMPLE_PNG,
              width: 1,
              height: 1,
            },
          ],
          telemetry: { wallMs: 180, outputSeconds: 6, mode: 'inspect' },
        };
      }
      if (req.kind === 'prepare-clip') {
        return {
          result: {
            operation: 'trim',
            outputAssetIndex: 0,
            width: 1080,
            height: 1920,
            durationSeconds: 3,
          },
          artifacts: [
            {
              kind: 'video',
              label: 'trimmed-clip',
              mediaType: 'video/mp4',
              bytes: sampleMp4(1080, 1920, 3),
              width: 1080,
              height: 1920,
              durationSeconds: 3,
              registerAsAsset: true,
            },
          ],
          telemetry: { wallMs: 95, outputSeconds: 3, mode: 'trim' },
        };
      }
      if (req.kind === 'render') {
        return {
          result: {
            mode: 'composition',
            width: 1080,
            height: 1920,
            fps: 30,
            durationSeconds: 6,
            outputAssetIndex: 0,
          },
          artifacts: [
            {
              kind: 'video',
              label: 'rendered-composition',
              mediaType: 'video/mp4',
              bytes: mp4Bytes,
              width: 1080,
              height: 1920,
              durationSeconds: 6,
              registerAsAsset: true,
            },
          ],
          telemetry: { wallMs: 1200, outputSeconds: 6, mode: 'composition' },
        };
      }
      return {
        result: {
          referenceDurationSeconds: 6,
          candidateDurationSeconds: 6,
          durationDeltaSeconds: 0,
          ssimMean: 0.94,
          psnrMean: 34.2,
          frameComparisons: [{ timestampSeconds: 1.5, ssim: 0.94, psnr: 34.2 }],
          diffSheetAssetIndex: 0,
        },
        artifacts: [
          {
            kind: 'diff-sheet',
            label: 'diff-sheet',
            mediaType: 'image/png',
            bytes: SAMPLE_PNG,
            width: 1,
            height: 1,
          },
        ],
        telemetry: { wallMs: 210, outputSeconds: 6, mode: 'diff' },
      };
    });

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage,
      publicUrl: 'https://opengen.dev',
      mediaSigningSecret: 'm'.repeat(40),
      mediaRunner: { execute: runnerExecute },
      mediaTaskQuotas: {
        requireFundedWorkspace: true,
        maxActivePerWorkspace: 2,
        maxDailyPerWorkspace: 10,
      },
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.dev',
      apiToken: 'test-token',
      workspaceId: 'ws-media',
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'm'.repeat(40) },
    });

    try {
      await engine.ensureWorkspace('ws-media', 0);
      const source = await engine.ownedAssets!.registerDerivedAsset('ws-media', mp4Bytes, {
        mediaType: 'video/mp4',
      });

      // Unfunded workspace blocked by Option A funded_workspace_required (402).
      const unfunded = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'unfunded-1',
        },
        payload: { asset: { assetKey: source.assetKey } },
      });
      expect(unfunded.statusCode).toBe(402);
      expect(unfunded.json().error.code).toBe('funded_workspace_required');

      // Fund workspace -> inspect succeeds & replays idempotently.
      await db.query('UPDATE mr_workspaces SET available_micros=5000000 WHERE id=$1', ['ws-media']);
      const inspectRes = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'inspect-1',
        },
        payload: { asset: { assetKey: source.assetKey } },
      });
      expect(inspectRes.statusCode).toBe(202);
      const queuedInspect = inspectRes.json();
      expect(queuedInspect.status).toBe('queued');
      expect(inspectRes.headers.location).toBe(`/v1/media/tasks/${queuedInspect.id}`);

      // Idempotent replay with same body returns same task; changed body returns 409.
      const replay = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'inspect-1',
        },
        payload: { asset: { assetKey: source.assetKey } },
      });
      expect(replay.json().id).toBe(queuedInspect.id);
      const conflict = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'inspect-1',
        },
        payload: { asset: { assetKey: source.assetKey }, maxFrames: 4 },
      });
      expect(conflict.statusCode).toBe(409);

      // Worker processes inspect task; GET /v1/media/tasks/:id returns first-party /media/:token URL.
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const inspectDone = await app.inject({
        method: 'GET',
        url: `/v1/media/tasks/${queuedInspect.id}`,
        headers: { authorization: 'Bearer test-token' },
      });
      expect(inspectDone.statusCode).toBe(200);
      const inspectBody = inspectDone.json();
      expect(inspectBody.status).toBe('succeeded');
      expect(inspectBody.result.shots).toHaveLength(2);
      expect(inspectBody.outputs[0].url).toMatch(/^https:\/\/opengen\.dev\/media\/v1\./);
      expect(inspectBody.outputs[0].downloadUrl).toMatch(/\/download$/);
      expect(inspectBody.telemetry).toMatchObject({
        wallMs: 180,
        outputSeconds: 6,
        billingMode: 'included-utility',
      });

      // MCP tools: prepare_video_clip -> render_composition (mode="composition") -> diff_video -> media_task_get.
      const mcpCall = async (name: string, args: Record<string, unknown>) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            authorization: 'Bearer test-token',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
        expect(res.statusCode).toBe(200);
        return res.json();
      };

      const prepRpc = await mcpCall('prepare_video_clip', {
        asset: { assetKey: source.assetKey },
        operation: 'trim',
        startSeconds: 0,
        endSeconds: 3,
        idempotencyKey: 'prep-1',
      });
      expect(prepRpc.result.isError).toBeUndefined();
      const prepTaskId = prepRpc.result.structuredContent.id as string;
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const prepDoneRpc = await mcpCall('media_task_get', { id: prepTaskId });
      const trimmedAssetKey = prepDoneRpc.result.structuredContent.result.assetKey as string;
      expect(trimmedAssetKey).toMatch(/^inputs\/ws-media\/[a-f0-9-]+\.mp4$/);

      const renderRpc = await mcpCall('render_composition', {
        mode: 'composition',
        width: 1080,
        height: 1920,
        fps: 30,
        durationSeconds: 6,
        clips: [{ id: 'shot_1', asset: { assetKey: trimmedAssetKey } }],
        compositionHtml:
          '<!doctype html><html><body><video src="./assets/shot_1.mp4"></video><h1 style="animation:fade 1s">Launch</h1></body></html>',
        idempotencyKey: 'render-1',
      });
      expect(renderRpc.result.isError).toBeUndefined();
      const renderTaskId = renderRpc.result.structuredContent.id as string;
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const renderDone = (await mcpCall('media_task_get', { id: renderTaskId })).result
        .structuredContent;
      expect(renderDone.status).toBe('succeeded');
      expect(renderDone.result.assetKey).toMatch(/^inputs\/ws-media\/[a-f0-9-]+\.mp4$/);

      const diffRpc = await mcpCall('diff_video', {
        referenceAsset: { assetKey: source.assetKey },
        candidateAsset: { assetKey: renderDone.result.assetKey },
        idempotencyKey: 'diff-1',
      });
      expect(diffRpc.result.isError).toBeUndefined();
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const diffDone = (
        await mcpCall('media_task_get', { id: diffRpc.result.structuredContent.id })
      ).result.structuredContent;
      expect(diffDone.status).toBe('succeeded');
      expect(diffDone.result.ssimMean).toBe(0.94);

      // Concurrency cap (max 2 queued/running): 3rd concurrent submit returns 429.
      const q1 = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: { authorization: 'Bearer test-token', 'idempotency-key': 'conc-1' },
        payload: { asset: { assetKey: source.assetKey } },
      });
      const q2 = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: { authorization: 'Bearer test-token', 'idempotency-key': 'conc-2' },
        payload: { asset: { assetKey: source.assetKey } },
      });
      const q3 = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: { authorization: 'Bearer test-token', 'idempotency-key': 'conc-3' },
        payload: { asset: { assetKey: source.assetKey } },
      });
      expect(q1.statusCode).toBe(202);
      expect(q2.statusCode).toBe(202);
      expect(q3.statusCode).toBe(429);
      expect(q3.json().error.code).toBe('media_concurrency_limit_exceeded');
    } finally {
      await app.close();
      await engine.close();
    }
  }, 60_000);
});
