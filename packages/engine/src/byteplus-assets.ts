import { createHash, createHmac } from 'node:crypto';
import { providerJson, providerObject, type ProviderJson } from './provider-http.js';

export type BytePlusAssetType = 'Image' | 'Video' | 'Audio';

export interface BytePlusAssetsConfig {
  accessKey: string;
  secretKey: string;
  groupId: string;
  projectName: string;
}

export type BytePlusAssetsConfigResolution =
  { configured: true; config: BytePlusAssetsConfig } | { configured: false; partialError?: string };

export type BytePlusAssetErrorKind = 'rejected' | 'timeout' | 'request';

export class BytePlusAssetError extends Error {
  constructor(
    readonly kind: BytePlusAssetErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'BytePlusAssetError';
  }
}

export interface BytePlusAssetStatus {
  status: 'Active' | 'Processing' | 'Failed' | 'Unknown';
  url?: string;
}

export interface BytePlusAssetsCallOptions {
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
  pollIntervalMs?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onAssetCreated?: (assetId: string) => void;
}

export const BYTEPLUS_ASSETS_ENDPOINT = 'https://ark.ap-southeast-1.byteplusapi.com';
export const BYTEPLUS_ASSETS_HOST = 'ark.ap-southeast-1.byteplusapi.com';
export const BYTEPLUS_ASSETS_REGION = 'ap-southeast-1';
export const BYTEPLUS_ASSETS_SERVICE = 'ark';
export const BYTEPLUS_ASSETS_API_VERSION = '2024-01-01';
export const BYTEPLUS_ASSETS_DEFAULT_PROJECT = 'default';

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_INTERVAL_MS = 3_000;
const DEFAULT_DEADLINE_MS = 120_000;

export function resolveBytePlusAssetsConfig(
  env: NodeJS.ProcessEnv = process.env,
): BytePlusAssetsConfigResolution {
  const accessKey = env.BYTEPLUS_ASSETS_ACCESS_KEY?.trim() ?? '';
  const secretKey = env.BYTEPLUS_ASSETS_SECRET_KEY?.trim() ?? '';
  const groupId = env.BYTEPLUS_ASSETS_GROUP_ID?.trim() ?? '';
  const projectName = env.BYTEPLUS_ASSETS_PROJECT_NAME?.trim() || BYTEPLUS_ASSETS_DEFAULT_PROJECT;

  const present = [accessKey, secretKey, groupId].filter(Boolean).length;
  if (present === 0) return { configured: false };
  if (present < 3) {
    return {
      configured: false,
      partialError:
        'BytePlus Assets configuration is incomplete; configure BYTEPLUS_ASSETS_ACCESS_KEY, BYTEPLUS_ASSETS_SECRET_KEY, and BYTEPLUS_ASSETS_GROUP_ID together.',
    };
  }
  if ([accessKey, secretKey, groupId, projectName].some((v) => /[\u0000-\u001f\u007f]/.test(v))) {
    return {
      configured: false,
      partialError: 'BytePlus Assets configuration contains unsupported control characters.',
    };
  }
  return {
    configured: true,
    config: { accessKey, secretKey, groupId, projectName },
  };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function formatXDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export interface SignedBytePlusRequest {
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  credentialScope: string;
  signature: string;
}

/**
 * Signs a BytePlus/Volcengine OpenAPI request with HMAC-SHA256 (V4).
 * Unlike AWS SigV4, Volcengine/BytePlus derives kDate directly from the raw secret key
 * without an "AWS4" prefix and terminates the credential scope with "/request".
 */
export function signBytePlusOpenApiRequest(params: {
  method: string;
  url: string;
  region: string;
  service: string;
  accessKey: string;
  secretKey: string;
  body: string;
  date?: Date;
  contentType?: string;
}): SignedBytePlusRequest {
  const parsed = new URL(params.url);
  const method = params.method.toUpperCase();
  const canonicalUri = parsed.pathname || '/';
  const contentType = params.contentType ?? 'application/json';
  const xDate = formatXDate(params.date ?? new Date());
  const shortDate = xDate.slice(0, 8);
  const contentSha256 = sha256Hex(params.body);

  const sortedQuery = [...parsed.searchParams.entries()]
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
    .sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? (aVal < bVal ? -1 : aVal > bVal ? 1 : 0) : aKey < bKey ? -1 : 1,
    )
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  const headerPairs: readonly [string, string][] = [
    ['content-type', contentType],
    ['host', parsed.host],
    ['x-content-sha256', contentSha256],
    ['x-date', xDate],
  ];
  const canonicalHeaders = `${headerPairs.map(([k, v]) => `${k}:${v.trim()}`).join('\n')}\n`;
  const signedHeaders = headerPairs.map(([k]) => k).join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    sortedQuery,
    canonicalHeaders,
    signedHeaders,
    contentSha256,
  ].join('\n');

  const credentialScope = `${shortDate}/${params.region}/${params.service}/request`;
  const stringToSign = ['HMAC-SHA256', xDate, credentialScope, sha256Hex(canonicalRequest)].join(
    '\n',
  );

  const kDate = hmacSha256(Buffer.from(params.secretKey, 'utf8'), shortDate);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, params.service);
  const kSigning = hmacSha256(kService, 'request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  const authorization = `HMAC-SHA256 Credential=${params.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    headers: {
      'Content-Type': contentType,
      Host: parsed.host,
      'X-Date': xDate,
      'X-Content-Sha256': contentSha256,
      Authorization: authorization,
    },
    canonicalRequest,
    stringToSign,
    credentialScope,
    signature,
  };
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function buildActionUrl(action: string): string {
  const url = new URL('/', BYTEPLUS_ASSETS_ENDPOINT);
  url.searchParams.set('Action', action);
  url.searchParams.set('Version', BYTEPLUS_ASSETS_API_VERSION);
  return url.toString();
}

