import { EngineError, type Engine, type MediaTaskLane } from '@media-router/engine';

export const DEFAULT_WORKER_CONCURRENCY = 4;
export const MAX_WORKER_CONCURRENCY = 16;
export const DEFAULT_WORKER_IDLE_MS = 500;
export const DEFAULT_WORKER_MAINTENANCE_MS = 2_000;
export const DEFAULT_WORLD_REAPER_INTERVAL_MS = 1_000;
const MAX_MAINTENANCE_DRAIN_PER_TICK = 16;
/** A script check waits two to three minutes for a machine elsewhere and needs next to nothing here. */
const SCRIPT_CHECK_LANES = 3;

export interface WorkerLoopConfiguration {
  concurrency: number;
  idleDelayMs: number;
  maintenanceIntervalMs: number;
}

export interface WorkerShutdownController {
  readonly signal: AbortSignal;
  complete(): void;
  dispose(): void;
}

export function installWorkerShutdownHandlers(options?: {
  log?: (line: string) => void;
  now?: () => number;
}): WorkerShutdownController {
  const log = options?.log ?? ((line) => console.info(line));
  const now = options?.now ?? Date.now;
  const controller = new AbortController();
  let shutdownStartedAt: number | null = null;
  let shutdownSignal: NodeJS.Signals | null = null;
  let completed = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (controller.signal.aborted) return;
    shutdownStartedAt = now();
    shutdownSignal = signal;
    log(
      JSON.stringify({
        event: 'worker_shutdown_started',
        signal,
        timestamp: new Date(shutdownStartedAt).toISOString(),
      }),
    );
    controller.abort(signal);
  };
  const onSigterm = () => onSignal('SIGTERM');
  const onSigint = () => onSignal('SIGINT');
  process.once('SIGTERM', onSigterm);
  process.once('SIGINT', onSigint);
  const dispose = () => {
    process.off('SIGTERM', onSigterm);
    process.off('SIGINT', onSigint);
  };
  return {
    signal: controller.signal,
    dispose,
    complete() {
      dispose();
      if (completed || shutdownStartedAt === null) return;
      completed = true;
      const completedAt = now();
      log(
        JSON.stringify({
          event: 'worker_shutdown_completed',
          signal: shutdownSignal,
          drainDurationMs: Math.max(0, completedAt - shutdownStartedAt),
          timestamp: new Date(completedAt).toISOString(),
        }),
      );
    },
  };
}

export type WorkerTurnEngine = Pick<Engine, 'workOnce' | 'events'> & {
  notificationEmail?: { workOnce(): Promise<unknown> };
  mediaTasks?: {
    isConfigured?(kind?: 'inspect' | 'check-script'): boolean;
    workOnce(signal?: AbortSignal, lane?: MediaTaskLane): Promise<boolean>;
  };
  workWorldSessionsOnce?: () => Promise<boolean>;
  reapWorldSessionDeadlinesOnce?: (options?: {
    dispatchTeardown?: (task: Promise<void>) => void;
    maxConcurrentTeardowns?: number;
    activeTeardowns?: number;
  }) => Promise<boolean>;
  workWorldSessionSettlementsOnce?: () => Promise<boolean>;
};

export interface WorkerLoopOptions {
  signal: AbortSignal;
  concurrency?: number;
  idleDelayMs?: number;
  maintenanceIntervalMs?: number;
  worldReaperIntervalMs?: number;
  billing?: { workOnce(): Promise<void> };
  onError?: (error: unknown) => void;
}

function parseBoundedIntEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed))
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max)
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  return parsed;
}

