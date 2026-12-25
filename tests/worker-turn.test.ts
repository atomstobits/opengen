import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PROVIDER_MAX_ACTIVE,
  DEFAULT_WORKSPACE_MAX_ACTIVE,
  EngineError,
  PROGRESSIVE_POLL_FAST_MS,
  PROGRESSIVE_POLL_MEDIUM_MS,
  PROGRESSIVE_POLL_SLOW_MS,
  progressivePollDelayMs,
} from '@media-router/engine';
import {
  DEFAULT_WORKER_CONCURRENCY,
  DEFAULT_WORKER_IDLE_MS,
  DEFAULT_WORKER_MAINTENANCE_MS,
  readWorkerLoopConfiguration,
  runWorkerLoop,
  workServerOnce,
} from '../apps/server/src/worker-turn.js';

function fixture(generation: () => Promise<unknown> = async () => false) {
  const calls: string[] = [];
  const workOnce = vi.fn(async () => {
    calls.push('generation');
    return generation();
  });
  const events = {
    workOnce: vi.fn(async () => {
      calls.push('events');
    }),
    scanAlerts: vi.fn(async () => {
      calls.push('alerts');
    }),
  };
  const notificationEmail = {
    workOnce: vi.fn(async () => {
      calls.push('notifications');
    }),
  };
  const billing = {
    workOnce: vi.fn(async () => {
      calls.push('billing');
    }),
  };
  // Only the orchestration's consumed methods are supplied; no database or
  // provider implementation is created by this scheduling regression fixture.
  const engine = { workOnce, events, notificationEmail } as unknown as Parameters<
    typeof workServerOnce
  >[0];
  return { engine, workOnce, events, notificationEmail, billing, calls };
}

describe('worker turn maintenance while generation is scope-gated', () => {
  it('runs every maintenance lane exactly once on repeated transition-gated turns', async () => {
    const f = fixture(async () => {
      throw new EngineError(
        'execution_scope_transition_required',
        'Operator transition needed.',
        503,
      );
    });
    for (let turn = 0; turn < 3; turn++)
      await expect(workServerOnce(f.engine, f.billing)).resolves.toBeUndefined();

    for (const work of [
      f.workOnce,
      f.events.workOnce,
      f.events.scanAlerts,
      f.notificationEmail.workOnce,
      f.billing.workOnce,
    ])
      expect(work).toHaveBeenCalledTimes(3);
    expect(f.calls).toEqual(
      Array.from({ length: 3 }, () => [
        'generation',
        'events',
        'alerts',
        'notifications',
        'billing',
      ]).flat(),
    );
  });

  it('retains the ordinary successful turn without requiring a billing lane', async () => {
    const f = fixture();
    await workServerOnce(f.engine);
    expect(f.calls).toEqual(['generation', 'events', 'alerts', 'notifications']);
  });

  it.each([
    new Error('Unexpected generation error.'),
    new EngineError('database_unavailable', 'Database unavailable.', 503),
    Object.assign(new Error('Not an EngineError.'), {
      code: 'execution_scope_transition_required',
    }),
  ])('propagates unrelated generation errors without starting later lanes: %s', async (error) => {
    const f = fixture(async () => {
      throw error;
    });
    await expect(workServerOnce(f.engine, f.billing)).rejects.toBe(error);
    expect(f.calls).toEqual(['generation']);
  });

  it('does not swallow an identically coded error raised by maintenance itself', async () => {
    const f = fixture();
    const failure = new EngineError(
      'execution_scope_transition_required',
      'Unexpected event error.',
      503,
    );
    f.events.workOnce.mockImplementation(async () => {
      f.calls.push('events');
      throw failure;
    });
    await expect(workServerOnce(f.engine, f.billing)).rejects.toBe(failure);
    expect(f.calls).toEqual(['generation', 'events']);
  });
});

