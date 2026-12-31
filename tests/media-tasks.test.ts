import { PGlite } from '@electric-sql/pglite';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HttpMediaRunner,
  MediaRunnerError,
  assertSafeCompositionHtml,
  computeRollingWindowReset,
  computeSpendScaledDailyQuota,
  createEngine,
  createHttpMediaRunnerFromEnv,
  readMediaTaskQuotaConfiguration,
  validateMediaRunnerOutput,
  type MediaRunner,
} from '@media-router/engine';
import { OpenGen, SubmissionUncertainError } from '@media-router/sdk';
import { catalog } from '@media-router/catalog';
import { buildApp } from '../apps/server/src/app';
import { workServerOnce } from '../apps/server/src/worker-turn';
import { runCommand as runCliCommand } from '../apps/cli/src/index';
import { serializeCommandError } from '../apps/cli/src/recovery';
import { proxyUpstreamTimeoutMs } from '../apps/web/app/proxy';
import { privateStorageFixture } from './helpers/private-storage';
import { keepOpen } from './helpers/keep-open';

keepOpen();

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

    // Quoted `>` inside an attribute must not terminate tag scanning early.
    expect(() =>
      assertSafeCompositionHtml('<script data-note=">" src="https://example.org/a.js"></script>'),
    ).toThrow(/cannot load external scripts/i);

    // Multiline and long-whitespace @import rules must still be caught.
    expect(() =>
      assertSafeCompositionHtml('<style>@import\nurl("https://example.org/a.css");</style>'),
    ).toThrow(/cannot load external scripts/i);
    expect(() =>
      assertSafeCompositionHtml(
        `<style>@import${' '.repeat(700)}url("https://example.org/b.css");</style>`,
      ),
    ).toThrow(/cannot load external scripts/i);

    // Worst-case 256 KB pathological shapes must scan linearly without blocking the event loop.
    const started = performance.now();
    expect(() => assertSafeCompositionHtml(`<script src=${' '.repeat(240_000)}>`)).not.toThrow();
    expect(() => assertSafeCompositionHtml('<script '.repeat(30_000))).not.toThrow();
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('rejects pre-aborted signals, enforces streaming response limits, parses NDJSON frames, and validates result shapes', async () => {
    const preAborted = new AbortController();
    preAborted.abort(new Error('already cancelled'));
    const neverCalledFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('fetch must not be invoked for pre-aborted signal');
    });
    const abortRunner = new HttpMediaRunner({
      baseUrl: 'http://127.0.0.1:4390',
      authToken: 'secret',
      fetch: neverCalledFetch,
    });
    await expect(
      abortRunner.execute(
        {
          taskId: '00000000-0000-4000-8000-000000000001',
          kind: 'inspect',
          input: { asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' } },
          resolvedAssets: [],
        },
        preAborted.signal,
      ),
    ).rejects.toThrow('already cancelled');
    expect(neverCalledFetch).not.toHaveBeenCalled();

    // Streaming NDJSON response reassembles chunked binary artifacts cleanly.
    const mid = Math.floor(SAMPLE_PNG.byteLength / 2);
    const ndjson = [
      JSON.stringify({
        type: 'meta',
        result: {
          probe: { durationSeconds: 4, width: 1080, height: 1920, fps: 30, hasAudio: false },
          shots: [{ index: 0, startSeconds: 0, endSeconds: 4, durationSeconds: 4, midSeconds: 2 }],
          contactSheetAssetIndex: 0,
        },
        telemetry: { wallMs: 120, outputSeconds: 4, mode: 'inspect' },
      }),
      JSON.stringify({
        type: 'artifact_start',
        index: 0,
        kind: 'contact-sheet',
        label: 'contact-sheet',
        mediaType: 'image/png',
        width: 1,
        height: 1,
      }),
      JSON.stringify({
        type: 'artifact_chunk',
        index: 0,
        dataBase64: SAMPLE_PNG.subarray(0, mid).toString('base64'),
      }),
      JSON.stringify({
        type: 'artifact_chunk',
        index: 0,
        dataBase64: SAMPLE_PNG.subarray(mid).toString('base64'),
      }),
    ].join('\n');
    const ndjsonRunner = new HttpMediaRunner({
      baseUrl: 'http://127.0.0.1:4390',
      authToken: 'secret',
      fetch: vi.fn<typeof fetch>(
        async () =>
          new Response(ndjson + '\n', {
            status: 200,
            headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
          }),
      ),
    });
    const streamed = await ndjsonRunner.execute(
      {
        taskId: '00000000-0000-4000-8000-000000000001',
        kind: 'inspect',
        input: { asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' } },
        resolvedAssets: [],
      },
      new AbortController().signal,
    );
    expect(streamed.artifacts).toHaveLength(1);
    expect(Buffer.from(streamed.artifacts[0]!.bytes)).toEqual(SAMPLE_PNG);

    // Oversized response rejected before full buffering.
    const smallLimitRunner = new HttpMediaRunner({
      baseUrl: 'http://127.0.0.1:4390',
      authToken: 'secret',
      maxResponseBytes: 64,
      fetch: vi.fn<typeof fetch>(
        async () =>
          new Response('x'.repeat(512), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    });
    await expect(
      smallLimitRunner.execute(
        {
          taskId: '00000000-0000-4000-8000-000000000001',
          kind: 'inspect',
          input: { asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' } },
          resolvedAssets: [],
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'media_runner_response_too_large', retryable: false });

    // Malformed result (primitive or out-of-bounds artifact index) rejected strictly.
    expect(() => validateMediaRunnerOutput('inspect', true, [])).toThrow(MediaRunnerError);
    expect(() =>
      validateMediaRunnerOutput(
        'render',
        {
          mode: 'timeline',
          width: 1080,
          height: 1920,
          fps: 30,
          durationSeconds: 4,
          outputAssetIndex: 2,
        },
        [{ kind: 'video', mediaType: 'video/mp4', bytes: sampleMp4() }],
      ),
    ).toThrow(/out of bounds/i);
  });

  it('preserves QuickTime .mov output parity, legacy qt-branded .mp4 reads, worker-turn isolation, proxy deadlines, batch fallback, and SDK/CLI media recovery', async () => {
    const storage = privateStorageFixture();
    const qtBytes = sampleMp4(1080, 1920, 4);
    qtBytes.write('qt  ', 8, 'ascii');

    // Legacy qt-branded bytes stored under .mp4 / video/mp4 remain readable.
    const legacyKey = 'inputs/ws-legacy/00000000-0000-4000-8000-000000000010.mp4';
    await (
      storage as unknown as { client: { send: (cmd: PutObjectCommand) => Promise<unknown> } }
    ).client.send(
      new PutObjectCommand({
        Bucket: 'synthetic-private-bucket',
        Key: legacyKey,
        Body: qtBytes,
        ContentType: 'video/mp4',
        ContentLength: qtBytes.byteLength,
      }),
    );
    const legacyRead = await storage.readObject(legacyKey, 'video/mp4');
    expect(legacyRead.bytes.byteLength).toBe(qtBytes.byteLength);

    // QuickTime runner outputs (.mov) can be stored, read, verified, and purged consistently.
    const jobId = '00000000-0000-4000-8000-000000000099';
    const movOutput = await storage.putOutput({
      jobId,
      bytes: qtBytes,
      mediaType: 'video/quicktime',
    });
    expect(movOutput.storageKey).toMatch(/\.mov$/);
    await expect(
      storage.assertOutputAvailable(jobId, movOutput.storageKey, 'video/quicktime'),
    ).resolves.toBeUndefined();
    const movRead = await storage.readOwnedOutput(jobId, movOutput.storageKey, 'video/quicktime');
    expect(movRead.bytes.byteLength).toBe(qtBytes.byteLength);
    expect(await storage.deleteJobOutputs(jobId)).toBe(1);

    // Worker turn keeps billing maintenance independent from media task errors.
    let billingRan = false;
    await expect(
      workServerOnce(
        {
          workOnce: async () => false,
          events: {
            workOnce: async () => 0,
            scanAlerts: async () => {},
          },
          mediaTasks: {
            workOnce: async () => {
              throw new Error('media db hiccup');
            },
          },
        } as unknown as Parameters<typeof workServerOnce>[0],
        {
          workOnce: async () => {
            billingRan = true;
          },
        },
      ),
    ).rejects.toThrow(/media db hiccup/);
    expect(billingRan).toBe(true);

    // Web proxy grants extended deadlines to /v1/media/* submissions and polling.
    expect(
      proxyUpstreamTimeoutMs(
        { method: 'POST', headers: new Headers({ prefer: 'wait=20' }) },
        '/v1/media/render',
      ),
    ).toBe(52_000);
    expect(
      proxyUpstreamTimeoutMs({ method: 'POST', headers: new Headers() }, '/v1/media/inspect'),
    ).toBe(30_000);
    expect(
      proxyUpstreamTimeoutMs(
        { method: 'GET', headers: new Headers() },
        '/v1/media/tasks/00000000-0000-4000-8000-000000000001?waitMs=25000',
      ),
    ).toBe(52_000);

    // SDK requires SubmitOptions on media submissions and provides media-task-specific recovery.
    const taskUuid = '00000000-0000-4000-8000-000000000777';
    const sdkWithLocation = new OpenGen({
      baseUrl: 'https://opengen.dev',
      apiKey: 'og-test',
      fetch: vi.fn<typeof fetch>(
        async () =>
          new Response('upstream timeout', {
            status: 504,
            headers: { location: `/v1/media/tasks/${taskUuid}` },
          }),
      ),
    });
    let uncertainWithId: unknown;
    try {
      await sdkWithLocation.call(
        'media.inspect',
        { asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' } },
        { idempotencyKey: 'media-key-1', preferWaitSeconds: 20 },
      );
    } catch (err) {
      uncertainWithId = err;
    }
    expect(uncertainWithId).toBeInstanceOf(SubmissionUncertainError);
    expect(uncertainWithId).toMatchObject({
      jobId: taskUuid,
      recoveryOperation: 'media.getTask',
      recoveryPath: `/v1/media/tasks/${taskUuid}`,
    });
    const cliWithId = serializeCommandError(uncertainWithId, { baseUrl: 'https://opengen.dev' });
    expect(cliWithId.error.resume?.args).toEqual(['media', 'task', taskUuid]);
    expect(cliWithId.error.resume?.command).toContain(`'media' 'task' '${taskUuid}'`);

    const sdkNoLocation = new OpenGen({
      baseUrl: 'https://opengen.dev',
      apiKey: 'og-test',
      fetch: vi.fn<typeof fetch>(async () => {
        throw new Error('socket reset');
      }),
    });
    let uncertainNoId: unknown;
    try {
      await sdkNoLocation.call(
        'media.render',
        {
          mode: 'timeline',
          width: 1080,
          height: 1920,
          durationSeconds: 5,
          clips: [
            {
              id: 'shot_1',
              asset: { assetKey: 'inputs/ws-1/00000000-0000-4000-8000-000000000002.mp4' },
            },
          ],
        },
        { idempotencyKey: 'media-key-2' },
      );
    } catch (err) {
      uncertainNoId = err;
    }
    expect(uncertainNoId).toBeInstanceOf(SubmissionUncertainError);
    expect(uncertainNoId).toMatchObject({
      recoveryOperation: 'media.lookupTask',
      recoveryPath: '/v1/media/tasks/lookup',
    });
    const cliNoId = serializeCommandError(uncertainNoId, { baseUrl: 'https://opengen.dev' });
    expect(cliNoId.error.resume?.args).toEqual([
      'media',
      'recover',
      '--idempotency-key',
      'media-key-2',
    ]);
    expect(cliNoId.error.resume?.command).toContain(
      "'media' 'recover' '--idempotency-key' 'media-key-2'",
    );

    // Execute both advertised CLI media recovery commands end-to-end against a mock gateway transport.
    const seenCliUrls: string[] = [];
    const cliMockFetch = vi.fn<typeof fetch>(async (url) => {
      seenCliUrls.push(String(url));
      return new Response(
        JSON.stringify({
          id: taskUuid,
          workspaceId: 'ws-1',
          kind: 'inspect',
          status: 'queued',
          idempotencyKey: 'media-key-2',
          createdAt: '2026-12-19T00:00:00.000Z',
          updatedAt: '2026-12-19T00:00:00.000Z',
          completedAt: null,
          result: null,
          outputs: [],
          error: null,
          telemetry: {
            wallMs: null,
            outputSeconds: null,
            mode: null,
            upstreamCostMicros: null,
            billingMode: 'included-utility',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const recoveredByKey = await runCliCommand(cliNoId.error.resume!.args, {
      env: { OPENGEN_API_URL: 'https://opengen.dev', OPENGEN_API_KEY: 'og-test' },
      request: cliMockFetch,
    });
    const recoveredById = await runCliCommand(cliWithId.error.resume!.args, {
      env: { OPENGEN_API_URL: 'https://opengen.dev', OPENGEN_API_KEY: 'og-test' },
      request: cliMockFetch,
    });
    expect(recoveredByKey).toMatchObject({ id: taskUuid, idempotencyKey: 'media-key-2' });
    expect(recoveredById).toMatchObject({ id: taskUuid });
    expect(seenCliUrls).toEqual([
      'https://opengen.dev/v1/media/tasks/lookup?idempotencyKey=media-key-2',
      `https://opengen.dev/v1/media/tasks/${taskUuid}`,
    ]);

    // Batch estimate fallback without engine.estimateGenerationBatch preserves executable routes.
    const gptImageRouteId = catalog.routes.find((r) => r.modelId === 'openai/gpt-image-2')?.id;
    expect(gptImageRouteId).toBeTruthy();
    const fallbackApp = await buildApp({
      engine: {
        getExecutableRouteIds: (req: { modelId: string }) =>
          req.modelId === 'openai/gpt-image-2' && gptImageRouteId ? [gptImageRouteId] : [],
      } as unknown as Parameters<typeof buildApp>[0]['engine'],
      apiToken: 'test-token',
      workspaceId: 'ws-fallback',
    });
    try {
      const batchRes = await fallbackApp.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: {
          requests: [
            {
              modelId: 'openai/gpt-image-2',
              operation: 'text-to-image',
              billing: 'managed',
              input: { prompt: 'Test plate', quality: 'low', resolution: '1K' },
            },
          ],
        },
      });
      expect(batchRes.statusCode).toBe(200);
      const firstEstimate = batchRes.json().estimates[0];
      expect(firstEstimate.selectedRouteId).toBe(gptImageRouteId);
      expect(
        firstEstimate.candidates.find(
          (c: { routeId: string; executable?: boolean }) => c.routeId === gptImageRouteId,
        )?.executable,
      ).toBe(true);
    } finally {
      await fallbackApp.close();
    }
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

      // Unfunded workspace: prepare-clip/render/diff remain blocked by funded_workspace_required (402).
      const unfundedPrepare = await app.inject({
        method: 'POST',
        url: '/v1/media/prepare-clip',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'unfunded-prepare-1',
        },
        payload: {
          asset: { assetKey: source.assetKey },
          operation: 'extract-frame',
          timestampSeconds: 1,
        },
      });
      expect(unfundedPrepare.statusCode).toBe(402);
      expect(unfundedPrepare.json().error.code).toBe('funded_workspace_required');
      expect(unfundedPrepare.json().error.message).toContain('create_topup_link');
      // Only credit unlocks this one. The two below also work for free with a smaller request.
      expect(unfundedPrepare.json().error).not.toHaveProperty('freeAlternative');

      // Unfunded inspect rejects over-cap duration/frames with 402 funded_workspace_required.
      const unfundedLongInspect = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'unfunded-long-1',
        },
        payload: { asset: { assetKey: source.assetKey }, maxDurationSeconds: 150 },
      });
      expect(unfundedLongInspect.statusCode).toBe(402);
      expect(unfundedLongInspect.json().error).toMatchObject({
        code: 'funded_workspace_required',
        freeAlternative: true,
      });

      const unfundedManyFrames = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'unfunded-frames-1',
        },
        payload: { asset: { assetKey: source.assetKey }, maxFrames: 20 },
      });
      expect(unfundedManyFrames.statusCode).toBe(402);
      expect(unfundedManyFrames.json().error).toMatchObject({
        code: 'funded_workspace_required',
        freeAlternative: true,
      });

      // Unfunded inspect within free preview bounds succeeds (202), clamps stored defaults to 120s/12 frames, and enforces maxActive = 1.
      const unfundedInspect = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'unfunded-preview-1',
        },
        payload: { asset: { assetKey: source.assetKey } },
      });
      expect(unfundedInspect.statusCode).toBe(202);
      const storedPreview = await db.query<{
        input: { maxDurationSeconds?: number; maxFrames?: number };
      }>('SELECT input FROM mr_media_tasks WHERE id=$1', [unfundedInspect.json().id]);
      expect(storedPreview.rows[0]?.input).toMatchObject({
        maxDurationSeconds: 120,
        maxFrames: 12,
      });

      const unfundedSecondConcurrent = await app.inject({
        method: 'POST',
        url: '/v1/media/inspect',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'unfunded-preview-concurrent',
        },
        payload: { asset: { assetKey: source.assetKey } },
      });
      expect(unfundedSecondConcurrent.statusCode).toBe(429);
      expect(unfundedSecondConcurrent.json().error.code).toBe('media_concurrency_limit_exceeded');
      expect(await engine.mediaTasks.workOnce()).toBe(true);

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

      // Read-only lookup by idempotency key recovers accepted media tasks cleanly.
      const lookedUp = await app.inject({
        method: 'GET',
        url: '/v1/media/tasks/lookup?idempotencyKey=inspect-1',
        headers: { authorization: 'Bearer test-token' },
      });
      expect(lookedUp.statusCode).toBe(200);
      expect(lookedUp.json().id).toBe(queuedInspect.id);

      const missingLookup = await app.inject({
        method: 'GET',
        url: '/v1/media/tasks/lookup?idempotencyKey=does-not-exist',
        headers: { authorization: 'Bearer test-token' },
      });
      expect(missingLookup.statusCode).toBe(404);
    } finally {
      await app.close();
      await engine.close();
    }
  }, 60_000);

  it('pins referenced assets across cleanup, requeues on worker shutdown abort, and rolls back partial artifacts on failure', async () => {
    const storage = privateStorageFixture();
    const mp4Bytes = sampleMp4(1080, 1920, 4);
    let mode: 'abort' | 'partial-fail' | 'succeed' = 'abort';
    const runner: MediaRunner = {
      async execute(_req, signal) {
        if (mode === 'abort') {
          return await new Promise((_resolve, reject) => {
            const fail = () =>
              reject(
                new MediaRunnerError('media_runner_aborted', 'Worker shutting down.', 503, true),
              );
            if (signal.aborted) {
              fail();
              return;
            }
            signal.addEventListener('abort', fail, { once: true });
          });
        }
        if (mode === 'partial-fail') {
          return {
            result: {
              probe: { durationSeconds: 4, width: 1080, height: 1920, fps: 30, hasAudio: false },
              shots: [
                { index: 0, startSeconds: 0, endSeconds: 4, durationSeconds: 4, midSeconds: 2 },
              ],
              contactSheetAssetIndex: 0,
            },
            artifacts: [
              {
                kind: 'contact-sheet',
                label: 'valid-first',
                mediaType: 'image/png',
                bytes: SAMPLE_PNG,
                registerAsAsset: true,
              },
              {
                kind: 'image',
                label: 'corrupt-second',
                mediaType: 'image/png',
                bytes: Buffer.from('not-a-valid-png-payload'),
              },
            ],
            telemetry: { wallMs: 50, outputSeconds: 4, mode: 'inspect' },
          };
        }
        return {
          result: {
            probe: { durationSeconds: 4, width: 1080, height: 1920, fps: 30, hasAudio: false },
            shots: [
              { index: 0, startSeconds: 0, endSeconds: 4, durationSeconds: 4, midSeconds: 2 },
            ],
            contactSheetAssetIndex: 0,
          },
          artifacts: [
            {
              kind: 'contact-sheet',
              label: 'contact-sheet',
              mediaType: 'image/png',
              bytes: SAMPLE_PNG,
            },
          ],
          telemetry: { wallMs: 40, outputSeconds: 4, mode: 'inspect' },
        };
      },
    };

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage,
      publicUrl: 'https://opengen.dev',
      mediaSigningSecret: 'm'.repeat(40),
      mediaRunner: runner,
    });
    try {
      await engine.ensureWorkspace('ws-pin', 5_000_000);
      const source = await engine.ownedAssets!.registerDerivedAsset('ws-pin', mp4Bytes, {
        mediaType: 'video/mp4',
      });

      const task = await engine.mediaTasks.submitTask({
        workspaceId: 'ws-pin',
        idempotencyKey: 'pin-lifecycle-1',
        kind: 'inspect',
        input: { asset: { assetKey: source.assetKey } },
      });

      // Asset is pinned while task is queued: delete marks inUse=true and cleanup must NOT purge bytes.
      await db.query(
        `UPDATE mr_owned_assets SET expires_at = now() - interval '1 hour' WHERE asset_key = $1`,
        [source.assetKey],
      );
      const del = await engine.ownedAssets!.delete('ws-pin', source.assetKey);
      expect(del.inUse).toBe(true);
      expect(await engine.ownedAssets!.cleanup(10)).toBe(0);

      // Worker shutdown abort during execution releases claim back to queued (recoverable, not failed).
      const shutdown = new AbortController();
      const pendingTurn = engine.mediaTasks.workOnce(shutdown.signal);
      setTimeout(() => shutdown.abort(new Error('SIGTERM')), 30);
      await pendingTurn;
      const afterShutdown = await engine.mediaTasks.getTask('ws-pin', task.id);
      expect(afterShutdown?.status).toBe('queued');

      // Subsequent worker turn executes cleanly with the still-pinned asset and releases pin on completion.
      mode = 'succeed';
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const completed = await engine.mediaTasks.getTask('ws-pin', task.id);
      expect(completed?.status).toBe('succeeded');
      // Now that pins are released, cleanup can purge the deleted source asset.
      expect(await engine.ownedAssets!.cleanup(10)).toBe(1);

      // Partial invalid artifact list fails before writing any objects or registering any assets.
      const source2 = await engine.ownedAssets!.registerDerivedAsset('ws-pin', mp4Bytes, {
        mediaType: 'video/mp4',
      });
      const beforeCount = (
        await db.query<{ count: string }>('SELECT count(*)::text AS count FROM mr_owned_assets')
      ).rows[0]!.count;
      const failTask = await engine.mediaTasks.submitTask({
        workspaceId: 'ws-pin',
        idempotencyKey: 'partial-fail-1',
        kind: 'inspect',
        input: { asset: { assetKey: source2.assetKey } },
      });
      mode = 'partial-fail';
      expect(await engine.mediaTasks.workOnce()).toBe(true);
      const failed = await engine.mediaTasks.getTask('ws-pin', failTask.id);
      expect(failed?.status).toBe('failed');
      const afterCount = (
        await db.query<{ count: string }>('SELECT count(*)::text AS count FROM mr_owned_assets')
      ).rows[0]!.count;
      expect(afterCount).toBe(beforeCount);
    } finally {
      await engine.close();
    }
  }, 60_000);

  it('computes spend-scaled daily quotas accurately and validates OPENGEN_MEDIA_* env configuration', () => {
    const defaultPolicy = {
      baseDaily: 50,
      extraDailyPerUsd: 50,
      maxDailyCap: 2_000,
      spendWindowDays: 30,
    };
    expect(computeSpendScaledDailyQuota(0, defaultPolicy)).toEqual({
      limit: 50,
      baseLimit: 50,
      spendBonus: 0,
      hardCap: 2_000,
      spendWindowDays: 30,
      qualifyingSpendMicros: 0,
    });
    expect(computeSpendScaledDailyQuota(500_000, defaultPolicy)).toEqual({
      limit: 75,
      baseLimit: 50,
      spendBonus: 25,
      hardCap: 2_000,
      spendWindowDays: 30,
      qualifyingSpendMicros: 500_000,
    });
    expect(computeSpendScaledDailyQuota(10_000_000, defaultPolicy)).toEqual({
      limit: 550,
      baseLimit: 50,
      spendBonus: 500,
      hardCap: 2_000,
      spendWindowDays: 30,
      qualifyingSpendMicros: 10_000_000,
    });
    expect(computeSpendScaledDailyQuota(100_000_000, defaultPolicy)).toEqual({
      limit: 2_000,
      baseLimit: 50,
      spendBonus: 1_950,
      hardCap: 2_000,
      spendWindowDays: 30,
      qualifyingSpendMicros: 100_000_000,
    });
    expect(
      computeSpendScaledDailyQuota(10_000_000, { ...defaultPolicy, extraDailyPerUsd: 0 }),
    ).toMatchObject({ limit: 50, spendBonus: 0 });

    const reset = computeRollingWindowReset(
      new Date('2026-12-20T00:00:00.000Z'),
      24 * 60 * 60 * 1000,
      Date.parse('2026-12-20T23:59:00.000Z'),
    );
    expect(reset).toEqual({
      resetAt: '2026-12-21T00:00:00.000Z',
      retryAfterSeconds: 60,
    });

    expect(
      readMediaTaskQuotaConfiguration({
        OPENGEN_MEDIA_MAX_ACTIVE: '4',
        OPENGEN_MEDIA_DAILY_QUOTA_BASE: '100',
        OPENGEN_MEDIA_DAILY_QUOTA_PER_USD: '75',
        OPENGEN_MEDIA_DAILY_QUOTA_MAX: '5000',
        OPENGEN_MEDIA_SPEND_WINDOW_DAYS: '14',
        OPENGEN_MEDIA_UNFUNDED_INSPECT_LIMIT: '10',
        OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_DURATION_SECONDS: '120',
        OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_FRAMES: '12',
      }),
    ).toEqual({
      maxActivePerWorkspace: 4,
      maxDailyPerWorkspace: 100,
      dailyQuotaPerUsd: 75,
      maxDailyCapPerWorkspace: 5000,
      spendWindowDays: 14,
      unfundedInspectLimit: 10,
      unfundedInspectMaxDurationSeconds: 120,
      unfundedInspectMaxFrames: 12,
    });
    expect(readMediaTaskQuotaConfiguration({ OPENGEN_MEDIA_UNFUNDED_INSPECT_LIMIT: '0' })).toEqual({
      unfundedInspectLimit: 0,
    });
    expect(() =>
      readMediaTaskQuotaConfiguration({ OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_FRAMES: '25' }),
    ).toThrow(/OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_FRAMES/);
    expect(() =>
      readMediaTaskQuotaConfiguration({
        OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_DURATION_SECONDS: '181',
      }),
    ).toThrow(/OPENGEN_MEDIA_UNFUNDED_INSPECT_MAX_DURATION_SECONDS/);
    expect(() =>
      readMediaTaskQuotaConfiguration({ OPENGEN_MEDIA_DAILY_QUOTA_BASE: 'abc' }),
    ).toThrow(/OPENGEN_MEDIA_DAILY_QUOTA_BASE/);
    expect(() =>
      readMediaTaskQuotaConfiguration({
        OPENGEN_MEDIA_DAILY_QUOTA_BASE: '100',
        OPENGEN_MEDIA_DAILY_QUOTA_MAX: '50',
      }),
    ).toThrow(/OPENGEN_MEDIA_DAILY_QUOTA_MAX/);
    expect(() => readMediaTaskQuotaConfiguration({ OPENGEN_MEDIA_DAILY_QUOTA_MAX: '10' })).toThrow(
      /OPENGEN_MEDIA_DAILY_QUOTA_MAX/,
    );
  });

  it('scales daily media utility quota with 30-day settled managed spend, emits Retry-After + error.quota, and excludes unstarted cancelled tasks', async () => {
    const storage = privateStorageFixture();
    const mp4Bytes = sampleMp4(1080, 1920, 4);
    const runner: MediaRunner = {
      async execute() {
        return {
          result: {
            probe: { durationSeconds: 4, width: 1080, height: 1920, fps: 30, hasAudio: false },
            shots: [
              { index: 0, startSeconds: 0, endSeconds: 4, durationSeconds: 4, midSeconds: 2 },
            ],
            contactSheetAssetIndex: 0,
          },
          artifacts: [
            {
              kind: 'contact-sheet',
              label: 'contact-sheet',
              mediaType: 'image/png',
              bytes: SAMPLE_PNG,
            },
          ],
          telemetry: { wallMs: 30, outputSeconds: 4, mode: 'inspect' },
        };
      },
    };

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage,
      publicUrl: 'https://opengen.dev',
      mediaSigningSecret: 'm'.repeat(40),
      mediaRunner: runner,
      mediaTaskQuotas: {
        requireFundedWorkspace: true,
        maxActivePerWorkspace: 10,
        maxDailyPerWorkspace: 2,
        dailyQuotaPerUsd: 2,
        maxDailyCapPerWorkspace: 5,
        spendWindowDays: 30,
      },
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.dev',
      apiToken: 'quota-token',
      workspaceId: 'ws-spend-quota',
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'm'.repeat(40) },
    });

    const insertSettledJob = async (
      id: string,
      ledgerId: string,
      settledMicros: number,
      jobAgeDays: number,
      settledAgeDays = jobAgeDays,
      billing: 'managed' | 'byok' = 'managed',
    ) => {
      await db.query(
        `INSERT INTO mr_jobs (
           id, workspace_id, idempotency_key, request_hash, input, route_snapshot,
           deployment_snapshot, status, reserved_micros, settled_micros, created_at
         ) VALUES (
           $1, 'ws-spend-quota', $2, 'hash', $3::jsonb, '{}'::jsonb,
           '{}'::jsonb, 'succeeded', $4, $4, now() - ($5::int * interval '1 day')
         )`,
        [id, `job-${id}`, JSON.stringify({ billing }), settledMicros, jobAgeDays],
      );
      await db.query(
        `INSERT INTO mr_ledger (
           id, workspace_id, job_id, kind, amount_micros, available_delta_micros,
           reserved_delta_micros, created_at
         ) VALUES (
           $1, 'ws-spend-quota', $2, 'settle', $3, 0, -($3::bigint),
           now() - ($4::int * interval '1 day')
         )`,
        [ledgerId, id, settledMicros, settledAgeDays],
      );
    };

    try {
      await engine.ensureWorkspace('ws-spend-quota', 10_000_000);
      const settleIdx = await db.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'mr_ledger_workspace_settle_created_idx'`,
      );
      expect(settleIdx.rows[0]?.indexdef).toContain('mr_ledger');
      expect(settleIdx.rows[0]?.indexdef).toContain('workspace_id');
      expect(settleIdx.rows[0]?.indexdef).toContain("kind = 'settle'");
      const source = await engine.ownedAssets!.registerDerivedAsset('ws-spend-quota', mp4Bytes, {
        mediaType: 'video/mp4',
      });

      const submitInspect = (key: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/media/inspect',
          headers: { authorization: 'Bearer quota-token', 'idempotency-key': key },
          payload: { asset: { assetKey: source.assetKey } },
        });

      // Unstarted cancelled task does not consume daily quota.
      await db.query(
        `INSERT INTO mr_media_tasks (
           id, workspace_id, idempotency_key, request_hash, kind, status, input, attempt_count
         ) VALUES (
           '00000000-0000-4000-8000-000000000901', 'ws-spend-quota', 'cancelled-unstarted',
           'hash-cancel', 'inspect', 'cancelled', '{}'::jsonb, 0
         )`,
      );

      // Base floor allows 2 tasks when settled spend is $0.
      expect((await submitInspect('spend-q-1')).statusCode).toBe(202);
      expect((await submitInspect('spend-q-2')).statusCode).toBe(202);

      // Zero-settled promo/BYOK job and expired 31-day-old settlement do not increase quota.
      await insertSettledJob(
        '00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000201',
        0,
        1,
        1,
        'byok',
      );
      await insertSettledJob(
        '00000000-0000-4000-8000-000000000102',
        '00000000-0000-4000-8000-000000000202',
        10_000_000,
        35,
        31,
        'managed',
      );

      const blockedAtBase = await submitInspect('spend-q-3');
      expect(blockedAtBase.statusCode).toBe(429);
      expect(Number(blockedAtBase.headers['retry-after'])).toBeGreaterThan(0);
      expect(blockedAtBase.json().error).toMatchObject({
        code: 'media_daily_quota_exceeded',
        quota: {
          used: 2,
          limit: 2,
          baseLimit: 2,
          spendBonus: 0,
          hardCap: 5,
          windowHours: 24,
          spendWindowDays: 30,
          qualifyingSpendMicros: 0,
        },
      });
      expect(typeof blockedAtBase.json().error.quota.resetAt).toBe('string');

      // MCP forwards the same quota details on 429.
      const mcpBlocked = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: 'Bearer quota-token',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'inspect_video',
            arguments: { asset: { assetKey: source.assetKey }, idempotencyKey: 'spend-q-mcp-3' },
          },
        },
      });
      expect(mcpBlocked.statusCode).toBe(200);
      expect(mcpBlocked.json().result.isError).toBe(true);
      expect(mcpBlocked.json().result.structuredContent.error).toMatchObject({
        code: 'media_daily_quota_exceeded',
        quota: { used: 2, limit: 2, spendBonus: 0 },
      });

      // Delayed settlement: job created 45 days ago but settled 5 days ago counts in the 30-day window (limit 2 -> 4).
      await insertSettledJob(
        '00000000-0000-4000-8000-000000000103',
        '00000000-0000-4000-8000-000000000203',
        1_000_000,
        45,
        5,
        'managed',
      );
      expect((await submitInspect('spend-q-3')).statusCode).toBe(202);
      expect((await submitInspect('spend-q-4')).statusCode).toBe(202);

      const blockedAtScaled = await submitInspect('spend-q-5');
      expect(blockedAtScaled.statusCode).toBe(429);
      expect(blockedAtScaled.json().error).toMatchObject({
        code: 'media_daily_quota_exceeded',
        quota: {
          used: 4,
          limit: 4,
          baseLimit: 2,
          spendBonus: 2,
          hardCap: 5,
          qualifyingSpendMicros: 1_000_000,
        },
      });
      expect(blockedAtScaled.json().error.message).toContain('+2/$1 up to 5');

      // Shrinking spend-derived allowance: when the $1.00 settlement ages out and limit drops from 4 -> 2
      // while 4 tasks remain in the 24h window, Retry-After / resetAt reflects the 3rd oldest task
      // (enough tasks expiring to bring usage to 1 < 2), not just the 1st oldest task.
      const nowMs = Date.now();
      const staggeredAgesHours = [
        ['spend-q-1', 20],
        ['spend-q-2', 15],
        ['spend-q-3', 10],
        ['spend-q-4', 2],
      ] as const;
      for (const [key, hoursAgo] of staggeredAgesHours) {
        await db.query(
          `UPDATE mr_media_tasks SET created_at = $2 WHERE workspace_id = 'ws-spend-quota' AND idempotency_key = $1`,
          [key, new Date(nowMs - hoursAgo * 3600 * 1000)],
        );
      }
      await db.query(
        `UPDATE mr_ledger SET created_at = now() - interval '31 days' WHERE id = '00000000-0000-4000-8000-000000000203'`,
      );
      const blockedAfterShrink = await submitInspect('spend-q-shrink');
      expect(blockedAfterShrink.statusCode).toBe(429);
      const shrinkBody = blockedAfterShrink.json().error;
      expect(shrinkBody).toMatchObject({
        code: 'media_daily_quota_exceeded',
        quota: {
          used: 4,
          limit: 2,
          baseLimit: 2,
          spendBonus: 0,
          hardCap: 5,
          qualifyingSpendMicros: 0,
        },
      });
      // 3rd oldest task (spend-q-3, 10h ago) expires in ~14h; oldest (spend-q-1, 20h ago) would only be ~4h.
      const expectedShrinkResetMs = nowMs - 10 * 3600 * 1000 + 24 * 3600 * 1000;
      expect(Math.abs(Date.parse(shrinkBody.quota.resetAt) - expectedShrinkResetMs)).toBeLessThan(
        5_000,
      );
      expect(Number(blockedAfterShrink.headers['retry-after'])).toBeGreaterThan(13 * 3600);

      // Additional $10.00 settled spend clamps cleanly at hardCap = 5.
      await insertSettledJob(
        '00000000-0000-4000-8000-000000000104',
        '00000000-0000-4000-8000-000000000204',
        10_000_000,
        1,
        1,
        'managed',
      );
      expect((await submitInspect('spend-q-5')).statusCode).toBe(202);
      const blockedAtHardCap = await submitInspect('spend-q-6');
      expect(blockedAtHardCap.statusCode).toBe(429);
      expect(blockedAtHardCap.json().error).toMatchObject({
        code: 'media_daily_quota_exceeded',
        quota: {
          used: 5,
          limit: 5,
          baseLimit: 2,
          spendBonus: 3,
          hardCap: 5,
          qualifyingSpendMicros: 10_000_000,
        },
      });
      expect(blockedAtHardCap.json().error.message).not.toContain('scales by');
    } finally {
      await app.close();
      await engine.close();
    }
  }, 60_000);

  it('allows up to 10 free unfunded inspect_video previews by default, enforces lifetime preview cap, and unlocks full quotas on funding', async () => {
    const storage = privateStorageFixture();
    const mp4Bytes = sampleMp4(1080, 1920, 4);
    const runner: MediaRunner = {
      async execute() {
        return {
          result: {
            probe: { durationSeconds: 4, width: 1080, height: 1920, fps: 30, hasAudio: false },
            shots: [
              { index: 0, startSeconds: 0, endSeconds: 4, durationSeconds: 4, midSeconds: 2 },
            ],
            contactSheetAssetIndex: 0,
          },
          artifacts: [
            {
              kind: 'contact-sheet',
              label: 'contact-sheet',
              mediaType: 'image/png',
              bytes: SAMPLE_PNG,
            },
          ],
          telemetry: { wallMs: 25, outputSeconds: 4, mode: 'inspect' },
        };
      },
    };

    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage,
      publicUrl: 'https://opengen.dev',
      mediaSigningSecret: 'm'.repeat(40),
      mediaRunner: runner,
      mediaTaskQuotas: {
        requireFundedWorkspace: true,
        maxActivePerWorkspace: 2,
        maxDailyPerWorkspace: 50,
      },
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.dev',
      apiToken: 'unfunded-cap-token',
      workspaceId: 'ws-unfunded-cap',
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: 'm'.repeat(40) },
    });

    try {
      await engine.ensureWorkspace('ws-unfunded-cap', 0);
      const source = await engine.ownedAssets!.registerDerivedAsset('ws-unfunded-cap', mp4Bytes, {
        mediaType: 'video/mp4',
      });

      const submitInspect = (key: string, extra: Record<string, unknown> = {}) =>
        app.inject({
          method: 'POST',
          url: '/v1/media/inspect',
          headers: {
            authorization: 'Bearer unfunded-cap-token',
            'idempotency-key': key,
          },
          payload: { asset: { assetKey: source.assetKey }, ...extra },
        });

      // All 10 free unfunded inspect previews succeed sequentially; unstarted cancelled task does not count.
      for (let i = 1; i <= 10; i += 1) {
        const res = await submitInspect(`free-inspect-${i}`);
        expect(res.statusCode).toBe(202);
        if (i === 5) {
          // Simulate an extra unstarted cancelled inspect row to confirm it does not burn preview quota.
          await db.query(
            `INSERT INTO mr_media_tasks (
               id, workspace_id, idempotency_key, request_hash, kind, status, input, mode, attempt_count
             ) VALUES (
               '00000000-0000-4000-8000-000000000999', 'ws-unfunded-cap', 'cancelled-unstarted',
               'hash-cancelled', 'inspect', 'cancelled', '{}'::jsonb, 'inspect', 0
             )`,
          );
        }
        expect(await engine.mediaTasks.workOnce()).toBe(true);
      }

      // 11th inspect on unfunded workspace returns 402 funded_workspace_required with actionable guidance.
      const eleventh = await submitInspect('free-inspect-11');
      expect(eleventh.statusCode).toBe(402);
      expect(eleventh.json().error.code).toBe('funded_workspace_required');
      expect(eleventh.json().error.message).toContain('10/10');
      expect(eleventh.json().error.message).toContain('create_topup_link');
      expect(eleventh.json().error.message).not.toContain('at /billing');

      // Render and diff remain blocked with 402 while unfunded.
      const unfundedDiff = await app.inject({
        method: 'POST',
        url: '/v1/media/diff',
        headers: {
          authorization: 'Bearer unfunded-cap-token',
          'idempotency-key': 'unfunded-diff-1',
        },
        payload: {
          referenceAsset: { assetKey: source.assetKey },
          candidateAsset: { assetKey: source.assetKey },
        },
      });
      expect(unfundedDiff.statusCode).toBe(402);
      expect(unfundedDiff.json().error.code).toBe('funded_workspace_required');

      // Funding the workspace immediately unlocks the 11th inspect (and >120s / >12 frames).
      await db.query('UPDATE mr_workspaces SET available_micros=10000000 WHERE id=$1', [
        'ws-unfunded-cap',
      ]);
      const fundedEleventh = await submitInspect('free-inspect-11', {
        maxDurationSeconds: 180,
        maxFrames: 24,
      });
      expect(fundedEleventh.statusCode).toBe(202);
    } finally {
      await app.close();
      await engine.close();
    }
  }, 60_000);

  /** Fails like the hosted runner when a video is over the limit stored in the task. */
  const lengthCheckingRunner = (video: { seconds: number; broken?: boolean }): MediaRunner => ({
    async execute(payload) {
      if (video.broken) {
        throw new MediaRunnerError('ffprobe_failed', 'The video could not be read.', 422);
      }
      const limit = (payload.input as { maxDurationSeconds?: number }).maxDurationSeconds ?? 180;
      if (video.seconds > limit) {
        throw new MediaRunnerError(
          'video_too_long',
          `Video duration (${video.seconds}s) exceeds maximum inspect limit (${limit}s).`,
          422,
        );
      }
      const { seconds } = video;
      return {
        result: {
          probe: { durationSeconds: seconds, width: 1080, height: 1920, fps: 30, hasAudio: false },
          shots: [
            {
              index: 0,
              startSeconds: 0,
              endSeconds: seconds,
              durationSeconds: seconds,
              midSeconds: seconds / 2,
            },
          ],
        },
        artifacts: [],
        telemetry: { wallMs: 5, outputSeconds: seconds, mode: 'inspect' },
      };
    },
  });

  it('does not count a too-long video as a free check, and says what credit changes', async () => {
    const video: { seconds: number; broken?: boolean } = { seconds: 150 };
    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage: privateStorageFixture(),
      mediaRunner: lengthCheckingRunner(video),
      mediaTaskQuotas: {
        requireFundedWorkspace: true,
        unfundedInspectLimit: 2,
        maxDailyPerWorkspace: 6,
      },
    });
    try {
      await engine.ensureWorkspace('ws-long', 0);
      const source = await engine.ownedAssets!.registerDerivedAsset('ws-long', sampleMp4(), {
        mediaType: 'video/mp4',
      });
      const inspect = async (key: string, extra: Record<string, unknown> = {}) => {
        const task = await engine.mediaTasks.submitTask({
          workspaceId: 'ws-long',
          kind: 'inspect',
          input: { asset: { assetKey: source.assetKey }, ...extra },
          idempotencyKey: key,
        });
        expect(await engine.mediaTasks.workOnce()).toBe(true);
        return (await engine.mediaTasks.getTask('ws-long', task.id))!;
      };

      // Three long videos use up none of the two free checks.
      for (const key of ['long-1', 'long-2', 'long-3']) {
        const long = await inspect(key);
        expect(long.status).toBe('failed');
        expect(long.error?.code).toBe('video_too_long');
        expect(long.error?.message).toContain('150s');
        expect(long.error?.message).toContain('up to 120s');
        expect(long.error?.message).toContain('did not use up a free check');
        expect(long.error?.message).toContain('create_topup_link');
        expect(long.error?.message).toContain('raise the limit to 180s');
        expect(long.error?.message).toContain('new idempotencyKey');
      }

      // A limit that the caller chose is not about credit.
      video.seconds = 90;
      const ownLimit = await inspect('own-limit', { maxDurationSeconds: 60 });
      expect(ownLimit.error).toMatchObject({
        code: 'video_too_long',
        message: 'Video duration (90s) exceeds maximum inspect limit (60s).',
      });

      // Any other failure still counts, and so does a check that worked.
      video.broken = true;
      expect((await inspect('broken')).error?.code).toBe('ffprobe_failed');
      video.broken = false;
      expect((await inspect('short')).status).toBe('succeeded');
      await expect(inspect('one-too-many')).rejects.toMatchObject({
        code: 'funded_workspace_required',
        message: expect.stringContaining('2/2'),
        // No free check is left.
        freeAlternative: undefined,
      });
      // A smaller request does not help then, so nothing else is said about it.
      for (const extra of [{ maxFrames: 20 }, { maxDurationSeconds: 150 }])
        await expect(inspect(`too-much-${Object.keys(extra)}`, extra)).rejects.toMatchObject({
          code: 'funded_workspace_required',
          message: expect.stringContaining('2/2'),
          freeAlternative: undefined,
        });

      // With credit the same limit of 120s is no longer about credit, but about the request.
      await db.query('UPDATE mr_workspaces SET available_micros=10000000 WHERE id=$1', ['ws-long']);
      await db.query(`UPDATE mr_media_tasks SET created_at=now() - interval '25 hours'`);
      video.seconds = 150;
      expect((await inspect('paid', { maxDurationSeconds: 120 })).error).toMatchObject({
        code: 'video_too_long',
        message:
          'Video duration (150s) exceeds maximum inspect limit (120s). This check ran with a limit of 120s. To check a video of up to 180s, call inspect_video again without maxDurationSeconds and with a new idempotencyKey.',
      });
      expect((await inspect('paid-full')).status).toBe('succeeded');
    } finally {
      await engine.close();
    }
  }, 60_000);

  it('counts too-long videos in the daily limit, so they cannot be sent without end', async () => {
    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage: privateStorageFixture(),
      mediaRunner: lengthCheckingRunner({ seconds: 150 }),
      mediaTaskQuotas: { requireFundedWorkspace: true, maxDailyPerWorkspace: 2 },
    });
    try {
      await engine.ensureWorkspace('ws-long-daily', 0);
      const source = await engine.ownedAssets!.registerDerivedAsset('ws-long-daily', sampleMp4(), {
        mediaType: 'video/mp4',
      });
      const submit = (key: string) =>
        engine.mediaTasks.submitTask({
          workspaceId: 'ws-long-daily',
          kind: 'inspect',
          input: { asset: { assetKey: source.assetKey } },
          idempotencyKey: key,
        });
      for (const key of ['long-1', 'long-2']) {
        await submit(key);
        expect(await engine.mediaTasks.workOnce()).toBe(true);
      }
      await expect(submit('long-3')).rejects.toMatchObject({ code: 'media_daily_quota_exceeded' });
    } finally {
      await engine.close();
    }
  }, 60_000);

  it('keeps the words of the runner on a gateway without credit, or if the balance cannot be read', async () => {
    let balanceFails = false;
    const flakyPool = {
      ...pool,
      query: async (sql: string, values?: unknown[]) => {
        if (balanceFails && sql.includes('FROM mr_workspaces WHERE id=$1')) {
          throw new Error('balance lookup failed');
        }
        return pool.query(sql, values);
      },
    } as unknown as Pool;
    for (const requireFundedWorkspace of [false, true]) {
      const workspaceId = `ws-words-${requireFundedWorkspace}`;
      const engine = createEngine({
        databaseUrl: 'postgres://pglite/test',
        pool: flakyPool,
        storage: privateStorageFixture(),
        mediaRunner: lengthCheckingRunner({ seconds: 150 }),
        mediaTaskQuotas: { requireFundedWorkspace },
      });
      try {
        balanceFails = false;
        await engine.ensureWorkspace(workspaceId, 0);
        const source = await engine.ownedAssets!.registerDerivedAsset(workspaceId, sampleMp4(), {
          mediaType: 'video/mp4',
        });
        const task = await engine.mediaTasks.submitTask({
          workspaceId,
          kind: 'inspect',
          input: { asset: { assetKey: source.assetKey }, maxDurationSeconds: 120 },
          idempotencyKey: 'words',
        });
        balanceFails = requireFundedWorkspace;
        expect(await engine.mediaTasks.workOnce()).toBe(true);
        expect(await engine.mediaTasks.getTask(workspaceId, task.id)).toMatchObject({
          status: 'failed',
          error: {
            code: 'video_too_long',
            message: 'Video duration (150s) exceeds maximum inspect limit (120s).',
          },
        });
      } finally {
        await engine.close();
      }
    }
  }, 60_000);

  it('lets a free check through while one paying workspace keeps sending tasks', async () => {
    const taken: string[] = [];
    const workspaceOf = new Map<string, string>();
    const runner = lengthCheckingRunner({ seconds: 4 });
    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      storage: privateStorageFixture(),
      mediaRunner: {
        execute(payload, signal) {
          taken.push(workspaceOf.get(payload.taskId)!);
          return runner.execute(payload, signal);
        },
      },
      mediaTaskQuotas: { requireFundedWorkspace: true },
    });
    try {
      const assetKeys = new Map<string, string>();
      const submit = async (workspaceId: string, key: string) => {
        const task = await engine.mediaTasks.submitTask({
          workspaceId,
          kind: 'inspect',
          input: { asset: { assetKey: assetKeys.get(workspaceId)! } },
          idempotencyKey: key,
        });
        workspaceOf.set(task.id, workspaceId);
      };
      for (const workspaceId of ['ws-visitor', 'ws-busy']) {
        await engine.ensureWorkspace(workspaceId, 0);
        const source = await engine.ownedAssets!.registerDerivedAsset(workspaceId, sampleMp4(), {
          mediaType: 'video/mp4',
        });
        assetKeys.set(workspaceId, source.assetKey);
      }
      await db.query('UPDATE mr_workspaces SET available_micros=5000000 WHERE id=$1', ['ws-busy']);
      await submit('ws-visitor', 'waiting');
      for (let turn = 1; turn <= 5; turn += 1) {
        await submit('ws-busy', `busy-${turn}`);
        expect(await engine.mediaTasks.workOnce()).toBe(true);
      }
      expect(taken).toEqual(['ws-busy', 'ws-busy', 'ws-busy', 'ws-visitor', 'ws-busy']);
    } finally {
      await engine.close();
    }
  }, 60_000);

  it.each([
    {
      gateway: 'a gateway with credit',
      requireFundedWorkspace: true,
      order: ['ws-paid', 'ws-spent', 'ws-reserved', 'ws-free-1', 'ws-free-2'],
    },
    {
      gateway: 'a gateway without credit',
      requireFundedWorkspace: false,
      order: ['ws-free-1', 'ws-free-2', 'ws-paid', 'ws-spent', 'ws-reserved'],
    },
  ])(
    'takes the tasks of $gateway in the right order',
    async ({ requireFundedWorkspace, order }) => {
      const taken: string[] = [];
      const runner = lengthCheckingRunner({ seconds: 4 });
      const workspaceOf = new Map<string, string>();
      const engine = createEngine({
        databaseUrl: 'postgres://pglite/test',
        pool,
        storage: privateStorageFixture(),
        mediaRunner: {
          execute(payload, signal) {
            taken.push(workspaceOf.get(payload.taskId)!);
            return runner.execute(payload, signal);
          },
        },
        mediaTaskQuotas: { requireFundedWorkspace },
      });
      try {
        // Oldest first: two free checks, then a balance, a spent balance and a held balance.
        const workspaces = ['ws-free-1', 'ws-free-2', 'ws-paid', 'ws-spent', 'ws-reserved'];
        for (const [index, workspaceId] of workspaces.entries()) {
          await engine.ensureWorkspace(workspaceId, 0);
          if (workspaceId === 'ws-paid')
            await db.query('UPDATE mr_workspaces SET available_micros=5000000 WHERE id=$1', [
              workspaceId,
            ]);
          if (workspaceId === 'ws-reserved')
            await db.query('UPDATE mr_workspaces SET reserved_micros=5000000 WHERE id=$1', [
              workspaceId,
            ]);
          if (workspaceId === 'ws-spent')
            await db.query(
              `INSERT INTO mr_ledger(id,workspace_id,kind,amount_micros,available_delta_micros,reserved_delta_micros)
               VALUES('00000000-0000-4000-8000-0000000000aa',$1,'credit',5000000,5000000,0)`,
              [workspaceId],
            );
          const source = await engine.ownedAssets!.registerDerivedAsset(workspaceId, sampleMp4(), {
            mediaType: 'video/mp4',
          });
          const task = await engine.mediaTasks.submitTask({
            workspaceId,
            kind: 'inspect',
            input: { asset: { assetKey: source.assetKey } },
            idempotencyKey: 'queue-order',
          });
          workspaceOf.set(task.id, workspaceId);
          await db.query(
            `UPDATE mr_media_tasks SET created_at=now() - make_interval(mins => $2) WHERE id=$1`,
            [task.id, 60 - index],
          );
        }
        while (await engine.mediaTasks.workOnce());
        expect(taken).toEqual(order);
      } finally {
        await engine.close();
      }
    },
    60_000,
  );
});
