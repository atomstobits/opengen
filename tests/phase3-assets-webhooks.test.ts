import { createHash, randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { GenerateInput, OwnedAssetView } from '@media-router/contracts';
import { generationSchema, validateGenerationInput } from '@media-router/contracts/generation';
import {
  CORE_LEGACY_MIGRATION_NAMES,
  EventStore,
  createEngine,
  createMediaCapabilityToken,
  createWebhookKeyRing,
  generateWebhookSigningKey,
  loadWebhookKeyRingFromEnv,
  signAdHocWebhook,
  verifyAdHocWebhookSignature,
  type Engine,
  type WebhookRequest,
  type WebhookSender,
} from '@media-router/engine';
import { readPublicInput } from '../packages/engine/src/input-download';
import { resolvePublicTarget } from '../packages/engine/src/public-network';
import { OpenGen } from '@media-router/sdk';
import { runCommand } from '../apps/cli/src/index';
import { buildApp } from '../apps/server/src/app';
import { openApiDocument } from '../apps/server/src/openapi';
import { createForwarder } from '../apps/web/app/proxy';
import { registeredBackendPath } from '../apps/web/app/registered-http';
import {
  privateInputBytesFixture,
  privateOutputFixture,
  privateStorageFixture,
} from './helpers/private-storage';
import { keepOpen } from './helpers/keep-open';

keepOpen();

const spec = openApiDocument(true);
function compile(schema: Record<string, unknown>) {
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  return ajv.compile({ ...schema, components: spec.components });
}

function createPglitePool(db: PGlite): Pool {
  let chain = Promise.resolve();
  const runSerialized = async <T>(fn: () => Promise<T>): Promise<T> => {
    const previous = chain;
    let release!: () => void;
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  const execute = async (text: string, values?: unknown[]) => {
    if ((!values || values.length === 0) && text.includes(';')) {
      const results = await db.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const result = await db.query(text, values);
    return {
      rows: result.rows,
      rowCount: result.rows.length || result.affectedRows || 0,
    };
  };
  return {
    query: (text: string, values?: unknown[]) => runSerialized(() => execute(text, values)),
    connect: async () => {
      let releaseLock: (() => void) | null = null;
      const previous = chain;
      chain = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      await previous;
      let released = false;
      return {
        query: (text: string, values?: unknown[]) => execute(text, values),
        release: () => {
          if (!released) {
            released = true;
            releaseLock?.();
          }
        },
      };
    },
    end: async () => {},
  } as unknown as Pool;
}

/** Valid minimal RIFF/WAVE audio file passing strict input-media container validation. */
function minimalWavBuffer(): Buffer {
  const dataBytes = Buffer.from([0x00, 0x01, 0x02, 0x03]);
  const buf = Buffer.alloc(44 + dataBytes.length);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes.length, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // channels
  buf.writeUInt32LE(8000, 24); // sampleRate
  buf.writeUInt32LE(16000, 28); // byteRate
  buf.writeUInt16LE(2, 32); // blockAlign
  buf.writeUInt16LE(16, 34); // bitsPerSample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes.length, 40);
  dataBytes.copy(buf, 44);
  return buf;
}

const crc32Table = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = crc32Table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Build a valid PNG whose total size is controlled by an ancillary tEXt chunk (`keyword\0text` + real CRC32). */
function sizedPngBuffer(targetMinBytes: number, fillByte = 0x61): Buffer {
  const base = privateInputBytesFixture('image/png').bytes;
  // base ends with the 12-byte IEND chunk; insert a spec-valid tEXt chunk before IEND.
  const iendOffset = base.length - 12;
  const keyword = Buffer.from('Comment\0', 'latin1');
  const payloadLen = Math.max(keyword.length, targetMinBytes - base.length - 12);
  const chunk = Buffer.alloc(12 + payloadLen);
  chunk.writeUInt32BE(payloadLen, 0);
  chunk.write('tEXt', 4, 'ascii');
  keyword.copy(chunk, 8);
  chunk.fill(fillByte, 8 + keyword.length, 8 + payloadLen);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + payloadLen)), 8 + payloadLen);
  return Buffer.concat([base.subarray(0, iendOffset), chunk, base.subarray(iendOffset)]);
}

