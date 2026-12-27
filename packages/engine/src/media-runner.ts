import type {
  MediaTaskInput,
  MediaTaskKind,
  MediaTaskOutputAsset,
  MediaTaskResult,
} from '@media-router/contracts';
import { outputLimitBytes } from './output-limits.js';

/** Maximum total decoded artifact bytes accepted from a single media runner execution (100 MiB). */
export const MAX_TOTAL_MEDIA_RUNNER_ARTIFACT_BYTES = outputLimitBytes;
/** Maximum wire HTTP response size accepted before aborting the stream (~160 MiB covers 100 MiB base64 + framing). */
export const DEFAULT_MAX_MEDIA_RUNNER_RESPONSE_BYTES = 160 * 1024 * 1024;
/** Maximum non-artifact JSON/error response size (2 MiB). */
const MAX_ERROR_RESPONSE_BYTES = 2 * 1024 * 1024;
const VALID_ARTIFACT_KINDS = new Set<MediaTaskOutputAsset['kind']>([
  'contact-sheet',
  'video',
  'image',
  'audio',
  'diff-sheet',
]);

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
  /** Only for script checks, which run inside this process. It is never sent anywhere. */
  workspaceId?: string;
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
 * Validate runner result structure, artifact metadata, total byte bounds, and output indices
 * against the requested task kind before any artifact is archived or the task is marked succeeded.
 */
