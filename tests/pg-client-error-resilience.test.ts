import { EventEmitter } from 'node:events';
import type { Pool, PoolClient, QueryResult } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine, withPoolClient, type ProviderAdapter } from '@media-router/engine';

type QueryHandler = (
  sql: string,
  params: unknown[] | undefined,
  client: FakePoolClient,
) => Promise<Partial<QueryResult>> | Partial<QueryResult>;

class FakePoolClient extends EventEmitter {
  readonly queries: string[] = [];
  readonly releaseCalls: Array<{ args: unknown[] }> = [];
  private readonly queryHandler: QueryHandler;

  constructor(queryHandler: QueryHandler) {
    super();
    this.queryHandler = queryHandler;
  }

  async query(sql: string, params?: unknown[]): Promise<QueryResult> {
    this.queries.push(sql.trim());
    const result = await this.queryHandler(sql.trim(), params, this);
    return {
      command: '',
      rowCount: result.rowCount ?? 0,
      oid: 0,
      fields: [],
      rows: result.rows ?? [],
    } as QueryResult;
  }

  release(...args: unknown[]): void {
    this.releaseCalls.push({ args });
  }
}

function createFakePool(connectImpl: () => Promise<PoolClient>): Pool {
  return {
    connect: vi.fn(connectImpl),
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    end: vi.fn(async () => {}),
    ended: false,
  } as unknown as Pool;
}

type TransactionRunner = {
  transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T>;
};

function createTestSubmissionRow() {
  const now = new Date();
  return {
    id: '11111111-2222-4333-8444-555555555555',
    workspace_id: 'ws-pg-resilience',
    status: 'submitting',
    attempt_count: 1,
    lease_until: new Date(now.getTime() + 60_000),
    created_at: now,
    updated_at: now,
    fee_admission: null,
    provider_asset_ids: null,
    input: {
      modelId: 'fixture/image',
      operation: 'text-to-image',
      billing: 'byok',
      input: { prompt: 'A calm mountain lake.' },
    },
    route_snapshot: {
      id: 'fixture/route',
      adapter: 'fixture-adapter',
    },
    deployment_snapshot: {
      id: 'fixture/deployment',
      providerId: 'fixture',
    },
  };
}

function createWorkOnceEngine(pool: Pool, adapter: ProviderAdapter): Engine {
  const engine = new Engine({ pool, adapters: [adapter] });
  const row = createTestSubmissionRow();
  const internal = engine as unknown as {
    claimGenerationWork: () => Promise<unknown>;
    freezeAttemptCredentials: () => Promise<void>;
    attemptCredentials: { read: () => Promise<{ kind: 'injected'; identity: string }> };
    applyProviderResult: () => Promise<void>;
  };
  internal.claimGenerationWork = vi.fn(async () => ({
    row,
    isSubmit: true as const,
    preparedInput: row.input,
    previousUpstreamId: null,
  }));
  internal.freezeAttemptCredentials = vi.fn(async () => {});
  internal.attemptCredentials = {
    read: vi.fn(async () => ({ kind: 'injected' as const, identity: 'injected-cred' })),
  };
  internal.applyProviderResult = vi.fn(async () => {});
  return engine;
}

