import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { Job } from '@media-router/contracts';
import {
  MEDIA_CAPABILITY_DEFAULT_TTL_SECONDS,
  MEDIA_CAPABILITY_MAX_TTL_SECONDS,
  createMediaCapabilitySigner,
  createMediaCapabilityToken,
  parseMediaCapabilityUrl,
  resolveMediaCapabilityOrigin,
  resolveMediaCapabilitySecret,
  resolveMediaCapabilityTtlSeconds,
  verifyMediaCapabilityToken,
  type AssetStore,
} from '@media-router/engine';
import { projectCustomerJob } from '../packages/engine/src/delivery-projection.js';
import { buildApp, type EngineLike } from '../apps/server/src/app.js';
import { INLINE_MEDIA_CAPABILITY_LIMIT_BYTES } from '../apps/server/src/media-capability.js';

const secret = 's'.repeat(48);
const otherSecret = 'x'.repeat(48);
const publicOrigin = 'https://opengen.example';
const jobId = '11111111-2222-4333-8444-555555555555';
const fileId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const webpBytes = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
]);
const mp4Bytes = Buffer.concat([
  Buffer.from([0, 0, 0, 16]),
  Buffer.from('ftypisom'),
  Buffer.alloc(16),
]);

function makeEngine(storage?: Partial<AssetStore>): EngineLike {
  return {
    storage: storage as AssetStore | undefined,
    getExecutableRouteIds: () => [],
    submit: async () => {
      throw new Error('unused');
    },
    getJob: async () => null,
    listJobs: async () => [],
    cancel: async () => {
      throw new Error('unused');
    },
    getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
    routeMetrics: async () => [],
  };
}

