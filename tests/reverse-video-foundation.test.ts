import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { skillBySlug } from '@media-router/contracts';
import {
  OwnedAssetService,
  SocialVideoResolutionError,
  createEngine,
  detectSocialVideoPlatform,
  isSocialVideoUrl,
  type SocialVideoResolver,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';
import { nativeGateway } from '../apps/web/app/native-gateway';
import { privateStorageFixture } from './helpers/private-storage';

function sampleMp4(width = 1080, height = 1920, durationSeconds = 8): Buffer {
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
  const mvhd = box('mvhd', mvhdPayload);
  const tkhdPayload = Buffer.alloc(84);
  tkhdPayload.writeUInt32BE(width << 16, 76);
  tkhdPayload.writeUInt32BE(height << 16, 80);
  const tkhd = box('tkhd', tkhdPayload);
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
  const trak = box('trak', Buffer.concat([tkhd, mdia]));
  const moov = box('moov', Buffer.concat([mvhd, trak]));
  const mdat = box('mdat', Buffer.from([0x00, 0x01, 0x02, 0x03]));
  return Buffer.concat([ftyp, moov, mdat]);
}

describe('social video URL detection and pluggable resolver', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube'],
    ['https://youtu.be/dQw4w9WgXcQ', 'youtube'],
    ['https://www.tiktok.com/@creator/video/1234567890', 'tiktok'],
    ['https://vm.tiktok.com/ZM8abcdef/', 'tiktok'],
    ['https://www.instagram.com/reel/Cxyz12345/', 'instagram'],
    ['https://x.com/user/status/1234567890', 'x'],
    ['https://twitter.com/user/status/1234567890', 'x'],
    ['https://www.linkedin.com/posts/someone_demo-activity-12345', 'linkedin'],
  ] as const)('detects allowlisted social video URL %s as %s', (url, platform) => {
    expect(detectSocialVideoPlatform(url)).toBe(platform);
    expect(isSocialVideoUrl(url)).toBe(true);
  });

  it.each([
    'http://www.youtube.com/watch?v=abc',
    'https://user:pass@www.youtube.com/watch?v=abc',
    'https://www.youtube.com:8443/watch?v=abc',
    'https://www.youtube.com/',
    'https://cdn.example.com/clip.mp4',
    'https://www.tiktok.com/direct/clip.mp4',
    'https://127.0.0.1/watch?v=abc',
    'not-a-url',
  ])('does not treat %s as a social webpage URL', (url) => {
    expect(detectSocialVideoPlatform(url)).toBeNull();
    expect(isSocialVideoUrl(url)).toBe(false);
  });
});

