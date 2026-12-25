import { createHmac, timingSafeEqual } from 'node:crypto';
import type { OutputAsset } from '@media-router/contracts';
import type { OutputSigner } from './delivery-projection.js';

export const MEDIA_CAPABILITY_SECRET_MIN_LENGTH = 32;
export const MEDIA_CAPABILITY_MIN_ENV_TTL_SECONDS = 60;
export const MEDIA_CAPABILITY_DEFAULT_TTL_SECONDS = 86_400;
export const MEDIA_CAPABILITY_MAX_TTL_SECONDS = 604_800;
const MEDIA_CAPABILITY_HMAC_DOMAIN = 'opengen-media-capability-v1\n';
const PAYLOAD_BYTES = 37; // 16B jobUuid + 16B fileUuid + 1B extCode + 4B uint32BE expUnixSec

const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const OUTPUT_KEY_PATTERN = new RegExp(
  `^outputs/(${UUID_PATTERN})/(${UUID_PATTERN})\\.(png|jpg|webp|mp4|mp3|wav|glb)$`,
);
const TOKEN_PATTERN =
  /^v1\.([A-Za-z0-9_-]{50})\.([A-Za-z0-9_-]{43})\.(png|jpg|webp|mp4|mp3|wav|glb)$/;

export type MediaCapabilityExt = 'png' | 'jpg' | 'webp' | 'mp4' | 'mp3' | 'wav' | 'glb';

const EXT_TO_CODE: Record<MediaCapabilityExt, number> = {
  png: 0,
  jpg: 1,
  webp: 2,
  mp4: 3,
  mp3: 4,
  wav: 5,
  glb: 6,
};
const CODE_TO_EXT: readonly MediaCapabilityExt[] = [
  'png',
  'jpg',
  'webp',
  'mp4',
  'mp3',
  'wav',
  'glb',
];
const EXT_TO_MEDIA_TYPE: Record<MediaCapabilityExt, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  glb: 'model/gltf-binary',
};

export type MediaCapabilityVerification =
  | {
      ok: true;
      key: string;
      jobId: string;
      fileId: string;
      ext: MediaCapabilityExt;
      mediaType: string;
      expiresAtMs: number;
      remainingSeconds: number;
    }
  | {
      ok: false;
      reason: 'expired';
      jobId: string;
      mediaType: string;
      expiresAtMs: number;
    }
  | {
      ok: false;
      reason: 'invalid';
    };

function uuidToBytes(uuid: string): Buffer {
  const hex = uuid.replaceAll('-', '');
  if (!/^[a-f0-9]{32}$/.test(hex)) throw new Error('Invalid canonical UUID.');
  return Buffer.from(hex, 'hex');
}

