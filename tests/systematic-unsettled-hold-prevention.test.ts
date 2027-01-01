import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { catalog } from '@media-router/catalog';
import {
  resolveRouteUpstreamModelId,
  type GenerateInput,
  type GenerationArguments,
} from '@media-router/contracts';
import {
  createEngine,
  loadCoreMigrations,
  type AdapterContext,
  type EngineCommercialHooks,
  type ProviderAdapter,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { createReplicateAdapter } from '../packages/engine/src/replicate.js';
import { createFalAdapter } from '../packages/engine/src/fal.js';
import { createCodeVideoAdapter } from '../packages/engine/src/code-video.js';
import { createBytePlus3dAdapter } from '../packages/engine/src/byteplus-3d.js';
import { createBytePlusVideoAdapter } from '../packages/engine/src/byteplus-video.js';
import { createRunwayAdapter } from '../packages/engine/src/runway.js';
import { createAtlasCloudAdapter } from '../packages/engine/src/atlascloud.js';
import { createHappyHorseAdapter } from '../packages/engine/src/happyhorse.js';
import { createHappyWanAdapter } from '../packages/engine/src/happywan.js';
import { createQwenImageAdapter } from '../packages/engine/src/qwen.js';
import { privateStorageFixture } from './helpers/private-storage.js';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const dummyStoreOutput = async () => ({
  url: 'https://assets.example.com/stored.bin',
  mediaType: 'image/png',
  fidelity: 'unverified' as const,
});

function createSerializedPglitePool(pg: PGlite): Pool {
  let chain = Promise.resolve();
  const runSerialized = async <T>(fn: () => Promise<T>): Promise<T> => {
    const previous = chain;
    let release!: () => void;
    chain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  const execute = async (text: string, values?: unknown[]) => {
    if ((!values || values.length === 0) && text.includes(';')) {
      const results = await pg.exec(text);
      const last = results.at(-1);
      return {
        rows: last?.rows ?? [],
        rowCount: last?.rows.length || last?.affectedRows || 0,
      };
    }
    const res = await pg.query(text, values);
    return {
      rows: res.rows,
      rowCount: res.rows.length || res.affectedRows || 0,
    };
  };
  return {
    query: (text: string, values?: unknown[]) => runSerialized(() => execute(text, values)),
    connect: async () => {
      let releaseLock: (() => void) | null = null;
      const previous = chain;
      chain = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      await previous;
      let released = false;
      return {
        query: (text: string, values?: unknown[]) => execute(text, values),
        release: () => {
          if (!released) {
            released = true;
            releaseLock?.();
          }
        },
      };
    },
    end: async () => {},
  } as unknown as Pool;
}

function routeContext(
  adapterId: string,
  routeOrUpstreamId: string,
  overrides: {
    operation?: GenerateInput['operation'];
    input?: Partial<GenerationArguments>;
    billing?: 'managed' | 'byok';
  } = {},
): AdapterContext {
  const route = catalog.routes.find(
    (entry) =>
      entry.adapter === adapterId &&
      (entry.id === routeOrUpstreamId ||
        entry.upstreamModelId === routeOrUpstreamId ||
        resolveRouteUpstreamModelId(entry, overrides.operation ?? entry.operations[0]!) ===
          routeOrUpstreamId),
  );
  if (!route) {
    throw new Error(`Missing catalog route for adapter=${adapterId}, id=${routeOrUpstreamId}`);
  }
  const operation = overrides.operation ?? route.operations[0]!;
  const deployment = catalog.deployments.find((entry) => entry.id === route.deploymentId)!;
  const defaultInput: GenerationArguments =
    operation === 'text-to-3d'
      ? { prompt: 'A miniature wooden cottage.' }
      : operation === 'text-to-image' || operation === 'image-edit'
        ? { prompt: 'A serene stone cottage.', resolution: '1K', aspectRatio: '1:1' }
        : {
            prompt: 'A calm mountain stream.',
            resolution: '720p',
            duration: 5,
            aspectRatio: '16:9',
          };
  return {
    jobId: randomUUID(),
    route,
    deployment,
    input: {
      modelId: route.modelId,
      routeId: route.id,
      operation,
      billing: overrides.billing ?? 'managed',
      input: { ...defaultInput, ...(overrides.input ?? {}) },
    },
  };
}

describe('systematic unsettled credit hold prevention', () => {
  it('gates running managed cancellation on settleable billing support across Replicate, fal, and code-video', () => {
    const repCtx = routeContext('replicate', 'replicate-undisclosed/google-nano-banana-3', {
      operation: 'text-to-image',
    });
    const repAdapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
    });
    expect(repAdapter.supportsRunningCancel?.(repCtx.route, repCtx.deployment, 'managed')).toBe(
      false,
    );
    expect(repAdapter.supportsRunningCancel?.(repCtx.route, repCtx.deployment, 'byok')).toBe(true);

    const falCtx = routeContext('fal', 'fal-undisclosed/minimax-h3-max');
    const falWithoutBillingKey = createFalAdapter({ env: { FAL_KEY: 'fal_key' } });
    expect(
      falWithoutBillingKey.supportsRunningCancel?.(falCtx.route, falCtx.deployment, 'managed'),
    ).toBe(false);
    expect(
      falWithoutBillingKey.supportsRunningCancel?.(falCtx.route, falCtx.deployment, 'byok'),
    ).toBe(true);

    const falWithBillingKey = createFalAdapter({
      env: { FAL_KEY: 'fal_key', FAL_BILLING_KEY: 'fal_billing_key' },
    });
    expect(
      falWithBillingKey.supportsRunningCancel?.(falCtx.route, falCtx.deployment, 'managed'),
    ).toBe(true);

    const cvCtx = routeContext('opengen', 'blender');
    const cvAdapter = createCodeVideoAdapter({
      env: { OPENGEN_CODE_VIDEO_URL: 'https://code-video.example' },
    });
    expect(cvAdapter.supportsRunningCancel?.(cvCtx.route, cvCtx.deployment, 'managed')).toBe(true);
  });

  it('handles Replicate aborted and pre-start canceled at $0 while keeping compute-incurred canceled fail-closed', async () => {
    const baseCtx = {
      ...routeContext('replicate', 'replicate-undisclosed/google-nano-banana-3', {
        operation: 'text-to-image',
      }),
      upstreamId: 'rep-pred-1',
    };

    // 1. Aborted before start -> confirmed $0 (never throws unrecognized status!)
    const aborted = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-pred-1',
          status: 'aborted',
          started_at: null,
          output: null,
        }),
    }).poll(baseCtx);
    expect(aborted).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'cancelled' },
    });

    // 2. Canceled before start (started_at: null, no output) -> confirmed $0
    const canceledPreStart = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-pred-1',
          status: 'canceled',
          started_at: null,
          output: null,
        }),
    }).poll(baseCtx);
    expect(canceledPreStart).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'cancelled' },
    });

    // 3. Canceled with explicit predict_time: 0 -> confirmed $0
    const canceledZeroPredict = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-pred-1',
          status: 'canceled',
          started_at: '2026-12-27T13:52:23Z',
          metrics: { predict_time: 0 },
          output: null,
        }),
    }).poll(baseCtx);
    expect(canceledZeroPredict).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    // 4. Canceled after compute ran (predict_time: 53.5s) -> MUST stay fail-closed (null)
    const canceledAfterCompute = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-pred-1',
          status: 'canceled',
          started_at: '2026-12-27T13:52:23Z',
          metrics: { predict_time: 53.5 },
          output: null,
        }),
    }).poll(baseCtx);
    expect(canceledAfterCompute).toMatchObject({
      status: 'cancelled',
      billedCostMicros: null,
    });
    expect(canceledAfterCompute.verifiedZeroBill).toBeUndefined();

    // 5. Aborted with unexpected non-zero predict_time -> defensive fail-closed (null)
    const abortedWithCompute = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'rep-pred-1',
          status: 'aborted',
          started_at: '2026-12-27T13:52:23Z',
          metrics: { predict_time: 1.2 },
          output: null,
        }),
    }).poll(baseCtx);
    expect(abortedWithCompute.billedCostMicros).toBeNull();
    expect(abortedWithCompute.verifiedZeroBill).toBeUndefined();

    // 6. Both started_at and metrics.predict_time omitted -> MUST stay fail-closed (null)
    //    for canceled and aborted (Replicate may bill canceled runs that started; only explicit
    //    started_at: null or predict_time === 0 proves pre-start $0).
    for (const status of ['canceled', 'aborted'] as const) {
      const missingTiming = await createReplicateAdapter({
        env: { REPLICATE_API_TOKEN: 'r8_fixture' },
        storeOutput: dummyStoreOutput,
        fetch: async () =>
          jsonResponse({
            id: 'rep-pred-1',
            status,
            output: null,
          }),
      }).poll(baseCtx);
      expect(missingTiming.billedCostMicros, `status=${status}`).toBeNull();
      expect(missingTiming.verifiedZeroBill, `status=${status}`).toBeUndefined();
    }

    // 7. Public official model terminal failure after predict_time > 0 (live E004 provider_overloaded
    //    on google/nano-banana-3) -> confirmed $0 with verifiedZeroBill: true, no stranded hold!
    const failedOverloaded = await createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_fixture' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          id: 'k0phx2hganrmy0d2t61r2by284',
          model: 'google/nano-banana-3',
          status: 'failed',
          started_at: '2027-01-01T13:49:25.475637Z',
          completed_at: '2027-01-01T13:59:43.446657Z',
          output: null,
          data_removed: false,
          error:
            'Prediction failed: Async prediction failed: ModelError: Service is temporarily unavailable. Please try again later. (E004) (1cah9wlWR9)',
          metrics: { predict_time: 617.971019823, total_time: 617.985657665 },
        }),
    }).poll(baseCtx);
    expect(failedOverloaded).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: {
        code: 'provider_failed',
        providerCode: 'provider_overloaded',
      },
    });

    // 8. Scrubbed data_removed: true on failed or pre-start canceled -> MUST stay fail-closed (null)
    for (const body of [
      {
        id: 'rep-pred-scrubbed-fail',
        model: 'google/nano-banana-3',
        status: 'failed',
        output: null,
        data_removed: true,
        error: 'Service is temporarily unavailable. Please try again later. (E004)',
        metrics: { predict_time: 617.97 },
      },
      {
        id: 'rep-pred-scrubbed-cancel',
        model: 'google/nano-banana-3',
        status: 'canceled',
        started_at: null,
        output: null,
        data_removed: true,
      },
    ]) {
      const scrubbed = await createReplicateAdapter({
        env: { REPLICATE_API_TOKEN: 'r8_fixture' },
        storeOutput: dummyStoreOutput,
        fetch: async () => jsonResponse(body),
      }).poll(baseCtx);
      expect(scrubbed.billedCostMicros, body.id).toBeNull();
      expect(scrubbed.verifiedZeroBill, body.id).toBeUndefined();
    }
  });

  it('classifies BytePlus 3D failures and verifies zero-bill failures & explicit-zero cancellations on BytePlus 3D/Video', async () => {
    const bp3dCtx = {
      ...routeContext('byteplus', 'byteplus-modelark-ap-southeast-1/hyper3d-rodin-2', {
        operation: 'text-to-3d',
      }),
      upstreamId: 'cgt-3d-1',
    };

    // Classified BytePlus 3D failure with no output & no usage -> settles $0 instead of unknown/null
    const failed3d = await createBytePlus3dAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'InvalidParameter', message: 'Invalid prompt parameter' },
        }),
    }).poll(bp3dCtx);
    expect(failed3d).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    // BytePlus 3D failure with non-zero token usage -> stays fail-closed
    const failed3dWithUsage = await createBytePlus3dAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({
          status: 'failed',
          error: { code: 'InvalidParameter', message: 'Invalid prompt' },
          usage: { completion_tokens: 1200 },
        }),
    }).poll(bp3dCtx);
    expect(failed3dWithUsage).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: null,
    });
    expect(failed3dWithUsage.verifiedZeroBill).toBeUndefined();

    // BytePlus 3D cancelled with explicit zero usage -> $0; absent usage -> fail-closed
    const cancelled3dZero = await createBytePlus3dAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      storeOutput: dummyStoreOutput,
      fetch: async () =>
        jsonResponse({ status: 'cancelled', usage: { completion_tokens: 0, total_tokens: 0 } }),
    }).poll(bp3dCtx);
    expect(cancelled3dZero).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'cancelled' },
    });

    const cancelled3dNoUsage = await createBytePlus3dAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      storeOutput: dummyStoreOutput,
      fetch: async () => jsonResponse({ status: 'cancelled' }),
    }).poll(bp3dCtx);
    expect(cancelled3dNoUsage).toMatchObject({ status: 'cancelled', billedCostMicros: null });

    // BytePlus Video cancelled with explicit zero usage -> $0; absent usage -> fail-closed
    const bpVidCtx = {
      ...routeContext('byteplus', 'byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5'),
      upstreamId: 'cgt-vid-1',
    };
    const cancelledVidZero = await createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      fetch: async () => jsonResponse({ status: 'cancelled', usage: { total_tokens: 0 } }),
    }).poll(bpVidCtx);
    expect(cancelledVidZero).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
    const cancelledVidAbsent = await createBytePlusVideoAdapter({
      env: { BYTEPLUS_API_KEY: 'bp-key' },
      fetch: async () => jsonResponse({ status: 'cancelled' }),
    }).poll(bpVidCtx);
    expect(cancelledVidAbsent.billedCostMicros).toBeNull();
  });

  it('settles Runway CANCELLED with explicit cost.credits === 0 while keeping absent/non-zero cost fail-closed', async () => {
    const rwCtx = {
      ...routeContext('runway', 'runway-undisclosed/kling-kling-4.0'),
      upstreamId: 'rw-task-1',
    };

    const cancelledZero = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-key' },
      fetch: async () => jsonResponse({ status: 'CANCELLED', output: [], cost: { credits: 0 } }),
    }).poll(rwCtx);
    expect(cancelledZero).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
      structuredError: { code: 'provider_failed', providerCode: 'cancelled' },
    });

    const cancelledAbsentCost = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-key' },
      fetch: async () => jsonResponse({ status: 'CANCELLED', output: [] }),
    }).poll(rwCtx);
    expect(cancelledAbsentCost.billedCostMicros).toBeNull();

    const cancelledPositiveCost = await createRunwayAdapter({
      env: { RUNWAYML_API_SECRET: 'rw-key' },
      fetch: async () => jsonResponse({ status: 'CANCELLED', output: [], cost: { credits: 10 } }),
    }).poll(rwCtx);
    expect(cancelledPositiveCost.billedCostMicros).toBeNull();
  });

  it('settles Atlas Cloud deferred pollBilling for failed tasks once charge_status clears from pending with zero charge', async () => {
    const acCtx = {
      ...routeContext('atlascloud', 'atlascloud-undisclosed/google-nano-banana-3', {
        operation: 'text-to-image',
      }),
      upstreamId: 'ac-pred-1',
    };

    // Failed task whose charge_status cleared to empty with price 0 -> settles $0 instead of stranding hold
    const settledFailed = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          data: { id: 'ac-pred-1', status: 'failed', outputs: [], price: 0, charge_status: '' },
        }),
    }).pollBilling!({ ...acCtx, terminalStatus: 'failed' });
    expect(settledFailed).toMatchObject({
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    // Failed task still pending -> keeps retrying
    const pendingFailed = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          data: { id: 'ac-pred-1', status: 'failed', outputs: [], charge_status: 'pending' },
        }),
    }).pollBilling!({ ...acCtx, terminalStatus: 'failed' });
    expect(pendingFailed).toMatchObject({ billedCostMicros: null, retryAfterMs: 15_000 });

    // Cancelled task with empty charge_status -> stays fail-closed
    const ambiguousCancelled = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          data: { id: 'ac-pred-1', status: 'cancelled', outputs: [], price: 0, charge_status: '' },
        }),
    }).pollBilling!({ ...acCtx, terminalStatus: 'cancelled' });
    expect(ambiguousCancelled.billedCostMicros).toBeNull();

    // Failed task with refunded charge_status and original price still echoed -> settles $0
    const refundedFailed = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          data: {
            id: 'ac-pred-1',
            status: 'failed',
            outputs: [],
            price: '0.05',
            charge_status: 'refunded',
          },
        }),
    }).pollBilling!({ ...acCtx, terminalStatus: 'failed' });
    expect(refundedFailed).toMatchObject({
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    // Output-moderated completed-with-no-outputs failure after charge_status clears -> settles $0
    const moderatedFailed = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          data: {
            id: 'ac-pred-1',
            status: 'completed',
            outputs: [],
            has_nsfw_contents: [true],
            price: 0,
            charge_status: '',
          },
        }),
    }).pollBilling!({ ...acCtx, terminalStatus: 'failed' });
    expect(moderatedFailed).toMatchObject({
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    // Malformed price stays fail-closed
    const malformedFailed = await createAtlasCloudAdapter({
      env: { ATLASCLOUD_API_KEY: 'ac-key' },
      fetch: async () =>
        jsonResponse({
          data: {
            id: 'ac-pred-1',
            status: 'failed',
            outputs: [],
            price: 'not-a-number',
            charge_status: '',
          },
        }),
    }).pollBilling!({ ...acCtx, terminalStatus: 'failed' });
    expect(malformedFailed.billedCostMicros).toBeNull();
  });

  it('settles Alibaba HappyHorse, HappyWan, and Qwen CANCELED only when explicit zero usage is reported', async () => {
    const hhCtx = {
      ...routeContext('alibaba', 'alibaba-model-studio-ap-southeast-1/alibaba-happy-horse-1.1'),
      upstreamId: 'hh-1',
    };
    const hhZero = await createHappyHorseAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
      },
      fetch: async () =>
        jsonResponse({ output: { task_status: 'CANCELED' }, usage: { duration: 0 } }),
    }).poll(hhCtx);
    expect(hhZero).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
    const hhAbsent = await createHappyHorseAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
      },
      fetch: async () => jsonResponse({ output: { task_status: 'CANCELED' } }),
    }).poll(hhCtx);
    expect(hhAbsent.billedCostMicros).toBeNull();

    const hwCtx = {
      ...routeContext('alibaba', 'alibaba-model-studio-us-east-1/alibaba-happy-wan-prime'),
      upstreamId: 'hw-1',
    };
    const hwZero = await createHappyWanAdapter({
      env: {
        ALIBABA_US_EAST_1_API_KEY: 'ali-key',
        ALIBABA_US_EAST_1_ENDPOINT: 'https://dashscope-us.aliyuncs.com/api/v1',
      },
      fetch: async () =>
        jsonResponse({ output: { task_status: 'CANCELED' }, usage: { duration: 0 } }),
    }).poll(hwCtx);
    expect(hwZero).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });

    const qwenCtx = {
      ...routeContext('alibaba', 'alibaba-model-studio-ap-southeast-1/qwen-image-2.1-turbo', {
        operation: 'text-to-image',
      }),
      upstreamId: 'qw-1',
    };
    const qwenZero = await createQwenImageAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'ali-key',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://dashscope-intl.aliyuncs.com/api/v1',
      },
      fetch: async () =>
        jsonResponse({ output: { task_status: 'CANCELED' }, usage: { image_count: 0 } }),
    }).poll(qwenCtx);
    expect(qwenZero).toMatchObject({
      status: 'cancelled',
      billedCostMicros: 0,
      supplierCostMicros: 0,
      verifiedZeroBill: true,
    });
  });

  it('rejects running managed Replicate cancel with 409 cancellation_unconfirmed, advertises cancellable:false in MCP job_get, and still settles queued cancel & aborted at $0', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    let cancelHttpCalls = 0;
    let pollPhase: 'processing' | 'aborted' = 'processing';
    const engine = createEngine({
      pool,
      publicUrl: 'https://opengen.example',
      vaultKey: 'ab'.repeat(32),
      storage,
      providerEnv: { REPLICATE_API_TOKEN: 'r8_fixture' },
      providerFetch: async (url, init) => {
        const textUrl = String(url);
        if (textUrl.endsWith('/cancel')) {
          cancelHttpCalls++;
          return jsonResponse({ id: 'pred-rep-managed', status: 'canceled' });
        }
        if (init?.method === 'POST') {
          return jsonResponse({ id: 'pred-rep-managed', status: 'starting' });
        }
        if (pollPhase === 'processing') {
          return jsonResponse({ id: 'pred-rep-managed', status: 'processing' });
        }
        return jsonResponse({
          id: 'pred-rep-managed',
          status: 'aborted',
          started_at: null,
          output: null,
        });
      },
      pollIntervalMs: 0,
    });
    const app = await buildApp({
      engine,
      apiToken: 'owner-fixture-token',
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });
    try {
      await engine.initialize();
      const ws = 'ws-rep-cancel';
      await engine.ensureWorkspace(ws, 1_000_000);
      const key = await engine.accounts.createKey(ws, {
        name: 'rep-cancel-test',
        scopes: ['read', 'generate'],
      });

      expect(
        engine.supportsRouteCancellation('replicate-undisclosed/google-nano-banana-3', 'managed'),
      ).toBe(false);
      expect(
        engine.supportsRouteCancellation('replicate-undisclosed/google-nano-banana-3', 'byok'),
      ).toBe(true);

      // 1. Queued managed Replicate job cancels cleanly and releases full hold
      const queuedJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'rep-queued-cancel',
        input: {
          modelId: 'google/nano-banana-3',
          routeId: 'replicate-undisclosed/google-nano-banana-3',
          operation: 'text-to-image',
          billing: 'managed',
          routing: { fallback: false },
          input: { prompt: 'Quiet cabin.', resolution: '2K', aspectRatio: '16:9' },
        },
      });
      const cancelledQueued = await engine.cancel(ws, queuedJob.id);
      expect(cancelledQueued).toMatchObject({ status: 'cancelled', settledMicros: 0 });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: 1_000_000,
        reservedMicros: 0,
      });

      // 2. Running managed Replicate job refuses cancel with 409 cancellation_unconfirmed
      //    and MCP job_get advertises cancellable: false (even past typicalDurationSeconds.max!)
      const runningJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'rep-running-managed',
        input: {
          modelId: 'google/nano-banana-3',
          routeId: 'replicate-undisclosed/google-nano-banana-3',
          operation: 'text-to-image',
          billing: 'managed',
          routing: { fallback: false },
          input: { prompt: 'Prehistoric hut.', resolution: '2K', aspectRatio: '16:9' },
        },
      });
      await engine.workOnce(); // submits -> running
      await pool.query(
        "UPDATE mr_jobs SET created_at = now() - interval '60 seconds' WHERE id=$1",
        [runningJob.id],
      );

      await expect(engine.cancel(ws, runningJob.id)).rejects.toMatchObject({
        code: 'cancellation_unconfirmed',
        statusCode: 409,
        details: { cancellable: false },
      });
      expect(cancelHttpCalls).toBe(0);

      const pollRes = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${key.token}`,
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'job_get', arguments: { id: runningJob.id } },
        },
      });
      expect(pollRes.statusCode).toBe(200);
      const pollResp = pollRes.json().result as {
        isError?: boolean;
        structuredContent: Record<string, unknown>;
      };
      expect(pollResp.isError).not.toBe(true);
      const content = pollResp.structuredContent;
      expect(content.cancellable).toBe(false);
      expect(String(content.pollGuidance)).toContain('not cancellable');
      expect(String(content.pollGuidance)).not.toContain('call job_cancel');

      // 3. When Replicate subsequently reports status: 'aborted' (never started), hold releases cleanly at $0
      //    without flagging provider_outcome_unknown!
      pollPhase = 'aborted';
      await pool.query(
        "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id=$1",
        [runningJob.id],
      );
      await engine.workOnce();
      const finished = await engine.getJob(ws, runningJob.id);
      expect(finished).toMatchObject({
        status: 'cancelled',
        settledMicros: 0,
        structuredError: { code: 'provider_failed', providerCode: 'cancelled' },
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: 1_000_000,
        reservedMicros: 0,
      });
    } finally {
      await app.close();
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('settles fee-bearing jobs cleanly at $0 when adapter.cancel confirms nonBillableConfirmed', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    let pollCount = 0;
    const customAdapter: ProviderAdapter = {
      id: 'fal',
      isConfigured: (route) => route.adapter === 'fal',
      supportsRunningCancel: () => true,
      submit: async () => ({ upstreamId: 'fal-fee-cancel-1' }),
      cancel: async () => ({ status: 'confirmed_cancelled', nonBillableConfirmed: true }),
      poll: async () => {
        pollCount += 1;
        if (pollCount === 1) return { status: 'running' };
        return {
          status: 'cancelled',
          billedCostMicros: null,
          error: 'Cancelled before compute.',
        };
      },
    };
    const commercialHooks: EngineCommercialHooks = {
      hasActiveBillingHold: async () => false,
      applyPlanFee(input, options, basePlan) {
        const plan = basePlan(input, options);
        if (plan.reservationMicros === null || (input.billing ?? 'managed') !== 'managed') {
          return { plan, snapshot: null };
        }
        const feeOf = (micros: number) => Number((BigInt(micros) * 500n + 9999n) / 10000n);
        const grossMicros = plan.reservationMicros + feeOf(plan.reservationMicros);
        const candidates = plan.candidates.map((candidate) => {
          if (candidate.estimatedCostMicros === null) return candidate;
          const nominalFeeEstimateMicros = feeOf(candidate.estimatedCostMicros);
          return {
            ...candidate,
            billing: {
              providerEstimateMicros: candidate.estimatedCostMicros,
              nominalFeeEstimateMicros,
              customerEstimateMicros: candidate.estimatedCostMicros + nominalFeeEstimateMicros,
            },
          };
        });
        return {
          plan: { ...plan, candidates, reservationMicros: grossMicros },
          snapshot: {
            policy: { id: 'test-cancel-fee', version: 1 },
            service: 'smart',
            appliedBasisPoints: 500,
          },
        };
      },
      feePolicy: {
        id: 'test-cancel-fee',
        version: 1,
        settleVerifiedCost: () => ({ status: 'pending' as const }),
      },
    };
    const engine = createEngine({
      pool,
      vaultKey: 'ef'.repeat(32),
      storage,
      adapters: [customAdapter],
      commercialHooks,
      migrationProvider: async () => [
        ...(await loadCoreMigrations()),
        {
          name: '999-test-fee-columns.sql',
          sql: 'ALTER TABLE mr_jobs ADD COLUMN IF NOT EXISTS fee_admission jsonb, ADD COLUMN IF NOT EXISTS fee_settlement jsonb, ADD COLUMN IF NOT EXISTS fee_cost_evidence jsonb;',
        },
      ],
      pollIntervalMs: 0,
    });
    try {
      await engine.initialize();
      const ws = `ws-fee-cancel-${randomUUID().slice(0, 8)}`;
      const opening = 5_000_000;
      await engine.ensureWorkspace(ws, opening);
      const submitted = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fee-nonbillable-cancel-1',
        input: {
          modelId: 'minimax/h3-max',
          routeId: 'fal-undisclosed/minimax-h3-max',
          operation: 'text-to-video',
          routing: { fallback: false },
          input: { prompt: 'Mist over pine trees.', resolution: '768p', duration: 6 },
        },
      });
      await engine.workOnce(); // submit -> running
      await engine.workOnce(); // poll 1 -> running
      const reqCancel = await engine.cancel(ws, submitted.id);
      expect(reqCancel.cancellationState).toBe('requested');
      await pool.query(
        "UPDATE mr_jobs SET next_poll_at = now() - interval '1 second' WHERE id=$1",
        [submitted.id],
      );
      await engine.workOnce(); // cancel() nonBillableConfirmed: true + poll 2 cancelled -> settles $0!
      const settled = await engine.getJob(ws, submitted.id);
      expect(settled).toMatchObject({
        status: 'cancelled',
        settledMicros: 0,
        structuredError: {
          code: 'job_cancelled',
          reason: 'cancelled',
          billingStatus: 'not_charged',
        },
        billing: {
          costStatus: 'no-upstream-charge',
          providerCostMicros: 0,
          collectedFeeMicros: 0,
          customerTotalMicros: 0,
        },
      });
      expect(await engine.getBalance(ws)).toMatchObject({
        availableMicros: opening,
        reservedMicros: 0,
      });
    } finally {
      await engine.close();
      await pg.close();
    }
  }, 30_000);

  it('preserves BYOK cancellation on MCP long-poll job_get and evaluates frozen attempt credentials across restarts', async () => {
    const pg = new PGlite();
    const pool = createSerializedPglitePool(pg);
    const storage = privateStorageFixture();
    const vaultKey = 'cd'.repeat(32);

    const providerFetch: typeof fetch = async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.replicate.com') {
        if (parsed.pathname.endsWith('/cancel')) {
          return jsonResponse({ id: 'pred-rep-byok-1', status: 'canceled' });
        }
        if (init?.method === 'POST') {
          return jsonResponse({ id: 'pred-rep-byok-1', status: 'starting' });
        }
        return jsonResponse({ id: 'pred-rep-byok-1', status: 'processing' });
      }
      if (parsed.hostname === 'queue.fal.run') {
        if (parsed.pathname.endsWith('/cancel')) {
          return jsonResponse({ status: 'CANCELLATION_REQUESTED' });
        }
        if (init?.method === 'POST') {
          return jsonResponse({ request_id: `fal-req-${randomUUID().slice(0, 8)}` });
        }
        return jsonResponse({ status: 'IN_PROGRESS' });
      }
      throw new Error(`Unexpected fetch URL: ${parsed.href}`);
    };

    // Boot #1: Replicate managed token + fal WITH FAL_BILLING_KEY
    const engineWithBillingKey = createEngine({
      pool,
      publicUrl: 'https://opengen.example',
      vaultKey,
      storage,
      providerEnv: {
        REPLICATE_API_TOKEN: 'r8_managed_fixture',
        FAL_KEY: 'fal_managed_fixture',
        FAL_BILLING_KEY: 'fal_billing_frozen_fixture',
      },
      providerFetch,
      pollIntervalMs: 0,
    });
    // Boot #2: Restarted WITHOUT FAL_BILLING_KEY (same DB & vaultKey)
    const engineWithoutBillingKey = createEngine({
      pool,
      publicUrl: 'https://opengen.example',
      vaultKey,
      storage,
      providerEnv: {
        REPLICATE_API_TOKEN: 'r8_managed_fixture',
        FAL_KEY: 'fal_managed_fixture',
      },
      providerFetch,
      pollIntervalMs: 0,
    });
    const appWithoutBillingKey = await buildApp({
      engine: engineWithoutBillingKey,
      apiToken: 'owner-fixture-token',
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });
    const appWithBillingKey = await buildApp({
      engine: engineWithBillingKey,
      apiToken: 'owner-fixture-token',
      publicUrl: 'https://opengen.example',
      env: { NODE_ENV: 'test' },
    });

    try {
      await engineWithBillingKey.initialize();
      const ws = `ws-frozen-cancel-${randomUUID().slice(0, 8)}`;
      await engineWithBillingKey.ensureWorkspace(ws, 10_000_000);
      await engineWithBillingKey.accounts.putConnection(ws, 'replicate-undisclosed', {
        apiKey: 'r8_byok_customer_key',
      });
      const key = await engineWithBillingKey.accounts.createKey(ws, {
        name: 'frozen-cancel-test',
        scopes: ['read', 'generate'],
      });

      const mcpJobGet = async (
        app: Awaited<ReturnType<typeof buildApp>>,
        args: Record<string, unknown>,
      ) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            authorization: `Bearer ${key.token}`,
          },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'job_get', arguments: args },
          },
        });
        expect(res.statusCode).toBe(200);
        return res.json().result as {
          isError?: boolean;
          structuredContent: Record<string, unknown>;
        };
      };

      const driveUntilRunning = async (engine: ReturnType<typeof createEngine>, jobId: string) => {
        for (let i = 0; i < 10; i += 1) {
          const current = await engine.getJob(ws, jobId);
          if (current.status === 'running') return;
          await engine.workOnce();
        }
        throw new Error(`Job ${jobId} did not reach running state.`);
      };

      // 1. Running BYOK Replicate job: compact long-poll job_get (with waitMs) MUST report cancellable: true
      const byokRepJob = await engineWithBillingKey.submit({
        workspaceId: ws,
        idempotencyKey: 'rep-byok-longpoll',
        input: {
          modelId: 'google/nano-banana-3',
          routeId: 'replicate-undisclosed/google-nano-banana-3',
          operation: 'text-to-image',
          billing: 'byok',
          routing: { fallback: false },
          input: { prompt: 'BYOK cabin.', resolution: '2K', aspectRatio: '16:9' },
        },
      });
      await driveUntilRunning(engineWithBillingKey, byokRepJob.id);
      const byokLongPoll = await mcpJobGet(appWithoutBillingKey, {
        id: byokRepJob.id,
        waitMs: 50,
      });
      expect(byokLongPoll.isError).not.toBe(true);
      expect(byokLongPoll.structuredContent.status).toBe('running');
      expect(byokLongPoll.structuredContent.cancellable).toBe(true);
      const cancelledByok = await engineWithoutBillingKey.cancel(ws, byokRepJob.id);
      expect(cancelledByok.cancellationState).toBe('requested');
      await pool.query("UPDATE mr_jobs SET next_poll_at = now() + interval '1 hour' WHERE id=$1", [
        byokRepJob.id,
      ]);

      // 2. Managed fal job admitted WITH frozen FAL_BILLING_KEY remains cancellable even after
      //    restarting without FAL_BILLING_KEY in process env.
      const falFrozenWithKey = await engineWithBillingKey.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-frozen-with-billing-key',
        input: {
          modelId: 'minimax/h3-max',
          routeId: 'fal-undisclosed/minimax-h3-max',
          operation: 'text-to-video',
          billing: 'managed',
          routing: { fallback: false },
          input: { prompt: 'Sunset waves.', resolution: '768p', duration: 6 },
        },
      });
      await driveUntilRunning(engineWithBillingKey, falFrozenWithKey.id);
      const falWithKeyPoll = await mcpJobGet(appWithoutBillingKey, {
        id: falFrozenWithKey.id,
        waitMs: 50,
      });
      expect(falWithKeyPoll.structuredContent.status).toBe('running');
      expect(falWithKeyPoll.structuredContent.cancellable).toBe(true);
      const cancelledFalWithKey = await engineWithoutBillingKey.cancel(ws, falFrozenWithKey.id);
      expect(cancelledFalWithKey.cancellationState).toBe('requested');
      await pool.query("UPDATE mr_jobs SET next_poll_at = now() + interval '1 hour' WHERE id=$1", [
        falFrozenWithKey.id,
      ]);

      // 3. Managed fal job admitted WITHOUT FAL_BILLING_KEY stays blocked even when a restarted
      //    server later adds FAL_BILLING_KEY to startup env (frozen attempt credentials lack it).
      const falFrozenWithoutKey = await engineWithoutBillingKey.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-frozen-without-billing-key',
        input: {
          modelId: 'minimax/h3-max',
          routeId: 'fal-undisclosed/minimax-h3-max',
          operation: 'text-to-video',
          billing: 'managed',
          routing: { fallback: false },
          input: { prompt: 'Desert canyon.', resolution: '768p', duration: 6 },
        },
      });
      await driveUntilRunning(engineWithoutBillingKey, falFrozenWithoutKey.id);
      const falWithoutKeyPoll = await mcpJobGet(appWithBillingKey, {
        id: falFrozenWithoutKey.id,
        waitMs: 50,
      });
      expect(falWithoutKeyPoll.structuredContent.status).toBe('running');
      expect(falWithoutKeyPoll.structuredContent.cancellable).toBe(false);
      await expect(engineWithBillingKey.cancel(ws, falFrozenWithoutKey.id)).rejects.toMatchObject({
        code: 'cancellation_unconfirmed',
        statusCode: 409,
        details: { cancellable: false },
      });
    } finally {
      await appWithoutBillingKey.close();
      await appWithBillingKey.close();
      await engineWithoutBillingKey.close();
      await engineWithBillingKey.close();
      await pg.close();
    }
  }, 30_000);
});