async function invokeAssetsAction(
  action: 'CreateAsset' | 'GetAsset' | 'DeleteAsset',
  payload: Record<string, unknown>,
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<ProviderJson> {
  const request = options.fetch ?? fetch;
  const url = buildActionUrl(action);
  const body = JSON.stringify(payload);
  const signed = signBytePlusOpenApiRequest({
    method: 'POST',
    url,
    region: BYTEPLUS_ASSETS_REGION,
    service: BYTEPLUS_ASSETS_SERVICE,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    body,
  });

  const timeoutSignal = AbortSignal.timeout(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([timeoutSignal, options.signal]) : timeoutSignal;

  let response: Response;
  try {
    response = await request(url, {
      method: 'POST',
      redirect: 'error',
      headers: signed.headers,
      body,
      signal,
    });
  } catch {
    throw new BytePlusAssetError(
      'request',
      `BytePlus Assets ${action} request failed before video submission.`,
    );
  }

  if (!response.ok) {
    await response.body?.cancel();
    throw new BytePlusAssetError(
      response.status >= 400 && response.status < 500 ? 'rejected' : 'request',
      `BytePlus Assets ${action} failed (HTTP ${response.status}).`,
    );
  }

  let parsed: ProviderJson;
  try {
    parsed = await providerJson(response);
  } catch {
    throw new BytePlusAssetError(
      'request',
      `BytePlus Assets ${action} returned an unreadable response.`,
    );
  }

  const metadata = providerObject(parsed.ResponseMetadata);
  const error = providerObject(metadata.Error);
  if (typeof error.Code === 'string' && error.Code.length > 0) {
    throw new BytePlusAssetError('rejected', `BytePlus Assets ${action} rejected the request.`);
  }

  return providerObject(parsed.Result);
}

/**
 * Registers an external media URL in the BytePlus ModelArk Assets library with
 * Moderation.Strategy="Skip" so Seedance 2.x accepts photorealistic human portraits
 * via asset://<assetId> URIs.
 */
export async function createBytePlusAsset(
  publicUrl: string,
  assetType: BytePlusAssetType,
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<string> {
  const result = await invokeAssetsAction(
    'CreateAsset',
    {
      GroupId: config.groupId,
      URL: publicUrl,
      AssetType: assetType,
      Moderation: { Strategy: 'Skip' },
      ProjectName: config.projectName,
    },
    config,
    options,
  );
  if (typeof result.Id !== 'string' || !result.Id.trim()) {
    throw new BytePlusAssetError('request', 'BytePlus Assets CreateAsset returned no asset ID.');
  }
  return result.Id.trim();
}

export async function getBytePlusAssetStatus(
  assetId: string,
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<BytePlusAssetStatus> {
  const result = await invokeAssetsAction(
    'GetAsset',
    {
      Id: assetId,
      ProjectName: config.projectName,
    },
    config,
    options,
  );
  const rawStatus = typeof result.Status === 'string' ? result.Status : '';
  const status: BytePlusAssetStatus['status'] =
    rawStatus === 'Active' || rawStatus === 'Processing' || rawStatus === 'Failed'
      ? rawStatus
      : 'Unknown';
  const url = typeof result.URL === 'string' && result.URL ? result.URL : undefined;
  return { status, ...(url ? { url } : {}) };
}

/** Creates an asset and polls GetAsset until Status is Active. */
export async function ingestBytePlusAsset(
  publicUrl: string,
  assetType: BytePlusAssetType,
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<string> {
  const assetId = await createBytePlusAsset(publicUrl, assetType, config, options);
  options.onAssetCreated?.(assetId);

  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const startedAt = now();

  while (true) {
    if (options.signal?.aborted) {
      throw new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.');
    }
    const state = await getBytePlusAssetStatus(assetId, config, options);
    if (state.status === 'Active') return assetId;
    if (state.status === 'Failed') {
      throw new BytePlusAssetError(
        'rejected',
        'BytePlus rejected media asset ingestion before video submission.',
      );
    }
    if (now() - startedAt >= deadlineMs) {
      throw new BytePlusAssetError(
        'timeout',
        'BytePlus media asset ingestion timed out before video submission.',
      );
    }
    await sleep(pollIntervalMs, options.signal);
  }
}

export async function deleteBytePlusAsset(
  assetId: string,
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<void> {
  await invokeAssetsAction(
    'DeleteAsset',
    {
      Id: assetId,
      ProjectName: config.projectName,
    },
    config,
    options,
  );
}

/** Best-effort parallel cleanup; never throws and swallows individual DeleteAsset failures. */
export async function deleteBytePlusAssetsBestEffort(
  assetIds: readonly string[],
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<number> {
  const uniqueIds = [...new Set(assetIds.map((id) => id.trim()).filter(Boolean))];
  if (!uniqueIds.length) return 0;
  const results = await Promise.allSettled(
    uniqueIds.map((id) => deleteBytePlusAsset(id, config, options)),
  );
  return results.filter((result) => result.status === 'fulfilled').length;
}