function bytesToUuid(bytes: Uint8Array, offset: number): string {
  const hex = Buffer.from(bytes.buffer, bytes.byteOffset + offset, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function signPayload(secret: string, payloadB64: string, ext: MediaCapabilityExt): Buffer {
  return createHmac('sha256', secret)
    .update(`${MEDIA_CAPABILITY_HMAC_DOMAIN}${payloadB64}.${ext}`)
    .digest();
}

/** Validate an explicitly supplied media capability signing secret. */
export function validateMediaCapabilitySecret(secret: string | undefined): string | undefined {
  const trimmed = secret?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length < MEDIA_CAPABILITY_SECRET_MIN_LENGTH)
    throw new Error(
      `Media capability signing secret must contain at least ${MEDIA_CAPABILITY_SECRET_MIN_LENGTH} characters.`,
    );
  return trimmed;
}

/**
 * Resolve the HMAC secret for first-party `/media/:token` capabilities.
 * Prefers dedicated `OPENGEN_MEDIA_SIGNING_SECRET`, falling back to `MR_SESSION_SECRET`
 * (with HMAC domain separation). An explicitly configured too-short dedicated secret throws;
 * a missing or short fallback session secret simply leaves first-party signing inactive.
 */
export function resolveMediaCapabilitySecret(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const dedicated = env.OPENGEN_MEDIA_SIGNING_SECRET?.trim();
  if (dedicated) {
    if (dedicated.length < MEDIA_CAPABILITY_SECRET_MIN_LENGTH)
      throw new Error(
        `OPENGEN_MEDIA_SIGNING_SECRET must contain at least ${MEDIA_CAPABILITY_SECRET_MIN_LENGTH} characters.`,
      );
    return dedicated;
  }
  const session = env.MR_SESSION_SECRET?.trim();
  return session && session.length >= MEDIA_CAPABILITY_SECRET_MIN_LENGTH ? session : undefined;
}

/** Validate an explicit first-party `/media/:token` capability TTL in seconds (1–604800). */
export function validateMediaCapabilityTtlSeconds(ttlSeconds: number | undefined): number {
  if (ttlSeconds === undefined) return MEDIA_CAPABILITY_DEFAULT_TTL_SECONDS;
  if (
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > MEDIA_CAPABILITY_MAX_TTL_SECONDS
  )
    throw Object.assign(new Error('Media read capability must expire within 7 days.'), {
      statusCode: 400,
    });
  return ttlSeconds;
}

/**
 * Resolve the default TTL for first-party `/media/:token` capabilities from
 * `OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS` (default 86400s / 24 hours, bounded to 60–604800s).
 * Throws on an explicitly configured invalid or out-of-range value.
 */
export function resolveMediaCapabilityTtlSeconds(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const raw = env.OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS?.trim();
  if (!raw) return MEDIA_CAPABILITY_DEFAULT_TTL_SECONDS;
  if (!/^\d+$/.test(raw)) {
    throw new Error(
      `OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS must be an integer between ${MEDIA_CAPABILITY_MIN_ENV_TTL_SECONDS} and ${MEDIA_CAPABILITY_MAX_TTL_SECONDS}.`,
    );
  }
  const parsed = Number(raw);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < MEDIA_CAPABILITY_MIN_ENV_TTL_SECONDS ||
    parsed > MEDIA_CAPABILITY_MAX_TTL_SECONDS
  ) {
    throw new Error(
      `OPENGEN_MEDIA_CAPABILITY_TTL_SECONDS must be an integer between ${MEDIA_CAPABILITY_MIN_ENV_TTL_SECONDS} and ${MEDIA_CAPABILITY_MAX_TTL_SECONDS}.`,
    );
  }
  return parsed;
}

/**
 * First-party media capability URLs require an HTTPS public origin without credentials
 * so customer output invariants remain strict across web, MCP, and compatibility surfaces.
 */
export function resolveMediaCapabilityOrigin(publicUrl: string | undefined): string | undefined {
  const raw = publicUrl?.trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function createMediaCapabilityToken(options: {
  key: string;
  mediaType: string;
  secret: string;
  expiresInSeconds?: number;
  nowMs?: number;
}): { token: string; expiresAt: string; ext: MediaCapabilityExt } {
  const secret = validateMediaCapabilitySecret(options.secret);
  if (!secret) throw new Error('Media capability signing secret is required.');
  const expiresIn = options.expiresInSeconds ?? MEDIA_CAPABILITY_DEFAULT_TTL_SECONDS;
  if (
    !Number.isSafeInteger(expiresIn) ||
    expiresIn < 1 ||
    expiresIn > MEDIA_CAPABILITY_MAX_TTL_SECONDS
  )
    throw Object.assign(new Error('Media read capability must expire within 7 days.'), {
      statusCode: 400,
    });
  const match = OUTPUT_KEY_PATTERN.exec(options.key);
  if (!match) throw new Error('Invalid owned output storage key.');
  const jobId = match[1]!;
  const fileId = match[2]!;
  const ext = match[3] as MediaCapabilityExt;
  if (EXT_TO_MEDIA_TYPE[ext] !== options.mediaType)
    throw new Error('Output media type does not match object extension.');

  const nowMs = options.nowMs ?? Date.now();
  const expUnixSec = Math.floor(nowMs / 1000) + expiresIn;
  if (!Number.isSafeInteger(expUnixSec) || expUnixSec <= 0 || expUnixSec > 0xffffffff)
    throw new Error('Media capability expiry timestamp out of range.');

  const payload = Buffer.allocUnsafe(PAYLOAD_BYTES);
  uuidToBytes(jobId).copy(payload, 0);
  uuidToBytes(fileId).copy(payload, 16);
  payload.writeUInt8(EXT_TO_CODE[ext], 32);
  payload.writeUInt32BE(expUnixSec, 33);

  const payloadB64 = payload.toString('base64url');
  const sigB64 = signPayload(secret, payloadB64, ext).toString('base64url');
  return {
    token: `v1.${payloadB64}.${sigB64}.${ext}`,
    expiresAt: new Date(expUnixSec * 1000).toISOString(),
    ext,
  };
}

export function verifyMediaCapabilityToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): MediaCapabilityVerification {
  if (
    typeof token !== 'string' ||
    typeof secret !== 'string' ||
    secret.length < MEDIA_CAPABILITY_SECRET_MIN_LENGTH
  )
    return { ok: false, reason: 'invalid' };
  const match = TOKEN_PATTERN.exec(token);
  if (!match) return { ok: false, reason: 'invalid' };
  const payloadB64 = match[1]!;
  const sigB64 = match[2]!;
  const ext = match[3] as MediaCapabilityExt;

  const actualSig = Buffer.from(sigB64, 'base64url');
  if (actualSig.length !== 32 || actualSig.toString('base64url') !== sigB64)
    return { ok: false, reason: 'invalid' };
  const expectedSig = signPayload(secret, payloadB64, ext);
  if (!timingSafeEqual(actualSig, expectedSig)) return { ok: false, reason: 'invalid' };

  const payload = Buffer.from(payloadB64, 'base64url');
  if (payload.length !== PAYLOAD_BYTES || payload.toString('base64url') !== payloadB64)
    return { ok: false, reason: 'invalid' };
  const extCode = payload.readUInt8(32);
  const decodedExt = CODE_TO_EXT[extCode];
  if (!decodedExt || decodedExt !== ext) return { ok: false, reason: 'invalid' };

  const jobId = bytesToUuid(payload, 0);
  const fileId = bytesToUuid(payload, 16);
  const expUnixSec = payload.readUInt32BE(33);
  const expiresAtMs = expUnixSec * 1000;
  const mediaType = EXT_TO_MEDIA_TYPE[decodedExt];
  if (nowMs >= expiresAtMs) return { ok: false, reason: 'expired', jobId, mediaType, expiresAtMs };

  return {
    ok: true,
    key: `outputs/${jobId}/${fileId}.${decodedExt}`,
    jobId,
    fileId,
    ext: decodedExt,
    mediaType,
    expiresAtMs,
    remainingSeconds: Math.max(1, Math.ceil((expiresAtMs - nowMs) / 1000)),
  };
}

