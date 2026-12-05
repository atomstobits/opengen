import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';

export interface WebhookPublicJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  alg: 'EdDSA';
  use: 'sig';
  kid: string;
  x: string;
}

export interface WebhookJwksDocument {
  keys: WebhookPublicJwk[];
}

export interface WebhookSigningKey {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicJwk: WebhookPublicJwk;
  active: boolean;
}

export interface WebhookVerificationKey {
  kid: string;
  publicKey: KeyObject;
  publicJwk: WebhookPublicJwk;
}

export interface WebhookKeyRing {
  readonly signingKey: WebhookSigningKey | null;
  readonly verificationKeys: readonly WebhookVerificationKey[];
  toJwks(): WebhookJwksDocument;
}

export interface WebhookSignatureHeaders {
  'X-OpenGen-Webhook-Request-Id': string;
  'X-OpenGen-Webhook-Workspace-Id': string;
  'X-OpenGen-Webhook-Timestamp': string;
  'X-OpenGen-Webhook-Key-Id': string;
  'X-OpenGen-Webhook-Signature': string;
}

const KID_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

function defaultKidFromX(x: string): string {
  return `og_whk_${createHash('sha256').update(x).digest('hex').slice(0, 16)}`;
}

function validateKid(kid: unknown, fallbackX: string): string {
  if (kid === undefined || kid === null || kid === '') return defaultKidFromX(fallbackX);
  if (typeof kid !== 'string' || !KID_PATTERN.test(kid)) {
    throw new Error('Webhook signing key kid must match ^[A-Za-z0-9_.-]{1,128}$.');
  }
  return kid;
}

function exportPublicJwk(publicKey: KeyObject, kid?: unknown): WebhookPublicJwk {
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Webhook signing keys must use Ed25519.');
  }
  const exported = publicKey.export({ format: 'jwk' }) as JsonWebKey;
  if (exported.kty !== 'OKP' || exported.crv !== 'Ed25519' || typeof exported.x !== 'string') {
    throw new Error('Failed to export Ed25519 public JWK.');
  }
  return {
    kty: 'OKP',
    crv: 'Ed25519',
    alg: 'EdDSA',
    use: 'sig',
    kid: validateKid(kid, exported.x),
    x: exported.x,
  };
}

/** Generate a fresh Ed25519 webhook signing key pair (for tests, bootstrap, or key rotation). */
export function generateWebhookSigningKey(kid?: string): WebhookSigningKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicJwk = exportPublicJwk(publicKey, kid);
  return {
    kid: publicJwk.kid,
    privateKey,
    publicKey,
    publicJwk,
    active: true,
  };
}

/** Parse one private or verification-only Ed25519 key descriptor from PEM or JWK. */
export function parseWebhookKeyEntry(entry: unknown): WebhookSigningKey | WebhookVerificationKey {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('Webhook signing key entry must be a JSON object.');
  }
  const raw = entry as Record<string, unknown>;
  if (raw.active !== undefined && typeof raw.active !== 'boolean') {
    throw new Error('Webhook signing key active flag must be a boolean.');
  }
  const active = raw.active ?? true;

  // Private key paths (PEM, nested privateJwk, or top-level private OKP JWK with `d`).
  let privateKey: KeyObject | null = null;
  if (typeof raw.privateKeyPem === 'string' && raw.privateKeyPem.trim()) {
    privateKey = createPrivateKey({ key: raw.privateKeyPem, format: 'pem' });
  } else if (raw.privateJwk && typeof raw.privateJwk === 'object') {
    privateKey = createPrivateKey({ key: raw.privateJwk as JsonWebKey, format: 'jwk' });
  } else if (raw.kty === 'OKP' && raw.crv === 'Ed25519' && typeof raw.d === 'string') {
    privateKey = createPrivateKey({ key: raw as unknown as JsonWebKey, format: 'jwk' });
  }

  if (privateKey) {
    if (privateKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('Webhook private signing key must be Ed25519.');
    }
    const publicKey = createPublicKey(privateKey);
    const publicJwk = exportPublicJwk(publicKey, raw.kid);
    return {
      kid: publicJwk.kid,
      privateKey,
      publicKey,
      publicJwk,
      active,
    };
  }

  // Verification-only public key paths (for retired rotated keys remaining in JWKS).
  let publicKey: KeyObject | null = null;
  if (typeof raw.publicKeyPem === 'string' && raw.publicKeyPem.trim()) {
    publicKey = createPublicKey({ key: raw.publicKeyPem, format: 'pem' });
  } else if (raw.publicJwk && typeof raw.publicJwk === 'object') {
    publicKey = createPublicKey({ key: raw.publicJwk as JsonWebKey, format: 'jwk' });
  } else if (raw.kty === 'OKP' && raw.crv === 'Ed25519' && typeof raw.x === 'string') {
    publicKey = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: raw.x },
      format: 'jwk',
    });
  }

  if (!publicKey) {
    throw new Error('Webhook key entry must provide an Ed25519 private or public PEM/JWK.');
  }
  const publicJwk = exportPublicJwk(publicKey, raw.kid);
  return {
    kid: publicJwk.kid,
    publicKey,
    publicJwk,
  };
}