describe('checked-out pg.PoolClient error resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('catches emitted client error during Engine.transaction(), skips ROLLBACK, preserves root error, detaches listener, and destroys client', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const socketError = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    const queryError = Object.assign(new Error('Connection terminated unexpectedly'), {
      code: '57P01',
    });

    const client = new FakePoolClient(async (sql, _params, current) => {
      if (sql === 'SELECT 1') {
        // Without a checked-out 'error' listener, EventEmitter.emit('error', ...) throws synchronously.
        current.emit('error', socketError);
        throw queryError;
      }
      return { rows: [], rowCount: 0 };
    });

    const pool = createFakePool(async () => client as unknown as PoolClient);
    const engine = new Engine({ pool });

    await expect(
      (engine as unknown as TransactionRunner).transaction(async (txClient) => {
        await txClient.query('SELECT 1');
      }),
    ).rejects.toBe(queryError);

    expect(client.queries).toEqual(['BEGIN', 'SELECT 1']);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toHaveLength(1);
    expect(client.releaseCalls[0]!.args).toEqual([socketError]);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0]![0])) as Record<string, unknown>;
    expect(logged).toEqual({
      level: 'error',
      event: 'postgres.pool.client_error',
      pool: 'main',
      code: 'ECONNRESET',
      message: 'read ECONNRESET',
    });
  });

  it('still destroys the client and removes listener when an error event fires right after COMMIT', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const socketError = Object.assign(new Error('Connection terminated by administrator'), {
      code: '57P01',
    });

    const client = new FakePoolClient(async (sql, _params, current) => {
      if (sql === 'COMMIT') {
        current.emit('error', socketError);
      }
      return { rows: [], rowCount: 0 };
    });

    const pool = createFakePool(async () => client as unknown as PoolClient);
    const engine = new Engine({ pool });

    await expect(
      (engine as unknown as TransactionRunner).transaction(async () => 'committed-value'),
    ).resolves.toBe('committed-value');

    expect(client.queries).toEqual(['BEGIN', 'COMMIT']);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toEqual([{ args: [socketError] }]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('runs ROLLBACK and returns healthy client on normal transaction error without client error event', async () => {
    const appError = new Error('Unique violation');
    const client = new FakePoolClient(async () => ({ rows: [], rowCount: 0 }));
    const pool = createFakePool(async () => client as unknown as PoolClient);
    const engine = new Engine({ pool });

    await expect(
      (engine as unknown as TransactionRunner).transaction(async () => {
        throw appError;
      }),
    ).rejects.toBe(appError);

    expect(client.queries).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toEqual([{ args: [] }]);
  });

  it('preserves original error and destroys client when ROLLBACK itself fails during Engine.transaction()', async () => {
    const appError = new Error('Original application failure');
    const rollbackError = new Error('Socket closed during ROLLBACK');
    const client = new FakePoolClient(async (sql) => {
      if (sql === 'ROLLBACK') throw rollbackError;
      return { rows: [], rowCount: 0 };
    });
    const pool = createFakePool(async () => client as unknown as PoolClient);
    const engine = new Engine({ pool });

    await expect(
      (engine as unknown as TransactionRunner).transaction(async () => {
        throw appError;
      }),
    ).rejects.toBe(appError);

    expect(client.queries).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toEqual([{ args: [rollbackError] }]);
  });

  it('skips ROLLBACK, preserves error, and destroys client when BEGIN fails', async () => {
    const beginError = new Error('Connection ended before BEGIN');
    const client = new FakePoolClient(async (sql) => {
      if (sql === 'BEGIN') throw beginError;
      return { rows: [], rowCount: 0 };
    });
    const pool = createFakePool(async () => client as unknown as PoolClient);
    const engine = new Engine({ pool });

    await expect(
      (engine as unknown as TransactionRunner).transaction(async () => 'never'),
    ).rejects.toBe(beginError);

    expect(client.queries).toEqual(['BEGIN']);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toEqual([{ args: [beginError] }]);
  });

  it('catches emitted client error during renewSubmissionLease(), skips ROLLBACK, preserves error, and destroys client', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const socketError = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    const updateError = Object.assign(new Error('Connection terminated unexpectedly'), {
      code: '57P01',
    });

    const client = new FakePoolClient(async (sql, _params, current) => {
      if (sql.startsWith('UPDATE mr_jobs')) {
        current.emit('error', socketError);
        throw updateError;
      }
      return { rows: [], rowCount: 0 };
    });

    const pool = createFakePool(async () => client as unknown as PoolClient);
    let capturedRenewalError: unknown = null;

    const adapter: ProviderAdapter = {
      id: 'fixture-adapter',
      submit: async (context) => {
        expect(context.renewSubmissionLease).toBeTypeOf('function');
        try {
          await context.renewSubmissionLease!({ timeoutMs: 5_000 });
        } catch (error) {
          capturedRenewalError = error;
        }
        return { immediateResult: { status: 'failed', error: 'test-complete' } };
      },
      poll: async () => ({ status: 'running' }),
    };

    const engine = createWorkOnceEngine(pool, adapter);
    await expect(engine.workOnce()).resolves.toBe(true);

    expect(capturedRenewalError).toBe(updateError);
    expect(client.queries.some((q) => q === 'ROLLBACK')).toBe(false);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toEqual([{ args: [socketError] }]);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0]![0])) as Record<string, unknown>;
    expect(logged).toEqual({
      level: 'error',
      event: 'postgres.pool.client_error',
      pool: 'main',
      code: 'ECONNRESET',
      message: 'read ECONNRESET',
    });
  });

  it('preserves original error and destroys client when ROLLBACK fails inside renewSubmissionLease()', async () => {
    const statementTimeoutError = Object.assign(
      new Error('canceling statement due to statement timeout'),
      {
        code: '57014',
      },
    );
    const rollbackError = new Error('Connection closed while rolling back lease renewal');

    const client = new FakePoolClient(async (sql) => {
      if (sql.startsWith('UPDATE mr_jobs')) throw statementTimeoutError;
      if (sql === 'ROLLBACK') throw rollbackError;
      return { rows: [], rowCount: 0 };
    });

    const pool = createFakePool(async () => client as unknown as PoolClient);
    let capturedRenewalError: unknown = null;

    const adapter: ProviderAdapter = {
      id: 'fixture-adapter',
      submit: async (context) => {
        try {
          await context.renewSubmissionLease!({ timeoutMs: 5_000 });
        } catch (error) {
          capturedRenewalError = error;
        }
        return { immediateResult: { status: 'failed', error: 'test-complete' } };
      },
      poll: async () => ({ status: 'running' }),
    };

    const engine = createWorkOnceEngine(pool, adapter);
    await expect(engine.workOnce()).resolves.toBe(true);

    expect(capturedRenewalError).toBe(statementTimeoutError);
    expect(client.queries.at(-1)).toBe('ROLLBACK');
    expect(client.listenerCount('error')).toBe(0);
    expect(client.releaseCalls).toEqual([{ args: [rollbackError] }]);
  });

  it('releases late-arriving client if renewSubmissionLease() times out waiting for pool.connect()', async () => {
    let resolveLateConnect!: (client: PoolClient) => void;
    const lateClient = new FakePoolClient(async () => ({ rows: [], rowCount: 0 }));
    const pool = createFakePool(
      () =>
        new Promise<PoolClient>((resolve) => {
          resolveLateConnect = resolve;
        }),
    );
    let capturedRenewalError: unknown = null;

    const adapter: ProviderAdapter = {
      id: 'fixture-adapter',
      submit: async (context) => {
        try {
          await context.renewSubmissionLease!({ timeoutMs: 25 });
        } catch (error) {
          capturedRenewalError = error;
        }
        resolveLateConnect(lateClient as unknown as PoolClient);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { immediateResult: { status: 'failed', error: 'test-complete' } };
      },
      poll: async () => ({ status: 'running' }),
    };

    const engine = createWorkOnceEngine(pool, adapter);
    await expect(engine.workOnce()).resolves.toBe(true);

    expect(capturedRenewalError).toBeInstanceOf(Error);
    expect((capturedRenewalError as Error).message).toContain('timed out');
    expect(lateClient.releaseCalls).toEqual([{ args: [] }]);
  });

  it('handles minimal mock PoolClients without EventEmitter methods and supports removeListener fallback and multiple error events', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Minimal mock client without .on / .off / .removeListener
    const releaseMinimal = vi.fn();
    const minimalClient = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: releaseMinimal,
    } as unknown as PoolClient;
    const minimalPool = createFakePool(async () => minimalClient);
    await expect(withPoolClient(minimalPool, async () => 'ok')).resolves.toBe('ok');
    expect(releaseMinimal).toHaveBeenCalledWith();

    // 2. Client exposing only on/removeListener (no .off) receiving multiple error events
    const firstErr = Object.assign(new Error('first reset'), { code: 'ECONNRESET' });
    const secondErr = new Error('second reset');
    const emitter = new EventEmitter();
    const releaseFallback = vi.fn();
    const fallbackClient = {
      on: emitter.on.bind(emitter),
      removeListener: emitter.removeListener.bind(emitter),
      release: releaseFallback,
    } as unknown as PoolClient;
    const fallbackPool = createFakePool(async () => fallbackClient);

    await expect(
      withPoolClient(
        fallbackPool,
        async () => {
          emitter.emit('error', firstErr);
          emitter.emit('error', secondErr);
          return 'survived';
        },
        { poolLabel: 'status' },
      ),
    ).resolves.toBe('survived');

    expect(emitter.listenerCount('error')).toBe(0);
    expect(releaseFallback).toHaveBeenCalledWith(firstErr);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(String(errorSpy.mock.calls[0]![0])).toContain('"pool":"status"');
  });
});