/**
 * Parse and cryptographically verify a canonical first-party capability URL.
 * Requires no query string or fragment so MCP/internal callers promote only canonical minted URLs.
 */
export function parseMediaCapabilityUrl(
  rawUrl: string,
  publicOrigin: string,
  secret: string,
  nowMs = Date.now(),
): Extract<MediaCapabilityVerification, { ok: true }> | null {
  try {
    const url = new URL(rawUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.origin !== publicOrigin
    )
      return null;
    if (!url.pathname.startsWith('/media/')) return null;
    const token = url.pathname.slice('/media/'.length);
    if (!token || token.includes('/')) return null;
    const verified = verifyMediaCapabilityToken(token, secret, nowMs);
    return verified.ok ? verified : null;
  } catch {
    return null;
  }
}

/**
 * Wraps a private storage signer so customer-facing outputs receive compact, query-free,
 * first-party OpenGen URLs (`https://<origin>/media/v1.<payload>.<sig>.<ext>`) while
 * retaining `assertOutputAvailable` verification against private storage.
 */
export function createMediaCapabilitySigner(options: {
  publicOrigin: string;
  secret: string;
  storage: OutputSigner;
  defaultTtlSeconds?: number;
  now?: () => number;
}): OutputSigner {
  const origin = resolveMediaCapabilityOrigin(options.publicOrigin);
  if (!origin) throw new Error('First-party media capability URLs require an HTTPS public origin.');
  const secret = validateMediaCapabilitySecret(options.secret);
  if (!secret) throw new Error('First-party media capability URLs require a signing secret.');
  const defaultTtlSeconds = validateMediaCapabilityTtlSeconds(options.defaultTtlSeconds);
  const now = options.now ?? Date.now;

  return {
    ...(options.storage.assertOutputAvailable
      ? {
          assertOutputAvailable: (jobId, key, mediaType, expectedBytes) =>
            options.storage.assertOutputAvailable!(jobId, key, mediaType, expectedBytes),
        }
      : {}),
    async sign(
      key: string,
      mediaType: string,
      expiresIn = defaultTtlSeconds,
    ): Promise<OutputAsset> {
      const { token, expiresAt } = createMediaCapabilityToken({
        key,
        mediaType,
        secret,
        expiresInSeconds: expiresIn,
        nowMs: now(),
      });
      return {
        storageKey: key,
        url: `${origin}/media/${token}`,
        mediaType,
        fidelity: 'unverified',
        expiresAt,
      };
    },
  };
}
