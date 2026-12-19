import type {
  MediaTaskInput,
  MediaTaskKind,
  MediaTaskOutputAsset,
  MediaTaskResult,
} from '@media-router/contracts';

/**
 * Signed, short-lived private input handed to an isolated media runner.
 * Contains zero DB, storage, or provider credentials.
 */
export interface MediaRunnerResolvedAsset {
  /** Logical slot ID matching the request (e.g. "source", "reference", "candidate", "clip:shot-1", "audio:vo"). */
  id: string;
  url: string;
  mediaType: string;
  byteLength: number;
  sha256: string;
}

export interface MediaRunnerExecutionRequest {
  taskId: string;
  kind: MediaTaskKind;
  input: MediaTaskInput;
  resolvedAssets: MediaRunnerResolvedAsset[];
}

export interface MediaRunnerArtifact {
  kind: MediaTaskOutputAsset['kind'];
  label?: string;
  mediaType: string;
  /** Raw bytes returned directly by in-process runners or decoded from runner responses. */
  bytes: Uint8Array;
  width?: number;
  height?: number;
  durationSeconds?: number;
  /** Whether the engine should also register this artifact as a reusable workspace-private assetKey. */
  registerAsAsset?: boolean;
}

export interface MediaRunnerExecutionResult {
  result: MediaTaskResult;
  artifacts: MediaRunnerArtifact[];
  telemetry: {
    wallMs: number;
    outputSeconds?: number | null;
    mode?: string | null;
  };
}

export class MediaRunnerError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 502,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'MediaRunnerError';
  }
}

/**
 * Vendor-neutral execution port for server-side video/media utilities
 * (`inspect`, `prepare-clip`, `render`, `diff`).
 * Implementations run isolated from database credentials and AI provider keys.
 */
export interface MediaRunner {
  execute(
    request: MediaRunnerExecutionRequest,
    signal: AbortSignal,
  ): Promise<MediaRunnerExecutionResult>;
}

export interface HttpMediaRunnerOptions {
  /** Base URL of the isolated media runner service (e.g. https://opengen-media-runner-...run.app or http://127.0.0.1:4390). */
  baseUrl: string;
  /** Optional static Bearer token for non-GCP or local deployments. */
  authToken?: string;
  /** Optional dynamic auth header provider (e.g. GCP Cloud Run metadata ID token). */
  getAuthHeader?: (audience: string, signal: AbortSignal) => Promise<string | undefined>;
  /** Maximum request duration in ms (default 300_000 = 5 minutes). */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const GCP_METADATA_IDENTITY_BASE =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';

async function fetchGcpIdentityTokenHeader(
  audience: string,
  signal: AbortSignal,
  fetchFn: typeof fetch,
): Promise<string | undefined> {
  const url = `${GCP_METADATA_IDENTITY_BASE}?audience=${encodeURIComponent(audience)}`;
  const response = await fetchFn(url, {
    method: 'GET',
    headers: { 'Metadata-Flavor': 'Google' },
    signal,
  });
  if (!response.ok) return undefined;
  const token = (await response.text()).trim();
  return token ? `Bearer ${token}` : undefined;
}

/**
 * Validates that an HTTP media runner base URL is an explicit http(s) origin without credentials.
 */
export function normalizeMediaRunnerBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new MediaRunnerError(
      'invalid_media_runner_url',
      'OPENGEN_MEDIA_RUNNER_URL must be a valid HTTP or HTTPS URL.',
      500,
    );
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new MediaRunnerError(
      'invalid_media_runner_url',
      'OPENGEN_MEDIA_RUNNER_URL must be an HTTP(S) base URL without credentials, query, or fragment.',
      500,
    );
  }
  return parsed.href.replace(/\/+$/, '');
}

interface HttpRunnerWireResponse {
  result?: MediaTaskResult;
  artifacts?: Array<{
    kind: MediaTaskOutputAsset['kind'];
    label?: string;
    mediaType: string;
    bytesBase64: string;
    width?: number;
    height?: number;
    durationSeconds?: number;
    registerAsAsset?: boolean;
  }>;
  telemetry?: {
    wallMs?: number;
    outputSeconds?: number | null;
    mode?: string | null;
  };
  error?: {
    code?: string;
    message?: string;
    retryable?: boolean;
  };
}

/**
 * HTTP client calling an isolated `opengen-media-runner` container over `POST /v1/execute`.
 */