describe('concurrent drain-while-busy worker loop and polling defaults', () => {
  it('reads worker loop configuration with safe defaults and rejects invalid values', () => {
    expect(readWorkerLoopConfiguration({})).toEqual({
      concurrency: DEFAULT_WORKER_CONCURRENCY,
      idleDelayMs: DEFAULT_WORKER_IDLE_MS,
      maintenanceIntervalMs: DEFAULT_WORKER_MAINTENANCE_MS,
    });
    expect(
      readWorkerLoopConfiguration({
        OPENGEN_WORKER_CONCURRENCY: '',
        OPENGEN_WORKER_IDLE_MS: '   ',
        OPENGEN_WORKER_MAINTENANCE_MS: '',
      }),
    ).toEqual({
      concurrency: DEFAULT_WORKER_CONCURRENCY,
      idleDelayMs: DEFAULT_WORKER_IDLE_MS,
      maintenanceIntervalMs: DEFAULT_WORKER_MAINTENANCE_MS,
    });
    expect(
      readWorkerLoopConfiguration({
        OPENGEN_WORKER_CONCURRENCY: '6',
        OPENGEN_WORKER_IDLE_MS: '250',
        OPENGEN_WORKER_MAINTENANCE_MS: '1500',
      }),
    ).toEqual({ concurrency: 6, idleDelayMs: 250, maintenanceIntervalMs: 1500 });
    for (const invalidEnv of [
      { OPENGEN_WORKER_CONCURRENCY: '0' },
      { OPENGEN_WORKER_CONCURRENCY: '17' },
      { OPENGEN_WORKER_CONCURRENCY: 'fast' },
      { OPENGEN_WORKER_IDLE_MS: '10' },
      { OPENGEN_WORKER_MAINTENANCE_MS: '99' },
    ]) {
      expect(() => readWorkerLoopConfiguration(invalidEnv)).toThrow();
    }
  });

  it('drains backlog concurrently without sleeping between items and stops promptly on abort', async () => {
    let remaining = 8;
    let active = 0;
    let peakActive = 0;
    let processed = 0;
    const controller = new AbortController();

    const engine = {
      workOnce: vi.fn(async () => {
        if (remaining <= 0) {
          controller.abort();
          return false;
        }
        remaining--;
        active++;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        processed++;
        return true;
      }),
      events: {
        workOnce: vi.fn(async () => false),
        scanAlerts: vi.fn(async () => undefined),
      },
    };

    const started = performance.now();
    await runWorkerLoop(engine as unknown as Parameters<typeof runWorkerLoop>[0], {
      signal: controller.signal,
      concurrency: 4,
      idleDelayMs: 5_000,
      maintenanceIntervalMs: 5_000,
    });
    const elapsedMs = performance.now() - started;

    expect(processed).toBe(8);
    expect(peakActive).toBeGreaterThanOrEqual(2);
    expect(peakActive).toBeLessThanOrEqual(4);
    // Without draining, 8 items with 5s sleep would take 40s; concurrent drain completes in <1s.
    expect(elapsedMs).toBeLessThan(1_000);
    expect(engine.events.scanAlerts).toHaveBeenCalledTimes(1);
  });

  it('keeps maintenance running while generation is scope-gated and reports unexpected errors', async () => {
    const controller = new AbortController();
    const errors: unknown[] = [];
    let genCalls = 0;
    let alertCalls = 0;

    const engine = {
      workOnce: vi.fn(async () => {
        genCalls++;
        if (genCalls === 1)
          throw new EngineError('execution_scope_transition_required', 'Paused.', 503);
        if (genCalls === 2) throw new Error('Transient DB hiccup');
        return false;
      }),
      events: {
        workOnce: vi.fn(async () => false),
        scanAlerts: vi.fn(async () => {
          alertCalls++;
          if (alertCalls >= 2) controller.abort();
        }),
      },
    };

    await runWorkerLoop(engine as unknown as Parameters<typeof runWorkerLoop>[0], {
      signal: controller.signal,
      concurrency: 1,
      idleDelayMs: 10,
      maintenanceIntervalMs: 10,
      onError: (err) => errors.push(err),
    });

    expect(alertCalls).toBeGreaterThanOrEqual(2);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('Transient DB hiccup');
  });

  it('isolates maintenance step failures so webhook errors never starve alerts or billing', async () => {
    const controller = new AbortController();
    const errors: unknown[] = [];
    const calls: string[] = [];

    const engine = {
      workOnce: vi.fn(async () => false),
      events: {
        workOnce: vi.fn(async () => {
          calls.push('events');
          throw new Error('Webhook transport timeout');
        }),
        scanAlerts: vi.fn(async () => {
          calls.push('alerts');
        }),
      },
      notificationEmail: {
        workOnce: vi.fn(async () => {
          calls.push('notifications');
          return false;
        }),
      },
    };
    const billing = {
      workOnce: vi.fn(async () => {
        calls.push('billing');
        controller.abort();
      }),
    };

    await runWorkerLoop(engine as unknown as Parameters<typeof runWorkerLoop>[0], {
      signal: controller.signal,
      concurrency: 1,
      idleDelayMs: 50,
      maintenanceIntervalMs: 50,
      billing,
      onError: (err) => errors.push(err),
    });

    expect(calls).toEqual(['events', 'alerts', 'notifications', 'billing']);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe('Webhook transport timeout');
  });

  it('runs world-session deadline cancellation independently of stalled billing settlements and slow teardowns', async () => {
    const controller = new AbortController();
    let deadlineTicks = 0;
    let releaseStalledSettlement!: () => void;
    let releaseSlowTeardown!: () => void;
    const stalledSettlement = new Promise<boolean>((resolve) => {
      releaseStalledSettlement = () => resolve(false);
    });
    const slowTeardown = new Promise<void>((resolve) => {
      releaseSlowTeardown = () => resolve();
    });

    const engine = {
      workOnce: vi.fn(async () => false),
      events: {
        workOnce: vi.fn(async () => false),
        scanAlerts: vi.fn(async () => {}),
      },
      workWorldSessionSettlementsOnce: vi.fn(async () => stalledSettlement),
      reapWorldSessionDeadlinesOnce: vi.fn(
        async (opts?: { dispatchTeardown?: (task: Promise<void>) => void }) => {
          deadlineTicks += 1;
          if (deadlineTicks === 1) {
            // Dispatch a slow teardown without blocking subsequent deadline ticks.
            opts?.dispatchTeardown?.(slowTeardown);
            return false;
          }
          if (deadlineTicks >= 3) {
            releaseSlowTeardown();
            releaseStalledSettlement();
            controller.abort();
          }
          return false;
        },
      ),
    };

    const started = performance.now();
    await runWorkerLoop(engine as unknown as Parameters<typeof runWorkerLoop>[0], {
      signal: controller.signal,
      concurrency: 1,
      idleDelayMs: 50,
      maintenanceIntervalMs: 50,
      worldReaperIntervalMs: 10,
    });
    const elapsedMs = performance.now() - started;

    expect(deadlineTicks).toBeGreaterThanOrEqual(3);
    expect(engine.workWorldSessionSettlementsOnce).toHaveBeenCalledTimes(1);
    expect(elapsedMs).toBeLessThan(2_000);
  });

  it('applies progressive polling backoff (3s -> 5s -> 10s -> 30s -> 60s -> 5m -> 15m) and raised workspace default capacity', () => {
    expect(DEFAULT_WORKSPACE_MAX_ACTIVE).toBe(32);
    expect(DEFAULT_PROVIDER_MAX_ACTIVE).toBe(8);
    expect(progressivePollDelayMs(0)).toBe(PROGRESSIVE_POLL_FAST_MS);
    expect(progressivePollDelayMs(59_999)).toBe(3_000);
    expect(progressivePollDelayMs(60_000)).toBe(PROGRESSIVE_POLL_MEDIUM_MS);
    expect(progressivePollDelayMs(179_999)).toBe(5_000);
    expect(progressivePollDelayMs(180_000)).toBe(PROGRESSIVE_POLL_SLOW_MS);
    expect(progressivePollDelayMs(600_000)).toBe(10_000);
    expect(progressivePollDelayMs(600_001)).toBe(30_000);
    expect(progressivePollDelayMs(1_800_001)).toBe(60_000);
    expect(progressivePollDelayMs(7_200_001)).toBe(300_000);
    expect(progressivePollDelayMs(21_600_001)).toBe(900_000);
  });
});
