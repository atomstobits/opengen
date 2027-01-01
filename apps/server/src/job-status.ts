import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Job } from '@media-router/contracts';
import {
  MAX_JOB_STATUS_WAIT_MS,
  projectJobStatus,
  type ExecutionStatusView,
  type JobStatusStore,
  type KeyScope,
  type Principal,
} from '@media-router/engine';

export const MAX_PREFER_WAIT_SECONDS = 25;
export const SSE_MAX_DURATION_MS = 50_000;
export const SSE_HEARTBEAT_INTERVAL_MS = 10_000;
export const SSE_RECONNECT_RETRY_MS = 1_000;

export interface PreferWait {
  appliedSeconds: number;
  waitMs: number;
}

function splitHeaderTokens(raw: string, delimiter: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inQuotes) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      parts.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(raw.slice(start));
  return parts;
}

function isAsciiDigits(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x30 || code > 0x39) return false;
  }
  return true;
}

function parseClampedWaitSeconds(value: string): number {
  let acc = 0;
  for (let i = 0; i < value.length; i += 1) {
    acc = acc * 10 + (value.charCodeAt(i) - 0x30);
    if (acc >= MAX_PREFER_WAIT_SECONDS) return MAX_PREFER_WAIT_SECONDS;
  }
  return acc;
}

/**
 * Parse RFC 7240 Prefer: wait[=N] header in linear time. Clamps wait duration to 0..25s.
 * Unrecognized preference tokens are ignored per RFC 7240; malformed wait values throw 400.
 */
