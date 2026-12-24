import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, GenerationPlan } from '@media-router/contracts';
import { createEngine, AssetStore } from '@media-router/engine';
import { buildApp } from '../apps/server/src/app';

const id = '4aa4fabc-f0b0-42cc-ab01-c739300f2517';
const input = {
  modelId: 'fixture/image',
  operation: 'text-to-image' as const,
  input: { prompt: 'Private fixture.' },
};
const engines: ReturnType<typeof createEngine>[] = [];
function engine(storage?: AssetStore) {
  vi.spyOn(AssetStore, 'fromEnv').mockReturnValue(undefined);
  const value = createEngine({
    databaseUrl: 'postgresql://fixture@127.0.0.1:1/unused',
    adapters: [],
    storage,
  });
  engines.push(value);
  return value;
}
function row(outputs: unknown[]) {
  return {
    id,
    workspace_id: 'owner',
    input,
    route_snapshot: { id: 'exact-route' },
    deployment_snapshot: { id: 'exact-region' },
    status: 'succeeded',
    upstream_id: 'original-task',
    outputs,
    error: null,
    delivery_status: 'available',
    delivery_errors: [],
    reserved_micros: '100',
    settled_micros: '70',
    attempt_count: 1,
    created_at: new Date(),
    updated_at: new Date(),
  };
}
afterEach(async () => {
  await Promise.all(engines.splice(0).map((value) => value.close()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('private generation admission and customer projection', () => {
  it('treats a blank documented retention setting as unset without disabling private storage', () => {
    vi.stubEnv('MR_INPUT_RETENTION_MS', '');
    const value = engine({ sign: vi.fn() } as unknown as AssetStore);
    expect(value.ownedAssets).toBeDefined();
  });
  it('rejects new admission before reservation or provider work when output storage is absent', async () => {
    const value = engine();
    const query = vi
      .spyOn(value.pool, 'query')
      .mockResolvedValue({ rows: [], rowCount: 0 } as never);
    const connect = vi.spyOn(value.pool, 'connect');
    await expect(
      value.submit({ workspaceId: 'owner', idempotencyKey: 'stable', input }),
    ).rejects.toMatchObject({ code: 'storage_not_configured', statusCode: 503 });
    expect(query).toHaveBeenCalledTimes(1); // Only lookup of an already accepted idempotency key.
    expect(connect).not.toHaveBeenCalled();
  });

  it('keeps an accepted replay readable with storage removed but withholds provider output', async () => {
    const value = engine();
    vi.spyOn(value.pool, 'query').mockResolvedValue({
      rows: [
        row([
          {
            url: 'https://provider.invalid/private-token',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ]),
      ],
    } as never);
    const result = await value.getJob('owner', id);
    expect(result).toMatchObject({
      id,
      status: 'succeeded',
      settledMicros: 70,
      deliveryStatus: 'failed',
      outputs: [],
    });
    expect(JSON.stringify(result)).not.toContain('private-token');
  });

  it('signs only current-job owned output and omits internal keys and stale URLs', async () => {
    const sign = vi.fn().mockResolvedValue({
      url: 'https://owned.invalid/fresh-capability',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    const value = engine({ sign } as unknown as AssetStore);
    vi.spyOn(value.pool, 'query').mockResolvedValue({
      rows: [
        row([
          {
            storageKey: `outputs/${id}/00000000-0000-4000-8000-000000000003.png`,
            url: 'https://provider.invalid/stale',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
          {
            storageKey:
              'outputs/00000000-0000-4000-8000-000000000004/00000000-0000-4000-8000-000000000003.png',
            url: 'https://provider.invalid/foreign',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
          { url: 'https://provider.invalid/raw', mediaType: 'image/png', fidelity: 'unverified' },
        ]),
      ],
    } as never);
    const result = await value.getJob('owner', id);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(result?.outputs).toEqual([
      {
        outputIndex: 0,
        url: 'https://owned.invalid/fresh-capability',
        expiresAt: '2099-01-01T00:00:00.000Z',
        mediaType: 'image/png',
        fidelity: 'unverified',
      },
    ]);
    expect(result?.deliveryStatus).toBe('partial');
    expect(JSON.stringify(result)).not.toContain('storageKey');
    expect(JSON.stringify(result)).not.toContain('provider.invalid');
  });

  it('withholds old signed URLs when capability refresh fails, including history', async () => {
    const value = engine({
      sign: vi.fn().mockRejectedValue(new Error('private storage outage')),
    } as unknown as AssetStore);
    vi.spyOn(value.pool, 'query').mockResolvedValue({
      rows: [
        row([
          {
            storageKey: `outputs/${id}/00000000-0000-4000-8000-000000000003.png`,
            url: 'https://owned.invalid/expired',
            mediaType: 'image/png',
            fidelity: 'unverified',
          },
        ]),
      ],
    } as never);
    const [result] = await value.listJobs('owner');
    expect(result).toMatchObject({ outputs: [], deliveryStatus: 'failed', settledMicros: 70 });
    expect(JSON.stringify(result)).not.toContain('expired');
  });

  function insufficientBalanceEngine(
    availableMicros: number,
    options: { publicUrl?: string; hostedBillingEnabled?: boolean } = {},
  ) {
    const { publicUrl, hostedBillingEnabled } = options;
    const source = { url: 'https://example.com/provider-docs', checkedAt: '2026-11-02' };
    const modelId = 'openai/gpt-image-2';
    const generationInput = {
      modelId,
      operation: 'text-to-image' as const,
      input: { prompt: 'Private fixture.' },
    };
    const routeId = 'fixture/global/image';
    const deploymentId = 'fixture/global';
    const catalog: Catalog = {
      providers: [{ id: 'fixture', name: 'Fixture provider', website: source.url }],
      deployments: [
        {
          id: deploymentId,
          providerId: 'fixture',
          name: 'Fixture global',
          endpointRegion: 'global',
          scope: 'global',
          processingRegions: null,
          storageRegions: null,
          endpointTemplate: null,
          credentialEnv: null,
          source,
        },
      ],
      models: [
        {
          id: modelId,
          name: 'GPT Image 2',
          creator: 'OpenAI',
          authorProviderIds: [],
          familyId: 'gpt-image',
          modality: 'image',
          aliases: [],
          openness: 'closed',
          license: 'Proprietary',
          source,
          description: 'Fixture only.',
        },
      ],
      routes: [
        {
          id: routeId,
          modelId,
          deploymentId,
          upstreamModelId: 'gpt-image-2',
          operations: ['text-to-image'],
          resolutions: ['1K'],
          durations: null,
          fidelity: 'unknown',
          adapter: 'openai',
          status: 'documented',
          rates: [{ resolution: '1K', unit: 'image', usdMicros: 52_700 }],
          pricingSource: source,
          source,
        },
      ],
    };
    const planGeneration = (
      _input: typeof generationInput,
      planOptions: { executableRouteIds: string[] },
    ): GenerationPlan => ({
      modelId,
      operation: generationInput.operation,
      selectedRouteId: planOptions.executableRouteIds.includes(routeId) ? routeId : null,
      estimateOnly: false,
      notices: [],
      candidates: [
        {
          routeId,
          deploymentId,
          providerId: 'fixture',
          endpointRegion: 'global',
          scope: 'global',
          executable: planOptions.executableRouteIds.includes(routeId),
          reason: planOptions.executableRouteIds.includes(routeId) ? null : 'Not executable',
          estimatedCostMicros: 52_700,
          pricingSource: source,
        },
      ],
      reservationMicros: 52_700,
    });
    vi.spyOn(AssetStore, 'fromEnv').mockReturnValue(undefined);
    const value = createEngine({
      databaseUrl: 'postgresql://fixture@127.0.0.1:1/unused',
      publicUrl,
      hostedBillingEnabled,
      catalog,
      planGeneration,
      adapters: [
        {
          id: 'openai',
          isConfigured: () => true,
          submit: vi.fn(),
          poll: vi.fn(),
        },
      ],
      storage: { sign: vi.fn() } as unknown as AssetStore,
    });
    engines.push(value);
    vi.spyOn(value.ownedAssets!, 'prepare').mockResolvedValue({
      input: generationInput,
      manifest: [],
    });
    vi.spyOn(value.pool, 'query').mockResolvedValue({ rows: [], rowCount: 0 } as never);
    const clientQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM mr_workspaces WHERE id=$1 FOR UPDATE')) {
        return {
          rows: [{ id: 'owner', available_micros: String(availableMicros), reserved_micros: '0' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    vi.spyOn(value.pool, 'connect').mockResolvedValue({
      query: clientQuery,
      release: vi.fn(),
    } as never);
    return { engine: value, generationInput };
  }

  it('returns operator-credit and BYOK 402 guidance on self-hosted OSS gateways without /billing', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', undefined);
    const { engine: value, generationInput } = insufficientBalanceEngine(10_000);
    const app = await buildApp({
      engine: value,
      apiToken: 'test-token',
      workspaceId: 'owner',
    });
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'k-oss',
        },
        payload: generationInput,
      });
      expect(response.statusCode).toBe(402);
      expect(response.json()).toEqual({
        error: {
          code: 'insufficient_balance',
          message:
            'Insufficient available credit: need $0.0527, have $0.01. Ask your gateway operator for workspace credit or configure BYOK at /app/providers.',
          requiredMicros: 52_700,
          availableMicros: 10_000,
          providersUrl: 'http://localhost:4320/app/providers',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('returns actionable /billing and BYOK 402 guidance with relative paths when hosted billing is enabled and publicUrl is unset', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', undefined);
    const { engine: value, generationInput } = insufficientBalanceEngine(10_000, {
      hostedBillingEnabled: true,
    });
    const app = await buildApp({
      engine: value,
      apiToken: 'test-token',
      workspaceId: 'owner',
    });
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: 'Bearer test-token',
          'idempotency-key': 'k-hosted',
        },
        payload: generationInput,
      });
      expect(response.statusCode).toBe(402);
      expect(response.json()).toEqual({
        error: {
          code: 'insufficient_balance',
          message:
            'Insufficient available credit: need $0.0527, have $0.01. Top up at /billing or configure BYOK at /app/providers.',
          requiredMicros: 52_700,
          availableMicros: 10_000,
          providersUrl: 'http://localhost:4320/app/providers',
        },
      });
    } finally {
      await app.close();
    }
  });

  it('normalizes publicUrl origin on hosted 402 insufficient_balance without hardcoding opengen.ai', async () => {
    const { engine: value, generationInput } = insufficientBalanceEngine(0, {
      publicUrl: 'https://gateway.example.com/',
      hostedBillingEnabled: true,
    });
    await expect(
      value.submit({
        workspaceId: 'owner',
        idempotencyKey: 'k-origin',
        input: generationInput,
      }),
    ).rejects.toMatchObject({
      code: 'insufficient_balance',
      statusCode: 402,
      message:
        'Insufficient available credit: need $0.0527, have $0.00. Top up at https://gateway.example.com/billing or configure BYOK at https://gateway.example.com/app/providers.',
    });
  });

  it('reports combined comparison reservation and pre-debit balance when second child fails insufficient_balance', async () => {
    vi.stubEnv('OPENGEN_PUBLIC_URL', undefined);
    const source = { url: 'https://example.com/provider-docs', checkedAt: '2026-11-02' };
    const firstModelId = 'fixture/model-a';
    const secondModelId = 'fixture/model-b';
    const firstRouteId = 'fixture/global/a';
    const secondRouteId = 'fixture/global/b';
    const deploymentId = 'fixture/global';
    const catalog: Catalog = {
      providers: [{ id: 'fixture', name: 'Fixture provider', website: source.url }],
      deployments: [
        {
          id: deploymentId,
          providerId: 'fixture',
          name: 'Fixture global',
          endpointRegion: 'global',
          scope: 'global',
          processingRegions: null,
          storageRegions: null,
          endpointTemplate: null,
          credentialEnv: null,
          source,
        },
      ],
      models: [
        {
          id: firstModelId,
          name: 'Model A',
          creator: 'Fixture',
          authorProviderIds: [],
          familyId: 'model-a',
          modality: 'image',
          aliases: [],
          openness: 'closed',
          license: 'Proprietary',
          source,
          description: 'Fixture A.',
        },
        {
          id: secondModelId,
          name: 'Model B',
          creator: 'Fixture',
          authorProviderIds: [],
          familyId: 'model-b',
          modality: 'image',
          aliases: [],
          openness: 'closed',
          license: 'Proprietary',
          source,
          description: 'Fixture B.',
        },
      ],
      routes: [
        {
          id: firstRouteId,
          modelId: firstModelId,
          deploymentId,
          upstreamModelId: 'model-a',
          operations: ['text-to-image'],
          resolutions: ['1K'],
          durations: null,
          fidelity: 'unknown',
          adapter: 'openai',
          status: 'documented',
          rates: [{ resolution: '1K', unit: 'image', usdMicros: 40_000 }],
          pricingSource: source,
          source,
        },
        {
          id: secondRouteId,
          modelId: secondModelId,
          deploymentId,
          upstreamModelId: 'model-b',
          operations: ['text-to-image'],
          resolutions: ['1K'],
          durations: null,
          fidelity: 'unknown',
          adapter: 'openai',
          status: 'documented',
          rates: [{ resolution: '1K', unit: 'image', usdMicros: 45_000 }],
          pricingSource: source,
          source,
        },
      ],
    };
    const planGeneration = (
      req: { modelId: string; operation: 'text-to-image'; routeId?: string },
      planOptions: { executableRouteIds: string[] },
    ): GenerationPlan => {
      const routeId = req.routeId ?? (req.modelId === firstModelId ? firstRouteId : secondRouteId);
      const cost = routeId === firstRouteId ? 40_000 : 45_000;
      const executable = planOptions.executableRouteIds.includes(routeId);
      return {
        modelId: req.modelId,
        operation: req.operation,
        selectedRouteId: executable ? routeId : null,
        estimateOnly: false,
        notices: [],
        candidates: [
          {
            routeId,
            deploymentId,
            providerId: 'fixture',
            endpointRegion: 'global',
            scope: 'global',
            executable,
            reason: executable ? null : 'Not executable',
            estimatedCostMicros: cost,
            pricingSource: source,
          },
        ],
        reservationMicros: cost,
      };
    };
    vi.spyOn(AssetStore, 'fromEnv').mockReturnValue(undefined);
    const value = createEngine({
      databaseUrl: 'postgresql://fixture@127.0.0.1:1/unused',
      hostedBillingEnabled: true,
      adapterCredentialIdentity: 'fixture-comparison',
      catalog,
      planGeneration: planGeneration as never,
      adapters: [
        {
          id: 'openai',
          isConfigured: () => true,
          submit: vi.fn(),
          poll: vi.fn(),
        },
      ],
      storage: { sign: vi.fn() } as unknown as AssetStore,
    });
    engines.push(value);
    vi.spyOn(value.ownedAssets!, 'prepare').mockImplementation(async (req) => ({
      id: 'fixture-prep',
      input: req.input,
      manifest: [],
    }));
    vi.spyOn(value.ownedAssets!, 'finalizeInTransaction').mockResolvedValue();
    vi.spyOn(
      (value as unknown as { attemptCredentials: { freezeAdmission: () => Promise<void> } })
        .attemptCredentials,
      'freezeAdmission',
    ).mockResolvedValue();
    vi.spyOn(value.pool, 'query').mockResolvedValue({ rows: [], rowCount: 0 } as never);
    let available = 60_000;
    const pools = new Map<
      string,
      { id: string; kind: string; max_active: number; max_queued: number }
    >();
    const clientQuery = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql === 'ROLLBACK') {
        available = 60_000;
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO mr_execution_pools')) {
        const pool = {
          id: String(params?.[0]),
          kind: String(params?.[1]),
          max_active: Number(params?.[2]),
          max_queued: Number(params?.[3]),
        };
        pools.set(pool.id, pool);
        return { rows: [{ id: pool.id }], rowCount: 1 };
      }
      if (sql.includes('FROM mr_execution_pools WHERE id=$1 FOR UPDATE')) {
        const pool = pools.get(String(params?.[0]));
        return { rows: pool ? [pool] : [], rowCount: pool ? 1 : 0 };
      }
      if (sql.includes('FROM mr_dispatch_slots WHERE') && sql.includes('count(*)')) {
        return { rows: [{ active: 0, queued: 0 }], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM mr_jobs WHERE id=$1 AND workspace_id=$2')) {
        return { rows: [{ id: params?.[0] }], rowCount: 1 };
      }
      if (sql.includes('FROM mr_workspaces WHERE id=$1 FOR UPDATE')) {
        return {
          rows: [{ id: 'owner', available_micros: String(available), reserved_micros: '0' }],
          rowCount: 1,
        };
      }
      if (sql.includes('UPDATE mr_workspaces SET available_micros=available_micros-$2')) {
        available -= Number(params?.[1] ?? 0);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO mr_jobs')) {
        return {
          rows: [
            {
              id: params?.[0],
              workspace_id: 'owner',
              status: 'queued',
              input: JSON.parse(String(params?.[4])),
              route_snapshot: JSON.parse(String(params?.[5])),
              deployment_snapshot: JSON.parse(String(params?.[6])),
              upstream_id: null,
              outputs: [],
              error: null,
              created_at: new Date(),
              updated_at: new Date(),
              reserved_micros: String(params?.[7]),
              settled_micros: null,
              attempt_count: 0,
              delivery_status: 'pending',
              delivery_error: null,
              billing_status: 'reserved',
              accepted_quote: null,
              fee_admission: null,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    vi.spyOn(value.pool, 'connect').mockResolvedValue({
      query: clientQuery,
      release: vi.fn(),
    } as never);

    await expect(
      value.submitComparison(
        { workspaceId: 'owner', scopes: ['read', 'generate'], bootstrap: true },
        {
          prompt: 'Private fixture comparison.',
          routeIds: [firstRouteId, secondRouteId],
          idempotencyKey: 'k-pair',
        },
      ),
    ).rejects.toMatchObject({
      code: 'insufficient_balance',
      statusCode: 402,
      message:
        'Insufficient available credit: need $0.085, have $0.06. Top up at /billing or configure BYOK at /app/providers.',
      requiredMicros: 85_000,
      availableMicros: 60_000,
    });
    expect(available).toBe(60_000);
  });
});