describe('first-party media capability tokens and signer', () => {
  it.each([
    ['png', 'image/png'],
    ['jpg', 'image/jpeg'],
    ['webp', 'image/webp'],
    ['mp4', 'video/mp4'],
  ] as const)(
    'mints and verifies compact query-free capability URLs for .%s (%s)',
    async (ext, mediaType) => {
      const nowMs = Date.parse('2026-11-30T12:00:00.000Z');
      const key = `outputs/${jobId}/${fileId}.${ext}`;
      const assertOutputAvailable = vi.fn(async () => {});
      const signer = createMediaCapabilitySigner({
        publicOrigin,
        secret,
        now: () => nowMs,
        storage: {
          assertOutputAvailable,
          sign: vi.fn(async () => {
            throw new Error('direct storage sign should not run during first-party signing');
          }),
        },
      });
      const signed = await signer.sign(key, mediaType, 900);
      expect(signed.url.startsWith(`${publicOrigin}/media/v1.`)).toBe(true);
      expect(signed.url.endsWith(`.${ext}`)).toBe(true);
      expect(signed.url).not.toContain('?');
      expect(signed.url).not.toContain('&');
      expect(signed.url).not.toContain('#');
      expect(signed.url.length).toBeLessThanOrEqual(140);
      expect(signed.expiresAt).toBe('2026-11-30T12:15:00.000Z');

      const token = signed.url.slice(`${publicOrigin}/media/`.length);
      const verified = verifyMediaCapabilityToken(token, secret, nowMs + 10_000);
      expect(verified).toEqual({
        ok: true,
        key,
        jobId,
        fileId,
        ext,
        mediaType,
        expiresAtMs: nowMs + 900_000,
        remainingSeconds: 890,
      });
      expect(parseMediaCapabilityUrl(signed.url, publicOrigin, secret, nowMs + 10_000)).toEqual(
        verified,
      );
      expect(
        parseMediaCapabilityUrl(
          `${signed.url}?utm_source=chatgpt.com`,
          publicOrigin,
          secret,
          nowMs + 10_000,
        ),
      ).toBeNull();
    },
  );

  it('rejects tampered payloads, signatures, extensions, secrets, and invalid inputs', () => {
    const nowMs = Date.parse('2026-11-30T12:00:00.000Z');
    const key = `outputs/${jobId}/${fileId}.png`;
    const { token } = createMediaCapabilityToken({
      key,
      mediaType: 'image/png',
      secret,
      expiresInSeconds: 600,
      nowMs,
    });
    const [prefix, payloadB64, sigB64, ext] = token.split('.');
    const flippedSig = (sigB64![0] === 'A' ? 'B' : 'A') + sigB64!.slice(1);
    const flippedPayload = (payloadB64![0] === 'A' ? 'B' : 'A') + payloadB64!.slice(1);

    expect(
      verifyMediaCapabilityToken(`${prefix}.${payloadB64}.${flippedSig}.${ext}`, secret, nowMs),
    ).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(
      verifyMediaCapabilityToken(`${prefix}.${flippedPayload}.${sigB64}.${ext}`, secret, nowMs),
    ).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(
      verifyMediaCapabilityToken(`${prefix}.${payloadB64}.${sigB64}.jpg`, secret, nowMs),
    ).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyMediaCapabilityToken(token, otherSecret, nowMs)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyMediaCapabilityToken(`v2.${payloadB64}.${sigB64}.${ext}`, secret, nowMs)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyMediaCapabilityToken(token, secret, nowMs + 600_000)).toEqual({
      ok: false,
      reason: 'expired',
      jobId,
      mediaType: 'image/png',
      expiresAtMs: nowMs + 600_000,
    });
    expect(() =>
      createMediaCapabilityToken({
        key: `inputs/ws/${fileId}.png`,
        mediaType: 'image/png',
        secret,
      }),
    ).toThrow();
    expect(() =>
      createMediaCapabilityToken({
        key,
        mediaType: 'image/jpeg',
        secret,
      }),
    ).toThrow();
    expect(() =>
      createMediaCapabilityToken({
        key,
        mediaType: 'image/png',
        secret,
        expiresInSeconds: MEDIA_CAPABILITY_MAX_TTL_SECONDS + 1,
      }),
    ).toThrow(/7 days/);
    expect(
      createMediaCapabilityToken({
        key,
        mediaType: 'image/png',
        secret,
        expiresInSeconds: MEDIA_CAPABILITY_MAX_TTL_SECONDS,
        nowMs,
      }).expiresAt,
    ).toBe(new Date(nowMs + MEDIA_CAPABILITY_MAX_TTL_SECONDS * 1000).toISOString());
  });

  it('resolves signing secret, TTL, and HTTPS origin strictly', () => {
    expect(
      resolveMediaCapabilitySecret({
        OPENGEN_MEDIA_SIGNING_SECRET: secret,
        MR_SESSION_SECRET: otherSecret,
      }),
    ).toBe(secret);
    expect(resolveMediaCapabilitySecret({ MR_SESSION_SECRET: otherSecret })).toBe(otherSecret);
    expect(resolveMediaCapabilitySecret({ MR_SESSION_SECRET: 'too-short' })).toBeUndefined();
    expect(resolveMediaCapabilitySecret({})).toBeUndefined();
    expect(() => resolveMediaCapabilitySecret({ OPENGEN_MEDIA_SIGNING_SECRET: 'short' })).toThrow(
      /at least 32 characters/,
    );

    expect(resolveMediaCapabilityTtlSeconds({})).toBe(86_400);
    expect(resolveMediaCapabilityTtlSeconds({ OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS: '7200' })).toBe(
      7200,
    );
    expect(
      resolveMediaCapabilityTtlSeconds({ OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS: '604800' }),
    ).toBe(604_800);
    expect(() =>
      resolveMediaCapabilityTtlSeconds({ OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS: '59' }),
    ).toThrow(/OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS/);
    expect(() =>
      resolveMediaCapabilityTtlSeconds({ OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS: '604801' }),
    ).toThrow(/OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS/);
    expect(() =>
      resolveMediaCapabilityTtlSeconds({ OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS: '24h' }),
    ).toThrow(/OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS/);

    expect(resolveMediaCapabilityOrigin('https://opengen.dev/path')).toBe('https://opengen.dev');
    expect(resolveMediaCapabilityOrigin('http://localhost:4320')).toBeUndefined();
    expect(resolveMediaCapabilityOrigin('https://user:pass@opengen.dev')).toBeUndefined();
  });

  it('projects customer jobs with first-party capability URLs after checking storage availability', async () => {
    const key = `outputs/${jobId}/${randomUUID()}.png`;
    const assertOutputAvailable = vi.fn(async () => {});
    const signer = createMediaCapabilitySigner({
      publicOrigin,
      secret,
      storage: {
        assertOutputAvailable,
        sign: vi.fn(async () => {
          throw new Error('must not expose raw storage presigned URL');
        }),
      },
    });
    const job: Job = {
      id: jobId,
      workspaceId: 'ws-1',
      status: 'succeeded',
      deliveryStatus: 'available',
      input: {
        modelId: 'openai/gpt-image-2',
        operation: 'text-to-image',
        input: { prompt: 'Private fixture', count: 1 },
      },
      routeId: 'openai-undisclosed/openai-gpt-image-2',
      deploymentId: 'openai-undisclosed',
      upstreamId: 'upstream-secret',
      outputs: [
        {
          storageKey: key,
          url: 'https://provider.example/raw-secret.png',
          mediaType: 'image/png',
          fidelity: 'unverified',
          byteLength: pngBytes.length,
        },
      ],
      error: null,
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      reservedMicros: 100,
      settledMicros: 50,
      attemptCount: 1,
    };
    const projected = await projectCustomerJob('ws-1', job, signer);
    expect(assertOutputAvailable).toHaveBeenCalledWith(jobId, key, 'image/png', pngBytes.length);
    expect(projected.deliveryStatus).toBe('available');
    expect(projected.outputs).toHaveLength(1);
    expect(projected.outputs[0]!.storageKey).toBeUndefined();
    expect(projected.outputs[0]!.url).toMatch(
      /^https:\/\/opengen\.example\/media\/v1\.[A-Za-z0-9_-]{50}\.[A-Za-z0-9_-]{43}\.png$/,
    );
  });
});

