import { expect, it, vi } from 'vitest';
import { buildApp, type EngineLike } from '../apps/server/src/app';
import type { Job } from '@media-router/contracts';

const jobId = '0171cd13-c992-4ac0-87d2-4f59092bca9d';
const capability = 'https://owned.example.invalid/private.png?cap=synthetic';
const privateError = 'SYNTHETIC_PRIVATE https://provider.example.invalid/media?secret=fixture';
const job: Job = {
  id: jobId,
  workspaceId: 'owner',
  status: 'succeeded',
  deliveryStatus: 'available',
  input: {
    modelId: 'bytedance/seedream-5.0-pro',
    operation: 'text-to-image',
    input: { prompt: 'Synthetic private fixture.', resolution: '1K' },
  },
  routeId: 'fixture/route',
  deploymentId: 'fixture/deployment',
  upstreamId: null,
  outputs: [{ url: capability, mediaType: 'image/png', fidelity: 'unverified' }],
  error: null,
  createdAt: '2026-11-04T00:00:00.000Z',
  updatedAt: '2026-11-04T00:00:00.000Z',
  reservedMicros: 20,
  settledMicros: 20,
  attemptCount: 1,
};
function engineFixture() {
  const authenticate = vi.fn(async (_token: string) => ({
    workspaceId: 'owner',
    scopes: ['generate', 'read'],
    keyId: 'fixture-key',
  }));
  const engine: EngineLike = {
    accounts: { authenticate } as unknown as EngineLike['accounts'],
    getExecutableRouteIds: () => [],
    submit: vi.fn(async () => job),
    getJob: vi.fn(async () => job),
    listJobs: async () => [job],
    cancel: vi.fn(async () => job),
    getBalance: vi.fn(async () => ({ availableMicros: 20 })),
    routeMetrics: async () => [],
  };
  return { engine, authenticate };
}
const nativeWaitRequest = {
  method: 'POST' as const,
  url: '/v1/generations',
  headers: {
    authorization: 'Bearer fixture',
    'idempotency-key': 'private-wait',
    prefer: 'wait=1',
  },
  payload: {
    modelId: 'bytedance/seedream-5.0-pro',
    operation: 'text-to-image',
    input: { prompt: 'Synthetic private fixture.', resolution: '1K' },
  },
};
const rpc = (name: string, args: object = {}) => ({
  method: 'POST' as const,
  url: '/mcp',
  headers: {
    authorization: 'Bearer fixture',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-03-26',
  },
  payload: {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  },
});

it('does not mount removed OpenAI compatibility endpoints', async () => {
  const { engine } = engineFixture();
  const app = await buildApp({ engine });
  try {
    for (const req of [
      { method: 'POST' as const, url: '/v1/images/generations' },
      { method: 'POST' as const, url: '/v1/images/edits' },
      { method: 'POST' as const, url: '/v1/videos' },
      { method: 'GET' as const, url: `/v1/videos/${jobId}` },
      { method: 'GET' as const, url: `/v1/videos/${jobId}/content` },
    ]) {
      const response = await app.inject({
        ...req,
        headers: { authorization: 'Bearer fixture' },
      });
      expect(response.statusCode).toBe(404);
    }
  } finally {
    await app.close();
  }
});

it('reauthorizes during Prefer: wait polling and withholds private outputs when authority is revoked', async () => {
  const { engine, authenticate } = engineFixture();
  engine.submit = vi.fn(async () => ({ ...job, status: 'running', outputs: [] }));
  engine.getJob = vi.fn(async () => {
    authenticate.mockResolvedValue(null!);
    return job;
  });
  const app = await buildApp({ engine });
  try {
    const response = await app.inject(nativeWaitRequest);
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain(capability);
    expect(response.body).not.toContain(jobId);
    expect(engine.submit).toHaveBeenCalledOnce();
    expect(engine.getJob).toHaveBeenCalledOnce();
  } finally {
    await app.close();
  }
});

it('rejects a workspace change during Prefer: wait without issuing another workspace output', async () => {
  const { engine, authenticate } = engineFixture();
  engine.submit = vi.fn(async () => ({ ...job, status: 'running', outputs: [] }));
  engine.getJob = vi.fn(async () => {
    authenticate.mockResolvedValue({
      workspaceId: 'foreign',
      scopes: ['generate', 'read'],
      keyId: 'fixture-key',
    });
    return job;
  });
  const app = await buildApp({ engine });
  try {
    const response = await app.inject(nativeWaitRequest);
    expect(response.statusCode).toBe(403);
    expect(response.body).not.toContain(capability);
    expect(engine.submit).toHaveBeenCalledOnce();
  } finally {
    await app.close();
  }
});