export function validateMediaRunnerOutput(
  kind: MediaTaskKind,
  result: unknown,
  artifacts: readonly MediaRunnerArtifact[],
  maxTotalBytes = MAX_TOTAL_MEDIA_RUNNER_ARTIFACT_BYTES,
): void {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new MediaRunnerError(
      'media_runner_invalid_result',
      'Media runner returned a non-object result payload.',
      502,
      false,
    );
  }
  if (!Array.isArray(artifacts)) {
    throw new MediaRunnerError(
      'media_runner_invalid_artifact',
      'Media runner returned an invalid artifacts list.',
      502,
      false,
    );
  }
  let totalBytes = 0;
  for (let i = 0; i < artifacts.length; i += 1) {
    const artifact = artifacts[i];
    if (
      !artifact ||
      typeof artifact !== 'object' ||
      !VALID_ARTIFACT_KINDS.has(artifact.kind) ||
      typeof artifact.mediaType !== 'string' ||
      !artifact.mediaType.trim() ||
      !(artifact.bytes instanceof Uint8Array) ||
      artifact.bytes.byteLength < 1
    ) {
      throw new MediaRunnerError(
        'media_runner_invalid_artifact',
        `Media runner artifact at index ${i} is missing valid kind, mediaType, or bytes.`,
        502,
        false,
      );
    }
    totalBytes += artifact.bytes.byteLength;
    if (totalBytes > maxTotalBytes) {
      throw new MediaRunnerError(
        'media_runner_output_too_large',
        `Media runner artifacts exceed the ${maxTotalBytes} byte total output limit.`,
        413,
        false,
      );
    }
  }

  const record = result as Record<string, unknown>;
  const assertValidIndex = (value: unknown, field: string, required: boolean) => {
    if (value === undefined || value === null) {
      if (required) {
        throw new MediaRunnerError(
          'media_runner_invalid_result',
          `Media runner result is missing required ${field}.`,
          502,
          false,
        );
      }
      return;
    }
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 0 ||
      value >= artifacts.length
    ) {
      throw new MediaRunnerError(
        'media_runner_invalid_result',
        `Media runner result ${field} (${String(value)}) is out of bounds for ${artifacts.length} artifacts.`,
        502,
        false,
      );
    }
  };

  if (kind === 'inspect') {
    const probe = record.probe as Record<string, unknown> | undefined;
    const beats = record.beats as Record<string, unknown> | undefined;
    const validBeats =
      beats === undefined ||
      beats === null ||
      (typeof beats === 'object' && !Array.isArray(beats) && Array.isArray(beats.timestamps));
    if (
      !probe ||
      typeof probe !== 'object' ||
      Array.isArray(probe) ||
      typeof probe.durationSeconds !== 'number' ||
      !Number.isFinite(probe.durationSeconds) ||
      probe.durationSeconds <= 0 ||
      typeof probe.width !== 'number' ||
      !Number.isFinite(probe.width) ||
      probe.width <= 0 ||
      typeof probe.height !== 'number' ||
      !Number.isFinite(probe.height) ||
      probe.height <= 0 ||
      typeof probe.fps !== 'number' ||
      !Number.isFinite(probe.fps) ||
      probe.fps <= 0 ||
      typeof probe.hasAudio !== 'boolean' ||
      !Array.isArray(record.shots) ||
      !validBeats
    ) {
      throw new MediaRunnerError(
        'media_runner_invalid_result',
        'Media runner inspect result is missing required probe or shots fields.',
        502,
        false,
      );
    }
    assertValidIndex(record.contactSheetAssetIndex, 'contactSheetAssetIndex', false);
    if (record.frameAssetIndices !== undefined) {
      if (!Array.isArray(record.frameAssetIndices)) {
        throw new MediaRunnerError(
          'media_runner_invalid_result',
          'Media runner inspect result frameAssetIndices must be an array.',
          502,
          false,
        );
      }
      for (let i = 0; i < record.frameAssetIndices.length; i += 1) {
        assertValidIndex(record.frameAssetIndices[i], `frameAssetIndices[${i}]`, true);
      }
    }
    return;
  }

  if (kind === 'prepare-clip') {
    if (typeof record.operation !== 'string' || !record.operation.trim()) {
      throw new MediaRunnerError(
        'media_runner_invalid_result',
        'Media runner prepare-clip result is missing required operation.',
        502,
        false,
      );
    }
    assertValidIndex(record.outputAssetIndex, 'outputAssetIndex', true);
    return;
  }

  if (kind === 'render') {
    if (
      (record.mode !== 'timeline' && record.mode !== 'composition') ||
      typeof record.width !== 'number' ||
      !Number.isFinite(record.width) ||
      record.width <= 0 ||
      typeof record.height !== 'number' ||
      !Number.isFinite(record.height) ||
      record.height <= 0 ||
      typeof record.fps !== 'number' ||
      !Number.isFinite(record.fps) ||
      record.fps <= 0 ||
      typeof record.durationSeconds !== 'number' ||
      !Number.isFinite(record.durationSeconds) ||
      record.durationSeconds <= 0
    ) {
      throw new MediaRunnerError(
        'media_runner_invalid_result',
        'Media runner render result is missing required mode, dimensions, fps, or durationSeconds.',
        502,
        false,
      );
    }
    assertValidIndex(record.outputAssetIndex, 'outputAssetIndex', true);
    return;
  }

  if (kind === 'diff') {
    if (
      typeof record.referenceDurationSeconds !== 'number' ||
      !Number.isFinite(record.referenceDurationSeconds) ||
      typeof record.candidateDurationSeconds !== 'number' ||
      !Number.isFinite(record.candidateDurationSeconds) ||
      typeof record.durationDeltaSeconds !== 'number' ||
      !Number.isFinite(record.durationDeltaSeconds) ||
      !Array.isArray(record.frameComparisons)
    ) {
      throw new MediaRunnerError(
        'media_runner_invalid_result',
        'Media runner diff result is missing required duration or frameComparisons fields.',
        502,
        false,
      );
    }
    assertValidIndex(record.diffSheetAssetIndex, 'diffSheetAssetIndex', false);
    return;
  }

  const problem = record.problem as Record<string, unknown> | null | undefined;
  if (
    typeof record.passed !== 'boolean' ||
    !Array.isArray(record.notes) ||
    !Array.isArray(record.pictures) ||
    (record.passed ? !record.pictures.length : typeof problem?.message !== 'string')
  ) {
    throw new MediaRunnerError(
      'media_runner_invalid_result',
      'The script check returned neither pictures nor a problem.',
      502,
      false,
    );
  }
  assertValidIndex(record.contactSheetAssetIndex, 'contactSheetAssetIndex', false);
  record.pictures.forEach((picture: { assetIndex?: unknown } | null, index) =>
    assertValidIndex(picture?.assetIndex, `pictures[${index}].assetIndex`, true),
  );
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
  /** Maximum response bytes buffered/streamed from the runner before aborting (default 160 MiB). */
  maxResponseBytes?: number;
  /** Maximum total decoded artifact bytes accepted per execution (default 100 MiB). */
  maxTotalArtifactBytes?: number;
  fetch?: typeof fetch;
}