export class HttpMediaRunner implements MediaRunner {
  private readonly baseUrl: string;
  private readonly audienceOrigin: string;
  private readonly authToken?: string;
  private readonly getAuthHeader?: HttpMediaRunnerOptions['getAuthHeader'];
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: HttpMediaRunnerOptions) {
    this.baseUrl = normalizeMediaRunnerBaseUrl(options.baseUrl);
    this.audienceOrigin = new URL(this.baseUrl).origin;
    this.authToken = options.authToken?.trim() || undefined;
    this.getAuthHeader = options.getAuthHeader;
    this.timeoutMs = options.timeoutMs ?? 300_000;
    this.fetchFn = options.fetch ?? fetch;
  }

  async execute(
    request: MediaRunnerExecutionRequest,
    signal: AbortSignal,
  ): Promise<MediaRunnerExecutionResult> {
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      controller.abort(
        new MediaRunnerError(
          'media_runner_timeout',
          'Media processing task exceeded the runner execution deadline.',
          504,
          true,
        ),
      );
    }, this.timeoutMs);
    timer.unref?.();

    const startedAt = Date.now();
    try {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json',
      };
      if (this.authToken) {
        headers.authorization = `Bearer ${this.authToken}`;
      } else if (this.getAuthHeader) {
        const header = await this.getAuthHeader(this.audienceOrigin, controller.signal);
        if (header) headers.authorization = header;
      }

      let response: Response;
      try {
        response = await this.fetchFn(`${this.baseUrl}/v1/execute`, {
          method: 'POST',
          headers,
          body: JSON.stringify(request),
          redirect: 'error',
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof MediaRunnerError) throw error;
        if (controller.signal.aborted && controller.signal.reason instanceof MediaRunnerError) {
          throw controller.signal.reason;
        }
        throw new MediaRunnerError(
          'media_runner_unreachable',
          'The isolated media runner service could not be reached.',
          503,
          true,
        );
      }

      let body: HttpRunnerWireResponse | null = null;
      try {
        body = (await response.json()) as HttpRunnerWireResponse;
      } catch {
        body = null;
      }

      if (!response.ok) {
        const code =
          typeof body?.error?.code === 'string' && body.error.code.trim()
            ? body.error.code.trim()
            : response.status >= 500
              ? 'media_runner_failed'
              : 'media_task_rejected';
        const message =
          typeof body?.error?.message === 'string' && body.error.message.trim()
            ? body.error.message.trim()
            : `Media runner returned HTTP ${response.status}.`;
        const retryable =
          typeof body?.error?.retryable === 'boolean'
            ? body.error.retryable
            : response.status === 429 || response.status >= 500;
        throw new MediaRunnerError(code, message, response.status, retryable);
      }

      if (!body || typeof body !== 'object' || !body.result || !Array.isArray(body.artifacts)) {
        throw new MediaRunnerError(
          'media_runner_invalid_response',
          'Media runner returned an invalid execution payload.',
          502,
          true,
        );
      }

      const artifacts: MediaRunnerArtifact[] = body.artifacts.map((artifact) => {
        if (
          !artifact ||
          typeof artifact.mediaType !== 'string' ||
          typeof artifact.bytesBase64 !== 'string'
        ) {
          throw new MediaRunnerError(
            'media_runner_invalid_artifact',
            'Media runner returned a malformed artifact payload.',
            502,
            false,
          );
        }
        return {
          kind: artifact.kind,
          ...(artifact.label ? { label: artifact.label } : {}),
          mediaType: artifact.mediaType,
          bytes: Buffer.from(artifact.bytesBase64, 'base64'),
          ...(typeof artifact.width === 'number' ? { width: artifact.width } : {}),
          ...(typeof artifact.height === 'number' ? { height: artifact.height } : {}),
          ...(typeof artifact.durationSeconds === 'number'
            ? { durationSeconds: artifact.durationSeconds }
            : {}),
          ...(typeof artifact.registerAsAsset === 'boolean'
            ? { registerAsAsset: artifact.registerAsAsset }
            : {}),
        };
      });

      return {
        result: body.result,
        artifacts,
        telemetry: {
          wallMs:
            typeof body.telemetry?.wallMs === 'number' && Number.isFinite(body.telemetry.wallMs)
              ? Math.max(0, Math.round(body.telemetry.wallMs))
              : Date.now() - startedAt,
          outputSeconds:
            typeof body.telemetry?.outputSeconds === 'number' &&
            Number.isFinite(body.telemetry.outputSeconds)
              ? body.telemetry.outputSeconds
              : null,
          mode: typeof body.telemetry?.mode === 'string' ? body.telemetry.mode : null,
        },
      };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Create an `HttpMediaRunner` from environment variables when `OPENGEN_MEDIA_RUNNER_URL` is configured.
 * On Cloud Run (`*.run.app`) with no explicit static token, automatically fetches GCP identity tokens
 * from the GCE metadata server so the isolated runner container needs zero secrets.
 */
export function createHttpMediaRunnerFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: { fetch?: typeof fetch } = {},
): HttpMediaRunner | undefined {
  const rawUrl = env.OPENGEN_MEDIA_RUNNER_URL?.trim();
  if (!rawUrl) return undefined;
  const baseUrl = normalizeMediaRunnerBaseUrl(rawUrl);
  const authToken = env.OPENGEN_MEDIA_RUNNER_AUTH_TOKEN?.trim() || undefined;
  const authMode = env.OPENGEN_MEDIA_RUNNER_AUTH_MODE?.trim().toLowerCase();
  const fetchFn = options.fetch ?? fetch;
  const hostname = new URL(baseUrl).hostname.toLowerCase();
  const useGcpIdToken =
    !authToken && (authMode === 'gcp-id-token' || hostname.endsWith('.run.app'));
  const timeoutRaw = env.OPENGEN_MEDIA_RUNNER_TIMEOUT_MS?.trim();
  const timeoutMs =
    timeoutRaw && /^\d+$/.test(timeoutRaw)
      ? Math.min(600_000, Math.max(5_000, Number(timeoutRaw)))
      : 300_000;
  return new HttpMediaRunner({
    baseUrl,
    authToken,
    ...(useGcpIdToken
      ? {
          getAuthHeader: (audience, signal) =>
            fetchGcpIdentityTokenHeader(audience, signal, fetchFn),
        }
      : {}),
    timeoutMs,
    fetch: fetchFn,
  });
}