it('marks direct MCP private tool responses no-store despite socket hijacking', async () => {
  const { engine } = engineFixture();
  const app = await buildApp({ engine });
  try {
    const response = await app.inject(rpc('job_get', { id: jobId }));
    expect(response.statusCode).toBe(200);
    expect(response.json().result.structuredContent.id).toBe(jobId);
    expect(response.headers['cache-control']).toContain('no-store');
  } finally {
    await app.close();
  }
});

it.each(['job_get', 'job_cancel', 'balance'])(
  'does not expose internal errors through direct MCP %s',
  async (name) => {
    const { engine } = engineFixture();
    const fail = vi.fn(async () => {
      throw new Error(privateError);
    });
    engine.getJob = fail;
    engine.cancel = fail;
    engine.getBalance = fail;
    const app = await buildApp({ engine });
    try {
      const response = await app.inject(rpc(name, name === 'balance' ? {} : { id: jobId }));
      expect(response.statusCode).toBe(200);
      expect(response.json().result.isError).toBe(true);
      expect(fail).toHaveBeenCalledOnce();
      expect(response.body).not.toContain('SYNTHETIC_PRIVATE');
      expect(response.body).not.toContain('provider.example.invalid');
      expect(response.body).not.toContain('secret=fixture');
    } finally {
      await app.close();
    }
  },
);

it('preserves useful MCP scope errors through canonical HTTP authorization', async () => {
  const { engine, authenticate } = engineFixture();
  authenticate.mockResolvedValue({
    workspaceId: 'owner',
    scopes: ['read'],
    keyId: 'fixture-key',
  });
  const app = await buildApp({ engine });
  try {
    const response = await app.inject(rpc('job_cancel', { id: jobId }));
    expect(response.json().result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'insufficient_scope' } },
    });
    expect(engine.cancel).not.toHaveBeenCalled();
    expect(response.body).not.toContain(capability);
    expect(response.headers['cache-control']).toBe('no-store');
  } finally {
    await app.close();
  }
});

it.each(['revoked', 'workspace-switched'] as const)(
  'propagates %s authorization failures from jobs.get during MCP job_get wait without leaking cached snapshots',
  async (scenario) => {
    const { engine, authenticate } = engineFixture();
    engine.jobStatus = {
      wait: vi.fn(async () => {
        if (scenario === 'revoked') {
          authenticate.mockResolvedValue(null!);
        } else {
          authenticate.mockResolvedValue({
            workspaceId: 'foreign',
            scopes: ['generate', 'read'],
            keyId: 'fixture-key',
          });
        }
        return {
          changed: true,
          timedOut: false,
          job: {
            id: jobId,
            status: 'succeeded',
            deliveryStatus: 'available',
            cancellationState: 'none',
            cancellationRequestedAt: null,
            routeId: 'fixture/route',
            deploymentId: 'fixture/deployment',
            createdAt: '2026-11-04T00:00:00.000Z',
            updatedAt: '2026-11-04T00:00:00.000Z',
            reservedMicros: 20,
            settledMicros: 20,
            progress: null,
            structuredError: null,
            timings: null,
            revision: 'a'.repeat(64),
          },
        };
      }),
    } as unknown as EngineLike['jobStatus'];
    engine.getJob = vi.fn(async (workspaceId: string, id: string) =>
      workspaceId === 'owner' && id === jobId ? job : null,
    );
    const app = await buildApp({ engine });
    try {
      const response = await app.inject(rpc('job_get', { id: jobId, waitMs: 5000 }));
      expect(response.statusCode).toBe(200);
      expect(response.json().result.isError).toBe(true);
      expect(response.json().result.structuredContent?.error?.code).toBe(
        scenario === 'revoked' ? 'unauthorized' : 'not_found',
      );
      expect(response.body).not.toContain(capability);
      expect(response.body).not.toContain(jobId);
      expect(response.body).not.toContain('fixture/route');
      expect(response.headers['cache-control']).toContain('no-store');
    } finally {
      await app.close();
    }
  },
);

it('fails closed on MCP balance when the credential resolves to a different workspace between auth checks', async () => {
  const { engine, authenticate } = engineFixture();
  let calls = 0;
  authenticate.mockImplementation(async () => {
    calls += 1;
    return {
      workspaceId: calls === 1 ? 'workspace-a' : 'workspace-b',
      scopes: ['read'],
      keyId: `key-${calls}`,
    };
  });
  const getBalance = vi.fn(async (workspaceId: string) => ({
    availableMicros: workspaceId === 'workspace-b' ? 999_000 : 100,
    reservedMicros: 0,
    currency: 'USD',
  }));
  engine.getBalance = getBalance;
  const app = await buildApp({ engine });
  try {
    const response = await app.inject(rpc('balance', {}));
    expect(response.statusCode).toBe(200);
    expect(response.json().result.isError).toBe(true);
    expect(response.json().result.structuredContent?.error?.code).toBe('workspace_changed');
    expect(getBalance).not.toHaveBeenCalled();
    expect(response.body).not.toContain('999000');
  } finally {
    await app.close();
  }
});