describe('GET and HEAD /media/:token HTTP capability endpoint', () => {
  it('streams verified private images directly even when ChatGPT or trackers append utm_* query params', async () => {
    const key = `outputs/${jobId}/${fileId}.png`;
    const send = vi.fn(
      async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
        if (command.constructor.name === 'HeadObjectCommand') {
          expect(command.input).toEqual({ Bucket: 'private-bucket', Key: key });
          return { ContentLength: pngBytes.length, ContentType: 'image/png' };
        }
        expect(command.constructor.name).toBe('GetObjectCommand');
        expect(command.input).toEqual({ Bucket: 'private-bucket', Key: key });
        return {
          Body: Readable.from([pngBytes]),
          ContentLength: pngBytes.length,
          ContentType: 'image/png',
        };
      },
    );
    const sign = vi.fn();
    const app = await buildApp({
      engine: makeEngine({
        bucket: 'private-bucket',
        client: { send } as unknown as AssetStore['client'],
        sign,
      }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    try {
      const { token } = createMediaCapabilityToken({
        key,
        mediaType: 'image/png',
        secret,
        expiresInSeconds: 900,
      });

      const getRes = await app.inject({
        method: 'GET',
        url: `/media/${token}?utm_source=chatgpt.com&fbclid=abc123&x-id=ignored`,
        headers: {
          cookie: 'og_session=ambient-session',
          authorization: 'Bearer should-be-ignored',
        },
      });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.rawPayload.equals(pngBytes)).toBe(true);
      expect(getRes.headers['content-type']).toBe('image/png');
      expect(getRes.headers['content-length']).toBe(String(pngBytes.length));
      expect(getRes.headers['content-disposition']).toBe(
        `inline; filename="opengen-${jobId.slice(0, 8)}.png"`,
      );
      expect(getRes.headers['cache-control']).toBe('private, no-store');
      expect(getRes.headers['referrer-policy']).toBe('no-referrer');
      expect(getRes.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
      expect(getRes.headers['x-content-type-options']).toBe('nosniff');
      expect(getRes.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
      expect(getRes.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(sign).not.toHaveBeenCalled();

      const headRes = await app.inject({
        method: 'HEAD',
        url: `/media/${token}?utm_source=chatgpt.com`,
      });
      expect(headRes.statusCode).toBe(200);
      expect(headRes.rawPayload.length).toBe(0);
      expect(headRes.headers['content-type']).toBe('image/png');
      expect(headRes.headers['content-length']).toBe(String(pngBytes.length));
      expect(headRes.headers['cache-control']).toBe('private, no-store');
      expect(headRes.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    } finally {
      await app.close();
    }
  });

  it('redirects GET for videos, oversized images, and Range requests while serving HEAD directly from object metadata', async () => {
    const mp4Key = `outputs/${jobId}/${fileId}.mp4`;
    const pngKey = `outputs/${jobId}/${fileId}.png`;
    const destroy = vi.fn();
    const send = vi.fn(
      async (command: { constructor: { name: string }; input: { Key: string } }) => {
        if (command.constructor.name === 'HeadObjectCommand' && command.input.Key === mp4Key) {
          return { ContentLength: 12_345_678, ContentType: 'video/mp4' };
        }
        if (command.constructor.name === 'HeadObjectCommand' && command.input.Key === pngKey) {
          return {
            ContentLength: INLINE_MEDIA_CAPABILITY_LIMIT_BYTES + 1,
            ContentType: 'image/png',
          };
        }
        if (command.constructor.name === 'GetObjectCommand' && command.input.Key === pngKey) {
          return {
            Body: { destroy },
            ContentLength: INLINE_MEDIA_CAPABILITY_LIMIT_BYTES + 1,
            ContentType: 'image/png',
          };
        }
        throw new Error('Unexpected direct S3 object read for video');
      },
    );
    const sign = vi.fn(async (key: string, mediaType: string, expiresIn = 900) => ({
      storageKey: key,
      url: `https://storage.example/private-bucket/${key}?X-Amz-Signature=clean&X-Amz-Expires=${expiresIn}`,
      mediaType,
      fidelity: 'unverified' as const,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    }));
    const app = await buildApp({
      engine: makeEngine({
        bucket: 'private-bucket',
        client: { send } as unknown as AssetStore['client'],
        sign,
      }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    try {
      const mp4Token = createMediaCapabilityToken({
        key: mp4Key,
        mediaType: 'video/mp4',
        secret,
      }).token;
      const mp4Res = await app.inject({
        method: 'GET',
        url: `/media/${mp4Token}?utm_source=chatgpt.com`,
      });
      expect(mp4Res.statusCode).toBe(302);
      expect(mp4Res.headers.location).toBe(
        `https://storage.example/private-bucket/${mp4Key}?X-Amz-Signature=clean&X-Amz-Expires=300`,
      );
      expect(mp4Res.headers.location).not.toContain('utm_source');
      expect(mp4Res.headers['cache-control']).toBe('private, no-store');
      expect(mp4Res.headers['referrer-policy']).toBe('no-referrer');
      expect(mp4Res.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
      expect(mp4Res.headers['x-content-type-options']).toBe('nosniff');

      const shortMp4Token = createMediaCapabilityToken({
        key: mp4Key,
        mediaType: 'video/mp4',
        secret,
        expiresInSeconds: 45,
      }).token;
      const shortGetRes = await app.inject({ method: 'GET', url: `/media/${shortMp4Token}` });
      expect(shortGetRes.statusCode).toBe(302);
      expect(shortGetRes.headers.location).toMatch(/X-Amz-Expires=(?:44|45)$/);

      // HEAD on videos, oversized images, and Range probes must return 200 metadata directly,
      // never redirecting HEAD to a GET-signed storage URL.
      const signCallsBeforeHead = sign.mock.calls.length;
      const headMp4Res = await app.inject({
        method: 'HEAD',
        url: `/media/${shortMp4Token}?utm_source=chatgpt.com`,
        headers: { range: 'bytes=0-100' },
      });
      expect(headMp4Res.statusCode).toBe(200);
      expect(headMp4Res.rawPayload.length).toBe(0);
      expect(headMp4Res.headers['content-type']).toBe('video/mp4');
      expect(headMp4Res.headers['content-length']).toBe('12345678');
      expect(headMp4Res.headers['accept-ranges']).toBe('bytes');
      expect(headMp4Res.headers['cache-control']).toBe('private, no-store');
      expect(sign.mock.calls.length).toBe(signCallsBeforeHead);

      const bigPngToken = createMediaCapabilityToken({
        key: pngKey,
        mediaType: 'image/png',
        secret,
        expiresInSeconds: 600,
      }).token;
      const headBigPngRes = await app.inject({
        method: 'HEAD',
        url: `/media/${bigPngToken}?utm_source=chatgpt.com`,
      });
      expect(headBigPngRes.statusCode).toBe(200);
      expect(headBigPngRes.headers['content-type']).toBe('image/png');
      expect(headBigPngRes.headers['content-length']).toBe(
        String(INLINE_MEDIA_CAPABILITY_LIMIT_BYTES + 1),
      );
      expect(sign.mock.calls.length).toBe(signCallsBeforeHead);

      const bigPngRes = await app.inject({
        method: 'GET',
        url: `/media/${bigPngToken}?utm_source=chatgpt.com`,
      });
      expect(bigPngRes.statusCode).toBe(302);
      expect(destroy).toHaveBeenCalledOnce();
      expect(bigPngRes.headers.location).toContain(pngKey);
      expect(bigPngRes.headers.location).not.toContain('utm_source');

      const rangeRes = await app.inject({
        method: 'GET',
        url: `/media/${bigPngToken}?utm_source=chatgpt.com`,
        headers: { range: 'bytes=0-100' },
      });
      expect(rangeRes.statusCode).toBe(302);
      expect(rangeRes.headers.location).toContain(pngKey);

      const undeclaredOverflow = Readable.from([
        Buffer.alloc(INLINE_MEDIA_CAPABILITY_LIMIT_BYTES),
        Buffer.from([1]),
      ]);
      send.mockResolvedValueOnce({ Body: undeclaredOverflow, ContentType: 'image/png' });
      const overflowRes = await app.inject({
        method: 'GET',
        url: `/media/${bigPngToken}?utm_source=chatgpt.com`,
      });
      expect(overflowRes.statusCode).toBe(302);
      expect(undeclaredOverflow.destroyed).toBe(true);
      expect(overflowRes.headers.location).toContain(pngKey);
    } finally {
      await app.close();
    }
  });

  it('returns 405 for HEAD instead of redirecting to a GET-signed URL when no S3 client is available', async () => {
    const mp4Key = `outputs/${jobId}/${fileId}.mp4`;
    const sign = vi.fn();
    const app = await buildApp({
      engine: makeEngine({ sign }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    try {
      const mp4Token = createMediaCapabilityToken({
        key: mp4Key,
        mediaType: 'video/mp4',
        secret,
        expiresInSeconds: 300,
      }).token;
      const res = await app.inject({ method: 'HEAD', url: `/media/${mp4Token}` });
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe('GET');
      expect(sign).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('returns helpful 410 Gone (HTML for browsers, JSON for APIs) for expired tokens and 403 for invalid tokens without touching storage', async () => {
    const key = `outputs/${jobId}/${fileId}.jpg`;
    const send = vi.fn();
    const sign = vi.fn();
    const app = await buildApp({
      engine: makeEngine({
        bucket: 'private-bucket',
        client: { send } as unknown as AssetStore['client'],
        sign,
      }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    try {
      const expiredToken = createMediaCapabilityToken({
        key,
        mediaType: 'image/jpeg',
        secret,
        expiresInSeconds: 60,
        nowMs: Date.now() - 120_000,
      }).token;

      const jsonExpired = await app.inject({
        method: 'GET',
        url: `/media/${expiredToken}?utm_source=chatgpt.com`,
      });
      expect(jsonExpired.statusCode).toBe(410);
      expect(jsonExpired.headers['cache-control']).toBe('private, no-store');
      expect(jsonExpired.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
      expect(jsonExpired.json()).toEqual({
        error: {
          code: 'media_link_expired',
          message:
            'This private media link has expired. Retrieve the generation (GET /v1/generations/:id or MCP job_get) or media task (GET /v1/media/tasks/:id or MCP media_task_get) again for a fresh link.',
          jobId,
        },
      });

      const htmlExpired = await app.inject({
        method: 'GET',
        url: `/media/${expiredToken}?utm_source=chatgpt.com`,
        headers: { accept: 'text/html,application/xhtml+xml' },
      });
      expect(htmlExpired.statusCode).toBe(410);
      expect(htmlExpired.headers['content-type']).toContain('text/html');
      expect(htmlExpired.headers['content-security-policy']).toContain("default-src 'none'");
      expect(htmlExpired.body).toContain(jobId);
      expect(htmlExpired.body).toContain('For generation outputs');
      expect(htmlExpired.body).toContain('job_get');
      expect(htmlExpired.body).toContain(`GET /v1/generations/${jobId}`);
      expect(htmlExpired.body).toContain('For media-task outputs');
      expect(htmlExpired.body).toContain('media_task_get');
      expect(htmlExpired.body).toContain(`GET /v1/media/tasks/${jobId}`);
      expect(htmlExpired.body).toContain('href="/app/activity"');
      expect(htmlExpired.body).toContain('Open Generation Activity');

      const tampered = await app.inject({
        method: 'GET',
        url: '/media/v1.tampered.token.png?utm_source=chatgpt.com',
      });
      expect(tampered.statusCode).toBe(403);
      expect(tampered.headers['cache-control']).toBe('private, no-store');
      expect(tampered.json()).toEqual({
        error: { code: 'invalid_media_link', message: 'This private media link is invalid.' },
      });

      expect(send).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('rejects magic-byte mismatches, missing objects, and storage errors safely without leaking details', async () => {
    const key = `outputs/${jobId}/${fileId}.webp`;
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        Body: Readable.from([mp4Bytes]),
        ContentLength: mp4Bytes.length,
        ContentType: 'image/webp',
      })
      .mockRejectedValueOnce(Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' }))
      .mockRejectedValueOnce(new Error('Internal bucket credentials or upstream detail'));
    const app = await buildApp({
      engine: makeEngine({
        bucket: 'private-bucket',
        client: { send } as unknown as AssetStore['client'],
        sign: vi.fn(),
      }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    try {
      const { token } = createMediaCapabilityToken({
        key,
        mediaType: 'image/webp',
        secret,
        expiresInSeconds: 600,
      });

      const mismatch = await app.inject({ method: 'GET', url: `/media/${token}` });
      expect(mismatch.statusCode).toBe(404);
      expect(mismatch.json().error.code).toBe('media_not_found');

      const missing = await app.inject({ method: 'GET', url: `/media/${token}` });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe('media_not_found');

      const failed = await app.inject({ method: 'GET', url: `/media/${token}` });
      expect(failed.statusCode).toBe(503);
      expect(failed.body).not.toContain('credentials');
      expect(failed.body).not.toContain('private-bucket');
    } finally {
      await app.close();
    }
  });

  it('supports JPEG and WebP inline delivery with exact magic-byte validation', async () => {
    const jpgKey = `outputs/${jobId}/${fileId}.jpg`;
    const webpKey = `outputs/${jobId}/${fileId}.webp`;
    const send = vi.fn(async (command: { input: { Key: string } }) =>
      command.input.Key === jpgKey
        ? {
            Body: Readable.from([jpgBytes]),
            ContentLength: jpgBytes.length,
            ContentType: 'image/jpeg',
          }
        : {
            Body: Readable.from([webpBytes]),
            ContentLength: webpBytes.length,
            ContentType: 'image/webp',
          },
    );
    const app = await buildApp({
      engine: makeEngine({
        bucket: 'private-bucket',
        client: { send } as unknown as AssetStore['client'],
        sign: vi.fn(),
      }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', OPENGEN_MEDIA_SIGNING_SECRET: secret },
    });
    try {
      const jpgToken = createMediaCapabilityToken({
        key: jpgKey,
        mediaType: 'image/jpeg',
        secret,
      }).token;
      const webpToken = createMediaCapabilityToken({
        key: webpKey,
        mediaType: 'image/webp',
        secret,
      }).token;

      const jpgRes = await app.inject({ method: 'GET', url: `/media/${jpgToken}` });
      expect(jpgRes.statusCode).toBe(200);
      expect(jpgRes.headers['content-type']).toBe('image/jpeg');
      expect(jpgRes.rawPayload.equals(jpgBytes)).toBe(true);

      const webpRes = await app.inject({ method: 'GET', url: `/media/${webpToken}` });
      expect(webpRes.statusCode).toBe(200);
      expect(webpRes.headers['content-type']).toBe('image/webp');
      expect(webpRes.rawPayload.equals(webpBytes)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('defaults first-party media capability tokens and signers to 86400 seconds (24 hours) and supports custom bounded defaults', async () => {
    expect(MEDIA_CAPABILITY_DEFAULT_TTL_SECONDS).toBe(86_400);
    expect(MEDIA_CAPABILITY_MAX_TTL_SECONDS).toBe(604_800);
    const nowMs = Date.UTC(2026, 11, 16, 12, 0, 0);
    const key = `outputs/${jobId}/${fileId}.mp4`;

    const created = createMediaCapabilityToken({
      key,
      mediaType: 'video/mp4',
      secret,
      nowMs,
    });
    expect(Date.parse(created.expiresAt) - nowMs).toBe(86_400_000);
    const verified = verifyMediaCapabilityToken(created.token, secret, nowMs + 86_399_000);
    expect(verified).toMatchObject({ ok: true, remainingSeconds: 1 });

    const fallbackSign = vi.fn();
    const signer = createMediaCapabilitySigner({
      publicOrigin,
      secret,
      storage: { sign: fallbackSign },
      now: () => nowMs,
    });
    const signed = await signer.sign(key, 'video/mp4');
    expect(Date.parse(signed.expiresAt!) - nowMs).toBe(86_400_000);
    expect(fallbackSign).not.toHaveBeenCalled();

    const customSigner = createMediaCapabilitySigner({
      publicOrigin,
      secret,
      storage: { sign: fallbackSign },
      defaultTtlSeconds: 172_800,
      now: () => nowMs,
    });
    const customSigned = await customSigner.sign(key, 'video/mp4');
    expect(Date.parse(customSigned.expiresAt!) - nowMs).toBe(172_800_000);
    expect(fallbackSign).not.toHaveBeenCalled();
  });

  it('serves GET and HEAD /media/:token/download as Content-Disposition attachments for inline and redirected media', async () => {
    const pngKey = `outputs/${jobId}/${fileId}.png`;
    const mp4Key = `outputs/${jobId}/${fileId}.mp4`;
    const send = vi.fn(
      async (command: { constructor: { name: string }; input: { Key: string } }) => {
        if (command.constructor.name === 'HeadObjectCommand') {
          return { ContentLength: pngBytes.length, ContentType: 'image/png' };
        }
        return {
          Body: Readable.from([pngBytes]),
          ContentLength: pngBytes.length,
          ContentType: 'image/png',
        };
      },
    );
    const sign = vi.fn(
      async (
        key: string,
        mediaType: string,
        _ttl?: number,
        options?: { responseContentDisposition?: string },
      ) => ({
        storageKey: key,
        url: `https://r2.private.example/${key}?X-Amz-Signature=abc${options?.responseContentDisposition ? `&response-content-disposition=${encodeURIComponent(options.responseContentDisposition)}` : ''}`,
        mediaType,
        fidelity: 'unverified' as const,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      }),
    );
    let purged = false;
    const app = await buildApp({
      engine: makeEngine({
        bucket: 'private-bucket',
        client: { send } as unknown as AssetStore['client'],
        sign,
      }),
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    // Register a purged-job check using a second app instance below as well.
    try {
      const pngToken = createMediaCapabilityToken({
        key: pngKey,
        mediaType: 'image/png',
        secret,
        expiresInSeconds: 600,
      }).token;
      const mp4Token = createMediaCapabilityToken({
        key: mp4Key,
        mediaType: 'video/mp4',
        secret,
        expiresInSeconds: 600,
      }).token;
      const expiredToken = createMediaCapabilityToken({
        key: mp4Key,
        mediaType: 'video/mp4',
        secret,
        expiresInSeconds: 60,
        nowMs: Date.now() - 120_000,
      }).token;

      // Inline PNG GET /download returns 200 with attachment disposition and strips query params.
      const pngGet = await app.inject({
        method: 'GET',
        url: `/media/${pngToken}/download?utm_source=mobile_test`,
      });
      expect(pngGet.statusCode).toBe(200);
      expect(pngGet.headers['content-type']).toBe('image/png');
      expect(pngGet.headers['content-disposition']).toBe(
        `attachment; filename="opengen-${jobId.slice(0, 8)}.png"`,
      );
      expect(pngGet.headers['cache-control']).toBe('private, no-store');
      expect(pngGet.rawPayload.equals(pngBytes)).toBe(true);

      // HEAD /download returns attachment disposition with no body.
      const pngHead = await app.inject({
        method: 'HEAD',
        url: `/media/${pngToken}/download?utm_source=mobile_test`,
      });
      expect(pngHead.statusCode).toBe(200);
      expect(pngHead.headers['content-disposition']).toBe(
        `attachment; filename="opengen-${jobId.slice(0, 8)}.png"`,
      );
      expect(pngHead.rawPayload.length).toBe(0);

      // Video MP4 GET /download redirects 302 with ResponseContentDisposition bound into storage.sign.
      const mp4Download = await app.inject({
        method: 'GET',
        url: `/media/${mp4Token}/download?utm_source=mobile_test`,
      });
      expect(mp4Download.statusCode).toBe(302);
      expect(mp4Download.headers['cache-control']).toBe('private, no-store');
      expect(sign).toHaveBeenLastCalledWith(mp4Key, 'video/mp4', expect.any(Number), {
        responseContentDisposition: `attachment; filename="opengen-${jobId.slice(0, 8)}.mp4"`,
      });
      expect(mp4Download.headers.location).toContain('response-content-disposition=attachment');

      // Regular inline video GET /media/:token still calls 3-argument storage.sign without attachment disposition.
      const mp4Inline = await app.inject({ method: 'GET', url: `/media/${mp4Token}` });
      expect(mp4Inline.statusCode).toBe(302);
      expect(sign).toHaveBeenLastCalledWith(mp4Key, 'video/mp4', expect.any(Number));
      expect(mp4Inline.headers.location).not.toContain('response-content-disposition');

      // Expired and invalid download links return 410 and 403 without touching storage.
      const expiredRes = await app.inject({
        method: 'GET',
        url: `/media/${expiredToken}/download`,
      });
      expect(expiredRes.statusCode).toBe(410);
      expect(expiredRes.json().error.code).toBe('media_link_expired');

      const invalidRes = await app.inject({
        method: 'GET',
        url: '/media/v1.tampered.token.mp4/download',
      });
      expect(invalidRes.statusCode).toBe(403);
      expect(invalidRes.json().error.code).toBe('invalid_media_link');
    } finally {
      await app.close();
    }

    purged = true;
    const purgedApp = await buildApp({
      engine: {
        ...makeEngine({ sign }),
        isJobOutputsPurged: async () => purged,
      } as EngineLike,
      publicUrl: publicOrigin,
      env: { NODE_ENV: 'test', MR_SESSION_SECRET: secret },
    });
    try {
      const mp4Token = createMediaCapabilityToken({
        key: mp4Key,
        mediaType: 'video/mp4',
        secret,
        expiresInSeconds: 600,
      }).token;
      const purgedRes = await purgedApp.inject({
        method: 'GET',
        url: `/media/${mp4Token}/download`,
      });
      expect(purgedRes.statusCode).toBe(410);
      expect(purgedRes.json().error.code).toBe('media_outputs_purged');
    } finally {
      await purgedApp.close();
    }
  });
});
