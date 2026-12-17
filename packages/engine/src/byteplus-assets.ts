import { createHash, createHmac } from 'node:crypto';
import type { SubmissionFailureCategory } from './adapters.js';
import { classifyProviderErrorBody, readBoundedErrorBody } from './failure-classification.js';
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
  readonly notFound: boolean;
  readonly retryableStatus: boolean;
  readonly retryAfterMs?: number;
  readonly failureCategory?: SubmissionFailureCategory;
  readonly providerCode?: string;
  readonly field?: string;

  constructor(
    readonly kind: BytePlusAssetErrorKind,
    message: string,
    options: {
      notFound?: boolean;
      retryableStatus?: boolean;
      retryAfterMs?: number;
      failureCategory?: SubmissionFailureCategory;
      providerCode?: string;
      field?: string;
    } = {},
  ) {
    super(message);
    this.name = 'BytePlusAssetError';
    this.notFound = Boolean(options.notFound);
    this.retryableStatus = Boolean(options.retryableStatus);
    this.retryAfterMs = options.retryAfterMs;
    this.failureCategory = options.failureCategory;
    this.providerCode = options.providerCode;
    this.field = options.field;
  }
}

export interface BytePlusAssetStatus {
  status: 'Active' | 'Processing' | 'Failed' | 'Unknown';
  url?: string;
  error?: Record<string, unknown>;
}