const GCP_METADATA_IDENTITY_BASE =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';

export async function fetchGcpIdentityTokenHeader(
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

async function readBoundedText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader && /^\d+$/.test(contentLengthHeader.trim())) {
    if (Number(contentLengthHeader.trim()) > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new MediaRunnerError(
        'media_runner_response_too_large',
        `Media runner response exceeds the ${maxBytes} byte transfer limit.`,
        413,
        false,
      );
    }
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new MediaRunnerError(
        'media_runner_response_too_large',
        `Media runner response exceeds the ${maxBytes} byte transfer limit.`,
        413,
        false,
      );
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new MediaRunnerError(
          'media_runner_response_too_large',
          `Media runner response exceeds the ${maxBytes} byte transfer limit.`,
          413,
          false,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

interface PendingNdjsonArtifact {
  kind: MediaTaskOutputAsset['kind'];
  label?: string;
  mediaType: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  registerAsAsset?: boolean;
  chunks: Buffer[];
  byteLength: number;
}

async function readNdjsonStream(
  response: Response,
  maxResponseBytes: number,
  maxTotalArtifactBytes: number,
  signal: AbortSignal,
  startedAt: number,
): Promise<MediaRunnerExecutionResult> {
  if (!response.body) {
    throw new MediaRunnerError(
      'media_runner_invalid_response',
      'Media runner streaming response had an empty body.',
      502,
      true,
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let wireBytes = 0;
  let totalDecodedBytes = 0;
  let lineBuffer = '';
  let resultPayload: MediaTaskResult | undefined;
  let telemetryPayload: HttpRunnerWireResponse['telemetry'];
  const artifactMap = new Map<number, PendingNdjsonArtifact>();

  const handleLine = (rawLine: string) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new MediaRunnerError(
        'media_runner_invalid_response',
        'Media runner emitted malformed NDJSON framing.',
        502,
        true,
      );
    }
    const type = frame.type;
    if (type === 'error') {
      const err = frame.error as
        { code?: unknown; message?: unknown; retryable?: unknown } | undefined;
      throw new MediaRunnerError(
        typeof err?.code === 'string' && err.code.trim() ? err.code.trim() : 'media_runner_failed',
        typeof err?.message === 'string' && err.message.trim()
          ? err.message.trim()
          : 'Media runner stream failed.',
        502,
        typeof err?.retryable === 'boolean' ? err.retryable : false,
      );
    }
    if (type === 'meta') {
      resultPayload = frame.result as MediaTaskResult;
      telemetryPayload = frame.telemetry as HttpRunnerWireResponse['telemetry'];
      return;
    }
    if (type === 'artifact_start') {
      const index = frame.index;
      if (
        typeof index !== 'number' ||
        !Number.isInteger(index) ||
        index < 0 ||
        index > 64 ||
        artifactMap.has(index) ||
        typeof frame.mediaType !== 'string' ||
        !VALID_ARTIFACT_KINDS.has(frame.kind as MediaTaskOutputAsset['kind'])
      ) {
        throw new MediaRunnerError(
          'media_runner_invalid_artifact',
          'Media runner emitted an invalid artifact header frame.',
          502,
          false,
        );
      }
      artifactMap.set(index, {
        kind: frame.kind as MediaTaskOutputAsset['kind'],
        ...(typeof frame.label === 'string' && frame.label ? { label: frame.label } : {}),
        mediaType: frame.mediaType,
        ...(typeof frame.width === 'number' ? { width: frame.width } : {}),
        ...(typeof frame.height === 'number' ? { height: frame.height } : {}),
        ...(typeof frame.durationSeconds === 'number'
          ? { durationSeconds: frame.durationSeconds }
          : {}),
        ...(typeof frame.registerAsAsset === 'boolean'
          ? { registerAsAsset: frame.registerAsAsset }
          : {}),
        chunks: [],
        byteLength: 0,
      });
      return;
    }
    if (type === 'artifact_chunk') {
      const index = frame.index;
      const entry = typeof index === 'number' ? artifactMap.get(index) : undefined;
      if (!entry || typeof frame.dataBase64 !== 'string') {
        throw new MediaRunnerError(
          'media_runner_invalid_artifact',
          'Media runner emitted an invalid artifact data frame.',
          502,
          false,
        );
      }
      const decoded = Buffer.from(frame.dataBase64, 'base64');
      totalDecodedBytes += decoded.byteLength;
      if (totalDecodedBytes > maxTotalArtifactBytes) {
        throw new MediaRunnerError(
          'media_runner_output_too_large',
          `Media runner artifacts exceed the ${maxTotalArtifactBytes} byte total output limit.`,
          413,
          false,
        );
      }
      entry.chunks.push(decoded);
      entry.byteLength += decoded.byteLength;
      return;
    }
    throw new MediaRunnerError(
      'media_runner_invalid_response',
      'Media runner emitted an unrecognized stream frame type.',
      502,
      false,
    );
  };

  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      wireBytes += value.byteLength;
      if (wireBytes > maxResponseBytes) {
        await reader.cancel().catch(() => {});
        throw new MediaRunnerError(
          'media_runner_response_too_large',
          `Media runner response exceeds the ${maxResponseBytes} byte transfer limit.`,
          413,
          false,
        );
      }
      lineBuffer += decoder.decode(value, { stream: true });
      let newlineIdx: number;
      while ((newlineIdx = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, newlineIdx);
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        handleLine(line);
      }
    }
    lineBuffer += decoder.decode();
    if (lineBuffer.trim()) handleLine(lineBuffer);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }

  if (resultPayload === undefined) {
    throw new MediaRunnerError(
      'media_runner_invalid_response',
      'Media runner stream ended without a result frame.',
      502,
      true,
    );
  }

  const orderedIndices = [...artifactMap.keys()].sort((a, b) => a - b);
  const artifacts: MediaRunnerArtifact[] = [];
  for (let expected = 0; expected < orderedIndices.length; expected += 1) {
    if (orderedIndices[expected] !== expected) {
      throw new MediaRunnerError(
        'media_runner_invalid_artifact',
        'Media runner stream artifact indices must be contiguous starting at 0.',
        502,
        false,
      );
    }
    const entry = artifactMap.get(expected)!;
    artifacts.push({
      kind: entry.kind,
      ...(entry.label ? { label: entry.label } : {}),
      mediaType: entry.mediaType,
      bytes: Buffer.concat(entry.chunks, entry.byteLength),
      ...(typeof entry.width === 'number' ? { width: entry.width } : {}),
      ...(typeof entry.height === 'number' ? { height: entry.height } : {}),
      ...(typeof entry.durationSeconds === 'number'
        ? { durationSeconds: entry.durationSeconds }
        : {}),
      ...(typeof entry.registerAsAsset === 'boolean'
        ? { registerAsAsset: entry.registerAsAsset }
        : {}),
    });
  }

  return {
    result: resultPayload,
    artifacts,
    telemetry: {
      wallMs:
        typeof telemetryPayload?.wallMs === 'number' && Number.isFinite(telemetryPayload.wallMs)
          ? Math.max(0, Math.round(telemetryPayload.wallMs))
          : Date.now() - startedAt,
      outputSeconds:
        typeof telemetryPayload?.outputSeconds === 'number' &&
        Number.isFinite(telemetryPayload.outputSeconds)
          ? telemetryPayload.outputSeconds
          : null,
      mode: typeof telemetryPayload?.mode === 'string' ? telemetryPayload.mode : null,
    },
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
  private readonly maxResponseBytes: number;
  private readonly maxTotalArtifactBytes: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: HttpMediaRunnerOptions) {
    this.baseUrl = normalizeMediaRunnerBaseUrl(options.baseUrl);
    this.audienceOrigin = new URL(this.baseUrl).origin;
    this.authToken = options.authToken?.trim() || undefined;
    this.getAuthHeader = options.getAuthHeader;
    this.timeoutMs = options.timeoutMs ?? 300_000;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_MEDIA_RUNNER_RESPONSE_BYTES;
    this.maxTotalArtifactBytes =
      options.maxTotalArtifactBytes ?? MAX_TOTAL_MEDIA_RUNNER_ARTIFACT_BYTES;
    this.fetchFn = options.fetch ?? fetch;
  }

  async execute(
    request: MediaRunnerExecutionRequest,
    signal: AbortSignal,
  ): Promise<MediaRunnerExecutionResult> {
    if (signal.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error('Media task aborted.');
    }

    const controller = new AbortController();
    const onAbort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) {
      controller.abort(signal.reason);
    }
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
        accept: 'application/x-ndjson, application/json',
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
        if (signal.aborted) {
          throw signal.reason instanceof Error ? signal.reason : error;
        }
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

      if (!response.ok) {
        let body: HttpRunnerWireResponse | null = null;
        try {
          const text = await readBoundedText(
            response,
            Math.min(this.maxResponseBytes, MAX_ERROR_RESPONSE_BYTES),
            controller.signal,
          );
          body = text ? (JSON.parse(text) as HttpRunnerWireResponse) : null;
        } catch {
          body = null;
        }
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

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      let execution: MediaRunnerExecutionResult;
      if (contentType.startsWith('application/x-ndjson')) {
        execution = await readNdjsonStream(
          response,
          this.maxResponseBytes,
          this.maxTotalArtifactBytes,
          controller.signal,
          startedAt,
        );
      } else {
        const rawText = await readBoundedText(response, this.maxResponseBytes, controller.signal);
        let body: HttpRunnerWireResponse | null = null;
        try {
          body = rawText ? (JSON.parse(rawText) as HttpRunnerWireResponse) : null;
        } catch {
          body = null;
        }
        if (!body || typeof body !== 'object' || !body.result || !Array.isArray(body.artifacts)) {
          throw new MediaRunnerError(
            'media_runner_invalid_response',
            'Media runner returned an invalid execution payload.',
            502,
            true,
          );
        }
        let totalDecodedBytes = 0;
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
          const decoded = Buffer.from(artifact.bytesBase64, 'base64');
          totalDecodedBytes += decoded.byteLength;
          if (totalDecodedBytes > this.maxTotalArtifactBytes) {
            throw new MediaRunnerError(
              'media_runner_output_too_large',
              `Media runner artifacts exceed the ${this.maxTotalArtifactBytes} byte total output limit.`,
              413,
              false,
            );
          }
          return {
            kind: artifact.kind,
            ...(artifact.label ? { label: artifact.label } : {}),
            mediaType: artifact.mediaType,
            bytes: decoded,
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
        execution = {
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
      }

      validateMediaRunnerOutput(
        request.kind,
        execution.result,
        execution.artifacts,
        this.maxTotalArtifactBytes,
      );
      return execution;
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