function isSigningKey(key: WebhookSigningKey | WebhookVerificationKey): key is WebhookSigningKey {
  return 'privateKey' in key;
}

export function createWebhookKeyRing(
  entries: readonly (WebhookSigningKey | WebhookVerificationKey)[],
): WebhookKeyRing {
  const seen = new Set<string>();
  const verificationKeys: WebhookVerificationKey[] = [];
  let signingKey: WebhookSigningKey | null = null;

  for (const entry of entries) {
    if (seen.has(entry.kid)) {
      throw new Error(`Duplicate webhook signing key id "${entry.kid}".`);
    }
    seen.add(entry.kid);
    // Re-construct a clean public-only JWK to guarantee no private `d` ever enters JWKS.
    const cleanJwk: WebhookPublicJwk = {
      kty: 'OKP',
      crv: 'Ed25519',
      alg: 'EdDSA',
      use: 'sig',
      kid: entry.publicJwk.kid,
      x: entry.publicJwk.x,
    };
    verificationKeys.push({
      kid: entry.kid,
      publicKey: entry.publicKey,
      publicJwk: cleanJwk,
    });
    if (isSigningKey(entry) && entry.active && !signingKey) {
      signingKey = { ...entry, publicJwk: cleanJwk };
    }
  }

  return {
    signingKey,
    verificationKeys,
    toJwks(): WebhookJwksDocument {
      return {
        keys: verificationKeys.map((item) => ({ ...item.publicJwk })),
      };
    },
  };
}

/**
 * Load Ed25519 webhook signing/verification keys from environment:
 * - `OPENGEN_WEBHOOK_SIGNING_KEYS_JSON`: JSON array (or `{ keys: [...] }`) supporting multi-key `kid` rotation.
 * - `OPENGEN_WEBHOOK_SIGNING_PRIVATE_KEY_PEM` (+ optional `OPENGEN_WEBHOOK_SIGNING_KEY_ID`): single PEM key.
 * - `OPENGEN_WEBHOOK_SIGNING_KEY_JWK` (+ optional `OPENGEN_WEBHOOK_SIGNING_KEY_ID`): single JSON JWK key.
 * Returns an empty key ring when none are configured.
 */
export function loadWebhookKeyRingFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WebhookKeyRing {
  const jsonRaw = env.OPENGEN_WEBHOOK_SIGNING_KEYS_JSON?.trim();
  if (jsonRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonRaw);
    } catch {
      throw new Error('OPENGEN_WEBHOOK_SIGNING_KEYS_JSON must be valid JSON.');
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { keys?: unknown }).keys)
        ? (parsed as { keys: unknown[] }).keys
        : null;
    if (!items || !items.length) {
      throw new Error('OPENGEN_WEBHOOK_SIGNING_KEYS_JSON must contain at least one Ed25519 key.');
    }
    return createWebhookKeyRing(items.map((item) => parseWebhookKeyEntry(item)));
  }

  const singlePem = env.OPENGEN_WEBHOOK_SIGNING_PRIVATE_KEY_PEM?.trim();
  if (singlePem) {
    return createWebhookKeyRing([
      parseWebhookKeyEntry({
        kid: env.OPENGEN_WEBHOOK_SIGNING_KEY_ID?.trim() || undefined,
        privateKeyPem: singlePem,
        active: true,
      }),
    ]);
  }

  const singleJwkRaw = env.OPENGEN_WEBHOOK_SIGNING_KEY_JWK?.trim();
  if (singleJwkRaw) {
    let parsedJwk: unknown;
    try {
      parsedJwk = JSON.parse(singleJwkRaw);
    } catch {
      throw new Error('OPENGEN_WEBHOOK_SIGNING_KEY_JWK must be valid JSON.');
    }
    const kidOverride = env.OPENGEN_WEBHOOK_SIGNING_KEY_ID?.trim() || undefined;
    const entry =
      parsedJwk && typeof parsedJwk === 'object' && !Array.isArray(parsedJwk)
        ? {
            ...(parsedJwk as Record<string, unknown>),
            ...(kidOverride ? { kid: kidOverride } : {}),
          }
        : parsedJwk;
    return createWebhookKeyRing([parseWebhookKeyEntry(entry)]);
  }

  return createWebhookKeyRing([]);
}

