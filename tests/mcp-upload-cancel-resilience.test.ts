import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { createEngine, INLINE_UPLOAD_MAX_BYTES, type ProviderAdapter } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { normalizeInlineBase64Upload } from '../apps/server/src/mcp.js';
import { privateStorageFixture } from './helpers/private-storage.js';

function createSerializedPglitePool(pg: PGlite): Pool {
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
      const results = await pg.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const res = await pg.query(text, values);
    return {
      rows: res.rows,
      rowCount: res.rows.length || res.affectedRows || 0,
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

const PNG_1X1_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
const PNG_1X1_BYTES = Buffer.from(PNG_1X1_B64, 'base64');

describe('MCP upload_asset base64 normalization and strict size validation', () => {
  it('strips data URI prefixes, converts URL-safe alphabet, auto-pads missing =, and strictly enforces 64 KiB', () => {
    // 1. Standard data URI with whitespace
    const withDataUri = normalizeInlineBase64Upload(
      `  data:image/png;base64,${PNG_1X1_B64.slice(0, 20)}\n${PNG_1X1_B64.slice(20)}  `,
    );
    expect(withDataUri.ok).toBe(true);
    if (withDataUri.ok) expect(withDataUri.bytes.equals(PNG_1X1_BYTES)).toBe(true);

    // 2. Data URI with parameters
    const withParamUri = normalizeInlineBase64Upload(
      `data:image/png;charset=utf-8;base64,${PNG_1X1_B64}`,
    );
    expect(withParamUri.ok).toBe(true);
    if (withParamUri.ok) expect(withParamUri.bytes.equals(PNG_1X1_BYTES)).toBe(true);

    // 3. URL-safe (- and _) with missing '=' (length % 4 === 3)
    const urlSafeUnpadded3 = PNG_1X1_B64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(urlSafeUnpadded3.length % 4).toBe(3);
    expect(urlSafeUnpadded3).toContain('-');
    expect(urlSafeUnpadded3).toContain('_');
    const decoded3 = normalizeInlineBase64Upload(urlSafeUnpadded3);
    expect(decoded3.ok).toBe(true);
    if (decoded3.ok) expect(decoded3.bytes.equals(PNG_1X1_BYTES)).toBe(true);

    // 4. Unpadded with length % 4 === 2 (e.g. 1 byte -> 2 chars)
    const oneByte = Buffer.from([0xfb]); // standard "+w==", url-safe unpadded "-w"
    const urlSafeUnpadded2 = oneByte.toString('base64url');
    expect(urlSafeUnpadded2.length % 4).toBe(2);
    const decoded2 = normalizeInlineBase64Upload(urlSafeUnpadded2);
    expect(decoded2.ok).toBe(true);
    if (decoded2.ok) expect(decoded2.bytes.equals(oneByte)).toBe(true);

    // 5. Exact 64 KiB boundary succeeds (both padded and unpadded)
    const exactMax = Buffer.alloc(INLINE_UPLOAD_MAX_BYTES, 0x42);
    const exactRes = normalizeInlineBase64Upload(exactMax.toString('base64url'));
    expect(exactRes.ok).toBe(true);
    if (exactRes.ok) expect(exactRes.bytes.byteLength).toBe(INLINE_UPLOAD_MAX_BYTES);

    // 6. 64 KiB + 1 byte is strictly rejected as upload_too_large (even with data URI or unpadded)
    const overMax = Buffer.alloc(INLINE_UPLOAD_MAX_BYTES + 1, 0x42);
    expect(normalizeInlineBase64Upload(overMax.toString('base64'))).toEqual({
      ok: false,
      code: 'upload_too_large',
    });
    expect(normalizeInlineBase64Upload(overMax.toString('base64url'))).toEqual({
      ok: false,
      code: 'upload_too_large',
    });
    expect(
      normalizeInlineBase64Upload(`data:image/png;base64,${overMax.toString('base64')}`),
    ).toEqual({
      ok: false,
      code: 'upload_too_large',
    });

    // 7. Genuinely corrupt base64 inputs are strictly rejected as invalid_base64
    for (const bad of [
      '',
      '   ',
      'data:image/png;base64,   ',
      'data:image/png,not-base64',
      'A', // length % 4 === 1
      'AAAAA', // length % 4 === 1
      'AA=', // malformed partial padding
      'A==', // malformed padding
      '====',
      'AB=C',
      'not!valid@base64',
    ]) {
      expect(normalizeInlineBase64Upload(bad), `bad input: ${JSON.stringify(bad)}`).toEqual({
        ok: false,
        code: 'invalid_base64',
      });
    }
  });

  it('accepts data-URI & unpadded URL-safe base64 through real MCP upload_asset and rejects corrupt/oversized inputs', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const engine = createEngine({
      pool,
      publicUrl: 'https://opengen.example',
      vaultKey: '33'.repeat(32),
      storage,
      adapters: [],
      pollIntervalMs: 0,
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.example',
      apiToken: 'test-bootstrap',
      env: { NODE_ENV: 'test' },
    });
    try {
      await engine.initialize();
      const ws = `ws-upload-b64-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 0);
      const key = await engine.accounts.createKey(ws, {
        name: 'upload-test',
        scopes: ['read', 'generate'],
      });
      const mcpCall = async (args: Record<string, unknown>) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: `Bearer ${key.token}`,
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'upload_asset', arguments: args },
          },
        });
        expect(res.statusCode).toBe(200);
        return res.json().result as {
          isError?: boolean;
          structuredContent: Record<string, unknown>;
        };
      };

      const urlSafeDataUri = `data:image/png;base64,${PNG_1X1_B64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
      const okRes = await mcpCall({
        source: 'base64',
        mediaType: 'image/png',
        dataBase64: urlSafeDataUri,
        idempotencyKey: 'b64-norm-ok-1',
      });
      expect(okRes.isError).not.toBe(true);
      expect(okRes.structuredContent).toMatchObject({
        state: 'ready',
        mediaType: 'image/png',
        byteLength: PNG_1X1_BYTES.byteLength,
      });

      const badRes = await mcpCall({
        source: 'base64',
        mediaType: 'image/png',
        dataBase64: 'not!valid$base64',
        idempotencyKey: 'b64-norm-bad-1',
      });
      expect(badRes.isError).toBe(true);
      expect((badRes.structuredContent.error as { code: string }).code).toBe('invalid_base64');
    } finally {
      await app.close();
      await engine.close();
      await pg.close();
    }
  }, 30_000);
});

describe('Actionable 409 cancellation_unconfirmed and active job_get cancellable/ETA guidance', () => {
  it('returns actionable 409 cancellation_unconfirmed on running BytePlus Seedance without fabricating refund, while accurately reporting cancellable across providers', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    let allowFinish = false;

    const byteplusAdapter: ProviderAdapter = {
      id: 'byteplus',
      isConfigured: (route) => route.adapter === 'byteplus',
      submit: async () => ({ upstreamId: 'bp-task-123' }),
      poll: async () =>
        allowFinish
          ? {
              status: 'succeeded',
              billedCostMicros: 500_000,
              outputs: [
                {
                  url: 'https://byteplus.example/video.mp4',
                  mediaType: 'video/mp4',
                  fidelity: 'unverified',
                },
              ],
            }
          : {
              status: 'running',
              progress: {
                phase: 'running',
                percent: null,
                observedAt: new Date().toISOString(),
                source: 'provider',
                providerPhase: 'processing',
              },
            },
      // BytePlus ModelArk cannot cancel running video tasks non-billably.
    };

    const falAdapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: (route) => route.adapter === 'fal',
      submit: async () => ({ upstreamId: 'fal-req-456' }),
      poll: async () => ({ status: 'running' }),
      cancel: async () => ({ status: 'requested', nonBillableConfirmed: false }),
    };

    const engine = createEngine({
      pool,
      publicUrl: 'https://opengen.example',
      vaultKey: '44'.repeat(32),
      storage,
      adapters: [byteplusAdapter, falAdapter],
      delivery: { download: async () => Buffer.from('00000018667479706d703432', 'hex') },
      pollIntervalMs: 0,
    });
    const app = await buildApp({
      engine,
      publicUrl: 'https://opengen.example',
      apiToken: 'test-bootstrap',
      env: { NODE_ENV: 'test' },
    });

    try {
      await engine.initialize();
      const ws = `ws-cancel-guidance-${randomUUID().slice(0, 8)}`;
      await engine.ensureWorkspace(ws, 10_000_000);
      const key = await engine.accounts.createKey(ws, {
        name: 'cancel-test',
        scopes: ['read', 'generate'],
      });
      const mcpCall = async (name: string, args: Record<string, unknown>) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: `Bearer ${key.token}`,
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          },
        });
        expect(res.statusCode).toBe(200);
        return res.json().result as {
          isError?: boolean;
          structuredContent: Record<string, unknown>;
        };
      };

      // 1. Submit a BytePlus Seedance 2.5 video job — while queued, cancellable is true.
      const bpJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'bp-video-1',
        input: {
          modelId: 'bytedance/seedance-2.5',
          operation: 'text-to-video',
          routeId: 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5',
          input: { prompt: 'A calm mountain lake at sunrise', resolution: '720p', duration: 5 },
        },
      });
      const queuedGet = await mcpCall('job_get', { id: bpJob.id });
      expect(queuedGet.structuredContent).toMatchObject({
        id: bpJob.id,
        status: 'queued',
        typicalDurationSeconds: { min: 120, max: 240 },
        recommendedWaitMs: 40_000,
        cancellable: true,
      });

      // 2. Dispatch to provider -> status becomes running; BytePlus running job MUST report cancellable: false!
      await engine.workOnce();
      const runningGet = await mcpCall('job_get', { id: bpJob.id });
      expect(runningGet.structuredContent).toMatchObject({
        id: bpJob.id,
        status: 'running',
        typicalDurationSeconds: { min: 120, max: 240 },
        recommendedWaitMs: 40_000,
        cancellable: false,
      });
      expect(String(runningGet.structuredContent.pollGuidance)).toContain('Do NOT call job_cancel');

      // 3. Calling job_cancel on running BytePlus returns 409 cancellation_unconfirmed with actionable guidance
      // and NEVER fabricates a cancellation or refund!
      const balanceBeforeCancel = await engine.getBalance(ws);
      const cancelRes = await mcpCall('job_cancel', { id: bpJob.id });
      expect(cancelRes.isError).toBe(true);
      const cancelErr = cancelRes.structuredContent.error as Record<string, unknown>;
      expect(cancelErr).toMatchObject({
        code: 'cancellation_unconfirmed',
        jobStatus: 'running',
        typicalDurationSeconds: { min: 120, max: 240 },
        recommendedWaitMs: 40_000,
        cancellable: false,
      });
      expect(typeof cancelErr.elapsedSeconds).toBe('number');
      expect(String(cancelErr.message)).toContain('GET /v1/generations/');
      expect(String(cancelErr.message)).toContain('MCP job_get');
      expect(String(cancelErr.nextAction)).toContain('Do NOT treat this job as failed');
      expect(await engine.getBalance(ws)).toEqual(balanceBeforeCancel);

      // 4. Subsequent worker poll completes the BytePlus video normally!
      allowFinish = true;
      await engine.workOnce();
      const doneJob = await engine.getJob(ws, bpJob.id);
      expect(doneJob?.status).toBe('succeeded');

      // 5. Contrast: a running job on fal (which implements adapter.cancel) reports cancellable: true,
      // and after cancellation is requested, pollGuidance reflects pending confirmation instead of suggesting job_cancel again.
      const falJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-video-1',
        input: {
          modelId: 'minimax/h3-max',
          operation: 'text-to-video',
          routeId: 'fal-undisclosed/minimax-h3-max',
          input: { prompt: 'Ocean waves', resolution: '768p', duration: 6 },
        },
      });
      await engine.workOnce();
      await engine.workOnce();
      const falRunning = await mcpCall('job_get', { id: falJob.id });
      expect(falRunning.structuredContent).toMatchObject({
        id: falJob.id,
        status: 'running',
        cancellable: true,
        typicalDurationSeconds: { min: 120, max: 240 },
        recommendedWaitMs: 40_000,
      });

      const falCancelReq = await mcpCall('job_cancel', { id: falJob.id });
      expect(falCancelReq.isError).not.toBe(true);
      const falRequestedGet = await mcpCall('job_get', { id: falJob.id });
      expect(falRequestedGet.structuredContent).toMatchObject({
        id: falJob.id,
        status: 'running',
        cancellationState: 'requested',
      });
      expect(String(falRequestedGet.structuredContent.pollGuidance)).toContain(
        'Cancellation was already requested',
      );
      expect(String(falRequestedGet.structuredContent.pollGuidance)).not.toContain(
        'or call job_cancel',
      );
    } finally {
      await app.close();
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('never leaks arbitrary 4xx error.details or allows details to overwrite canonical code/message', async () => {
    const app = await buildApp({
      apiToken: 'test-token',
      workspaceId: 'ws-err-guard',
      engine: {
        cancel: async () => {
          throw Object.assign(new Error('Canonical failure message'), {
            statusCode: 409,
            code: 'some_other_conflict',
            details: {
              code: 'spoofed_code',
              message: 'spoofed_message',
              internalSecret: 'must-not-leak',
            },
          });
        },
      } as unknown as Parameters<typeof buildApp>[0]['engine'],
      env: { NODE_ENV: 'test' },
    });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/generations/11111111-1111-4111-8111-111111111111/cancel',
        headers: { authorization: 'Bearer test-token' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        error: {
          code: 'some_other_conflict',
          message: 'Canonical failure message',
        },
      });
    } finally {
      await app.close();
    }
  });
});
