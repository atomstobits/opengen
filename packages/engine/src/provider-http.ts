import { SubmissionLeaseLost, SubmissionRejected, SubmissionUnknown } from './adapters.js';
import {
  classifyHttpRejection,
  readBoundedErrorBody,
  type ProviderClassifierKind,
} from './failure-classification.js';
import { PublicTargetRejectedError } from './public-network.js';

export type ProviderJson = Record<string, unknown>;
export const providerObject = (value: unknown): ProviderJson =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ProviderJson)
    : {};

export class ProviderPollHttpError extends Error {
  readonly provider: string;
  readonly httpStatus: number;
  readonly errorBody: ProviderJson;
  readonly retryAfterMs?: number;

  constructor(
    provider: string,
    httpStatus: number,
    errorBody: ProviderJson = {},
    options: { retryAfterMs?: number } = {},
  ) {
    super(`${provider} status request failed (HTTP ${httpStatus}).`);
    this.name = 'ProviderPollHttpError';
    this.provider = provider;
    this.httpStatus = httpStatus;
    this.errorBody = errorBody;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export function parseRetryAfterHeaderMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 3_600) {
      return Math.ceil(seconds * 1_000);
    }
    return undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    const delta = timestamp - Date.now();
    if (delta >= 0 && delta <= 3_600_000) return delta;
  }
  return undefined;
}

/** Bounded decoding, with no upstream body/error text crossing the public boundary. */
export async function providerJson(
  response: Response,
  maxBytes = 2_000_000,
): Promise<ProviderJson> {
  if (!response.body) throw new Error('Provider returned an empty response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error('Provider response exceeded the supported limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  return providerObject(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export type SubmissionLeaseRenewer = (options?: { timeoutMs?: number }) => Promise<void>;

export interface SubmissionLeaseHeartbeatOptions {
  /** Heartbeat cadence in milliseconds; defaults to `leaseMs / 4` (clamped 25ms..30_000ms) or 30_000ms. */
  intervalMs?: number;
  /** Engine-configured lease duration in milliseconds used to size default heartbeat cadence. */
  leaseMs?: number;
  /** Per-renewal DB timeout in milliseconds; defaults to 10_000ms. */
  renewTimeoutMs?: number;
}

/**
 * Periodically renews the active `submitting` lease while a long synchronous
 * provider submission is in flight so `recoverAbandonedSubmission()` does not
 * prematurely mark live work `submission-unknown`. Never aborts an already-sent
 * upstream request on transient DB failure or lease loss.
 */
export async function withSubmissionLeaseHeartbeat<T>(
  renewSubmissionLease: SubmissionLeaseRenewer | undefined,
  fn: () => Promise<T>,
  options: SubmissionLeaseHeartbeatOptions = {},
): Promise<T> {
  if (!renewSubmissionLease) return fn();
  const defaultIntervalMs =
    options.leaseMs !== undefined && Number.isFinite(options.leaseMs) && options.leaseMs > 0
      ? Math.max(25, Math.min(30_000, Math.floor(options.leaseMs / 4)))
      : 30_000;
  const intervalMs = Math.max(10, Math.floor(options.intervalMs ?? defaultIntervalMs));
  const renewTimeoutMs = Math.max(
    1,
    Math.min(Math.floor(options.renewTimeoutMs ?? 10_000), 30_000),
  );
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = renewSubmissionLease({ timeoutMs: renewTimeoutMs })
      .catch((error: unknown) => {
        if (error instanceof SubmissionLeaseLost) {
          stopped = true;
          clearInterval(timer);
        }
      })
      .finally(() => {
        inFlight = null;
      });
  }, intervalMs);
  timer.unref?.();
  try {
    return await fn();
  } finally {
    stopped = true;
    clearInterval(timer);
    if (inFlight) await inFlight;
  }
}

export async function submitProviderJson(
  request: typeof fetch,
  provider: string,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  options: {
    timeoutMs?: number;
    maxBytes?: number;
    providerKind?: ProviderClassifierKind;
    renewSubmissionLease?: SubmissionLeaseRenewer;
    leaseMs?: number;
    leaseHeartbeatMs?: number;
  } = {},
): Promise<ProviderJson> {
  return withSubmissionLeaseHeartbeat(
    options.renewSubmissionLease,
    async () => {
      let response: Response;
      try {
        response = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
        });
      } catch (error) {
        if (error instanceof PublicTargetRejectedError)
          throw new SubmissionRejected(error.message, {
            failureCategory: 'invalid',
            verifiedZeroBill: true,
          });
        throw new SubmissionUnknown();
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        const errorBody = await readBoundedErrorBody(response);
        throw classifyHttpRejection(provider, response.status, errorBody, {
          providerKind: options.providerKind,
        });
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SubmissionUnknown(`${provider} submission acceptance could not be confirmed.`);
      }
      try {
        return await providerJson(response, options.maxBytes);
      } catch {
        throw new SubmissionUnknown(`${provider} returned an unreadable submission response.`);
      }
    },
    { leaseMs: options.leaseMs, intervalMs: options.leaseHeartbeatMs },
  );
}