function buildMultipart(
  parts: Array<{ name: string; filename?: string; contentType?: string; data: Buffer | string }>,
): { body: Buffer; contentType: string } {
  const boundary = `----OpenGenBoundary${randomUUID().replaceAll('-', '')}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition = part.filename
      ? `form-data; name="${part.name}"; filename="${part.filename}"`
      : `form-data; name="${part.name}"`;
    let header = `--${boundary}\r\nContent-Disposition: ${disposition}\r\n`;
    if (part.contentType) header += `Content-Type: ${part.contentType}\r\n`;
    header += '\r\n';
    chunks.push(Buffer.from(header, 'utf8'));
    chunks.push(typeof part.data === 'string' ? Buffer.from(part.data, 'utf8') : part.data);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

const mediaSecret = 'b'.repeat(64);
const vaultKey = 'a'.repeat(64);
const publicOrigin = 'https://opengen.example';
const validPng = privateInputBytesFixture('image/png').bytes;
const validMp4 = privateInputBytesFixture('video/mp4').bytes;
const validWav = minimalWavBuffer();

const sampleImageRequest: GenerateInput = {
  modelId: 'openai/gpt-image-2',
  routeId: 'openai-undisclosed/openai-gpt-image-2',
  operation: 'text-to-image',
  input: {
    prompt: 'A quiet glass lighthouse at dusk',
    resolution: '1K',
    quality: 'low',
  },
  billing: 'managed',
};

describe('Phase 3: Assets, Output Purge, fal-Style 4-Tier MCP Uploads, and Ed25519 Ad-Hoc Webhooks', () => {
  let db: PGlite;
  let pool: Pool;
  let engine: Engine;
  let storage: ReturnType<typeof privateStorageFixture>;
  let keyV1: ReturnType<typeof generateWebhookSigningKey>;
  let keyV2: ReturnType<typeof generateWebhookSigningKey>;
  let webhookRequests: WebhookRequest[];
  let webhookResponder: (req: WebhookRequest) => Promise<{ statusCode: number }>;
  let importedUrls: string[];
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];

  beforeAll(async () => {
    db = new PGlite();
    pool = createPglitePool(db);
    storage = privateStorageFixture();
    keyV1 = generateWebhookSigningKey('whk-2026-11');
    keyV2 = generateWebhookSigningKey('whk-2026-12');
    const keyRing = createWebhookKeyRing([
      { ...keyV2, active: true },
      // Retired key published as public-only for rotation verification.
      { kid: keyV1.kid, publicKey: keyV1.publicKey, publicJwk: keyV1.publicJwk },
    ]);
    webhookRequests = [];
    webhookResponder = async () => ({ statusCode: 204 });
    importedUrls = [];

    const webhookSend: WebhookSender = async (req) => {
      webhookRequests.push(req);
      return webhookResponder(req);
    };

    const webhookResolve = async (hostname: string) => {
      if (hostname === 'private.example.invalid') return [{ address: '127.0.0.1', family: 4 }];
      if (hostname === 'metadata.example.invalid')
        return [{ address: '169.254.169.254', family: 4 }];
      if (hostname === 'mixed.example.invalid')
        return [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.42', family: 4 },
        ];
      return [{ address: '93.184.216.34', family: 4 }];
    };

    // Delegate non-mocked URLs straight into real production readPublicInput + injected webhookResolve so SSRF
    // validation runs through the real production validator rather than a hand-written test check.
    const inputDownloader = async (url: string) => {
      if (url === 'https://files.oaiusercontent.example/attachments/cat.png') {
        await resolvePublicTarget(url, webhookResolve);
        importedUrls.push(url);
        return {
          bytes: validPng,
          mediaType: 'image/png',
          byteLength: validPng.length,
          sha256: createHash('sha256').update(validPng).digest('hex'),
        };
      }
      return readPublicInput(url, { resolve: webhookResolve });
    };

    let submitCounter = 0;
    engine = createEngine({
      databaseUrl: 'postgres://pglite.invalid/opengen',
      pool,
      publicUrl: publicOrigin,
      mediaSigningSecret: mediaSecret,
      vaultKey,
      storage,
      providerEnv: {},
      pollIntervalMs: 0,
      webhookKeyRing: keyRing,
      webhookResolve,
      webhookSend,
      inputDownloader,
      adapters: [
        {
          id: 'openai',
          isConfigured: (route) => route.id === 'openai-undisclosed/openai-gpt-image-2',
          submit: async ({ input }) => {
            submitCounter += 1;
            if (input.input.prompt?.includes('TRIGGER_FAIL')) {
              return { upstreamId: `upstream-fail-${submitCounter}` };
            }
            if (input.input.prompt?.includes('PENDING_SETTLE')) {
              return { upstreamId: `upstream-pending-settle-${submitCounter}` };
            }
            return { upstreamId: `upstream-ok-${submitCounter}` };
          },
          poll: async ({ jobId, upstreamId }) => {
            if (upstreamId.startsWith('upstream-fail-')) {
              return {
                status: 'failed',
                failureCategory: 'technical',
                error: 'Synthetic provider failure.',
                billedCostMicros: 0,
              };
            }
            const out = await privateOutputFixture(storage, jobId, 'image/png');
            if (upstreamId.startsWith('upstream-pending-settle-')) {
              return {
                status: 'succeeded',
                outputs: [out],
              };
            }
            return {
              status: 'succeeded',
              billedCostMicros: 5_900,
              outputs: [out],
            };
          },
        },
      ],
    });
    await engine.initialize();
    await engine.ensureWorkspace('ws-a', 5_000_000);
    await engine.ensureWorkspace('ws-b', 5_000_000);
  }, 60_000);

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    webhookRequests.length = 0;
    webhookResponder = async () => ({ statusCode: 204 });
    importedUrls.length = 0;
  });

  afterAll(async () => {
    await engine.close();
    await db.close();
  });

  async function startApp() {
    const app = await buildApp({
      engine,
      publicUrl: publicOrigin,
      env: {
        NODE_ENV: 'test',
        OPENGEN_PUBLIC_URL: publicOrigin,
        OPENGEN_MEDIA_SIGNING_SECRET: mediaSecret,
      },
    });
    apps.push(app);
    return app;
  }

  async function createScopedKey(
    workspaceId: string,
    scopes: ('read' | 'generate' | 'webhooks:write')[],
  ) {
    const created = await engine.accounts.createKey(workspaceId, {
      name: `test-${randomUUID().slice(0, 8)}`,
      scopes,
    });
    return created.token;
  }

  it('applies forward migrations 042.sql and 043.sql cleanly with expected schema objects', async () => {
    const migrations = (await pool.query('SELECT name FROM mr_migrations ORDER BY name')).rows.map(
      (r) => r.name,
    );
    expect(migrations).toEqual([
      ...CORE_LEGACY_MIGRATION_NAMES,
      '050.sql',
      '051.sql',
      '052.sql',
      '053.sql',
      '054.sql',
      '055.sql',
      '056.sql',
      '057.sql',
      '058.sql',
      '059.sql',
      '060.sql',
      '061.sql',
    ]);
    expect(migrations.slice(-22)).toEqual([
      '039.sql',
      '041.sql',
      '042.sql',
      '043.sql',
      '044.sql',
      '045.sql',
      '046.sql',
      '047.sql',
      '048.sql',
      '049.sql',
      '050.sql',
      '051.sql',
      '052.sql',
      '053.sql',
      '054.sql',
      '055.sql',
      '056.sql',
      '057.sql',
      '058.sql',
      '059.sql',
      '060.sql',
      '061.sql',
    ]);

    const index = await pool.query(
      "SELECT indexname FROM pg_indexes WHERE indexname='mr_owned_assets_workspace_created'",
    );
    expect(index.rowCount).toBe(1);

    const jobCols = (
      await pool.query(
        "SELECT column_name FROM information_schema.columns WHERE table_name='mr_jobs' AND column_name IN ('outputs_purged_at','webhook_url','webhook_events') ORDER BY column_name",
      )
    ).rows.map((r) => r.column_name);
    expect(jobCols).toEqual(['outputs_purged_at', 'webhook_events', 'webhook_url']);

    const delivTable = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_name='mr_job_webhook_deliveries'",
    );
    expect(delivTable.rowCount).toBe(1);

    const subCol = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='mr_webhook_subscriptions' AND column_name='deleted_at'",
    );
    expect(subCol.rowCount).toBe(1);
  });

  it('supports unified POST /v1/assets multipart (<=4 MiB) & base64 (<=3 MiB), 413 guidance, unified GET /v1/assets pagination/filtering & ?key=... inspect', async () => {
    const app = await startApp();
    const tokenA = await createScopedKey('ws-a', ['read', 'generate']);
    const tokenB = await createScopedKey('ws-b', ['read', 'generate']);
    const readOnlyA = await createScopedKey('ws-a', ['read']);

    // Single-step multipart upload for PNG, MP4, WAV in ws-a and PNG in ws-b on unified POST /v1/assets.
    const pngForm = buildMultipart([
      { name: 'file', filename: 'sample.png', contentType: 'image/png', data: validPng },
    ]);
    const upPng = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': pngForm.contentType,
        'idempotency-key': 'direct-png-1',
      },
      payload: pngForm.body,
    });
    expect(upPng.statusCode).toBe(200);
    expect(upPng.headers['cache-control']).toBe('no-store');
    const uploadedPng = upPng.json() as OwnedAssetView;
    expect(uploadedPng.state).toBe('ready');
    expect(uploadedPng.mediaType).toBe('image/png');
    expect(uploadedPng.byteLength).toBe(validPng.length);
    expect(uploadedPng.sha256).toBe(createHash('sha256').update(validPng).digest('hex'));
    expect(
      compile(
        (
          spec.paths['/v1/assets']!.post as {
            responses: {
              200: { content: { 'application/json': { schema: Record<string, unknown> } } };
            };
          }
        ).responses[200].content['application/json'].schema,
      )(uploadedPng),
    ).toBe(true);

    // Idempotent replay with same key & bytes returns identical assetKey; different bytes -> 409.
    const replayPng = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': pngForm.contentType,
        'idempotency-key': 'direct-png-1',
      },
      payload: pngForm.body,
    });
    expect(replayPng.statusCode).toBe(200);
    expect((replayPng.json() as OwnedAssetView).assetKey).toBe(uploadedPng.assetKey);

    const mp4Form = buildMultipart([
      { name: 'file', filename: 'clip.mp4', contentType: 'video/mp4', data: validMp4 },
    ]);
    const conflict = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': mp4Form.contentType,
        'idempotency-key': 'direct-png-1',
      },
      payload: mp4Form.body,
    });
    expect(conflict.statusCode).toBe(409);

    // Upload MP4 & WAV in ws-a and PNG in ws-b.
    const upMp4 = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}`, 'content-type': mp4Form.contentType },
      payload: mp4Form.body,
    });
    expect(upMp4.statusCode).toBe(200);

    const wavForm = buildMultipart([
      { name: 'file', filename: 'tone.wav', contentType: 'audio/wav', data: validWav },
    ]);
    const upWav = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}`, 'content-type': wavForm.contentType },
      payload: wavForm.body,
    });
    expect(upWav.statusCode).toBe(200);

    const upB = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenB}`, 'content-type': pngForm.contentType },
      payload: pngForm.body,
    });
    expect(upB.statusCode).toBe(200);

    // Read-only key cannot upload.
    const roDenied = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${readOnlyA}`, 'content-type': pngForm.contentType },
      payload: pngForm.body,
    });
    expect(roDenied.statusCode).toBe(403);

    // Spoofed magic bytes rejected with 400.
    const spoofForm = buildMultipart([
      {
        name: 'file',
        filename: 'evil.png',
        contentType: 'image/png',
        data: Buffer.from('<html><script>alert(1)</script></html>', 'utf8'),
      },
    ]);
    const spoofRes = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}`, 'content-type': spoofForm.contentType },
      payload: spoofForm.body,
    });
    expect(spoofRes.statusCode).toBe(400);

    // Exact 4 MiB file wrapped in multipart/form-data succeeds through BOTH createForwarder and Fastify!
    const exact4MiBPng = sizedPngBuffer(4 * 1024 * 1024);
    expect(exact4MiBPng.byteLength).toBe(4 * 1024 * 1024);
    const exact4MiBForm = buildMultipart([
      { name: 'file', filename: 'exact4m.png', contentType: 'image/png', data: exact4MiBPng },
    ]);
    expect(exact4MiBForm.body.byteLength).toBeGreaterThan(4 * 1024 * 1024);
    const exact4MiBRes = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': exact4MiBForm.contentType,
        'idempotency-key': 'direct-exact-4mib',
      },
      payload: exact4MiBForm.body,
    });
    expect(exact4MiBRes.statusCode).toBe(200);
    expect(exact4MiBRes.json().byteLength).toBe(4 * 1024 * 1024);
    // Clean up the large test asset row so pagination assertions below keep deterministic small-page counts.
    await app.inject({
      method: 'DELETE',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { key: exact4MiBRes.json().assetKey },
    });

    // JSON { source: 'base64' } single-step upload (<= 3 MiB) works and > 3 MiB fails with 413.
    const upBase64 = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'base64-png-1' },
      payload: {
        source: 'base64',
        mediaType: 'image/png',
        dataBase64: validPng.toString('base64'),
      },
    });
    expect(upBase64.statusCode).toBe(200);
    expect((upBase64.json() as OwnedAssetView).state).toBe('ready');
    await app.inject({
      method: 'DELETE',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { key: (upBase64.json() as OwnedAssetView).assetKey },
    });
    const hugeBase64 = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        source: 'base64',
        mediaType: 'image/png',
        dataBase64: sizedPngBuffer(3 * 1024 * 1024 + 32).toString('base64'),
      },
    });
    expect(hugeBase64.statusCode).toBe(413);

    // Same-byte-length idempotency conflict while state='processing' (mid-upload crash recovery).
    const procPngA = sizedPngBuffer(256, 0x61);
    const procPngB = sizedPngBuffer(256, 0x62);
    expect(procPngA.byteLength).toBe(procPngB.byteLength);
    const procIdemKey = 'direct-processing-conflict-1';
    const procSlot = `direct-upload:${createHash('sha256').update(procIdemKey).digest('hex')}`;
    const procAssetKey = `inputs/ws-a/${randomUUID()}.png`;
    await pool.query(
      `INSERT INTO mr_owned_assets(asset_key,workspace_id,state,expected_media_type,expected_size,sha256,reuse_idempotency_key,expires_at)
       VALUES($1,'ws-a','processing','image/png',$2,$3,$4,now()+interval '1 day')`,
      [
        procAssetKey,
        procPngA.byteLength,
        createHash('sha256').update(procPngA).digest('hex'),
        procSlot,
      ],
    );
    const conflictProcForm = buildMultipart([
      { name: 'file', filename: 'other.png', contentType: 'image/png', data: procPngB },
    ]);
    const conflictProcRes = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': conflictProcForm.contentType,
        'idempotency-key': procIdemKey,
      },
      payload: conflictProcForm.body,
    });
    expect(conflictProcRes.statusCode).toBe(409);
    expect(conflictProcRes.json().error.code).toBe('idempotency_conflict');
    const recoverProcForm = buildMultipart([
      { name: 'file', filename: 'orig.png', contentType: 'image/png', data: procPngA },
    ]);
    const recoverProcRes = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': recoverProcForm.contentType,
        'idempotency-key': procIdemKey,
      },
      payload: recoverProcForm.body,
    });
    expect(recoverProcRes.statusCode).toBe(200);
    expect(recoverProcRes.json().assetKey).toBe(procAssetKey);
    await app.inject({
      method: 'DELETE',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { key: procAssetKey },
    });

    // > 4 MiB rejected with 413 + explicit guidance to use POST /v1/assets presigned PUT!
    const hugePng = sizedPngBuffer(4 * 1024 * 1024 + 32);
    const hugeForm = buildMultipart([
      { name: 'file', filename: 'huge.png', contentType: 'image/png', data: hugePng },
    ]);
    const tooLarge = await app.inject({
      method: 'POST',
      url: '/v1/assets',
      headers: { authorization: `Bearer ${tokenA}`, 'content-type': hugeForm.contentType },
      payload: hugeForm.body,
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.json().error.code).toBe('upload_too_large');
    expect(tooLarge.json().error.message).toMatch(/POST \/v1\/assets/);

    // Proxy check: registeredBackendPath + createForwarder allows an exact 4 MiB file wrapped in multipart/form-data
    // on unified POST /v1/assets and rejects removed legacy paths.
    expect(registeredBackendPath('/v1/assets', 'POST')).toBe(true);
    expect(registeredBackendPath('/v1/assets', 'GET')).toBe(true);
    expect(registeredBackendPath('/v1/assets/upload', 'POST')).toBe(false);
    expect(registeredBackendPath('/v1/assets/list', 'GET')).toBe(false);
    let proxiedUrl = '';
    const forwarder = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.example' },
      transport: async () => undefined,
      request: async (url, init) => {
        proxiedUrl = String(url);
        expect(init?.headers && new Headers(init.headers).get('content-type')).toMatch(
          /^multipart\/form-data;/i,
        );
        return Response.json(uploadedPng, { status: 200 });
      },
    });
    const proxyExact4MiB = await forwarder(
      new Request('https://opengen.example/v1/assets', {
        method: 'POST',
        headers: { 'content-type': exact4MiBForm.contentType, authorization: `Bearer ${tokenA}` },
        body: new Uint8Array(exact4MiBForm.body),
      }),
      '/v1/assets',
    );
    expect(proxyExact4MiB.status).toBe(200);
    expect(proxiedUrl).toBe('https://backend.example/v1/assets');

    const proxyOverLimitPng = sizedPngBuffer(4 * 1024 * 1024 + 64 * 1024 + 32);
    const proxyOverLimitForm = buildMultipart([
      { name: 'file', filename: 'over.png', contentType: 'image/png', data: proxyOverLimitPng },
    ]);
    const proxyTooLarge = await forwarder(
      new Request('https://opengen.example/v1/assets', {
        method: 'POST',
        headers: {
          'content-type': proxyOverLimitForm.contentType,
          authorization: `Bearer ${tokenA}`,
        },
        body: new Uint8Array(proxyOverLimitForm.body),
      }),
      '/v1/assets',
    );
    expect(proxyTooLarge.status).toBe(413);
    expect((await proxyTooLarge.json()).error).toMatch(/POST \/v1\/assets/);

    // GET /v1/assets?key=... inspects a single asset!
    const singleGet = await app.inject({
      method: 'GET',
      url: `/v1/assets?key=${encodeURIComponent(uploadedPng.assetKey)}`,
      headers: { authorization: `Bearer ${readOnlyA}` },
    });
    expect(singleGet.statusCode).toBe(200);
    expect(singleGet.json()).toEqual(uploadedPng);

    // Unified GET /v1/assets (without key) pagination + mediaTypePrefix filtering + workspace isolation!
    const page1 = await app.inject({
      method: 'GET',
      url: '/v1/assets?limit=2',
      headers: { authorization: `Bearer ${readOnlyA}` },
    });
    expect(page1.statusCode).toBe(200);
    expect(page1.headers['cache-control']).toBe('no-store');
    const body1 = page1.json() as { items: OwnedAssetView[]; nextCursor: string | null };
    expect(body1.items).toHaveLength(2);
    expect(body1.nextCursor).toBeTruthy();
    expect(
      compile(
        (
          spec.paths['/v1/assets']!.get as {
            responses: {
              200: { content: { 'application/json': { schema: Record<string, unknown> } } };
            };
          }
        ).responses[200].content['application/json'].schema,
      )(body1),
    ).toBe(true);

    // OpenAPI /v1/assets multipart schema strictly disallows extra properties.
    const uploadReqSchema = (
      spec.paths['/v1/assets']!.post as {
        requestBody: {
          content: { 'multipart/form-data': { schema: Record<string, unknown> } };
        };
      }
    ).requestBody.content['multipart/form-data'].schema;
    expect(uploadReqSchema.additionalProperties).toBe(false);

    const page2 = await app.inject({
      method: 'GET',
      url: `/v1/assets?limit=2&cursor=${encodeURIComponent(body1.nextCursor!)}`,
      headers: { authorization: `Bearer ${readOnlyA}` },
    });
    expect(page2.statusCode).toBe(200);
    const body2 = page2.json() as { items: OwnedAssetView[]; nextCursor: string | null };
    expect(body2.items).toHaveLength(1);
    const uploadedMp4Key = (upMp4.json() as OwnedAssetView).assetKey;
    const uploadedWavKey = (upWav.json() as OwnedAssetView).assetKey;
    const combinedKeys = [...body1.items, ...body2.items].map((a) => a.assetKey);
    expect(combinedKeys).toHaveLength(3);
    expect([...combinedKeys].sort()).toEqual(
      [uploadedPng.assetKey, uploadedMp4Key, uploadedWavKey].sort(),
    );
    expect(combinedKeys).not.toContain((upB.json() as OwnedAssetView).assetKey);

    // Cross-workspace cursor rejected with 400.
    const crossCursor = await app.inject({
      method: 'GET',
      url: `/v1/assets?cursor=${encodeURIComponent(body1.nextCursor!)}`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(crossCursor.statusCode).toBe(400);

    // mediaTypePrefix filter works cleanly.
    const audioOnly = await app.inject({
      method: 'GET',
      url: '/v1/assets?mediaTypePrefix=audio%2F',
      headers: { authorization: `Bearer ${readOnlyA}` },
    });
    expect(audioOnly.statusCode).toBe(200);
    const audioItems = (audioOnly.json() as { items: OwnedAssetView[] }).items;
    expect(audioItems.length).toBeGreaterThanOrEqual(1);
    expect(audioItems.every((a) => a.mediaType?.startsWith('audio/'))).toBe(true);

    // SDK & CLI parity for listAssets (non-vacuous assertions + strict empty-value CLI validation).
    await app.listen({ host: '127.0.0.1', port: 0 });
    const sdk = new OpenGen({ baseUrl: app.listeningOrigin, apiKey: readOnlyA });
    const sdkList = await sdk.listAssets({ mediaTypePrefix: 'video/' });
    expect(sdkList.items.length).toBeGreaterThanOrEqual(1);
    expect(sdkList.items.map((a) => a.assetKey)).toContain(uploadedMp4Key);
    expect(sdkList.items.every((a) => a.mediaType === 'video/mp4')).toBe(true);
    const cliList = (await runCommand(
      ['assets', 'list', '--media-type-prefix', 'image/', '--limit', '10'],
      { client: sdk },
    )) as { items: OwnedAssetView[] };
    expect(cliList.items.length).toBeGreaterThanOrEqual(1);
    expect(cliList.items.map((a) => a.assetKey)).toContain(uploadedPng.assetKey);
    expect(cliList.items.every((a) => a.mediaType?.startsWith('image/'))).toBe(true);
    await expect(runCommand(['assets', 'list', '--state', ''], { client: sdk })).rejects.toThrow(
      /--state/,
    );
    await expect(
      runCommand(['assets', 'list', '--media-type-prefix', ''], { client: sdk }),
    ).rejects.toThrow(/--media-type-prefix/);
    await expect(runCommand(['assets', 'list', '--cursor', ''], { client: sdk })).rejects.toThrow(
      /--cursor/,
    );
  });

  it('purges archived outputs on DELETE /v1/generations/:id/outputs, invalidates /media/:token immediately (410), and preserves audit & ledger rows', async () => {
    const app = await startApp();
    const tokenA = await createScopedKey('ws-a', ['read', 'generate']);
    const readOnlyA = await createScopedKey('ws-a', ['read']);
    const tokenB = await createScopedKey('ws-b', ['read', 'generate']);

    // Submit and complete a generation with archived owned PNG output.
    const submitRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'purge-job-1' },
      payload: sampleImageRequest,
    });
    expect(submitRes.statusCode).toBe(202);
    const jobId = submitRes.json().id as string;

    // Non-terminal purge rejected with 409.
    const earlyPurge = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${jobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(earlyPurge.statusCode).toBe(409);

    // Drive worker through submit -> poll -> delivery archival.
    expect(await engine.workOnce()).toBe(true); // submit -> running
    expect(await engine.workOnce()).toBe(true); // poll -> succeeded
    await engine.recoverDeliveryOnce(); // archive output receipt -> available

    const readyJobRes = await app.inject({
      method: 'GET',
      url: `/v1/generations/${jobId}`,
      headers: { authorization: `Bearer ${readOnlyA}` },
    });
    expect(readyJobRes.statusCode).toBe(200);
    const readyJob = readyJobRes.json();
    expect(readyJob.status).toBe('succeeded');
    expect(readyJob.deliveryStatus).toBe('available');
    expect(readyJob.outputs).toHaveLength(1);
    const mediaPath = new URL(readyJob.outputs[0].url).pathname;
    expect(mediaPath.startsWith('/media/v1.')).toBe(true);

    // Before purge: /media/:token serves 200 PNG bytes on GET and 200 on HEAD.
    const beforeGet = await app.inject({ method: 'GET', url: mediaPath });
    expect(beforeGet.statusCode).toBe(200);
    expect(beforeGet.headers['content-type']).toBe('image/png');
    const beforeHead = await app.inject({ method: 'HEAD', url: mediaPath });
    expect(beforeHead.statusCode).toBe(200);

    // Capture ledger snapshot before purge.
    const ledgerBefore = (
      await pool.query(
        'SELECT id,kind,amount_micros,available_delta_micros,reserved_delta_micros FROM mr_ledger WHERE job_id=$1 ORDER BY created_at,id',
        [jobId],
      )
    ).rows;
    expect(ledgerBefore.length).toBeGreaterThanOrEqual(2);

    // Read-only key cannot purge; foreign workspace gets 404.
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/v1/generations/${jobId}/outputs`,
          headers: { authorization: `Bearer ${readOnlyA}` },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/v1/generations/${jobId}/outputs`,
          headers: { authorization: `Bearer ${tokenB}` },
        })
      ).statusCode,
    ).toBe(404);

    // Purge outputs with generate scope (deletes both staged source & archived object under outputs/<jobId>/).
    const purgeRes = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${jobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(purgeRes.statusCode).toBe(200);
    const purged = purgeRes.json();
    expect(purged).toMatchObject({
      jobId,
      deliveryStatus: 'expired',
      deletedCount: 2,
    });
    expect(Number.isFinite(Date.parse(purged.outputsPurgedAt))).toBe(true);
    // Confirm zero objects remain under outputs/<jobId>/ in private storage.
    expect(await storage.deleteJobOutputs(jobId)).toBe(0);
    expect(
      compile(
        (
          spec.paths['/v1/generations/{id}/outputs']!.delete as {
            responses: {
              200: { content: { 'application/json': { schema: Record<string, unknown> } } };
            };
          }
        ).responses[200].content['application/json'].schema,
      )(purged),
    ).toBe(true);

    // Immediately after purge: /media/:token (GET & HEAD, even a fresh minted video token for this job!) returns 410 Gone!
    const afterGet = await app.inject({ method: 'GET', url: mediaPath });
    expect(afterGet.statusCode).toBe(410);
    expect(afterGet.json().error.code).toBe('media_outputs_purged');
    const afterHead = await app.inject({ method: 'HEAD', url: mediaPath });
    expect(afterHead.statusCode).toBe(410);

    // Even a video token (which would otherwise 302 redirect) returns 410 Gone immediately!
    const videoTok = createMediaCapabilityToken({
      key: `outputs/${jobId}/${randomUUID()}.mp4`,
      mediaType: 'video/mp4',
      secret: mediaSecret,
      expiresInSeconds: 600,
    });
    const afterVideoGet = await app.inject({ method: 'GET', url: `/media/${videoTok.token}` });
    expect(afterVideoGet.statusCode).toBe(410);

    // Job audit & financial ledger rows remain completely immutable; outputs are empty and deliveryStatus is expired.
    const afterJob = (
      await app.inject({
        method: 'GET',
        url: `/v1/generations/${jobId}`,
        headers: { authorization: `Bearer ${readOnlyA}` },
      })
    ).json();
    expect(afterJob.status).toBe('succeeded');
    expect(afterJob.deliveryStatus).toBe('expired');
    expect(afterJob.outputs).toEqual([]);
    expect(afterJob.outputsPurgedAt).toBe(purged.outputsPurgedAt);
    expect(afterJob.settledMicros).toBe(5_900);

    const ledgerAfter = (
      await pool.query(
        'SELECT id,kind,amount_micros,available_delta_micros,reserved_delta_micros FROM mr_ledger WHERE job_id=$1 ORDER BY created_at,id',
        [jobId],
      )
    ).rows;
    expect(ledgerAfter).toEqual(ledgerBefore);

    // Repeat purge is idempotent (via SDK / CLI too!), and CLI rejects extra positional IDs cleanly.
    await app.listen({ host: '127.0.0.1', port: 0 });
    const sdk = new OpenGen({ baseUrl: app.listeningOrigin, apiKey: tokenA });
    await expect(
      runCommand(['job', 'purge-outputs', jobId, randomUUID()], { client: sdk }),
    ).rejects.toThrow(/purge-outputs/);
    const repeat = await runCommand(['job', 'purge-outputs', jobId], { client: sdk });
    expect(repeat).toEqual({
      jobId,
      deliveryStatus: 'expired',
      outputsPurgedAt: purged.outputsPurgedAt,
      deletedCount: 0,
    });

    // Active-delivery race guard: refuse 409 output_delivery_in_progress when a receipt holds an active lease,
    // and expire unleased pending receipts BEFORE storage delete so recoverDeliveryOnce() never archives post-purge.
    const pendingSubmit = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'purge-pending-race-1' },
      payload: sampleImageRequest,
    });
    expect(pendingSubmit.statusCode).toBe(202);
    const pendingJobId = pendingSubmit.json().id as string;
    expect(await engine.workOnce()).toBe(true); // submit -> running
    expect(await engine.workOnce()).toBe(true); // poll -> succeeded (receipt is still 'pending')

    // Simulate an in-flight delivery worker lease on the pending receipt.
    await pool.query(
      `UPDATE mr_output_receipts SET lease_token=$2,lease_until=now()+interval '5 minutes'
       WHERE workspace_id='ws-a' AND job_id=$1 AND state='pending'`,
      [pendingJobId, randomUUID()],
    );
    const leasedPurge = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${pendingJobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(leasedPurge.statusCode).toBe(409);
    expect(leasedPurge.json().error.code).toBe('output_delivery_in_progress');
    expect(
      (
        await pool.query<{ state: string }>(
          'SELECT state FROM mr_output_receipts WHERE workspace_id=$1 AND job_id=$2',
          ['ws-a', pendingJobId],
        )
      ).rows[0]?.state,
    ).toBe('pending');

    // Clear the active lease (receipt still pending) -> purge succeeds, expires receipt first, and recovery skips it.
    await pool.query(
      'UPDATE mr_output_receipts SET lease_token=NULL,lease_until=NULL WHERE workspace_id=$1 AND job_id=$2',
      ['ws-a', pendingJobId],
    );
    const unleasedPurge = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${pendingJobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(unleasedPurge.statusCode).toBe(200);
    expect(unleasedPurge.json()).toMatchObject({
      jobId: pendingJobId,
      deliveryStatus: 'expired',
    });
    expect(await engine.recoverDeliveryOnce()).toBe(false);
    expect(await storage.deleteJobOutputs(pendingJobId)).toBe(0);
    expect(
      (
        await pool.query<{ state: string; error_code: string | null }>(
          'SELECT state,error_code FROM mr_output_receipts WHERE workspace_id=$1 AND job_id=$2',
          ['ws-a', pendingJobId],
        )
      ).rows[0],
    ).toEqual({ state: 'expired', error_code: 'outputs_purged' });

    // Repeat DELETE /v1/generations/:id/outputs sweeps any stray object left under outputs/<jobId>/
    // (e.g. if a late worker crashed right after putIfAbsent before compensating delete).
    await privateOutputFixture(storage, pendingJobId, 'image/png');
    const sweepRepeat = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${pendingJobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(sweepRepeat.statusCode).toBe(200);
    expect(sweepRepeat.json()).toMatchObject({
      jobId: pendingJobId,
      deliveryStatus: 'expired',
      deletedCount: 1,
    });
    const cleanRepeat = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${pendingJobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(cleanRepeat.statusCode).toBe(200);
    expect(cleanRepeat.json().deletedCount).toBe(0);
    expect(await storage.deleteJobOutputs(pendingJobId)).toBe(0);

    // Pending settlement guard: managed succeeded job with settled_micros IS NULL MUST refuse purge
    // (409 output_purge_pending_settlement) without expiring receipts so delivery-verified settlement completes.
    const unsettledSubmit = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': randomUUID() },
      payload: {
        ...sampleImageRequest,
        input: {
          ...sampleImageRequest.input,
          prompt: 'PENDING_SETTLE lighthouse awaiting billing',
        },
      },
    });
    expect(unsettledSubmit.statusCode).toBe(202);
    const unsettledJobId = unsettledSubmit.json().id as string;
    expect(await engine.workOnce()).toBe(true); // submit -> running
    expect(await engine.workOnce()).toBe(true); // poll -> succeeded, settled_micros still NULL

    const beforeSettleRow = (
      await pool.query<{ status: string; settled_micros: string | null; delivery_status: string }>(
        'SELECT status,settled_micros,delivery_status FROM mr_jobs WHERE id=$1',
        [unsettledJobId],
      )
    ).rows[0]!;
    expect(beforeSettleRow).toMatchObject({
      status: 'succeeded',
      settled_micros: null,
      delivery_status: 'pending',
    });

    const blockedSettlePurge = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${unsettledJobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(blockedSettlePurge.statusCode).toBe(409);
    expect(blockedSettlePurge.json().error.code).toBe('output_purge_pending_settlement');
    // Receipt and job remain completely untouched so recoverDeliveryOnce() can archive and settle!
    expect(
      (
        await pool.query<{ state: string }>(
          'SELECT state FROM mr_output_receipts WHERE workspace_id=$1 AND job_id=$2',
          ['ws-a', unsettledJobId],
        )
      ).rows[0]?.state,
    ).toBe('pending');
    expect(
      (
        await pool.query<{ outputs_purged_at: Date | null }>(
          'SELECT outputs_purged_at FROM mr_jobs WHERE id=$1',
          [unsettledJobId],
        )
      ).rows[0]?.outputs_purged_at,
    ).toBeNull();

    // Once delivery completes and settles the job via verified-delivery listed price, purge succeeds cleanly!
    await engine.recoverDeliveryOnce();
    const afterSettleRow = (
      await pool.query<{ settled_micros: string | null; delivery_status: string }>(
        'SELECT settled_micros,delivery_status FROM mr_jobs WHERE id=$1',
        [unsettledJobId],
      )
    ).rows[0]!;
    expect(afterSettleRow.settled_micros).not.toBeNull();
    expect(afterSettleRow.delivery_status).toBe('available');
    const settledPurge = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${unsettledJobId}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(settledPurge.statusCode).toBe(200);
    expect(settledPurge.json()).toMatchObject({
      jobId: unsettledJobId,
      deliveryStatus: 'expired',
    });
    expect(settledPurge.json().deletedCount).toBeGreaterThanOrEqual(1);

    // BYOK succeeded job purges cleanly even when settled_micros is null AND when requested via UPPERCASE UUID!
    const byokJobId = randomUUID();
    const byokOut = await privateOutputFixture(storage, byokJobId, 'image/png');
    await pool.query(
      `INSERT INTO mr_jobs(id,workspace_id,idempotency_key,request_hash,input,route_snapshot,deployment_snapshot,status,delivery_status,reserved_micros,settled_micros,outputs,attempt_count)
       VALUES($1,'ws-a',$2,$3,$4,$5,$6,'succeeded','available',0,NULL,$7,1)`,
      [
        byokJobId,
        `byok-purge-${byokJobId}`,
        createHash('sha256').update(byokJobId).digest('hex'),
        JSON.stringify({ ...sampleImageRequest, billing: 'byok' }),
        JSON.stringify({ id: sampleImageRequest.routeId }),
        JSON.stringify({ id: 'openai-undisclosed' }),
        JSON.stringify([byokOut]),
      ],
    );
    const byokPurge = await app.inject({
      method: 'DELETE',
      url: `/v1/generations/${byokJobId.toUpperCase()}/outputs`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(byokPurge.statusCode).toBe(200);
    expect(byokPurge.json()).toMatchObject({
      jobId: byokJobId.toLowerCase(),
      deliveryStatus: 'expired',
      deletedCount: 1,
    });
    expect(await storage.deleteJobOutputs(byokJobId)).toBe(0);
  });

  it('exposes fal-style 4-tier MCP upload tools (incl. _meta["openai/fileParams"], 64 KiB cap) and read-only assets_list with clean draft-07 schemas', async () => {
    const app = await startApp();
    const tokenFull = await createScopedKey('ws-a', ['read', 'generate']);
    const tokenRead = await createScopedKey('ws-a', ['read']);
    await app.listen({ host: '127.0.0.1', port: 0 });

    const fullClient = new Client({ name: 'phase3-mcp-full', version: '1.0.0' });
    const roClient = new Client({ name: 'phase3-mcp-ro', version: '1.0.0' });
    try {
      await fullClient.connect(
        new StreamableHTTPClientTransport(new URL('/mcp', app.listeningOrigin), {
          requestInit: { headers: { authorization: `Bearer ${tokenFull}` } },
        }),
      );
      await roClient.connect(
        new StreamableHTTPClientTransport(new URL('/mcp/readonly', app.listeningOrigin), {
          requestInit: { headers: { authorization: `Bearer ${tokenRead}` } },
        }),
      );

      const fullTools = (await fullClient.listTools()).tools;
      const roTools = (await roClient.listTools()).tools;

      // Every single tool schema on both endpoints must be draft-07 clean (zero propertyNames/anyOf/oneOf/allOf).
      for (const tool of [...fullTools, ...roTools]) {
        const serialized = JSON.stringify(tool.inputSchema);
        expect(serialized, `${tool.name} schema`).not.toContain('propertyNames');
        expect(serialized, `${tool.name} schema`).not.toContain('anyOf');
        expect(serialized, `${tool.name} schema`).not.toContain('oneOf');
        expect(serialized, `${tool.name} schema`).not.toContain('allOf');
      }

      // assets_list is read-only and exposed on BOTH /mcp and /mcp/readonly.
      expect(fullTools.find((t) => t.name === 'assets_list')?.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });
      expect(roTools.find((t) => t.name === 'assets_list')?.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });

      // Write upload tools are on /mcp ONLY, never on /mcp/readonly.
      for (const writeUploadTool of ['upload_asset', 'upload_attachment']) {
        expect(fullTools.map((t) => t.name)).toContain(writeUploadTool);
        expect(roTools.map((t) => t.name)).not.toContain(writeUploadTool);
      }

      // Tier 3: upload_attachment declares _meta['openai/fileParams'] = ['file'].
      const attachmentTool = fullTools.find((t) => t.name === 'upload_attachment')!;
      expect(attachmentTool._meta).toEqual({ 'openai/fileParams': ['file'] });

      // Tier 3 execution routes strictly through SSRF-safe assets.import (matching ChatGPT Apps SDK file schema).
      const attachOk = await fullClient.callTool({
        name: 'upload_attachment',
        arguments: {
          file: {
            download_url: 'https://files.oaiusercontent.example/attachments/cat.png',
            file_id: 'file-abc123',
            mime_type: 'image/png',
            file_name: 'cat.png',
          },
          type: 'image',
          idempotencyKey: 'mcp-attach-1',
        },
      });
      expect(attachOk.isError).not.toBe(true);
      expect(importedUrls).toContain('https://files.oaiusercontent.example/attachments/cat.png');
      expect((attachOk.structuredContent as OwnedAssetView).state).toBe('ready');

      // Missing required file_id is rejected by upload_attachment input schema.
      const attachMissingId = await fullClient.callTool({
        name: 'upload_attachment',
        arguments: {
          file: {
            download_url: 'https://files.oaiusercontent.example/attachments/cat.png',
          },
          type: 'image',
          idempotencyKey: randomUUID(),
        },
      });
      expect(attachMissingId.isError).toBe(true);

      // Tier 3 SSRF guard: private download_url is rejected by REAL production readPublicInput + webhookResolve!
      const attachSsrf = await fullClient.callTool({
        name: 'upload_attachment',
        arguments: {
          file: {
            download_url: 'https://private.example.invalid/internal.png',
            file_id: 'file-ssrf-1',
          },
          type: 'image',
          idempotencyKey: 'mcp-attach-ssrf',
        },
      });
      expect(attachSsrf.isError).toBe(true);

      // Tier 2: upload_asset(source="presign_prepare") -> stage bytes -> upload_asset(source="presign_complete").
      const prepRes = await fullClient.callTool({
        name: 'upload_asset',
        arguments: { source: 'presign_prepare', mediaType: 'image/png', size: validPng.length },
      });
      expect(prepRes.isError).not.toBe(true);
      const prepared = prepRes.structuredContent as { key: string; uploadUrl: string };
      expect(prepared.key).toMatch(/^inputs\/ws-a\//);
      const stagedRow = (
        await pool.query('SELECT upload_key FROM mr_owned_assets WHERE asset_key=$1', [
          prepared.key,
        ])
      ).rows[0];
      await storage.writeInput('ws-a', stagedRow.upload_key, validPng, 'image/png');
      const completeRes = await fullClient.callTool({
        name: 'upload_asset',
        arguments: { source: 'presign_complete', key: prepared.key },
      });
      expect(completeRes.isError).not.toBe(true);
      expect((completeRes.structuredContent as OwnedAssetView).state).toBe('ready');

      // Tier 4: upload_asset(source="base64") succeeds <= 64 KiB and rejects > 64 KiB (65,537 bytes).
      const inlineOk = await fullClient.callTool({
        name: 'upload_asset',
        arguments: {
          source: 'base64',
          mediaType: 'image/png',
          dataBase64: validPng.toString('base64'),
          idempotencyKey: 'mcp-inline-ok',
        },
      });
      expect(inlineOk.isError).not.toBe(true);
      const inlineAsset = inlineOk.structuredContent as OwnedAssetView;
      expect(inlineAsset.state).toBe('ready');
      expect(inlineAsset.byteLength).toBe(validPng.length);

      const oversizedInline = sizedPngBuffer(65_537);
      expect(oversizedInline.byteLength).toBeGreaterThan(65_536);
      const inlineTooLarge = await fullClient.callTool({
        name: 'upload_asset',
        arguments: {
          source: 'base64',
          mediaType: 'image/png',
          dataBase64: oversizedInline.toString('base64'),
          idempotencyKey: 'mcp-inline-oversized',
        },
      });
      expect(inlineTooLarge.isError).toBe(true);
      expect(JSON.stringify(inlineTooLarge.structuredContent)).toContain('upload_too_large');

      // Read-only assets_list works on /mcp/readonly!
      const listedRo = await roClient.callTool({
        name: 'assets_list',
        arguments: { mediaTypePrefix: 'image/', limit: 20 },
      });
      expect(listedRo.isError).not.toBe(true);
      const roItems = (listedRo.structuredContent as { items: OwnedAssetView[] }).items;
      expect(roItems.some((a) => a.assetKey === inlineAsset.assetKey)).toBe(true);
    } finally {
      await fullClient.close();
      await roClient.close();
    }
  });

  it('publishes Ed25519 JWKS, verifies signatures across key rotation, rejects SSRF webhookUrl & idempotency conflicts, delivers granular ad-hoc events with backoff, and soft-deletes subscriptions', async () => {
    const app = await startApp();
    const tokenA = await createScopedKey('ws-a', ['read', 'generate', 'webhooks:write']);

    // 1. Unauthenticated GET & OPTIONS /.well-known/webhook-jwks.json with public caching & CORS.
    const jwksRes = await app.inject({ method: 'GET', url: '/.well-known/webhook-jwks.json' });
    expect(jwksRes.statusCode).toBe(200);
    expect(jwksRes.headers['cache-control']).toBe('public, max-age=3600');
    expect(jwksRes.headers['access-control-allow-origin']).toBe('*');
    const jwks = jwksRes.json();
    expect(jwks.keys).toHaveLength(2);
    expect(jwks.keys.map((k: { kid: string }) => k.kid)).toEqual([keyV2.kid, keyV1.kid]);
    // Never expose private key component `d`!
    expect(JSON.stringify(jwks)).not.toContain('"d"');
    expect(
      compile(
        (
          spec.paths['/.well-known/webhook-jwks.json']!.get as {
            responses: {
              200: { content: { 'application/json': { schema: Record<string, unknown> } } };
            };
          }
        ).responses[200].content['application/json'].schema,
      )(jwks),
    ).toBe(true);

    const optRes = await app.inject({ method: 'OPTIONS', url: '/.well-known/webhook-jwks.json' });
    expect(optRes.statusCode).toBe(204);
    expect(optRes.headers['access-control-allow-origin']).toBe('*');

    // Proxy forwarding preserves CORS + Cache-Control on /.well-known/webhook-jwks.json.
    expect(registeredBackendPath('/.well-known/webhook-jwks.json', 'GET')).toBe(true);
    expect(registeredBackendPath('/.well-known/webhook-jwks.json', 'OPTIONS')).toBe(true);
    const jwksForwarder = createForwarder({
      env: { MEDIA_ROUTER_API_URL: 'https://backend.example' },
      transport: async () => undefined,
      request: async () =>
        new Response(JSON.stringify(jwks), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'public, max-age=3600',
            'access-control-allow-origin': '*',
          },
        }),
    });
    const proxiedJwks = await jwksForwarder(
      new Request('https://opengen.example/.well-known/webhook-jwks.json'),
      '/.well-known/webhook-jwks.json',
    );
    expect(proxiedJwks.status).toBe(200);
    expect(proxiedJwks.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(proxiedJwks.headers.get('access-control-allow-origin')).toBe('*');

    // Verify env key loading (OPENGEN_WEBHOOK_SIGNING_KEYS_JSON) + key rotation roundtrip.
    const envRing = loadWebhookKeyRingFromEnv({
      OPENGEN_WEBHOOK_SIGNING_KEYS_JSON: JSON.stringify([
        {
          kid: keyV2.kid,
          privateKeyPem: keyV2.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
          active: true,
        },
        keyV1.publicJwk,
      ]),
    });
    expect(envRing.signingKey?.kid).toBe(keyV2.kid);
    expect(envRing.toJwks().keys).toHaveLength(2);
    const rotatedHeaders = signAdHocWebhook(keyV1, {
      requestId: 'req-rotated-1',
      workspaceId: 'ws-a',
      rawBody: '{"ok":true}',
    });
    expect(
      verifyAdHocWebhookSignature({
        headers: rotatedHeaders as unknown as Record<string, string>,
        rawBody: '{"ok":true}',
        jwks: envRing.toJwks(),
      }),
    ).toEqual({ ok: true, kid: keyV1.kid });

    // 2. SSRF rejection at admission on private/loopback/link-local/mixed/non-HTTPS webhookUrl!
    for (const blockedUrl of [
      'http://hooks.example.com/callback',
      'https://127.0.0.1/callback',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.5/callback',
      'https://localhost/callback',
      'https://private.example.invalid/callback',
      'https://metadata.example.invalid/callback',
      'https://mixed.example.invalid/callback',
      'https://user:pass@hooks.example.com/callback',
      'https://hooks.example.com:8443/callback',
    ]) {
      const blocked = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: `Bearer ${tokenA}`,
          'idempotency-key': `ssrf-${randomUUID()}`,
        },
        payload: { ...sampleImageRequest, webhookUrl: blockedUrl },
      });
      expect(blocked.statusCode, blockedUrl).toBe(400);
    }

    // webhookEvents without webhookUrl rejected with 400.
    const orphanEvents = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'orphan-events-1' },
      payload: { ...sampleImageRequest, webhookEvents: ['generation.completed'] },
    });
    expect(orphanEvents.statusCode).toBe(400);

    // 3. Submit job with public webhookUrl + granular events; verify request_hash protects webhookUrl/webhookEvents!
    const hookUrl = 'https://hooks.example.com/opengen';
    const submitOk = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'wh-job-1' },
      payload: {
        ...sampleImageRequest,
        webhookUrl: hookUrl,
        webhookEvents: ['generation.started', 'generation.completed', 'generation.delivery_ready'],
      },
    });
    expect(submitOk.statusCode).toBe(202);
    const job1Id = submitOk.json().id as string;

    // Changing webhookUrl under same Idempotency-Key -> 409 idempotency_conflict!
    const hashConflict = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'wh-job-1' },
      payload: {
        ...sampleImageRequest,
        webhookUrl: 'https://hooks.example.com/other',
        webhookEvents: ['generation.started', 'generation.completed', 'generation.delivery_ready'],
      },
    });
    expect(hashConflict.statusCode).toBe(409);

    // Drive job1 through started -> completed -> delivery_ready and verify Ed25519 delivery + retry backoff!
    // Also verify envelope-level validation issue field is `webhookEvents` (not `input.webhookEvents`).
    const missingUrlInput = {
      ...sampleImageRequest,
      webhookEvents: ['generation.completed' as const],
    };
    const missingUrlIssues = validateGenerationInput(missingUrlInput);
    expect(missingUrlIssues).toEqual([
      expect.objectContaining({
        code: 'incompatible_combination',
        field: 'webhookEvents',
      }),
    ]);
    const missingUrlSchemaResult = generationSchema.safeParse(missingUrlInput);
    expect(missingUrlSchemaResult.success).toBe(false);
    if (!missingUrlSchemaResult.success) {
      expect(missingUrlSchemaResult.error.issues[0]?.path).toEqual(['webhookEvents']);
    }

    let attemptNum = 0;
    webhookResponder = async () => {
      attemptNum += 1;
      return { statusCode: attemptNum === 1 ? 503 : 204 };
    };
    expect(await engine.workOnce()).toBe(true); // running -> generation.started
    const beforeAttemptMs = Date.now();
    expect(await engine.events.workOnce()).toBe(true); // attempt 1 -> 503 retryable
    expect(webhookRequests).toHaveLength(1);
    const firstDeliveries = await engine.events.jobWebhookDeliveries('ws-a', job1Id);
    expect(firstDeliveries[0]).toMatchObject({
      event_type: 'generation.started',
      status: 'pending',
      attempt_count: 1,
      last_status_code: 503,
      last_error_code: 'http_rejected',
    });
    // Backoff MUST schedule next_attempt_at strictly in the future before manual test advancement.
    expect(new Date(firstDeliveries[0]!.next_attempt_at).getTime()).toBeGreaterThan(
      beforeAttemptMs,
    );

    // Advance next_attempt_at so retry runs immediately, then complete job + delivery.
    await pool.query('UPDATE mr_job_webhook_deliveries SET next_attempt_at=now() WHERE job_id=$1', [
      job1Id,
    ]);
    expect(await engine.events.workOnce()).toBe(true); // attempt 2 -> 204 delivered!

    expect(await engine.workOnce()).toBe(true); // succeeded -> generation.completed
    await engine.recoverDeliveryOnce(); // available -> generation.delivery_ready
    while (await engine.events.workOnce()) {
      // drain remaining deliveries
    }

    const deliveredEvents = webhookRequests.map((req) => ({
      req,
      parsed: JSON.parse(req.body) as { event: string; jobId: string; workspaceId: string },
    }));
    const eventNames = deliveredEvents.map((d) => d.parsed.event);
    expect(eventNames).toContain('generation.started');
    expect(eventNames).toContain('generation.completed');
    expect(eventNames).toContain('generation.delivery_ready');

    // Every single ad-hoc webhook verifies cleanly against public GET /.well-known/webhook-jwks.json!
    for (const { req, parsed } of deliveredEvents) {
      expect(req.headers['X-OpenGen-Webhook-Key-Id']).toBe(keyV2.kid);
      expect(req.headers['X-OpenGen-Webhook-Workspace-Id']).toBe('ws-a');
      expect(req.headers['X-OpenGen-Webhook-Request-Id']).toBeTruthy();
      expect(req.headers['X-OpenGen-Webhook-Timestamp']).toMatch(/^\d+$/);
      expect(req.headers['X-OpenGen-Webhook-Signature']).toMatch(/^[0-9a-f]{128}$/);
      expect(parsed.jobId).toBe(job1Id);
      expect(
        verifyAdHocWebhookSignature({
          headers: req.headers,
          rawBody: req.body,
          jwks,
        }),
      ).toEqual({ ok: true, kid: keyV2.kid });
      // Tampering with body fails verification!
      expect(
        verifyAdHocWebhookSignature({
          headers: req.headers,
          rawBody: req.body + ' ',
          jwks,
        }).ok,
      ).toBe(false);
    }

    // 4. Cancelled & failed jobs emit granular `generation.cancelled` and `generation.failed`!
    webhookRequests.length = 0;
    webhookResponder = async () => ({ statusCode: 204 });

    const cancelJobRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'wh-cancel-1' },
      payload: { ...sampleImageRequest, webhookUrl: hookUrl },
    });
    expect(cancelJobRes.statusCode).toBe(202);
    const cancelJobId = cancelJobRes.json().id as string;
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/v1/generations/${cancelJobId}/cancel`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(cancelRes.statusCode).toBe(200);
    while (await engine.events.workOnce()) {}
    expect(webhookRequests.map((r) => JSON.parse(r.body).event)).toEqual(['generation.cancelled']);

    webhookRequests.length = 0;
    const failJobRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'wh-fail-1' },
      payload: {
        ...sampleImageRequest,
        input: { ...sampleImageRequest.input, prompt: 'TRIGGER_FAIL synthetic failure' },
        webhookUrl: hookUrl,
      },
    });
    expect(failJobRes.statusCode).toBe(202);
    expect(await engine.workOnce()).toBe(true); // submit -> running
    expect(await engine.workOnce()).toBe(true); // poll -> failed
    while (await engine.events.workOnce()) {}
    expect(webhookRequests.map((r) => JSON.parse(r.body).event)).toEqual(['generation.failed']);

    // 4b. Retry exhaustion: 8 consecutive 503 responses transition ad-hoc delivery to status='dead'.
    webhookRequests.length = 0;
    webhookResponder = async () => ({ statusCode: 503 });
    const deadJobRes = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': 'wh-dead-1' },
      payload: { ...sampleImageRequest, webhookUrl: hookUrl },
    });
    expect(deadJobRes.statusCode).toBe(202);
    const deadJobId = deadJobRes.json().id as string;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/generations/${deadJobId}/cancel`,
          headers: { authorization: `Bearer ${tokenA}` },
        })
      ).statusCode,
    ).toBe(200);
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      await pool.query(
        'UPDATE mr_job_webhook_deliveries SET next_attempt_at=now() WHERE job_id=$1',
        [deadJobId],
      );
      expect(await engine.events.workOnce()).toBe(true);
    }
    expect(webhookRequests).toHaveLength(8);
    expect(await engine.events.workOnce()).toBe(false);
    const deadDeliveries = await engine.events.jobWebhookDeliveries('ws-a', deadJobId);
    expect(deadDeliveries).toHaveLength(1);
    expect(deadDeliveries[0]).toMatchObject({
      event_type: 'generation.cancelled',
      status: 'dead',
      attempt_count: 8,
      last_status_code: 503,
      last_error_code: 'http_rejected',
    });
    webhookResponder = async () => ({ statusCode: 204 });

    // 5. Legacy workspace /v1/webhooks CRUD routes are removed from HTTP & OpenAPI (replaced by per-request webhookUrl + JWKS).
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/webhooks',
          headers: { authorization: `Bearer ${tokenA}` },
          payload: {
            name: 'Granular workspace hook',
            url: 'https://hooks.example.com/workspace',
            eventTypes: ['generation.started'],
          },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/webhooks',
          headers: { authorization: `Bearer ${tokenA}` },
        })
      ).statusCode,
    ).toBe(404);
    expect(spec.paths['/v1/webhooks']).toBeUndefined();
    expect(spec.paths['/v1/webhooks/{id}']).toBeUndefined();
    expect(spec.paths['/v1/webhook-deliveries']).toBeUndefined();

    // 6. Explicitly deactivated (active: false) keys are NOT promoted to signingKey, while staying in JWKS.
    const pausedRing = createWebhookKeyRing([{ ...keyV1, active: false }]);
    expect(pausedRing.signingKey).toBeNull();
    expect(pausedRing.toJwks().keys.map((k) => k.kid)).toEqual([keyV1.kid]);
    const pausedEnvRing = loadWebhookKeyRingFromEnv({
      OPENGEN_WEBHOOK_SIGNING_KEYS_JSON: JSON.stringify([
        {
          kid: 'paused-env-key',
          privateKeyPem: keyV1.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
          active: false,
        },
      ]),
    });
    expect(pausedEnvRing.signingKey).toBeNull();
    expect(pausedEnvRing.toJwks().keys.map((k) => k.kid)).toEqual(['paused-env-key']);
    // Non-boolean `active` (e.g. string "false") MUST fail closed instead of coercing truthy to true!
    expect(() =>
      loadWebhookKeyRingFromEnv({
        OPENGEN_WEBHOOK_SIGNING_KEYS_JSON: JSON.stringify([
          {
            kid: 'bad-active-flag',
            privateKeyPem: keyV1.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
            active: 'false',
          },
        ]),
      }),
    ).toThrow(/boolean/i);

    // 7. Fail closed before reserving credits when webhookUrl is requested on an engine without a signing key.
    const unsignedEngine = createEngine({
      databaseUrl: 'postgres://pglite.invalid/opengen',
      pool,
      publicUrl: publicOrigin,
      mediaSigningSecret: mediaSecret,
      vaultKey,
      storage,
      providerEnv: {},
      pollIntervalMs: 0,
      webhookKeyRing: pausedRing,
      webhookResolve: async () => [{ address: '93.184.216.34', family: 4 }],
      adapters: [
        {
          id: 'openai',
          isConfigured: (route) => route.id === 'openai-undisclosed/openai-gpt-image-2',
          submit: async () => ({ upstreamId: 'never-reached' }),
          poll: async () => ({ status: 'running' }),
        },
      ],
    });
    const balanceBefore = Number(
      (
        await pool.query<{ available_micros: string }>(
          'SELECT available_micros FROM mr_workspaces WHERE id=$1',
          ['ws-a'],
        )
      ).rows[0]!.available_micros,
    );
    await expect(
      unsignedEngine.submit({
        workspaceId: 'ws-a',
        idempotencyKey: 'wh-unsigned-fail-closed',
        input: { ...sampleImageRequest, webhookUrl: 'https://hooks.example.com/unsigned' },
      }),
    ).rejects.toMatchObject({
      code: 'webhook_signing_not_configured',
      statusCode: 503,
    });
    const balanceAfter = Number(
      (
        await pool.query<{ available_micros: string }>(
          'SELECT available_micros FROM mr_workspaces WHERE id=$1',
          ['ws-a'],
        )
      ).rows[0]!.available_micros,
    );
    expect(balanceAfter).toBe(balanceBefore);

    // 8. Default sendPublicWebhook honors custom resolve with a single DNS lookup (no duplicate lookup).
    const resolveCalls: string[] = [];
    const defaultSenderStore = new EventStore(pool, {
      vaultKey,
      keyRing: createWebhookKeyRing([{ ...keyV2, active: true }]),
      resolve: async (hostname) => {
        resolveCalls.push(hostname);
        return [{ address: '127.0.0.1', family: 4 }];
      },
    });
    const dedupeSingleDns = `single-dns-${randomUUID()}`;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const enqueued = await defaultSenderStore.enqueueJobWebhook(c, {
        jobId: job1Id,
        workspaceId: 'ws-a',
        eventType: 'generation.completed',
        dedupeKey: dedupeSingleDns,
        webhookUrl: 'https://single-dns-check.example/hook',
        payload: { jobId: job1Id, status: 'succeeded' },
      });
      expect(enqueued).toBe(true);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
    expect(await defaultSenderStore.workJobWebhooksOnce()).toBe(true);
    expect(resolveCalls).toEqual(['single-dns-check.example']);
    const singleDnsRow = (
      await pool.query<{ last_error_code: string | null }>(
        'SELECT last_error_code FROM mr_job_webhook_deliveries WHERE dedupe_key=$1',
        [dedupeSingleDns],
      )
    ).rows[0];
    expect(singleDnsRow?.last_error_code).toBe('public_target_rejected');

    // 9. Retired workspace subscriptions: pre-existing active rows & pending deliveries never fire,
    // while per-job Ed25519 ad-hoc webhooks deliver normally without starvation.
    webhookRequests.length = 0;
    webhookResponder = async () => ({ statusCode: 204 });
    // Clear the single-dns failed retry row so only the retirement/delivery rows are due.
    await pool.query("UPDATE mr_job_webhook_deliveries SET status='dead' WHERE dedupe_key=$1", [
      dedupeSingleDns,
    ]);
    const retiredSubId = randomUUID();
    const retiredEventId = randomUUID();
    await pool.query(
      `INSERT INTO mr_webhook_subscriptions(id,workspace_id,name,url,event_types,secret_ciphertext,enabled)
       VALUES($1,'ws-a','Retired workspace hook','https://hooks.example.com/sub-backlog',$2,'ciphertext',true)`,
      [retiredSubId, JSON.stringify(['generation.started', 'generation.delivery_ready'])],
    );
    await pool.query(
      `INSERT INTO mr_events(id,workspace_id,type,dedupe_key,data)
       VALUES($1,'ws-a','generation.delivery_ready',$2,$3)`,
      [
        retiredEventId,
        randomUUID(),
        JSON.stringify({ jobId: job1Id, deliveryStatus: 'available' }),
      ],
    );
    await pool.query(
      `INSERT INTO mr_webhook_deliveries(id,event_id,subscription_id,status)
       VALUES($1,$2,$3,'pending')`,
      [randomUUID(), retiredEventId, retiredSubId],
    );

    const fairClient = await pool.connect();
    try {
      await fairClient.query('BEGIN');
      await engine.events.enqueue(fairClient, {
        workspaceId: 'ws-a',
        type: 'generation.delivery_ready',
        dedupeKey: randomUUID(),
        data: { jobId: job1Id, deliveryStatus: 'available' },
      });
      await engine.events.enqueueJobWebhook(fairClient, {
        jobId: job1Id,
        workspaceId: 'ws-a',
        eventType: 'generation.delivery_ready',
        dedupeKey: randomUUID(),
        webhookUrl: 'https://hooks.example.com/adhoc-unstarved',
        webhookEvents: ['generation.delivery_ready'],
        payload: { jobId: job1Id, deliveryStatus: 'available' },
      });
      await fairClient.query('COMMIT');
    } finally {
      fairClient.release();
    }
    expect(await engine.events.workOnce()).toBe(true);
    expect(webhookRequests.map((r) => r.url)).toEqual([
      'https://hooks.example.com/adhoc-unstarved',
    ]);
    // No second workOnce dispatch occurs for the retired legacy subscription.
    expect(await engine.events.workOnce()).toBe(false);

    // 10. Resuming an unresolved submission via reconcile(..., { action: 'resume' }) emits generation.started
    // exclusively to per-job ad-hoc webhooks (never to retired workspace subscriptions).
    webhookRequests.length = 0;
    const resumeSubmit = await app.inject({
      method: 'POST',
      url: '/v1/generations',
      headers: { authorization: `Bearer ${tokenA}`, 'idempotency-key': randomUUID() },
      payload: {
        ...sampleImageRequest,
        webhookUrl: 'https://hooks.example.com/resumed-adhoc',
        webhookEvents: ['generation.started', 'generation.completed'],
      },
    });
    expect(resumeSubmit.statusCode).toBe(202);
    const resumeJobId = resumeSubmit.json().id as string;
    await pool.query(
      `UPDATE mr_jobs SET status='submission-unknown',attempt_count=1,upstream_id=NULL WHERE id=$1`,
      [resumeJobId],
    );
    await pool.query(
      `INSERT INTO mr_attempts(id,job_id,number,route_id,deployment_id,state)
       VALUES($1,$2,1,$3,'openai-undisclosed','submission-unknown')`,
      [randomUUID(), resumeJobId, sampleImageRequest.routeId],
    );
    const resumed = await engine.reconcile('ws-a', resumeJobId, {
      action: 'resume',
      upstreamId: 'upstream-ok-resumed',
      reference: randomUUID(),
      note: 'Provider confirmed task acceptance.',
      evidenceUrl: 'https://status.example/proof',
    });
    expect(resumed.status).toBe('running');
    expect(await engine.events.workOnce()).toBe(true);
    expect(webhookRequests.map((r) => r.url)).toEqual(['https://hooks.example.com/resumed-adhoc']);
    expect(JSON.parse(webhookRequests[0]!.body).event).toBe('generation.started');
  });
});