describe('OwnedAssetService social video resolution and probed metadata', () => {
  let db: PGlite;
  let pool: Pool;
  let storage: ReturnType<typeof privateStorageFixture>;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(
      await readFile(new URL('../packages/engine/migrations/001.sql', import.meta.url), 'utf8'),
    );
    await db.exec(
      "ALTER TABLE mr_jobs ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}'; ALTER TABLE mr_jobs ADD COLUMN attribution jsonb;",
    );
    await db.exec(
      await readFile(new URL('../packages/engine/migrations/015.sql', import.meta.url), 'utf8'),
    );
    const query = async (sql: string, values?: unknown[]) => {
      const result = await db.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
    };
    pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  }, 90_000);

  beforeEach(async () => {
    await db.exec('TRUNCATE mr_workspaces CASCADE');
    await db.exec(
      "INSERT INTO mr_workspaces(id,available_micros,reserved_micros) VALUES('ws-1',5000000,0)",
    );
    storage = privateStorageFixture();
  });

  afterAll(async () => {
    await db.close();
  });

  it('fails closed with social_url_resolver_not_configured when no resolver is configured', async () => {
    const download = vi.fn();
    const service = new OwnedAssetService(pool, storage, { download });
    await expect(
      service.importAsset(
        'ws-1',
        'https://www.tiktok.com/@creator/video/9876543210',
        'video',
        'social-unconfigured-1',
      ),
    ).rejects.toMatchObject({
      code: 'social_url_resolver_not_configured',
      statusCode: 422,
    });
    expect(download).not.toHaveBeenCalled();
  });

  it('resolves social video URL via injected resolver, stores private MP4, and returns probed dimensions/duration', async () => {
    const bytes = sampleMp4(1080, 1920, 8);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const resolve = vi.fn<SocialVideoResolver['resolve']>(async ({ platform }) => ({
      mediaUrl: 'https://cdn.resolved.example/video.mp4',
      platform,
      mediaType: 'video/mp4',
    }));
    const download = vi.fn(async (targetUrl: string) => {
      expect(targetUrl).toBe('https://cdn.resolved.example/video.mp4');
      return { bytes, mediaType: 'video/mp4', byteLength: bytes.length, sha256 };
    });
    const service = new OwnedAssetService(pool, storage, {
      download,
      socialVideoResolver: { resolve },
    });

    const asset = await service.importAsset(
      'ws-1',
      'https://www.tiktok.com/@creator/video/1234567890',
      'video',
      'social-resolved-1',
    );
    expect(resolve).toHaveBeenCalledWith({
      url: 'https://www.tiktok.com/@creator/video/1234567890',
      platform: 'tiktok',
      workspaceId: 'ws-1',
    });
    expect(asset).toMatchObject({
      state: 'ready',
      mediaType: 'video/mp4',
      byteLength: bytes.length,
      sha256,
      width: 1080,
      height: 1920,
      durationSeconds: 8,
    });
    expect(asset.assetKey).toMatch(/^inputs\/ws-1\/[a-f0-9-]+\.mp4$/);
  });

  it('surfaces typed SocialVideoResolutionError codes cleanly', async () => {
    const service = new OwnedAssetService(pool, storage, {
      download: vi.fn(),
      socialVideoResolver: {
        resolve: async () => {
          throw new SocialVideoResolutionError(
            'social_video_unavailable',
            'The requested video is private or unavailable.',
            422,
          );
        },
      },
    });
    await expect(
      service.importAsset(
        'ws-1',
        'https://www.instagram.com/reel/Private123/',
        'video',
        'social-private-1',
      ),
    ).rejects.toMatchObject({
      code: 'social_video_unavailable',
      statusCode: 422,
    });
  });

  it('passes on that a refused link can still be checked for free as a file', async () => {
    const serviceWith = (freeAlternative?: true) =>
      new OwnedAssetService(pool, storage, {
        download: vi.fn(),
        socialVideoResolver: {
          resolve: async () => {
            throw new SocialVideoResolutionError(
              'funded_workspace_required',
              'Upload the video, or add credit.',
              402,
              { freeAlternative },
            );
          },
        },
      });
    const url = 'https://www.instagram.com/reel/Free1/';
    const imported = (key: string, freeAlternative?: true) =>
      serviceWith(freeAlternative)
        .importAsset('ws-1', url, 'video', key)
        .catch((error: unknown) => error);
    expect(await imported('free-1', true)).toMatchObject({
      statusCode: 402,
      freeAlternative: true,
    });
    expect(await imported('free-2')).toMatchObject({ statusCode: 402, freeAlternative: undefined });

    // A generation on OpenGen credit costs money with the file too. One on the user's own key does not.
    const generated = (key: string, billing?: 'managed' | 'byok') =>
      serviceWith(true)
        .prepare({
          workspaceId: 'ws-1',
          idempotencyKey: key,
          requestHash: 'a'.repeat(64),
          input: {
            modelId: 'bytedance/seedance-2.5',
            operation: 'reference-to-video',
            billing,
            input: { prompt: 'The same walk', references: [{ type: 'video', asset: { url } }] },
          },
        })
        .catch((error: unknown) => error);
    expect(await generated('paid-1', 'managed')).toMatchObject({
      statusCode: 402,
      freeAlternative: undefined,
    });
    expect(await generated('paid-2')).toMatchObject({ freeAlternative: undefined });
    expect(await generated('own-key', 'byok')).toMatchObject({ freeAlternative: true });
  });
});