/** Canonical signed message: `${requestId}\n${workspaceId}\n${timestamp}\n${sha256Hex(rawBody)}`. */
export function webhookSigningMessage(input: {
  requestId: string;
  workspaceId: string;
  timestamp: string;
  rawBody: string | Uint8Array;
}): Buffer {
  const bodyHash = createHash('sha256').update(input.rawBody).digest('hex');
  return Buffer.from(
    `${input.requestId}\n${input.workspaceId}\n${input.timestamp}\n${bodyHash}`,
    'utf8',
  );
}

/** Sign an outbound ad-hoc per-job webhook delivery using the active Ed25519 key. */
export function signAdHocWebhook(
  key: WebhookSigningKey,
  input: {
    requestId: string;
    workspaceId: string;
    timestamp?: string;
    rawBody: string | Uint8Array;
  },
): WebhookSignatureHeaders {
  const timestamp = input.timestamp ?? String(Math.floor(Date.now() / 1000));
  const payload = webhookSigningMessage({
    requestId: input.requestId,
    workspaceId: input.workspaceId,
    timestamp,
    rawBody: input.rawBody,
  });
  const signature = sign(null, payload, key.privateKey).toString('hex');
  return {
    'X-OpenGen-Webhook-Request-Id': input.requestId,
    'X-OpenGen-Webhook-Workspace-Id': input.workspaceId,
    'X-OpenGen-Webhook-Timestamp': timestamp,
    'X-OpenGen-Webhook-Key-Id': key.kid,
    'X-OpenGen-Webhook-Signature': signature,
  };
}

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

/** Verify an inbound OpenGen ad-hoc webhook request against a public `/.well-known/webhook-jwks.json` document. */
export function verifyAdHocWebhookSignature(options: {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string | Uint8Array;
  jwks: WebhookJwksDocument;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}): { ok: true; kid: string } | { ok: false; reason: string } {
  const requestId = readHeader(options.headers, 'x-opengen-webhook-request-id');
  const workspaceId = readHeader(options.headers, 'x-opengen-webhook-workspace-id');
  const timestamp = readHeader(options.headers, 'x-opengen-webhook-timestamp');
  const keyId = readHeader(options.headers, 'x-opengen-webhook-key-id');
  const signature = readHeader(options.headers, 'x-opengen-webhook-signature');

  if (!requestId || !workspaceId || !timestamp || !signature) {
    return { ok: false, reason: 'missing_headers' };
  }
  if (!/^\d{1,15}$/.test(timestamp)) {
    return { ok: false, reason: 'invalid_timestamp' };
  }
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxSkewSeconds = options.maxSkewSeconds ?? 300;
  if (Math.abs(nowSeconds - Number(timestamp)) > maxSkewSeconds) {
    return { ok: false, reason: 'timestamp_skew' };
  }
  if (!/^[0-9a-f]{128}$/i.test(signature)) {
    return { ok: false, reason: 'invalid_signature_format' };
  }

  const candidates = keyId
    ? options.jwks.keys.filter((item) => item.kid === keyId)
    : options.jwks.keys;
  if (!candidates.length) {
    return { ok: false, reason: 'unknown_key_id' };
  }

  const payload = webhookSigningMessage({
    requestId,
    workspaceId,
    timestamp,
    rawBody: options.rawBody,
  });
  const sigBytes = Buffer.from(signature, 'hex');
  for (const jwk of candidates) {
    if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') continue;
    try {
      const publicKey = createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: jwk.x },
        format: 'jwk',
      });
      if (verify(null, payload, publicKey, sigBytes)) {
        return { ok: true, kid: jwk.kid };
      }
    } catch {
      // Malformed candidate key fails closed.
    }
  }
  return { ok: false, reason: 'signature_mismatch' };
}