export interface BytePlusAssetsCallOptions {
  fetch?: typeof fetch;
  requestTimeoutMs?: number;
  pollIntervalMs?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onAssetCreated?: (assetId: string) => void | Promise<void>;
  /** Optional hook invoked before each CreateAsset attempt (including retries) with remaining budget ms. */
  onBeforeCreate?: (remainingMs: number) => void | Promise<void>;
  /** Optional hook invoked before each GetAsset poll iteration with remaining budget ms. */
  onPollTick?: (remainingMs: number) => void | Promise<void>;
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

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function resolveBytePlusAssetsConfig(
  env: NodeJS.ProcessEnv = process.env,
): BytePlusAssetsConfigResolution {
  const rawAccessKey = env.BYTEPLUS_ASSETS_ACCESS_KEY ?? '';
  const rawSecretKey = env.BYTEPLUS_ASSETS_SECRET_KEY ?? '';
  const rawGroupId = env.BYTEPLUS_ASSETS_GROUP_ID ?? '';
  const rawProjectName = env.BYTEPLUS_ASSETS_PROJECT_NAME ?? '';

  const accessKey = rawAccessKey.trim();
  const secretKey = rawSecretKey.trim();
  const groupId = rawGroupId.trim();
  const projectName = rawProjectName.trim() || BYTEPLUS_ASSETS_DEFAULT_PROJECT;

  const present = [accessKey, secretKey, groupId].filter(Boolean).length;
  if (present === 0) {
    if ([rawAccessKey, rawSecretKey, rawGroupId].some((v) => CONTROL_CHARS.test(v))) {
      return {
        configured: false,
        partialError: 'BytePlus Assets configuration contains unsupported control characters.',
      };
    }
    return { configured: false };
  }
  if ([rawAccessKey, rawSecretKey, rawGroupId, rawProjectName].some((v) => CONTROL_CHARS.test(v))) {
    return {
      configured: false,
      partialError: 'BytePlus Assets configuration contains unsupported control characters.',
    };
  }
  if (present < 3) {
    return {
      configured: false,
      partialError:
        'BytePlus Assets configuration is incomplete; configure BYTEPLUS_ASSETS_ACCESS_KEY, BYTEPLUS_ASSETS_SECRET_KEY, and BYTEPLUS_ASSETS_GROUP_ID together.',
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

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 60) {
    return Math.ceil(seconds * 1000);
  }
  return undefined;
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

  const timeoutMs = Math.max(1, options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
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
    const errorBody = await readBoundedErrorBody(response);
    const metaErr = providerObject(providerObject(errorBody.ResponseMetadata).Error);
    const classified = classifyProviderErrorBody(
      Object.keys(metaErr).length ? { code: metaErr.Code, message: metaErr.Message } : errorBody,
      { httpStatus: response.status, provider: 'byteplus' },
    );
    const retryAfterMs =
      response.status === 429 ? parseRetryAfterMs(response.headers.get('retry-after')) : undefined;
    throw new BytePlusAssetError(
      response.status >= 400 && response.status < 500 && response.status !== 429
        ? 'rejected'
        : 'request',
      `BytePlus Assets ${action} failed (HTTP ${response.status}).`,
      {
        notFound: response.status === 404,
        retryableStatus: response.status === 429,
        retryAfterMs,
        failureCategory:
          classified.failureCategory === 'unknown'
            ? response.status >= 500
              ? 'technical'
              : 'invalid'
            : classified.failureCategory,
        providerCode: classified.providerCode ?? 'asset_ingestion_failed',
        field: classified.field,
      },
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
    const code = error.Code.toLowerCase();
    const classified = classifyProviderErrorBody(
      { code: error.Code, message: error.Message },
      { provider: 'byteplus' },
    );
    throw new BytePlusAssetError('rejected', `BytePlus Assets ${action} rejected the request.`, {
      notFound: code.includes('notfound'),
      failureCategory:
        classified.failureCategory === 'unknown' ? 'invalid' : classified.failureCategory,
      providerCode: classified.providerCode ?? 'asset_ingestion_failed',
      field: classified.field,
    });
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
  const resultError = providerObject(result.Error);
  const errorObj: Record<string, unknown> | undefined =
    Object.keys(resultError).length > 0
      ? {
          code: resultError.Code ?? resultError.code,
          message: resultError.Message ?? resultError.message,
        }
      : typeof result.ErrorMessage === 'string' || typeof result.FailReason === 'string'
        ? { message: result.ErrorMessage ?? result.FailReason }
        : undefined;
  return { status, ...(url ? { url } : {}), ...(errorObj ? { error: errorObj } : {}) };
}

/** Creates an asset and polls GetAsset under one monotonic deadline until Status is Active. */
export async function ingestBytePlusAsset(
  publicUrl: string,
  assetType: BytePlusAssetType,
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<string> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const deadlineMs = options.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const requestTimeoutCap = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const deadlineAt = now() + deadlineMs;

  const remainingOrTimeout = (): number => {
    const remaining = deadlineAt - now();
    if (remaining <= 0) {
      throw new BytePlusAssetError(
        'timeout',
        'BytePlus media asset ingestion timed out before video submission.',
      );
    }
    return remaining;
  };

  // CreateAsset is not wired to the shared sibling abort signal once sent: if a sibling
  // asset fails while this CreateAsset request is already in flight, letting the bounded
  // HTTP request finish ensures BytePlus's returned asset ID is captured, persisted, and
  // deleted instead of orphaned. Only HTTP 429 (rejected before creation) is retried.
  let assetId: string | null = null;
  const { signal: siblingAbortSignal, ...createOptions } = options;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (siblingAbortSignal?.aborted) {
      throw new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.');
    }
    const preCreateRemaining = remainingOrTimeout();
    await options.onBeforeCreate?.(preCreateRemaining);
    if (siblingAbortSignal?.aborted) {
      throw new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.');
    }
    const remaining = remainingOrTimeout();
    try {
      assetId = await createBytePlusAsset(publicUrl, assetType, config, {
        ...createOptions,
        requestTimeoutMs: Math.min(requestTimeoutCap, remaining),
      });
      break;
    } catch (error) {
      if (error instanceof BytePlusAssetError && error.retryableStatus && attempt < 2) {
        if (siblingAbortSignal?.aborted) {
          throw new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.');
        }
        const retryRemaining = remainingOrTimeout();
        const waitMs = Math.min(error.retryAfterMs ?? pollIntervalMs, retryRemaining);
        if (waitMs <= 0) remainingOrTimeout();
        await sleep(waitMs, siblingAbortSignal);
        continue;
      }
      throw error;
    }
  }
  if (!assetId) {
    throw new BytePlusAssetError('request', 'BytePlus Assets CreateAsset returned no asset ID.');
  }
  await options.onAssetCreated?.(assetId);

  while (true) {
    if (siblingAbortSignal?.aborted) {
      throw new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.');
    }
    const prePollRemaining = remainingOrTimeout();
    await options.onPollTick?.(prePollRemaining);
    if (siblingAbortSignal?.aborted) {
      throw new BytePlusAssetError('request', 'BytePlus media asset ingestion was aborted.');
    }
    const remaining = remainingOrTimeout();
    const state = await getBytePlusAssetStatus(assetId, config, {
      ...options,
      requestTimeoutMs: Math.min(requestTimeoutCap, remaining),
    });
    if (state.status === 'Failed') {
      const classified = state.error
        ? classifyProviderErrorBody(state.error, { provider: 'byteplus' })
        : null;
      throw new BytePlusAssetError(
        'rejected',
        'BytePlus rejected media asset ingestion before video submission.',
        {
          failureCategory:
            classified && classified.failureCategory !== 'unknown'
              ? classified.failureCategory
              : 'invalid',
          providerCode: classified?.providerCode ?? 'asset_ingestion_failed',
          field: classified?.field,
        },
      );
    }
    if (state.status === 'Active') {
      if (now() >= deadlineAt) {
        throw new BytePlusAssetError(
          'timeout',
          'BytePlus media asset ingestion timed out before video submission.',
        );
      }
      return assetId;
    }
    const sleepRemaining = remainingOrTimeout();
    await sleep(Math.min(pollIntervalMs, sleepRemaining), options.signal);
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

export interface BytePlusAssetsDeleteResult {
  deleted: string[];
  failed: string[];
}

/**
 * Deletes BytePlus assets in parallel and reports both deleted (including idempotent 404/NotFound)
 * and failed IDs so callers can retain failed IDs for bounded retry without throwing.
 */
export async function deleteBytePlusAssets(
  assetIds: readonly string[],
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<BytePlusAssetsDeleteResult> {
  const uniqueIds = [...new Set(assetIds.map((id) => id.trim()).filter(Boolean))];
  if (!uniqueIds.length) return { deleted: [], failed: [] };
  const deleted: string[] = [];
  const failed: string[] = [];
  const results = await Promise.allSettled(
    uniqueIds.map(async (id) => {
      try {
        await deleteBytePlusAsset(id, config, options);
        return { id, ok: true };
      } catch (error) {
        if (error instanceof BytePlusAssetError && error.notFound) {
          return { id, ok: true };
        }
        return { id, ok: false };
      }
    }),
  );
  for (let i = 0; i < results.length; i++) {
    const result = results[i]!;
    if (result.status === 'fulfilled' && result.value.ok) {
      deleted.push(result.value.id);
    } else {
      failed.push(uniqueIds[i]!);
    }
  }
  return { deleted, failed };
}

/** Best-effort parallel cleanup; never throws and swallows individual DeleteAsset failures. */
export async function deleteBytePlusAssetsBestEffort(
  assetIds: readonly string[],
  config: BytePlusAssetsConfig,
  options: BytePlusAssetsCallOptions = {},
): Promise<number> {
  const { deleted } = await deleteBytePlusAssets(assetIds, config, options);
  return deleted.length;
}