export function parsePreferWait(header: string | string[] | undefined): PreferWait | null {
  if (header === undefined) return null;
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (!raw.trim()) return null;
  for (const part of splitHeaderTokens(raw, ',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const primary = splitHeaderTokens(trimmed, ';')[0]!.trim();
    if (!primary) continue;
    const eq = primary.indexOf('=');
    if (eq === -1) {
      if (primary.toLowerCase() === 'wait') {
        return {
          appliedSeconds: MAX_PREFER_WAIT_SECONDS,
          waitMs: MAX_PREFER_WAIT_SECONDS * 1000,
        };
      }
      continue;
    }
    const name = primary.slice(0, eq).trim().toLowerCase();
    if (name !== 'wait') continue;
    let value = primary.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    if (!isAsciiDigits(value)) {
      throw Object.assign(
        new Error('Prefer wait must be a non-negative integer number of seconds.'),
        { statusCode: 400, code: 'invalid_prefer_header' },
      );
    }
    const appliedSeconds = parseClampedWaitSeconds(value);
    return { appliedSeconds, waitMs: appliedSeconds * 1000 };
  }
  return null;
}

const terminalStatuses = new Set(['succeeded', 'failed', 'cancelled', 'submission-unknown']);

export function isJobReadyForSyncReturn(job: {
  status: string;
  deliveryStatus?: string | null;
}): boolean {
  if (!terminalStatuses.has(job.status)) return false;
  if (job.status !== 'succeeded') return true;
  return job.deliveryStatus !== 'pending';
}

/**
 * Wait boundedly on an already-persisted job until terminal + non-pending delivery or timeout.
 * Client disconnect aborts only the wait; never cancels or retries the persisted job.
 */
export async function waitForGenerationReady(options: {
  request: FastifyRequest;
  reply: FastifyReply;
  job: Job;
  waitMs: number;
  /** The longest wait this caller may ask for. REST `Prefer: wait` stops at 25 seconds. */
  maxWaitMs?: number;
  statusStore?: Pick<JobStatusStore, 'wait'>;
  getJob: () => Promise<Job | null>;
  reauthorize: () => Promise<Principal>;
  onStatus?: (snapshot: ExecutionStatusView) => Promise<void> | void;
}): Promise<{ job: Job; ready: boolean }> {
  const { request, reply, statusStore, getJob, reauthorize, onStatus } = options;
  const maxWaitMs = options.maxWaitMs ?? MAX_PREFER_WAIT_SECONDS * 1000;
  let current = options.job;
  if (isJobReadyForSyncReturn(current) || options.waitMs <= 0) {
    return { job: current, ready: isJobReadyForSyncReturn(current) };
  }
  const deadline = Date.now() + Math.min(options.waitMs, maxWaitMs);
  if (statusStore) {
    let afterRevision: string | undefined;
    let lastSnapshot: ExecutionStatusView | undefined;
    while (true) {
      const remaining = Math.floor(deadline - Date.now());
      if (remaining <= 0) break;
      const snapshot = await readJobStatus(
        request,
        reply,
        statusStore,
        reauthorize,
        {
          id: current.id,
          ...(afterRevision ? { afterRevision } : {}),
          waitMs: Math.max(1, Math.min(remaining, maxWaitMs)),
        },
        lastSnapshot ? { baseline: lastSnapshot } : undefined,
      );
      const advanced = afterRevision === undefined || snapshot.job.revision !== afterRevision;
      afterRevision = snapshot.job.revision;
      lastSnapshot = snapshot.job;
      if (advanced && onStatus) {
        await onStatus(snapshot.job);
      }
      if (isJobReadyForSyncReturn(snapshot.job)) {
        await reauthorize();
        const refreshed = await getJob();
        await reauthorize();
        if (refreshed) current = refreshed;
        return { job: current, ready: isJobReadyForSyncReturn(current) };
      }
      if (snapshot.timedOut) break;
    }
    // Keep the timed-out path within the post-submit budget: never run an unbounded full
    // getJob() query when the compact status wait expired without observing a ready job.
    await reauthorize();
    if (lastSnapshot) {
      current = {
        ...current,
        status: lastSnapshot.status,
        deliveryStatus: lastSnapshot.deliveryStatus,
        cancellationState: lastSnapshot.cancellationState,
        cancellationRequestedAt: lastSnapshot.cancellationRequestedAt,
        updatedAt: lastSnapshot.updatedAt,
        reservedMicros: lastSnapshot.reservedMicros,
        settledMicros: lastSnapshot.settledMicros,
        progress: lastSnapshot.progress,
        structuredError: lastSnapshot.structuredError,
      };
    }
    return { job: current, ready: isJobReadyForSyncReturn(current) };
  }

  // Fallback bounded poll for lightweight mock engines or generate-only keys without JobStatusStore.
  const toSnapshot = (value: Job): ExecutionStatusView =>
    projectJobStatus({
      id: value.id,
      status: value.status,
      delivery_status: value.deliveryStatus ?? 'unverified',
      cancellation_state: value.cancellationState ?? 'none',
      cancellation_requested_at: value.cancellationRequestedAt ?? null,
      route_id: value.routeId ?? '',
      deployment_id: value.deploymentId ?? '',
      created_at: value.createdAt ?? new Date(0).toISOString(),
      updated_at: value.updatedAt ?? value.createdAt ?? new Date(0).toISOString(),
      reserved_micros: value.reservedMicros ?? 0,
      settled_micros: value.settledMicros ?? null,
      billing_mode: value.input?.billing === 'byok' ? 'byok' : 'managed',
      execution_progress: value.progress ?? null,
      execution_error: value.structuredError ?? null,
      execution_timings: null,
    });
  let lastFallbackRevision: string | undefined;
  const emitFallbackStatus = async (value: Job) => {
    if (!onStatus) return;
    const snapshot = toSnapshot(value);
    if (snapshot.revision === lastFallbackRevision) return;
    lastFallbackRevision = snapshot.revision;
    await onStatus(snapshot);
  };
  await emitFallbackStatus(current);
  while (Date.now() < deadline) {
    if (request.raw.aborted || reply.raw.destroyed) {
      throw Object.assign(new Error('Status waiting ended.'), {
        code: 'status_wait_aborted',
        statusCode: 499,
      });
    }
    const step = Math.min(250, Math.max(10, deadline - Date.now()));
    await new Promise((resolve) => setTimeout(resolve, step));
    await reauthorize();
    const latest = await getJob();
    await reauthorize();
    if (latest) {
      current = latest;
      await emitFallbackStatus(current);
    }
    if (isJobReadyForSyncReturn(current)) {
      return { job: current, ready: true };
    }
  }
  return { job: current, ready: isJobReadyForSyncReturn(current) };
}

export const jobStatusQuerySchema = z
  .object({
    id: z.uuid(),
    afterRevision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    waitMs: z.coerce.number().int().min(0).max(MAX_JOB_STATUS_WAIT_MS).optional(),
  })
  .strict();
type Auth = (
  request: Pick<FastifyRequest, 'headers' | 'cookies'>,
  scope?: KeyScope | null,
) => Promise<Principal>;

/** Used by native HTTP and the MCP call adapter, tied to their ORIGINAL transport.
 * A cached Principal is deliberately never accepted by this boundary. */
export async function readJobStatus(
  request: FastifyRequest,
  reply: FastifyReply,
  store: Pick<JobStatusStore, 'wait'> | undefined,
  reauthorize: () => Promise<Principal>,
  input: z.infer<typeof jobStatusQuerySchema>,
  options?: { baseline?: ExecutionStatusView },
) {
  if (!reply.raw.headersSent) {
    reply.header('Cache-Control', 'private, no-store').header('Vary', 'Authorization, Cookie');
  }
  if (!store)
    throw Object.assign(new Error('Compact status is not configured.'), {
      code: 'database_not_configured',
      statusCode: 503,
    });
  const controller = new AbortController();
  const aborted = () => controller.abort();
  const closed = () => {
    if (!reply.raw.writableEnded) controller.abort();
  };
  request.raw.once('aborted', aborted);
  reply.raw.once('close', closed);
  if (request.raw.aborted || reply.raw.destroyed) controller.abort();
  try {
    return await store.wait(
      async () => {
        try {
          return await reauthorize();
        } catch (error) {
          if ((error as { statusCode?: number }).statusCode === 401) return null;
          throw error;
        }
      },
      input.id,
      {
        afterRevision: input.afterRevision,
        waitMs: input.waitMs,
        ...(options?.baseline ? { baseline: options.baseline } : {}),
        signal: controller.signal,
      },
    );
  } finally {
    request.raw.removeListener('aborted', aborted);
    reply.raw.removeListener('close', closed);
  }
}

export const jobEventsQuerySchema = z
  .object({
    afterRevision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();

function safeStreamError(error: unknown): { code: string; message: string } {
  const failure = error as { code?: string; statusCode?: number; message?: string };
  const code = typeof failure?.code === 'string' ? failure.code : 'status_unavailable';
  const statusCode = typeof failure?.statusCode === 'number' ? failure.statusCode : 500;
  const message =
    statusCode >= 500 && code !== 'status_read_timeout' && code !== 'status_unavailable'
      ? 'Job status stream interrupted.'
      : typeof failure?.message === 'string' && failure.message.length > 0
        ? failure.message
        : 'Job status stream interrupted.';
  return { code, message };
}

export async function registerJobStatus(
  app: FastifyInstance,
  options: {
    store?: Pick<JobStatusStore, 'wait'>;
    authenticate: Auth;
    sseMaxDurationMs?: number;
    sseHeartbeatIntervalMs?: number;
  },
) {
  app.get<{ Params: { id: string } }>('/v1/generations/:id/status', async (request, reply) => {
    const input = jobStatusQuerySchema.parse({
      ...jobStatusQuerySchema.omit({ id: true }).parse(request.query),
      id: request.params.id,
    });
    try {
      return await readJobStatus(
        request,
        reply,
        options.store,
        () => options.authenticate(request, null),
        input,
      );
    } catch (error) {
      if ((error as { code?: string }).code === 'status_wait_aborted') {
        reply.hijack();
        return reply;
      }
      throw error;
    }
  });

  app.get<{ Params: { id: string } }>('/v1/generations/:id/events', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('Vary', 'Authorization, Cookie');
    const id = z.uuid().parse(request.params.id);
    const query = jobEventsQuerySchema.parse(request.query ?? {});
    const rawLastEventId = request.headers['last-event-id'];
    if (Array.isArray(rawLastEventId) && rawLastEventId.length > 1) {
      throw Object.assign(new Error('Provide at most one Last-Event-ID header.'), {
        code: 'invalid_status_wait',
        statusCode: 400,
      });
    }
    const headerEventId = Array.isArray(rawLastEventId) ? rawLastEventId[0] : rawLastEventId;
    const trimmedEventId = typeof headerEventId === 'string' ? headerEventId.trim() : '';
    if (trimmedEventId && !/^[a-f0-9]{64}$/.test(trimmedEventId)) {
      throw Object.assign(
        new Error('Last-Event-ID must be a valid 64-character status revision.'),
        {
          code: 'invalid_status_wait',
          statusCode: 400,
        },
      );
    }
    const initialAfterRevision = trimmedEventId || query.afterRevision;
    const store = options.store;
    if (!store) {
      throw Object.assign(new Error('Compact status is not configured.'), {
        code: 'database_not_configured',
        statusCode: 503,
      });
    }

    const reauthorize = async () => {
      try {
        return await options.authenticate(request, null);
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode === 401) return null;
        throw error;
      }
    };

    const controller = new AbortController();
    const aborted = () => controller.abort();
    const closed = () => {
      if (!reply.raw.writableEnded) controller.abort();
    };
    request.raw.once('aborted', aborted);
    reply.raw.once('close', closed);
    if (request.raw.aborted || reply.raw.destroyed) controller.abort();

    const maxDurationMs = Math.max(
      100,
      Math.min(options.sseMaxDurationMs ?? SSE_MAX_DURATION_MS, SSE_MAX_DURATION_MS),
    );
    const heartbeatIntervalMs = Math.max(
      50,
      Math.min(
        options.sseHeartbeatIntervalMs ?? SSE_HEARTBEAT_INTERVAL_MS,
        SSE_HEARTBEAT_INTERVAL_MS,
      ),
    );

    try {
      // Authorize and read initial snapshot BEFORE hijacking so 401/403/404/503 stay HTTP JSON errors.
      const initial = await store.wait(reauthorize, id, {
        waitMs: 0,
        signal: controller.signal,
      });
      const startedAt = Date.now();
      const deadline = startedAt + maxDurationMs;

      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'private, no-store, no-transform',
        Vary: 'Authorization, Cookie',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      reply.raw.flushHeaders?.();
      if (request.method === 'HEAD') {
        reply.raw.end();
        return reply;
      }

      const writeFrame = (frame: string): boolean => {
        if (controller.signal.aborted || reply.raw.destroyed || reply.raw.writableEnded) {
          return false;
        }
        try {
          reply.raw.write(frame);
          return true;
        } catch {
          controller.abort();
          return false;
        }
      };

      const emitStatus = (snapshot: ExecutionStatusView) =>
        writeFrame(
          `id: ${snapshot.revision}\nevent: status\ndata: ${JSON.stringify(snapshot)}\n\n`,
        );
      const emitDone = (snapshot: ExecutionStatusView) =>
        writeFrame(`id: ${snapshot.revision}\nevent: done\ndata: ${JSON.stringify(snapshot)}\n\n`);

      let lastRevision = initial.job.revision;
      if (initialAfterRevision === undefined || initial.job.revision !== initialAfterRevision) {
        if (!emitStatus(initial.job)) {
          reply.raw.end();
          return reply;
        }
      }
      if (isJobReadyForSyncReturn(initial.job)) {
        emitDone(initial.job);
        reply.raw.end();
        return reply;
      }

      const emitReconnect = () => {
        writeFrame(
          `event: reconnect\nretry: ${SSE_RECONNECT_RETRY_MS}\ndata: ${JSON.stringify({ afterRevision: lastRevision })}\n\n`,
        );
      };
      const deadlineController = new AbortController();
      const deadlineTimer = setTimeout(
        () => deadlineController.abort(),
        Math.max(0, deadline - Date.now()),
      );
      const waitSignal = AbortSignal.any([controller.signal, deadlineController.signal]);
      try {
        while (!controller.signal.aborted && !reply.raw.destroyed && !reply.raw.writableEnded) {
          const remaining = Math.floor(deadline - Date.now());
          if (deadlineController.signal.aborted || remaining <= 0) {
            emitReconnect();
            break;
          }
          const stepWaitMs = Math.max(1, Math.min(remaining, heartbeatIntervalMs, 25_000));
          let next: Awaited<ReturnType<typeof store.wait>>;
          try {
            next = await store.wait(reauthorize, id, {
              afterRevision: lastRevision,
              waitMs: stepWaitMs,
              signal: waitSignal,
            });
          } catch (error) {
            if (controller.signal.aborted) {
              break;
            }
            if (
              deadlineController.signal.aborted &&
              (error as { code?: string }).code === 'status_wait_aborted'
            ) {
              emitReconnect();
              break;
            }
            if ((error as { code?: string }).code === 'status_wait_aborted') {
              break;
            }
            writeFrame(
              `event: error\ndata: ${JSON.stringify({ error: safeStreamError(error) })}\n\n`,
            );
            break;
          }

          if (next.changed || next.job.revision !== lastRevision) {
            lastRevision = next.job.revision;
            if (!emitStatus(next.job)) break;
            if (isJobReadyForSyncReturn(next.job)) {
              emitDone(next.job);
              break;
            }
            continue;
          }

          if (deadlineController.signal.aborted || Date.now() >= deadline) {
            emitReconnect();
            break;
          }
          if (!writeFrame(': heartbeat\n\n')) break;
        }
      } finally {
        clearTimeout(deadlineTimer);
      }

      if (!reply.raw.writableEnded) reply.raw.end();
      return reply;
    } catch (error) {
      if ((error as { code?: string }).code === 'status_wait_aborted') {
        reply.hijack();
        return reply;
      }
      throw error;
    } finally {
      request.raw.removeListener('aborted', aborted);
      reply.raw.removeListener('close', closed);
    }
  });
}