describe('batch cost estimation, MCP reverse-video prompt, and workflow skill resources', () => {
  const shot1 = {
    modelId: 'openai/gpt-image-2.5-flare',
    operation: 'text-to-image' as const,
    input: { prompt: 'Clean studio plate', resolution: '1K', quality: 'low' },
    billing: 'managed' as const,
  };
  const shot2 = {
    modelId: 'elevenlabs/eleven-v4-turbo',
    operation: 'text-to-speech' as const,
    input: { prompt: 'Welcome to OpenGen reverse video.', voice: 'Rachel', outputFormat: 'mp3' },
    billing: 'managed' as const,
  };

  it('computes aggregate batch pricing via REST, web nativeGateway fallback, and MCP /mcp/readonly', async () => {
    const app = await buildApp({
      publicUrl: 'https://opengen.dev',
      env: { NODE_ENV: 'test' },
    });
    try {
      const rest = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: { requests: [shot1, shot2] },
      });
      expect(rest.statusCode).toBe(200);
      const body = rest.json();
      expect(body.estimateOnly).toBe(true);
      expect(body.count).toBe(2);
      expect(body.estimates).toHaveLength(2);
      expect(body.totalLowestEstimatedCostMicros).toBe(
        body.estimates[0].lowestEstimatedCostMicros + body.estimates[1].lowestEstimatedCostMicros,
      );
      expect(body.totalRecommendedMaxCostMicros).toBe(
        body.estimates[0].recommendedMaxCostMicros + body.estimates[1].recommendedMaxCostMicros,
      );
      expect(body.unknownRecommendedMaxCount).toBe(0);

      // Mixed managed + BYOK keeps totalRecommendedMaxCostMicros strictly null (never $0).
      const mixed = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: { requests: [shot1, { ...shot2, billing: 'byok' }] },
      });
      expect(mixed.statusCode).toBe(200);
      const mixedBody = mixed.json();
      expect(mixedBody.totalRecommendedMaxCostMicros).toBeNull();
      expect(mixedBody.unknownRecommendedMaxCount).toBe(1);
      expect(mixedBody.knownRecommendedMaxCostMicros).toBe(
        mixedBody.estimates[0].recommendedMaxCostMicros,
      );

      // Rejects empty batch and >20 requests cleanly.
      const empty = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate/batch',
        payload: { requests: [] },
      });
      expect(empty.statusCode).toBe(400);

      // Web local-fallback matches REST when MEDIA_ROUTER_API_URL is unset.
      const prevApiUrl = process.env.MEDIA_ROUTER_API_URL;
      delete process.env.MEDIA_ROUTER_API_URL;
      try {
        const webRes = await nativeGateway(
          new Request('https://opengen.dev/v1/pricing/estimate/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requests: [shot1, shot2] }),
          }),
        );
        expect(webRes.status).toBe(200);
        const webJson = await webRes.json();
        expect(webJson.count).toBe(2);
        expect(webJson.totalRecommendedMaxCostMicros).toBe(body.totalRecommendedMaxCostMicros);
      } finally {
        if (prevApiUrl !== undefined) process.env.MEDIA_ROUTER_API_URL = prevApiUrl;
      }

      // MCP /mcp/readonly zero-auth: batch estimate_cost, opengen://skills/reverse-video, and reverse-video prompt.
      const mcpCall = async (method: string, params: Record<string, unknown> = {}) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp/readonly',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          payload: { jsonrpc: '2.0', id: 1, method, params },
        });
        expect(res.statusCode).toBe(200);
        return res.json();
      };

      const audioRequest = {
        modelId: 'bytedance/seed-audio-1.5',
        operation: 'text-to-audio',
        input: { prompt: '[Ambient rain. No speech.]', outputFormat: 'wav' },
      };
      const audioModels = await mcpCall('tools/call', {
        name: 'find_models',
        arguments: { operation: 'text-to-audio', query: 'music' },
      });
      expect(audioModels.result.structuredContent.models.map((m: { id: string }) => m.id)).toEqual([
        audioRequest.modelId,
      ]);
      const audioDetail = await mcpCall('tools/call', {
        name: 'get_model',
        arguments: { id: audioRequest.modelId, operation: audioRequest.operation },
      });
      expect(audioDetail.result.structuredContent.model.generationProfiles[0].operation).toBe(
        'text-to-audio',
      );
      const audioQuote = await mcpCall('tools/call', {
        name: 'estimate_cost',
        arguments: audioRequest,
      });
      const speechQuote = await app.inject({
        method: 'POST',
        url: '/v1/pricing/estimate',
        payload: { ...audioRequest, operation: 'text-to-speech' },
      });
      expect(audioQuote.result.structuredContent.recommendedMaxCostMicros).toBeGreaterThan(0);
      expect(audioQuote.result.structuredContent.recommendedMaxCostMicros).toBe(
        speechQuote.json().recommendedMaxCostMicros,
      );
      const batchTool = await mcpCall('tools/call', {
        name: 'estimate_cost',
        arguments: { requests: [shot1, shot2] },
      });
      expect(batchTool.result.isError).toBeUndefined();
      expect(batchTool.result.structuredContent.count).toBe(2);
      expect(batchTool.result.structuredContent.totalRecommendedMaxCostMicros).toBe(
        body.totalRecommendedMaxCostMicros,
      );

      const mixedArgsError = await mcpCall('tools/call', {
        name: 'estimate_cost',
        arguments: { ...shot1, requests: [shot1] },
      });
      expect(mixedArgsError.result.isError).toBe(true);

      const skillRes = await mcpCall('resources/read', {
        uri: 'opengen://skills/reverse-video',
      });
      expect(skillRes.result.contents[0].text).toBe(
        skillBySlug('reverse-video', 'https://opengen.dev'),
      );

      const promptList = await mcpCall('prompts/list');
      expect(promptList.result.prompts.map((p: { name: string }) => p.name)).toContain(
        'reverse-video',
      );
      const promptRes = await mcpCall('prompts/get', {
        name: 'reverse-video',
        arguments: {
          videoUrl: 'https://www.tiktok.com/@creator/video/1234567890',
          mode: 'remix',
          theme: 'winter product launch',
          budgetUsd: '10',
        },
      });
      const promptText = promptRes.result.messages[0].content.text as string;
      expect(promptText).toContain('opengen://skills/reverse-video');
      expect(promptText).toContain('https://www.tiktok.com/@creator/video/1234567890');
      expect(promptText).toContain('winter product launch');
      expect(promptText).toContain('independently regenerate all visual and audio assets');
      const keep = await mcpCall('prompts/get', {
        name: 'reverse-video',
        arguments: { mode: 'replicate', reuseAudio: 'yes' },
      });
      expect(keep.result.messages[0].content.text).toContain('reuse of the source audio');
      expect(keep.result.messages[0].content.text).not.toContain('reuse of the source visuals');
    } finally {
      await app.close();
    }
  });

  it('catches aggregate balance shortfall across a batch even when every individual item fits balance', async () => {
    const db = new PGlite();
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
    const pool = {
      query,
      connect: async () => ({ query, release() {} }),
      end: async () => {},
    } as unknown as Pool;
    const engine = createEngine({
      databaseUrl: 'postgres://pglite/test',
      pool,
      vaultKey: 'ab'.repeat(32),
      storage: privateStorageFixture(),
      providerEnv: { OPENAI_API_KEY: 'sk-synthetic-test' },
    });
    try {
      await engine.initialize();
      await engine.ensureWorkspace('local');
      const principal = {
        workspaceId: 'local',
        scopes: ['read', 'generate'] as const,
        keyKind: 'api' as const,
      };
      // Measure one executable item's reservation ceiling, then set balance just above 1x
      // (enough for any single shot, but far short of 3x in a batch).
      await db.query('UPDATE mr_workspaces SET available_micros=$1 WHERE id=$2', [
        100_000_000,
        'local',
      ]);
      const single = await engine.estimateGeneration(shot1, principal);
      const oneItemMax = single.recommendedMaxCostMicros!;
      expect(oneItemMax).toBeGreaterThan(0);
      await db.query('UPDATE mr_workspaces SET available_micros=$1 WHERE id=$2', [
        oneItemMax + 1000,
        'local',
      ]);
      const batch = await engine.estimateGenerationBatch([shot1, shot1, shot1], principal);
      expect(
        batch.estimates.every((item) => item.workspaceEligibility?.sufficientBalance === true),
      ).toBe(true);
      expect(batch.workspaceEligibility?.sufficientBalance).toBe(false);
      expect(batch.workspaceEligibility?.blockers).toContain(
        'Workspace available balance is below the aggregate batch recommended spend ceiling.',
      );
    } finally {
      await engine.close();
      await db.close();
    }
  }, 90_000);
});