export function readWorkerLoopConfiguration(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WorkerLoopConfiguration {
  return {
    concurrency: parseBoundedIntEnv(
      env,
      'OPENGEN_WORKER_CONCURRENCY',
      DEFAULT_WORKER_CONCURRENCY,
      1,
      MAX_WORKER_CONCURRENCY,
    ),
    idleDelayMs: parseBoundedIntEnv(
      env,
      'OPENGEN_WORKER_IDLE_MS',
      DEFAULT_WORKER_IDLE_MS,
      50,
      10_000,
    ),
    maintenanceIntervalMs: parseBoundedIntEnv(
      env,
      'OPENGEN_WORKER_MAINTENANCE_MS',
      DEFAULT_WORKER_MAINTENANCE_MS,
      100,
      60_000,
    ),
  };
}

export function readWorldReaperIntervalMs(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  return parseBoundedIntEnv(
    env,
    'OPENGEN_WORLD_REAPER_INTERVAL_MS',
    DEFAULT_WORLD_REAPER_INTERVAL_MS,
    250,
    10_000,
  );
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** The production entry point omits billing. Local fixtures may inject an isolated turn. */
export async function workServerOnce(
  engine: WorkerTurnEngine,
  billing?: { workOnce(): Promise<void> },
): Promise<void> {
  try {
    await engine.workOnce();
  } catch (error) {
    // A qualification transition pauses new provider work, not accepted event,
    // notification or payment maintenance. Unexpected failures still propagate.
    if (!(error instanceof EngineError) || error.code !== 'execution_scope_transition_required')
      throw error;
  }
  await engine.workWorldSessionsOnce?.();
  await engine.events.workOnce();
  await engine.events.scanAlerts();
  await engine.notificationEmail?.workOnce();
  let mediaError: unknown;
  try {
    await engine.mediaTasks?.workOnce();
    if (engine.mediaTasks?.isConfigured?.('check-script'))
      await engine.mediaTasks.workOnce(undefined, 'scripts');
  } catch (error) {
    mediaError = error;
  }
  let billingError: unknown;
  try {
    await billing?.workOnce();
  } catch (error) {
    billingError = error;
  }
  if (mediaError && billingError) {
    throw new AggregateError(
      [mediaError, billingError],
      'Both media task processing and billing maintenance failed during worker turn.',
    );
  }
  if (mediaError) throw mediaError;
  if (billingError) throw billingError;
}

/**
 * Drain generation work across bounded concurrent in-process lanes without sleeping
 * while work remains, while running webhook/alert/notification maintenance on its own
 * cadence so idle sleeps or slow maintenance never stall provider submits/polls.
 */
export async function runWorkerLoop(
  engine: WorkerTurnEngine,
  options: WorkerLoopOptions,
): Promise<void> {
  const { signal, billing, onError } = options;
  const concurrency = options.concurrency ?? DEFAULT_WORKER_CONCURRENCY;
  const idleDelayMs = options.idleDelayMs ?? DEFAULT_WORKER_IDLE_MS;
  const maintenanceIntervalMs = options.maintenanceIntervalMs ?? DEFAULT_WORKER_MAINTENANCE_MS;
  const worldReaperIntervalMs = options.worldReaperIntervalMs ?? DEFAULT_WORLD_REAPER_INTERVAL_MS;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_WORKER_CONCURRENCY)
    throw new Error(`Worker concurrency must be 1–${MAX_WORKER_CONCURRENCY}.`);
  if (!Number.isInteger(idleDelayMs) || idleDelayMs < 0)
    throw new Error('Worker idleDelayMs must be a non-negative integer.');
  if (!Number.isInteger(maintenanceIntervalMs) || maintenanceIntervalMs < 0)
    throw new Error('Worker maintenanceIntervalMs must be a non-negative integer.');
  if (!Number.isInteger(worldReaperIntervalMs) || worldReaperIntervalMs < 0)
    throw new Error('Worker worldReaperIntervalMs must be a non-negative integer.');

  const generationLane = async () => {
    while (!signal.aborted) {
      let worked = false;
      try {
        worked = Boolean(await engine.workOnce({ signal }));
      } catch (error) {
        if (error instanceof EngineError && error.code === 'execution_scope_transition_required') {
          worked = false;
        } else {
          onError?.(error);
          await sleepAbortable(idleDelayMs, signal);
          continue;
        }
      }
      if (!worked) {
        await sleepAbortable(idleDelayMs, signal);
      }
    }
  };

  const runMaintenanceStep = async (fn: () => Promise<unknown>) => {
    if (signal.aborted) return;
    try {
      await fn();
    } catch (error) {
      onError?.(error);
    }
  };

  const maintenanceLane = async () => {
    while (!signal.aborted) {
      await runMaintenanceStep(async () => {
        for (let i = 0; !signal.aborted && i < MAX_MAINTENANCE_DRAIN_PER_TICK; i++) {
          const sent = await engine.events.workOnce();
          if (!sent) break;
        }
      });
      await runMaintenanceStep(() => engine.events.scanAlerts());
      if (engine.notificationEmail) {
        await runMaintenanceStep(async () => {
          for (let i = 0; !signal.aborted && i < MAX_MAINTENANCE_DRAIN_PER_TICK; i++) {
            const sent = await engine.notificationEmail!.workOnce();
            if (!sent) break;
          }
        });
      }
      if (billing) {
        await runMaintenanceStep(() => billing.workOnce());
      }
      await sleepAbortable(maintenanceIntervalMs, signal);
    }
  };

  const mediaTaskLane = async (lane: MediaTaskLane) => {
    while (!signal.aborted) {
      let worked = false;
      try {
        worked = Boolean(await engine.mediaTasks?.workOnce(signal, lane));
      } catch (error) {
        onError?.(error);
        await sleepAbortable(idleDelayMs, signal);
        continue;
      }
      if (!worked) {
        await sleepAbortable(idleDelayMs, signal);
      }
    }
  };

  // Keep hard deadline / idle-heartbeat cancellation completely independent of slow
  // billing polls (20s timeout) and slow closing-session teardown retries so one stalled
  // upstream request can never delay another active world session's deadline cancellation.
  const MAX_CONCURRENT_WORLD_TEARDOWNS = 16;

  const worldSessionDeadlineLane = async () => {
    if (!engine.reapWorldSessionDeadlinesOnce && !engine.workWorldSessionsOnce) return;
    const inFlightTeardowns = new Set<Promise<void>>();
    const dispatchTeardown = (task: Promise<void>) => {
      const tracked = task
        .catch((error) => {
          onError?.(error);
        })
        .finally(() => {
          inFlightTeardowns.delete(tracked);
        });
      inFlightTeardowns.add(tracked);
    };
    try {
      while (!signal.aborted) {
        let worked = false;
        try {
          if (engine.reapWorldSessionDeadlinesOnce) {
            worked = Boolean(
              await engine.reapWorldSessionDeadlinesOnce({
                dispatchTeardown,
                maxConcurrentTeardowns: MAX_CONCURRENT_WORLD_TEARDOWNS,
                activeTeardowns: inFlightTeardowns.size,
              }),
            );
          } else {
            worked = Boolean(await engine.workWorldSessionsOnce?.());
          }
        } catch (error) {
          onError?.(error);
          await sleepAbortable(worldReaperIntervalMs, signal);
          continue;
        }
        if (!worked) {
          await sleepAbortable(worldReaperIntervalMs, signal);
        }
      }
    } finally {
      if (inFlightTeardowns.size > 0) {
        await Promise.allSettled([...inFlightTeardowns]);
      }
    }
  };

  const worldSessionSettlementLane = async () => {
    if (!engine.workWorldSessionSettlementsOnce) return;
    while (!signal.aborted) {
      let worked = false;
      try {
        worked = Boolean(await engine.workWorldSessionSettlementsOnce());
      } catch (error) {
        onError?.(error);
        await sleepAbortable(worldReaperIntervalMs, signal);
        continue;
      }
      if (!worked) {
        await sleepAbortable(worldReaperIntervalMs, signal);
      }
    }
  };

  await Promise.all([
    ...Array.from({ length: concurrency }, () => generationLane()),
    ...(engine.mediaTasks?.isConfigured?.() ? [mediaTaskLane('media')] : []),
    ...(engine.mediaTasks?.isConfigured?.('check-script')
      ? Array.from({ length: SCRIPT_CHECK_LANES }, () => mediaTaskLane('scripts'))
      : []),
    maintenanceLane(),
    worldSessionDeadlineLane(),
    worldSessionSettlementLane(),
  ]);
}