/** Bounded raw-byte POST for synchronous binary/stream providers (e.g. audio synthesis). */
export async function submitProviderBytes(
  request: typeof fetch,
  provider: string,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  options: {
    timeoutMs?: number;
    maxBytes?: number;
    providerKind?: ProviderClassifierKind;
    renewSubmissionLease?: SubmissionLeaseRenewer;
    leaseMs?: number;
    leaseHeartbeatMs?: number;
  } = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? 32_000_000;
  return withSubmissionLeaseHeartbeat(
    options.renewSubmissionLease,
    async () => {
      let response: Response;
      try {
        response = await request(url, {
          method: 'POST',
          redirect: 'error',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
        });
      } catch (error) {
        if (error instanceof PublicTargetRejectedError)
          throw new SubmissionRejected(error.message, {
            failureCategory: 'invalid',
            verifiedZeroBill: true,
          });
        throw new SubmissionUnknown();
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        const errorBody = await readBoundedErrorBody(response);
        throw classifyHttpRejection(provider, response.status, errorBody, {
          providerKind: options.providerKind,
        });
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new SubmissionUnknown(`${provider} submission acceptance could not be confirmed.`);
      }
      if (!response.body) throw new SubmissionUnknown(`${provider} returned an empty response.`);
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > maxBytes)
            throw new SubmissionUnknown(`${provider} response exceeded the supported limit.`);
          chunks.push(value);
        }
      } catch (error) {
        if (error instanceof SubmissionUnknown) throw error;
        throw new SubmissionUnknown(`${provider} response stream was interrupted.`);
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      return Buffer.concat(chunks, length);
    },
    { leaseMs: options.leaseMs, intervalMs: options.leaseHeartbeatMs },
  );
}

export type ProviderPollResponse =
  | { ok: true; status: number; body: ProviderJson }
  | { ok: false; status: number; body: ProviderJson; retryAfterMs?: number };

export async function pollProviderJsonWithResponse(
  request: typeof fetch,
  url: string,
  headers: Record<string, string>,
  options: { maxBytes?: number; errorMaxBytes?: number } = {},
): Promise<ProviderPollResponse> {
  const response = await request(url, {
    redirect: 'error',
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const retryAfterMs = parseRetryAfterHeaderMs(response.headers.get('retry-after'));
    const errorBody = await readBoundedErrorBody(response, options.errorMaxBytes ?? 65_536);
    return {
      ok: false,
      status: response.status,
      body: errorBody,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    };
  }
  return {
    ok: true,
    status: response.status,
    body: await providerJson(response, options.maxBytes),
  };
}

export async function pollProviderJson(
  request: typeof fetch,
  provider: string,
  url: string,
  headers: Record<string, string>,
  maxBytes?: number,
): Promise<ProviderJson> {
  const res = await pollProviderJsonWithResponse(request, url, headers, { maxBytes });
  if (!res.ok) {
    throw new ProviderPollHttpError(provider, res.status, res.body, {
      retryAfterMs: res.retryAfterMs,
    });
  }
  return res.body;
}
