import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { boundedTokenEstimate, catalog } from '@media-router/catalog';
import { resolveRouteUpstreamModelId, type GenerateInput } from '@media-router/contracts';
import {
  AccountGovernanceStore,
  createBflAdapter,
  createEngine,
  createFalAdapter,
  createGoogleImageAdapter,
  createKlingAdapter,
  createPikaAdapter,
  createQwenImageAdapter,
  isOpaqueBillingRoute,
  keyScopes,
  listedPriceFallbackQuote,
  observedFalBillingEventCostMicros,
  observedFalBillingEventCosts,
  observedQwenImageCostMicros,
  opaquePublishedTariffChargeMicros,
  opaquePublishedTariffQuote,
  connectionEnvironment,
  snapshotCredentialEnvironment,
} from '@media-router/engine';
import { buildApp } from '../apps/server/src/app.js';
import { createAlibabaMediaAdapter } from '../packages/engine/src/providers.js';
import { isolatedEngineDatabase, workUntilJob } from './helpers/isolated-engine.js';
import { privateInputBytesFixture, privateStorageFixture } from './helpers/private-storage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

describe('fal billing-events settlement (unit & adapter fixtures)', () => {
  it('parses exact integer nano-USD events, sums multiple matching events, rounds up, and fails closed', () => {
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-1', cost_estimate_nano_usd: 25_000_000 }],
          has_more: false,
          next_cursor: null,
        },
        'req-1',
      ),
    ).toBe(25_000);

    // Sub-micro nano-USD rounds up once at aggregate
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [
            { request_id: 'req-1', cost_estimate_nano_usd: 400 },
            { request_id: 'req-1', cost_estimate_nano_usd: '601' },
            { request_id: 'other-req', cost_estimate_nano_usd: 999_999_999 },
          ],
          has_more: false,
          next_cursor: null,
        },
        'req-1',
      ),
    ).toBe(2);

    // Pre-discount cost_subtotal prevents line-item fal account discounts from leaking to customers
    expect(
      observedFalBillingEventCosts(
        {
          billing_events: [
            {
              request_id: 'req-disc',
              cost_subtotal: 0.035,
              cost_discount: 0.0035,
              cost_total: 0.0315,
              cost_estimate_nano_usd: 31_500_000,
            },
          ],
          has_more: false,
          next_cursor: null,
        },
        'req-disc',
      ),
    ).toEqual({ preDiscountMicros: 35_000, netCostMicros: 31_500 });
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [
            {
              request_id: 'req-disc',
              cost_subtotal: 0.035,
              cost_estimate_nano_usd: 31_500_000,
            },
          ],
          has_more: false,
          next_cursor: null,
        },
        'req-disc',
      ),
    ).toBe(35_000);
    // When cost_subtotal is absent, cost_discount is added back to net cost
    expect(
      observedFalBillingEventCosts(
        {
          billing_events: [
            {
              request_id: 'req-disc2',
              cost_discount: '0.010',
              cost_estimate_nano_usd: 30_000_000,
            },
          ],
          has_more: false,
          next_cursor: null,
        },
        'req-disc2',
      ),
    ).toEqual({ preDiscountMicros: 40_000, netCostMicros: 30_000 });
    // Malformed cost_subtotal fails closed
    expect(
      observedFalBillingEventCosts(
        {
          billing_events: [
            {
              request_id: 'req-bad-sub',
              cost_subtotal: -0.01,
              cost_estimate_nano_usd: 30_000_000,
            },
          ],
          has_more: false,
          next_cursor: null,
        },
        'req-bad-sub',
      ),
    ).toBeNull();

    // Explicit zero cost is preserved
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-zero', cost_estimate_nano_usd: 0 }],
          has_more: false,
          next_cursor: null,
        },
        'req-zero',
      ),
    ).toBe(0);

    // Fail-closed cases (missing has_more, paginated, non-null next_cursor, missing match, negative, non-integer)
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-1', cost_estimate_nano_usd: 10_000 }],
          next_cursor: null,
        },
        'req-1',
      ),
    ).toBeNull();
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-1', cost_estimate_nano_usd: 10_000 }],
          has_more: false,
          next_cursor: 'cursor-page-2',
        },
        'req-1',
      ),
    ).toBeNull();
    expect(
      observedFalBillingEventCostMicros(
        { billing_events: [], has_more: false, next_cursor: null },
        'req-1',
      ),
    ).toBeNull();
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-1', cost_estimate_nano_usd: 10_000 }],
          has_more: true,
          next_cursor: 'cursor-page-2',
        },
        'req-1',
      ),
    ).toBeNull();
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'other', cost_estimate_nano_usd: 10_000 }],
          has_more: false,
          next_cursor: null,
        },
        'req-1',
      ),
    ).toBeNull();
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-1', cost_estimate_nano_usd: -1 }],
          has_more: false,
          next_cursor: null,
        },
        'req-1',
      ),
    ).toBeNull();
    expect(
      observedFalBillingEventCostMicros(
        {
          billing_events: [{ request_id: 'req-1', cost_estimate_nano_usd: 12.5 }],
          has_more: false,
          next_cursor: null,
        },
        'req-1',
      ),
    ).toBeNull();
  });

  it('queries /v1/models/billing-events only when FAL_BILLING_KEY is set and schedules deferred retries until indexed', async () => {
    const route = catalog.routes.find(
      (value) =>
        value.adapter === 'fal' &&
        resolveRouteUpstreamModelId(value, 'text-to-video') === 'minimax/h3-max/text-to-video',
    )!;
    const deployment = catalog.deployments.find((value) => value.id === route.deploymentId)!;
    const context = {
      jobId: '6bb043ce-0878-4a94-93e6-4e27a3e55d39',
      workspaceId: 'owner',
      attempt: 1,
      route,
      deployment,
      input: {
        modelId: route.modelId,
        operation: 'text-to-video' as const,
        input: { prompt: 'A calm pond.', duration: 5, resolution: '768p', aspectRatio: '16:9' },
      },
      upstreamId: 'fal-req-42',
    };

    // 1. Without FAL_BILLING_KEY: no billing API request, no retryAfterMs
    const callsNoKey: string[] = [];
    const noKeyAdapter = createFalAdapter({
      env: { FAL_KEY: 'inference-key' },
      fetch: async (url) => {
        callsNoKey.push(String(url));
        if (String(url).endsWith('/status')) return Response.json({ status: 'COMPLETED' });
        return Response.json({ video: { url: 'https://v3b.fal.media/files/b/fixture/out.mp4' } });
      },
    });
    const noKeyRes = await noKeyAdapter.poll(context);
    expect(noKeyRes).toMatchObject({ status: 'succeeded', billedCostMicros: null });
    expect(noKeyRes.retryAfterMs).toBeUndefined();
    expect(callsNoKey.some((u) => u.includes('billing-events'))).toBe(false);

    // 2. With FAL_BILLING_KEY: empty list schedules retryAfterMs, then indexed event settles exact nano-USD
    let indexed = false;
    const authHeaders = new Map<string, string | null>();
    const capture = vi.fn().mockResolvedValue([]);
    const billingAdapter = createFalAdapter({
      env: { FAL_KEY: 'inference-key', FAL_BILLING_KEY: 'billing-readonly-key' },
      captureOutputs: capture,
      fetch: async (url, init) => {
        const u = String(url);
        authHeaders.set(u, new Headers(init?.headers).get('Authorization'));
        if (u.includes('billing-events')) {
          return Response.json({
            billing_events: indexed
              ? [{ request_id: 'fal-req-42', cost_estimate_nano_usd: 87_500_000 }]
              : [],
            has_more: false,
            next_cursor: null,
          });
        }
        if (u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
        return Response.json({ video: { url: 'https://v3b.fal.media/files/b/fixture/out.mp4' } });
      },
    });

    const first = await billingAdapter.poll(context);
    expect(first).toMatchObject({
      status: 'succeeded',
      billedCostMicros: null,
      retryAfterMs: 30_000,
    });
    expect(
      authHeaders.get('https://api.fal.ai/v1/models/billing-events?request_id=fal-req-42&limit=50'),
    ).toBe('Key billing-readonly-key');

    indexed = true;
    const second = await billingAdapter.poll(context);
    // 768p 5s published list tariff = 400_000; discounted fal net 87_500 stays private in supplierCostMicros
    expect(second).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 400_000,
      supplierCostMicros: 87_500,
    });
    expect(second.retryAfterMs).toBeUndefined();

    // 3. Failed fal job with FAL_BILLING_KEY settles $0 when net cost is 0, even if pre-discount cost_subtotal > 0
    const failedAdapter = createFalAdapter({
      env: { FAL_KEY: 'inference-key', FAL_BILLING_KEY: 'billing-readonly-key' },
      fetch: async (url) => {
        const u = String(url);
        if (u.includes('billing-events')) {
          return Response.json({
            billing_events: [
              {
                request_id: 'fal-req-42',
                cost_subtotal: '0.125',
                cost_discount: '0.125',
                cost_estimate_nano_usd: 0,
              },
            ],
            has_more: false,
            next_cursor: null,
          });
        }
        return Response.json({ status: 'COMPLETED', error: 'Upstream failure' });
      },
    });
    const failedRes = await failedAdapter.poll(context);
    expect(failedRes).toMatchObject({ status: 'failed', billedCostMicros: 0 });
    expect(failedRes.retryAfterMs).toBeUndefined();

    // Succeeded fal job with 100% promo waiver (net 0, subtotal > 0) still floors customer at published list tariff
    const promoSucceededRes = await failedAdapter.pollBilling!({
      ...context,
      terminalStatus: 'succeeded',
    });
    expect(promoSucceededRes).toMatchObject({
      billedCostMicros: 400_000,
      supplierCostMicros: 0,
    });

    // 4. COMPLETED with response_url: null + 404 "Request not found" on GET /requests/{id} is terminal failed
    // (prevents infinite running status & permanent mr_dispatch_slots leak), while 404 with a concrete
    // response_url or 429/500 remains transient.
    const makeResultErrorAdapter = (
      statusBody: Record<string, unknown>,
      resultStatus: number,
      resultBody: Record<string, unknown>,
      billingEvents: unknown[] = [{ request_id: 'fal-req-42', cost_total: 0, quantity: 0 }],
    ) =>
      createFalAdapter({
        env: { FAL_KEY: 'inference-key', FAL_BILLING_KEY: 'billing-readonly-key' },
        fetch: async (url) => {
          const u = String(url);
          if (u.includes('billing-events')) {
            return Response.json({
              billing_events: billingEvents,
              has_more: false,
              next_cursor: null,
            });
          }
          if (u.endsWith('/status')) return Response.json(statusBody);
          return Response.json(resultBody, { status: resultStatus });
        },
      });

    const missingResultZeroCost = await makeResultErrorAdapter(
      { status: 'COMPLETED', request_id: 'fal-req-42', response_url: null },
      404,
      { detail: 'Request not found' },
      [{ request_id: 'fal-req-42', cost_estimate_nano_usd: 0 }],
    ).poll(context);
    expect(missingResultZeroCost).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: 0,
      supplierCostMicros: 0,
    });
    expect(missingResultZeroCost.error).not.toContain('Request not found');

    const missingResultUnindexed = await makeResultErrorAdapter(
      { status: 'COMPLETED', request_id: 'fal-req-42', response_url: null },
      404,
      { detail: 'Request not found' },
      [],
    ).poll(context);
    expect(missingResultUnindexed).toMatchObject({
      status: 'failed',
      failureCategory: 'technical',
      billedCostMicros: null,
      retryAfterMs: 30_000,
    });

    const policy422 = await makeResultErrorAdapter(
      { status: 'COMPLETED', request_id: 'fal-req-42', response_url: 'https://queue.fal.run/r' },
      422,
      { detail: [{ type: 'content_policy_violation', msg: 'raw secret detail' }] },
      [{ request_id: 'fal-req-42', cost_estimate_nano_usd: 0 }],
    ).poll(context);
    expect(policy422).toMatchObject({
      status: 'failed',
      failureCategory: 'policy',
      billedCostMicros: 0,
    });
    expect(policy422.error).not.toContain('raw secret detail');

    const invalid400 = await makeResultErrorAdapter(
      { status: 'COMPLETED', request_id: 'fal-req-42', response_url: 'https://queue.fal.run/r' },
      400,
      { detail: 'bad aspect ratio secret' },
      [{ request_id: 'fal-req-42', cost_estimate_nano_usd: 0 }],
    ).poll(context);
    expect(invalid400).toMatchObject({
      status: 'failed',
      failureCategory: 'invalid',
      billedCostMicros: 0,
    });
    expect(invalid400.error).not.toContain('bad aspect ratio secret');

    // Transient cases must still throw so the worker retries polling without terminating the job.
    await expect(
      makeResultErrorAdapter(
        { status: 'COMPLETED', request_id: 'fal-req-42', response_url: 'https://queue.fal.run/r' },
        404,
        { detail: 'Not ready yet' },
      ).poll(context),
    ).rejects.toThrow(/fal status request failed \(HTTP 404\)/);
    await expect(
      makeResultErrorAdapter({ status: 'COMPLETED', response_url: null }, 429, {
        detail: 'Rate limited',
      }).poll(context),
    ).rejects.toThrow(/fal status request failed \(HTTP 429\)/);
    await expect(
      makeResultErrorAdapter({ status: 'COMPLETED', response_url: null }, 500, {
        detail: 'Server error',
      }).poll(context),
    ).rejects.toThrow(/fal status request failed \(HTTP 500\)/);
  });

  it('preserves FAL_BILLING_KEY in managed frozen credentials, excludes it from BYOK, and anchors billing-events queries to attemptStartedAt', async () => {
    const falDeployment = catalog.deployments.find((d) => d.id === 'fal-undisclosed')!;
    const falRoute = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;

    expect(
      snapshotCredentialEnvironment(falDeployment, {
        FAL_KEY: 'fixture-managed',
        FAL_BILLING_KEY: 'fixture-billing',
        OPENAI_API_KEY: 'fixture-other',
      }),
    ).toEqual({
      FAL_KEY: 'fixture-managed',
      FAL_BILLING_KEY: 'fixture-billing',
    });
    expect(connectionEnvironment(falDeployment, { apiKey: 'fixture-byok' })).toEqual({
      FAL_KEY: 'fixture-byok',
    });

    const seenUrls: string[] = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'inference-key', FAL_BILLING_KEY: 'billing-readonly-key' },
      fetch: async (url) => {
        const u = String(url);
        seenUrls.push(u);
        if (u.includes('billing-events')) {
          return Response.json({
            billing_events: [{ request_id: 'fal-aged-1', cost_estimate_nano_usd: 91_000_000 }],
            has_more: false,
            next_cursor: null,
          });
        }
        if (u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
        return Response.json({ video: { url: 'https://v3b.fal.media/files/b/fixture/out.mp4' } });
      },
    });
    expect(adapter.supportsDeferredBillingPoll?.(falRoute, falDeployment)).toBe(true);
    expect(
      createFalAdapter({ env: { FAL_KEY: 'inference-key' } }).supportsDeferredBillingPoll?.(
        falRoute,
        falDeployment,
      ),
    ).toBe(false);

    // 5 days old (> 24h fal default window): anchored start/end span ~5 days
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60_000).toISOString();
    await adapter.poll({
      jobId: 'job-aged-5d',
      upstreamId: 'fal-aged-1',
      attemptStartedAt: fiveDaysAgo,
      route: falRoute,
      deployment: falDeployment,
      input: {
        modelId: falRoute.modelId,
        routeId: falRoute.id,
        operation: 'text-to-video',
        input: { prompt: 'Test.', resolution: '480p', duration: 5, aspectRatio: '16:9' },
      },
    });
    const fiveDayUrl = new URL(seenUrls.find((u) => u.includes('billing-events'))!);
    expect(fiveDayUrl.searchParams.get('request_id')).toBe('fal-aged-1');
    const start5d = Date.parse(fiveDayUrl.searchParams.get('start')!);
    const end5d = Date.parse(fiveDayUrl.searchParams.get('end')!);
    expect(start5d).toBe(Date.parse(fiveDaysAgo) - 5 * 60_000);
    expect(end5d - start5d).toBeGreaterThan(4 * 24 * 60 * 60_000);
    expect(end5d - start5d).toBeLessThanOrEqual(30 * 24 * 60 * 60_000);

    // 45 days old: window capped at 30 days (within fal's 90-day documented limit)
    seenUrls.length = 0;
    const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60_000).toISOString();
    await adapter.poll({
      jobId: 'job-aged-45d',
      upstreamId: 'fal-aged-1',
      attemptStartedAt: fortyFiveDaysAgo,
      route: falRoute,
      deployment: falDeployment,
      input: {
        modelId: falRoute.modelId,
        routeId: falRoute.id,
        operation: 'text-to-video',
        input: { prompt: 'Test.', resolution: '480p', duration: 5, aspectRatio: '16:9' },
      },
    });
    const cappedUrl = new URL(seenUrls.find((u) => u.includes('billing-events'))!);
    const start45d = Date.parse(cappedUrl.searchParams.get('start')!);
    const end45d = Date.parse(cappedUrl.searchParams.get('end')!);
    expect(start45d).toBe(Date.parse(fortyFiveDaysAgo) - 5 * 60_000);
    expect(end45d - start45d).toBe(30 * 24 * 60 * 60_000);
  });

  it('rate-limits GET /v1/operator/reconciliations/pending after 60 requests per minute', async () => {
    const app = await buildApp({
      workspaceId: 'operator-ws',
      apiToken: 'operator-bootstrap-token',
      engine: {
        accounts: {} as never,
        getExecutableRouteIds: () => [],
        routeMetrics: async () => [],
        submit: async () => {
          throw new Error('unused');
        },
        getJob: async () => null,
        listJobs: async () => [],
        cancel: async () => {
          throw new Error('unused');
        },
        getBalance: async () => ({ availableMicros: 0, reservedMicros: 0, currency: 'USD' }),
        pendingReconciliations: async () => [],
      },
    });
    try {
      // Unauthenticated requests must be rejected without consuming the operator quota
      for (let i = 0; i < 10; i++) {
        const denied = await app.inject({
          url: '/v1/operator/reconciliations/pending',
        });
        expect(denied.statusCode).toBe(401);
      }
      for (let i = 0; i < 60; i++) {
        const res = await app.inject({
          url: '/v1/operator/reconciliations/pending',
          headers: { authorization: 'Bearer operator-bootstrap-token' },
        });
        expect(res.statusCode).toBe(200);
      }
      const limited = await app.inject({
        url: '/v1/operator/reconciliations/pending',
        headers: { authorization: 'Bearer operator-bootstrap-token' },
      });
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    } finally {
      await app.close();
    }
  });
});

describe('Alibaba Qwen Image usage settlement (unit & adapter fixtures)', () => {
  it('auto-settles qualified regional text-to-image requests and fails closed on edits/thinking/oversized/missing usage', async () => {
    const qwenRoute = catalog.routes.find(
      (r) =>
        r.modelId === 'alibaba/qwen-image-3.0-pro' &&
        r.deploymentId === 'alibaba-model-studio-ap-southeast-1',
    )!;
    const qwenDeployment = catalog.deployments.find((d) => d.id === qwenRoute.deploymentId)!;
    const baseCtx = {
      jobId: 'qwen-job-1',
      route: qwenRoute,
      deployment: qwenDeployment,
      input: {
        modelId: qwenRoute.modelId,
        routeId: qwenRoute.id,
        operation: 'text-to-image' as const,
        input: { prompt: 'A glass teapot.', resolution: '2K', count: 1 },
      },
      upstreamId: 'qwen-task-1',
    };

    const adapter = createQwenImageAdapter({
      env: {
        ALIBABA_AP_SOUTHEAST_1_API_KEY: 'fixture',
        ALIBABA_AP_SOUTHEAST_1_ENDPOINT: 'https://workspace.example.invalid/api/v1',
      },
      fetch: async () =>
        Response.json({
          output: {
            task_status: 'SUCCEEDED',
            choices: [{ message: { content: [{ image: 'https://media.example.com/qwen.png' }] } }],
          },
          usage: { image_count: 1, width: 2048, height: 1152 },
        }),
    });

    const settled = await adapter.poll(baseCtx);
    expect(settled).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 75_000,
    });

    // Also accepts output_image_count / output_width / output_height field names
    expect(
      observedQwenImageCostMicros(baseCtx, {
        usage: { output_image_count: 1, output_width: 2048, output_height: 2048 },
      }),
    ).toBe(75_000);

    // 1K Singapore rate is 40_000; fails closed if provider returns 2K pixels for 1K request
    const ctx1k = {
      ...baseCtx,
      input: { ...baseCtx.input, input: { ...baseCtx.input.input, resolution: '1K' } },
    };
    expect(
      observedQwenImageCostMicros(ctx1k, { usage: { image_count: 1, width: 1024, height: 1024 } }),
    ).toBe(40_000);
    expect(
      observedQwenImageCostMicros(ctx1k, { usage: { image_count: 1, width: 2048, height: 2048 } }),
    ).toBeNull();

    // Non-Singapore regional rate (us-east-1 2K = 68_761)
    const usRoute = catalog.routes.find(
      (r) =>
        r.modelId === 'alibaba/qwen-image-3.0-pro' &&
        r.deploymentId === 'alibaba-model-studio-us-east-1',
    )!;
    expect(
      observedQwenImageCostMicros(
        { ...baseCtx, route: usRoute },
        { usage: { image_count: 1, width: 2048, height: 1152 } },
      ),
    ).toBe(68_761);

    // Valid image-edit with 1 reference image on Singapore 2K qwen-image-3.0-pro adds $0.003 input image surcharge
    expect(
      observedQwenImageCostMicros(
        {
          ...baseCtx,
          input: {
            ...baseCtx.input,
            operation: 'image-edit',
            input: {
              ...baseCtx.input.input,
              references: [{ type: 'image', asset: { url: 'https://media.example.com/in.png' } }],
            },
          },
        },
        { usage: { image_count: 1, width: 2048, height: 1152 } },
      ),
    ).toBe(78_000);

    // Fail-closed: image-edit without references, thinking, custom size, count != 1, missing usage, empty rates
    expect(
      observedQwenImageCostMicros(
        { ...baseCtx, input: { ...baseCtx.input, operation: 'image-edit' } },
        { usage: { image_count: 1, width: 2048, height: 1152 } },
      ),
    ).toBeNull();
    expect(
      observedQwenImageCostMicros(
        {
          ...baseCtx,
          input: { ...baseCtx.input, input: { ...baseCtx.input.input, thinking: true } },
        },
        { usage: { image_count: 1, width: 2048, height: 1152 } },
      ),
    ).toBeNull();
    expect(
      observedQwenImageCostMicros(
        {
          ...baseCtx,
          input: {
            ...baseCtx.input,
            input: { ...baseCtx.input.input, size: { width: 1024, height: 1024 } },
          },
        },
        { usage: { image_count: 1, width: 1024, height: 1024 } },
      ),
    ).toBeNull();
    expect(
      observedQwenImageCostMicros(baseCtx, {
        usage: { image_count: 2, width: 1024, height: 1024 },
      }),
    ).toBeNull();
    expect(observedQwenImageCostMicros(baseCtx, {})).toBeNull();
    expect(
      observedQwenImageCostMicros(
        { ...baseCtx, route: { ...qwenRoute, rates: [] } },
        { usage: { image_count: 1, width: 2048, height: 1152 } },
      ),
    ).toBeNull();
  });
});

describe('opaque-provider verified-delivery published tariff (unit)', () => {
  it('prices qualified opaque routes (Runway, Replicate, MiniMax video, BFL image, fal) and fails closed on non-opaque, token, BYOK or extra-input routes', () => {
    const runwayKling = catalog.routes.find((r) => r.id === 'runway-undisclosed/kling-kling-4.0')!;
    const replicateSeedance = catalog.routes.find((r) => r.adapter === 'replicate')!;
    const minimaxVideo = catalog.routes.find(
      (r) => r.id === 'minimax-undisclosed/minimax-h3-lite',
    )!;
    const minimaxImage = catalog.routes.find((r) => r.upstreamModelId === 'MiniMax-H3-Image')!;
    const bflImage = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-image')!;
    const bflKlein = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-klein')!;
    const bflVideo = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-video')!;
    const falTurbo = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;
    const alibabaWan = catalog.routes.find((r) => r.id === 'alibaba/ap-southeast-1/wan-3.0')!;

    expect(isOpaqueBillingRoute(runwayKling)).toBe(true);
    expect(isOpaqueBillingRoute(replicateSeedance)).toBe(true);
    expect(isOpaqueBillingRoute(minimaxVideo)).toBe(true);
    expect(isOpaqueBillingRoute(minimaxImage)).toBe(false);
    expect(isOpaqueBillingRoute(bflImage)).toBe(true);
    expect(isOpaqueBillingRoute(bflKlein)).toBe(true);
    expect(isOpaqueBillingRoute(bflVideo)).toBe(false);
    expect(isOpaqueBillingRoute({ adapter: 'bfl', upstreamModelId: 'flux-4-unknown' })).toBe(false);
    expect(isOpaqueBillingRoute(falTurbo)).toBe(true);
    expect(isOpaqueBillingRoute(alibabaWan)).toBe(false);

    // BFL FLUX 3 Image & Klein text-to-image published tariffs
    expect(
      opaquePublishedTariffQuote(bflImage, {
        modelId: bflImage.modelId,
        routeId: bflImage.id,
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic cup.', resolution: '768sq' },
      }),
    ).toEqual({
      routeId: 'bfl-undisclosed/bfl-flux-3-image',
      operation: 'text-to-image',
      resolution: '768sq',
      unit: 'image',
      unitRateMicros: 41_000,
      quantity: 1,
      amountMicros: 41_000,
    });
    expect(
      opaquePublishedTariffChargeMicros(bflImage, {
        modelId: bflImage.modelId,
        routeId: bflImage.id,
        operation: 'text-to-image',
        input: { prompt: 'Studio ceramic cup.', resolution: '4K' },
      }),
    ).toBe(607_000);
    expect(
      opaquePublishedTariffChargeMicros(bflKlein, {
        modelId: bflKlein.modelId,
        routeId: bflKlein.id,
        operation: 'text-to-image',
        input: { prompt: 'Minimal line art.', resolution: '768sq' },
      }),
    ).toBe(8_000);
    // BFL fail-closed cases: flux-3-video (exact cost on poll), image-edit, custom size, grounding
    expect(
      opaquePublishedTariffChargeMicros(bflVideo, {
        modelId: bflVideo.modelId,
        routeId: bflVideo.id,
        operation: 'text-to-video',
        input: { prompt: 'Waves.', resolution: '720p', duration: 5 },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(bflImage, {
        modelId: bflImage.modelId,
        routeId: bflImage.id,
        operation: 'image-edit',
        input: {
          prompt: 'Recolor.',
          resolution: '768sq',
          references: [{ type: 'image', asset: { url: 'https://media.example.com/a.png' } }],
        },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(bflImage, {
        modelId: bflImage.modelId,
        routeId: bflImage.id,
        operation: 'text-to-image',
        input: { prompt: 'Custom size.', size: { width: 1024, height: 1024 } },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(bflImage, {
        modelId: bflImage.modelId,
        routeId: bflImage.id,
        operation: 'text-to-image',
        input: { prompt: 'Grounded.', resolution: '1K', grounding: true },
      }),
    ).toBeNull();

    // Runway Kling 4.0: 3s @ 720p = 3 * 157_000 = 471_000 micro-USD
    expect(
      opaquePublishedTariffChargeMicros(runwayKling, {
        modelId: runwayKling.modelId,
        routeId: runwayKling.id,
        operation: 'text-to-video',
        input: { prompt: 'Boat on lake.', resolution: '720p', duration: 3, aspectRatio: '16:9' },
      }),
    ).toBe(471_000);

    // MiniMax H3 Lite: 4s @ 480p = 4 * 25_000 = 100_000 micro-USD
    expect(
      opaquePublishedTariffChargeMicros(minimaxVideo, {
        modelId: minimaxVideo.modelId,
        routeId: minimaxVideo.id,
        operation: 'text-to-video',
        input: { prompt: 'Sunrise.', resolution: '480p', duration: 4, aspectRatio: '16:9' },
      }),
    ).toBe(100_000);

    // fal output-priced route: 5s @ 480p = 125_000 micro-USD
    expect(
      opaquePublishedTariffChargeMicros(falTurbo, {
        modelId: falTurbo.modelId,
        routeId: falTurbo.id,
        operation: 'text-to-video',
        input: { prompt: 'Ocean.', resolution: '480p', duration: 5, aspectRatio: '16:9' },
      }),
    ).toBe(125_000);

    // Replicate route without published rates fails closed, while a priced Replicate route settles at tariff
    expect(
      opaquePublishedTariffChargeMicros(replicateSeedance, {
        modelId: replicateSeedance.modelId,
        routeId: replicateSeedance.id,
        operation: 'text-to-video',
        input: { prompt: 'Test.', resolution: '720p', duration: 4 },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(
        {
          ...replicateSeedance,
          rates: [
            {
              operation: 'text-to-video',
              resolution: '720p',
              unit: 'output-second',
              usdMicros: 120_000,
            },
          ],
        },
        {
          modelId: replicateSeedance.modelId,
          routeId: replicateSeedance.id,
          operation: 'text-to-video',
          input: { prompt: 'Test.', resolution: '720p', duration: 4 },
        },
      ),
    ).toBe(480_000);

    // Fail-closed exclusions: non-opaque provider, BYOK, references, auto duration, promptExpansion
    expect(
      opaquePublishedTariffChargeMicros(alibabaWan, {
        modelId: alibabaWan.modelId,
        routeId: alibabaWan.id,
        operation: 'text-to-video',
        input: { prompt: 'Test.', resolution: '480p', duration: 2 },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(runwayKling, {
        modelId: runwayKling.modelId,
        routeId: runwayKling.id,
        operation: 'text-to-video',
        billing: 'byok',
        input: { prompt: 'Test.', resolution: '720p', duration: 3 },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(runwayKling, {
        modelId: runwayKling.modelId,
        routeId: runwayKling.id,
        operation: 'text-to-video',
        input: {
          prompt: 'Test.',
          resolution: '720p',
          duration: 3,
          references: [{ type: 'image', asset: { url: 'https://media.example.com/a.png' } }],
        },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(falTurbo, {
        modelId: falTurbo.modelId,
        routeId: falTurbo.id,
        operation: 'text-to-video',
        input: { prompt: 'Test.', resolution: '480p', duration: 5, promptExpansion: true },
      }),
    ).toBeNull();
    expect(
      opaquePublishedTariffChargeMicros(
        { ...runwayKling, rates: [] },
        {
          modelId: runwayKling.modelId,
          routeId: runwayKling.id,
          operation: 'text-to-video',
          input: { prompt: 'Test.', resolution: '720p', duration: 3 },
        },
      ),
    ).toBeNull();
  });
});

describe.skipIf(!databaseUrl)('reconciliation pipeline, resolve action, and 1-hour SLA', () => {
  it('resolves an expired submission-unknown job with a recorded upstream_id and lists it in pending holds', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'resolve_expired');
    const route = catalog.routes.find((r) => r.id === 'alibaba/ap-southeast-1/wan-3.0')!;
    const input: GenerateInput = {
      modelId: route.modelId,
      routeId: route.id,
      operation: 'text-to-video',
      input: { resolution: '720p', duration: 2, prompt: 'Synthetic expired-task fixture.' },
    };
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        adapters: [
          {
            id: 'alibaba',
            isConfigured: (candidate) => candidate.id === route.id,
            submit: async () => ({ upstreamId: 'expired-upstream-id' }),
            poll: async () => ({
              status: 'unknown',
              error: 'Provider task expired; billing requires reconciliation.',
            }),
          },
        ],
      }),
    );
    const app = await buildApp({
      engine,
      workspaceId: 'operator-ws',
      apiToken: 'operator-bootstrap-token',
    });
    try {
      await engine.initialize();
      const ws = `customer-${randomUUID()}`;
      await engine.ensureWorkspace('operator-ws');
      await engine.ensureWorkspace(ws, 1_000_000);
      const nonOpKey = await engine.accounts.createKey(ws, {
        name: 'Workspace admin',
        scopes: [...keyScopes],
      });

      const submitted = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'expired-job-1',
        input,
      });
      await workUntilJob(engine, ws, submitted.id, (j) => j.status === 'submission-unknown');
      const inspected = await engine.inspectJob(ws, submitted.id);
      expect(inspected).toMatchObject({
        status: 'submission-unknown',
        upstreamId: 'expired-upstream-id',
        settledMicros: null,
      });

      // Pending queue denies non-operator, lists the stuck hold for operator
      expect(
        (
          await app.inject({
            url: '/v1/operator/reconciliations/pending',
            headers: { authorization: `Bearer ${nonOpKey.token}` },
          })
        ).statusCode,
      ).toBe(403);
      const pendingRes = await app.inject({
        url: `/v1/operator/reconciliations/pending?workspaceId=${encodeURIComponent(ws)}`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
      });
      expect(pendingRes.statusCode).toBe(200);
      expect(pendingRes.json().data).toEqual([
        expect.objectContaining({
          id: submitted.id,
          workspaceId: ws,
          status: 'submission-unknown',
          upstreamId: 'expired-upstream-id',
          reservedMicros: submitted.reservedMicros,
        }),
      ]);

      // Reject fails because upstream_id is set; settle fails because non-terminal
      const rejectRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${submitted.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'reject',
          reference: 'ref-reject',
          note: 'Attempted reject with existing upstream ID.',
          evidenceUrl: 'https://provider.example/evidence',
        },
      });
      expect(rejectRes.statusCode).toBe(409);

      const settleRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${submitted.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'settle',
          reference: 'ref-settle',
          note: 'Attempted settle on non-terminal expired job.',
          evidenceUrl: 'https://provider.example/evidence',
          billedCostMicros: 50_000,
        },
      });
      expect(settleRes.statusCode).toBe(400);

      // Resolve terminates and settles atomically
      const resolvePayload = {
        action: 'resolve',
        terminalStatus: 'failed',
        reference: 'ref-resolve-expired-1',
        note: 'Confirmed expired task in provider billing ledger with $0.05 charge.',
        evidenceUrl: 'https://provider.example/billing/expired-upstream-id',
        billedCostMicros: 50_000,
        costBasis: 'operator-audited',
      };
      const resolvedRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${submitted.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: resolvePayload,
      });
      expect(resolvedRes.statusCode, resolvedRes.body).toBe(200);
      expect(resolvedRes.json()).toMatchObject({
        id: submitted.id,
        status: 'failed',
        settledMicros: 50_000,
      });

      // Dispatch slot released, wallet refunded unused hold, removed from pending queue
      expect(await engine.getBalance(ws)).toEqual({
        availableMicros: 950_000,
        reservedMicros: 0,
        currency: 'USD',
      });
      expect(
        (
          await engine.pool.query('SELECT state FROM mr_dispatch_slots WHERE job_id=$1', [
            submitted.id,
          ])
        ).rows,
      ).toEqual([{ state: 'released' }]);
      expect(await engine.pendingReconciliations({ workspaceId: ws })).toEqual([]);

      // Exact replay is idempotent; second distinct resolve is blocked
      const replayRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${submitted.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: resolvePayload,
      });
      expect(replayRes.statusCode).toBe(200);

      const secondRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${submitted.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: { ...resolvePayload, reference: 'ref-resolve-expired-2' },
      });
      expect(secondRes.statusCode).toBe(409);
    } finally {
      await app.close();
      await engine.close();
      await isolated.close();
    }
  });

  it('settles a managed fal job automatically via deferred billing_poll_pending once billing-events indexes', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'fal_deferred_billing');
    const route = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;
    let billingIndexed = false;
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fixture-key', FAL_BILLING_KEY: 'fixture-billing-key' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') return Response.json({ request_id: 'fal-deferred-1' });
        if (u.includes('billing-events')) {
          return Response.json({
            billing_events: billingIndexed
              ? [{ request_id: 'fal-deferred-1', cost_estimate_nano_usd: 87_500_000 }]
              : [],
            has_more: false,
            next_cursor: null,
          });
        }
        if (u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
        return Response.json({ video: { url: 'https://v3b.fal.media/files/b/fixture/out.mp4' } });
      },
    });
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        adapters: [fal],
      }),
    );
    try {
      await engine.initialize();
      const ws = `fal-ws-${randomUUID()}`;
      await engine.ensureWorkspace(ws, 1_000_000);
      const job = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-deferred-job',
        input: {
          modelId: route.modelId,
          routeId: route.id,
          operation: 'text-to-video',
          input: {
            prompt: 'Ocean waves at dawn.',
            resolution: '480p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await workUntilJob(engine, ws, job.id, (j) => j.status === 'succeeded');
      const afterComplete = (
        await engine.pool.query(
          'SELECT settled_micros,billing_poll_pending FROM mr_jobs WHERE id=$1',
          [job.id],
        )
      ).rows[0];
      expect(afterComplete).toEqual({ settled_micros: null, billing_poll_pending: true });

      // Simulate billing-events indexing and make next_poll_at due immediately
      billingIndexed = true;
      await engine.pool.query(
        "UPDATE mr_jobs SET next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [job.id],
      );
      await workUntilJob(engine, ws, job.id, (j) => j.settledMicros !== null);
      // 480p 5s public list rate = 125_000; discounted fal event 87_500 is stored privately in upstream_cost_micros
      expect(await engine.getJob(ws, job.id)).toMatchObject({
        status: 'succeeded',
        settledMicros: 125_000,
      });
      expect(await engine.getBalance(ws)).toEqual({
        availableMicros: 875_000,
        reservedMicros: 0,
        currency: 'USD',
      });
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [job.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '125000', upstream_cost_micros: '87500' });
    } finally {
      await engine.close();
      await isolated.close();
    }
  });

  it('settles opaque Runway customer wallet on verified delivery while keeping upstream_cost_micros null until record-supplier-cost', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'opaque_runway_settlement');
    const runwayRoute = catalog.routes.find((r) => r.id === 'runway-undisclosed/kling-kling-4.0')!;
    let failDownload = false;
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        delivery: {
          maxAttempts: 1,
          download: async () => {
            if (failDownload) throw new Error('Simulated upstream media outage.');
            return privateInputBytesFixture('video/mp4').bytes;
          },
        },
        adapters: [
          {
            id: 'runway',
            isConfigured: (candidate) => candidate.id === runwayRoute.id,
            submit: async ({ jobId }) => ({ upstreamId: `runway-task-${jobId}` }),
            poll: async () => ({
              status: 'succeeded',
              billedCostMicros: null,
              outputs: [
                {
                  url: 'https://cdn.example.com/kling.mp4',
                  mediaType: 'video/mp4',
                  fidelity: 'unverified',
                },
              ],
            }),
          },
        ],
      }),
    );
    const app = await buildApp({
      engine,
      workspaceId: 'operator-ws',
      apiToken: 'operator-bootstrap-token',
    });
    try {
      await engine.initialize();
      const ws = `runway-ws-${randomUUID()}`;
      await engine.ensureWorkspace('operator-ws');
      await engine.ensureWorkspace(ws, 1_000_000);

      // 1. Verified delivery settles customer immediately at 471_000 while upstream_cost_micros stays null
      const deliveredJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'runway-delivered-1',
        input: {
          modelId: runwayRoute.modelId,
          routeId: runwayRoute.id,
          operation: 'text-to-video',
          input: {
            prompt: 'A sailboat on calm water.',
            resolution: '720p',
            duration: 3,
            aspectRatio: '16:9',
          },
        },
      });
      await workUntilJob(
        engine,
        ws,
        deliveredJob.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(await engine.getJob(ws, deliveredJob.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        settledMicros: 471_000,
      });
      expect(await engine.getBalance(ws)).toEqual({
        availableMicros: 529_000,
        reservedMicros: 0,
        currency: 'USD',
      });
      const dbRow = (
        await engine.pool.query(
          'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
          [deliveredJob.id],
        )
      ).rows[0];
      expect(dbRow).toEqual({ settled_micros: '471000', upstream_cost_micros: null });

      const settleLedger = (await engine.ledger(ws)).find(
        (entry) => entry.kind === 'settle' && entry.job_id === deliveredJob.id,
      );
      expect(settleLedger?.details).toMatchObject({
        upstreamCostMicros: null,
        settlementBasis: 'verified-delivery-published-tariff',
        supplierReconciliationPending: true,
      });

      // Does not appear in customer-hold queue; DOES appear in supplier-cost queue
      expect(
        await engine.pendingReconciliations({ workspaceId: ws, kind: 'customer-hold' }),
      ).toEqual([]);
      const supplierQueueRes = await app.inject({
        url: `/v1/operator/reconciliations/pending?workspaceId=${encodeURIComponent(ws)}&kind=supplier-cost`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
      });
      expect(supplierQueueRes.statusCode).toBe(200);
      expect(supplierQueueRes.json().data).toEqual([
        expect.objectContaining({
          id: deliveredJob.id,
          pendingKind: 'supplier-cost',
          settledMicros: 471_000,
        }),
      ]);

      // Operator records actual Runway supplier invoice cost (39 promo credits @ $0.008 = $0.312)
      const supplierPayload = {
        action: 'record-supplier-cost',
        reference: 'runway-invoice-2026-11-19',
        note: 'Runway invoice reconciled 39 credits from $8 promo pack ($0.312 USD).',
        evidenceUrl: 'https://dev.runwayml.com/billing/usage/runway-task',
        billedCostMicros: 312_000,
      };
      const recordRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${deliveredJob.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: supplierPayload,
      });
      expect(recordRes.statusCode, recordRes.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [deliveredJob.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '471000', upstream_cost_micros: '312000' });
      // Customer balance is completely untouched by supplier-invoice reconciliation
      expect(await engine.getBalance(ws)).toEqual({
        availableMicros: 529_000,
        reservedMicros: 0,
        currency: 'USD',
      });
      expect(
        await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' }),
      ).toEqual([]);

      // Exact replay is idempotent; second distinct record-supplier-cost returns 409
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/v1/workspaces/${ws}/generations/${deliveredJob.id}/reconcile`,
            headers: { authorization: 'Bearer operator-bootstrap-token' },
            payload: supplierPayload,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/v1/workspaces/${ws}/generations/${deliveredJob.id}/reconcile`,
            headers: { authorization: 'Bearer operator-bootstrap-token' },
            payload: { ...supplierPayload, reference: 'runway-invoice-duplicate' },
          })
        ).statusCode,
      ).toBe(409);

      // 2. Undelivered opaque job (delivery failure) MUST NOT auto-settle customer wallet
      failDownload = true;
      const undeliveredJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'runway-undelivered-2',
        input: {
          modelId: runwayRoute.modelId,
          routeId: runwayRoute.id,
          operation: 'text-to-video',
          input: {
            prompt: 'A mountain pass.',
            resolution: '720p',
            duration: 3,
            aspectRatio: '16:9',
          },
        },
      });
      await workUntilJob(
        engine,
        ws,
        undeliveredJob.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'failed',
      );
      expect(await engine.getJob(ws, undeliveredJob.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'failed',
        settledMicros: null,
      });
      expect(await engine.getBalance(ws)).toEqual({
        availableMicros: 58_000,
        reservedMicros: 471_000,
        currency: 'USD',
      });
      // record-supplier-cost refuses unsettled jobs
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/v1/workspaces/${ws}/generations/${undeliveredJob.id}/reconcile`,
            headers: { authorization: 'Bearer operator-bootstrap-token' },
            payload: { ...supplierPayload, reference: 'ref-unsettled-reject' },
          })
        ).statusCode,
      ).toBe(409);
    } finally {
      await app.close();
      await engine.close();
      await isolated.close();
    }
  });

  it('preserves frozen FAL_BILLING_KEY, anchors >24h billing-events queries, and keeps exact-billing intent across captured-output crash recovery on default adapters', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'fal_frozen_recovery');
    const route = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;
    let submitSeq = 0;
    let expireQueueResults = false;
    const queueReadsAfterExpiry: string[] = [];
    const billingUrls: string[] = [];
    const billingAuths: Array<string | null> = [];
    const indexedCosts = new Map<string, number>();

    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        vaultKey: '0'.repeat(64),
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        providerEnv: {
          FAL_KEY: 'fixture-fal-key',
          FAL_BILLING_KEY: 'fixture-billing-key',
        },
        delivery: {
          maxAttempts: 1,
          download: async () => privateInputBytesFixture('video/mp4').bytes,
        },
        providerFetch: async (url, init) => {
          const u = String(url);
          if (init?.method === 'POST') {
            submitSeq += 1;
            return Response.json({ request_id: `fal-default-${submitSeq}` });
          }
          if (u.includes('billing-events')) {
            billingUrls.push(u);
            billingAuths.push(new Headers(init?.headers).get('Authorization'));
            const reqId = new URL(u).searchParams.get('request_id') ?? '';
            const nano = indexedCosts.get(reqId);
            return Response.json({
              billing_events:
                nano === undefined ? [] : [{ request_id: reqId, cost_estimate_nano_usd: nano }],
              has_more: false,
              next_cursor: null,
            });
          }
          if (expireQueueResults) {
            queueReadsAfterExpiry.push(u);
            return new Response('Result expired under X-Fal-Store-IO: 0', { status: 404 });
          }
          if (u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
          return Response.json({ video: { url: 'https://v3b.fal.media/files/b/fixture/out.mp4' } });
        },
      }),
    );
    try {
      await engine.initialize();
      const ws = `fal-default-ws-${randomUUID()}`;
      await engine.ensureWorkspace(ws, 1_000_000);

      // 1. Default (non-injected) adapter freezes FAL_BILLING_KEY and anchors >24h attempt start time
      const job1 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-aged-1',
        input: {
          modelId: route.modelId,
          routeId: route.id,
          operation: 'text-to-video',
          input: {
            prompt: 'Coastal lighthouse.',
            resolution: '480p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await workUntilJob(engine, ws, job1.id, (j) => j.status === 'running');
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60_000);
      await engine.pool.query('UPDATE mr_attempts SET started_at=$2 WHERE job_id=$1', [
        job1.id,
        threeDaysAgo,
      ]);
      indexedCosts.set('fal-default-1', 87_500_000);
      await workUntilJob(
        engine,
        ws,
        job1.id,
        (j) => j.status === 'succeeded' && j.settledMicros !== null,
      );
      expect(await engine.getJob(ws, job1.id)).toMatchObject({
        status: 'succeeded',
        settledMicros: 125_000,
      });
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [job1.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '125000', upstream_cost_micros: '87500' });
      expect(billingAuths[0]).toBe('Key fixture-billing-key');
      const query1 = new URL(billingUrls[0]!);
      expect(query1.searchParams.get('request_id')).toBe('fal-default-1');
      expect(Date.parse(query1.searchParams.get('start')!)).toBe(
        threeDaysAgo.getTime() - 5 * 60_000,
      );
      expect(query1.searchParams.get('end')).toBeTruthy();

      // 2. Crash after captured output before applyProviderResult must NOT fall back to published tariff
      const job2 = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-crash-2',
        input: {
          modelId: route.modelId,
          routeId: route.id,
          operation: 'text-to-video',
          input: {
            prompt: 'Fog over pine forest.',
            resolution: '480p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      await workUntilJob(engine, ws, job2.id, (j) => j.status === 'running');
      // Next poll captures outputs into mr_output_receipts, then crashes before applyProviderResult commits.
      const applySpy = vi
        .spyOn(engine, 'applyProviderResult')
        .mockRejectedValueOnce(new Error('Simulated worker crash after captureOutputs.'));
      await engine.workOnce();
      applySpy.mockRestore();

      // Job is still 'running' while a durable mr_output_receipts row exists
      expect((await engine.getJob(ws, job2.id))?.status).toBe('running');
      expect(
        (
          await engine.pool.query(
            'SELECT count(*)::int AS n FROM mr_output_receipts WHERE job_id=$1',
            [job2.id],
          )
        ).rows[0].n,
      ).toBe(1);

      // Recovery (reconcileCapturedCompletion + recoverDeliveryOnce) makes output available
      // while keeping billing_poll_pending=true and settled_micros=null (never list-tariff 125_000!)
      await workUntilJob(
        engine,
        ws,
        job2.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      const afterRecovery = (
        await engine.pool.query(
          'SELECT settled_micros,upstream_cost_micros,billing_poll_pending FROM mr_jobs WHERE id=$1',
          [job2.id],
        )
      ).rows[0];
      expect(afterRecovery).toEqual({
        settled_micros: null,
        upstream_cost_micros: null,
        billing_poll_pending: true,
      });

      // Simulate X-Fal-Store-IO: 0 queue result expiry (404 on /status and queue result):
      // terminal billing_poll_pending follow-up MUST use pollBilling() and settle exact nano-USD without re-reading output!
      expireQueueResults = true;
      indexedCosts.set('fal-default-2', 82_000_000);
      await engine.pool.query(
        "UPDATE mr_jobs SET next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [job2.id],
      );
      await workUntilJob(engine, ws, job2.id, (j) => j.settledMicros !== null);
      expect(queueReadsAfterExpiry).toEqual([]);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text,billing_poll_pending FROM mr_jobs WHERE id=$1',
            [job2.id],
          )
        ).rows[0],
      ).toEqual({
        settled_micros: '125000',
        upstream_cost_micros: '82000',
        billing_poll_pending: false,
      });
    } finally {
      await engine.close();
      await isolated.close();
    }
  });

  it('settles BFL image and missing-cost video routes via published tariff on verified delivery while flooring reported video cost', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'bfl_opaque_image');
    const bflImage = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-image')!;
    const bflKlein = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-klein')!;
    const bflVideo = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-video')!;
    let seq = 0;
    const taskMeta = new Map<string, { kind: 'image' | 'video'; cost?: number }>();
    const bfl = createBflAdapter({
      env: { BFL_API_KEY: 'fixture-bfl-key' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          seq += 1;
          const id = `bfl-task-${seq}`;
          const isVideo = u.endsWith('/flux-3-video');
          taskMeta.set(id, {
            kind: isVideo ? 'video' : 'image',
            ...(isVideo && seq === 3 ? { cost: 40 } : {}),
          });
          return Response.json({ id, polling_url: `https://api.bfl.ai/v1/get_result?id=${id}` });
        }
        const id = new URL(u).searchParams.get('id') ?? '';
        const meta = taskMeta.get(id)!;
        if (meta.kind === 'video') {
          return Response.json({
            status: 'Ready',
            ...(meta.cost !== undefined ? { cost: meta.cost } : {}),
            result: { sample: `https://cdn.example.com/${id}.mp4` },
          });
        }
        // Live BFL image polls omit `cost`
        return Response.json({
          status: 'Ready',
          result: { sample: `https://cdn.example.com/${id}.png` },
        });
      },
    });
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        delivery: {
          maxAttempts: 1,
          download: async (source) =>
            privateInputBytesFixture(source.mediaType === 'video/mp4' ? 'video/mp4' : 'image/png')
              .bytes,
        },
        adapters: [bfl],
      }),
    );
    const app = await buildApp({
      engine,
      workspaceId: 'operator-ws',
      apiToken: 'operator-bootstrap-token',
    });
    try {
      await engine.initialize();
      const ws = `bfl-ws-${randomUUID()}`;
      await engine.ensureWorkspace('operator-ws');
      await engine.ensureWorkspace(ws, 2_000_000);

      // 1. BFL FLUX 3 Image (768sq) settles immediately at 41_000 with upstream_cost_micros = null
      const imageJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'bfl-img-1',
        input: {
          modelId: bflImage.modelId,
          routeId: bflImage.id,
          operation: 'text-to-image',
          input: { prompt: 'Glass sphere.', resolution: '768sq' },
        },
      });
      await workUntilJob(
        engine,
        ws,
        imageJob.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(await engine.getJob(ws, imageJob.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        settledMicros: 41_000,
      });
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [imageJob.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '41000', upstream_cost_micros: null });

      // 2. BFL FLUX 3 Klein (768sq) settles immediately at 8_000 with upstream_cost_micros = null
      const kleinJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'bfl-klein-1',
        input: {
          modelId: bflKlein.modelId,
          routeId: bflKlein.id,
          operation: 'text-to-image',
          input: { prompt: 'Paper crane.', resolution: '768sq' },
        },
      });
      await workUntilJob(
        engine,
        ws,
        kleinJob.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(await engine.getJob(ws, kleinJob.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        settledMicros: 8_000,
      });
      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' })).map(
          (item) => item.id,
        ),
      ).toEqual([imageJob.id, kleinJob.id]);

      // Operator records BFL supplier invoice cost for imageJob without changing customer balance
      const recordRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${imageJob.id}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'record-supplier-cost',
          reference: 'bfl-invoice-1',
          note: 'Confirmed 4.1 BFL credits billed for FLUX 3 Image 768sq.',
          evidenceUrl: 'https://api.bfl.ai/billing/usage/bfl-task-1',
          billedCostMicros: 41_000,
        },
      });
      expect(recordRes.statusCode, recordRes.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [imageJob.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '41000', upstream_cost_micros: '41000' });

      // 3. BFL FLUX 3 Video with discounted get_result.cost = 40 settles customer at 750_000 list tariff
      // while recording actual 400_000 supplier cost privately in upstream_cost_micros
      const videoExact = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'bfl-vid-exact',
        input: {
          modelId: bflVideo.modelId,
          routeId: bflVideo.id,
          operation: 'text-to-video',
          input: { prompt: 'Ocean tide.', resolution: '720p', duration: 5 },
        },
      });
      await workUntilJob(
        engine,
        ws,
        videoExact.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [videoExact.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '750000', upstream_cost_micros: '400000' });

      // 4. BFL FLUX 3 Video omitting cost falls back to published tariff on verified delivery
      const videoMissingCost = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'bfl-vid-nocost',
        input: {
          modelId: bflVideo.modelId,
          routeId: bflVideo.id,
          operation: 'text-to-video',
          input: { prompt: 'Mountain fog.', resolution: '720p', duration: 5 },
        },
      });
      await workUntilJob(
        engine,
        ws,
        videoMissingCost.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(await engine.getJob(ws, videoMissingCost.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        settledMicros: 750_000,
      });
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [videoMissingCost.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '750000', upstream_cost_micros: null });
      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'customer-hold' })).map(
          (item) => item.id,
        ),
      ).toEqual([]);
      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' }))
          .map((item) => item.id)
          .sort(),
      ).toEqual([kleinJob.id, videoMissingCost.id].sort());
    } finally {
      await app.close();
      await engine.close();
      await isolated.close();
    }
  });

  it('never discloses private provider discounts across GET /v1/generations, GET /v1/ledger, GET /v1/ledger/export, or billing.settled webhooks', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'discount_nondisclosure');
    const falRoute = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fixture-key', FAL_BILLING_KEY: 'fixture-billing-key' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') return Response.json({ request_id: 'fal-disc-req-1' });
        if (u.includes('billing-events')) {
          // Simulates a 30% private fal enterprise discount: $0.125 subtotal, $0.0875 net total
          return Response.json({
            billing_events: [
              {
                request_id: 'fal-disc-req-1',
                cost_subtotal: 0.125,
                cost_discount: 0.0375,
                cost_total: 0.0875,
                cost_estimate_nano_usd: 87_500_000,
              },
            ],
            has_more: false,
            next_cursor: null,
          });
        }
        if (u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
        return Response.json({ video: { url: 'https://v3b.fal.media/files/b/fixture/out.mp4' } });
      },
    });
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        delivery: {
          maxAttempts: 1,
          download: async () => privateInputBytesFixture('video/mp4').bytes,
        },
        adapters: [fal],
      }),
    );
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      app = await buildApp({
        engine,
        workspaceId: 'operator-ws',
        apiToken: 'operator-bootstrap-token',
      });
      await engine.initialize();
      const ws = `disc-ws-${randomUUID()}`;
      await engine.ensureWorkspace(ws, 1_000_000);
      const userKey = await new AccountGovernanceStore(engine.pool).createKey(
        { workspaceId: ws, bootstrap: true, scopes: ['read', 'generate', 'keys:write'] },
        { name: 'customer-key', scopes: ['read', 'generate'] },
      );

      const submitRes = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: {
          authorization: `Bearer ${userKey.token}`,
          'idempotency-key': 'disc-nondisclosure-1',
        },
        payload: {
          modelId: falRoute.modelId,
          routeId: falRoute.id,
          operation: 'text-to-video',
          input: {
            prompt: 'Lanterns drifting on a quiet river.',
            resolution: '480p',
            duration: 5,
            aspectRatio: '16:9',
          },
        },
      });
      expect(submitRes.statusCode, submitRes.body).toBe(202);
      const jobId = submitRes.json().id as string;

      await workUntilJob(engine, ws, jobId, (j) => j.settledMicros !== null);

      // Private DB keeps exact discounted supplier cost and internal ledger details for 031.sql / accounting
      const dbJob = (
        await engine.pool.query(
          'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
          [jobId],
        )
      ).rows[0];
      expect(dbJob).toEqual({ settled_micros: '125000', upstream_cost_micros: '87500' });
      const dbLedger = (
        await engine.pool.query(
          "SELECT details FROM mr_ledger WHERE workspace_id=$1 AND job_id=$2 AND kind='settle'",
          [ws, jobId],
        )
      ).rows[0];
      expect(dbLedger.details).toMatchObject({ upstreamCostMicros: 87_500, billing: 'managed' });

      // 1. Customer job read shows public list price (125_000) and never discloses 87_500
      const jobRes = await app.inject({
        url: `/v1/generations/${jobId}`,
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(jobRes.statusCode).toBe(200);
      expect(jobRes.json()).toMatchObject({ settledMicros: 125_000 });
      expect(jobRes.body).not.toContain('87500');
      expect(jobRes.body).not.toContain('upstreamCostMicros');

      // 2. GET /v1/ledger strips upstreamCostMicros, operatorOverrunMicros, and supplierReconciliationPending
      const ledgerRes = await app.inject({
        url: '/v1/ledger',
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(ledgerRes.statusCode).toBe(200);
      const settleEntry = ledgerRes
        .json()
        .data.find((entry: Record<string, unknown>) => entry.kind === 'settle');
      expect(settleEntry.amount_micros).toBe('125000');
      expect(settleEntry.details).toEqual({ billing: 'managed' });
      expect(ledgerRes.body).not.toContain('87500');
      expect(ledgerRes.body).not.toContain('upstreamCostMicros');
      expect(ledgerRes.body).not.toContain('operatorOverrunMicros');
      expect(ledgerRes.body).not.toContain('supplierReconciliationPending');

      // 3. GET /v1/ledger/export (both JSON and CSV) strips private supplier fields
      const exportJson = await app.inject({
        url: '/v1/ledger/export?format=json',
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(exportJson.statusCode).toBe(200);
      expect(exportJson.body).not.toContain('87500');
      expect(exportJson.body).not.toContain('upstreamCostMicros');

      const exportCsv = await app.inject({
        url: '/v1/ledger/export?format=csv',
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(exportCsv.statusCode).toBe(200);
      expect(exportCsv.body).not.toContain('87500');
      expect(exportCsv.body).not.toContain('upstreamCostMicros');

      // 4. Outbound billing.settled webhook excludes upstreamCostMicros and supplierReconciliationPending
      const settledEvent = (
        await engine.pool.query(
          "SELECT data FROM mr_events WHERE workspace_id=$1 AND type='billing.settled'",
          [ws],
        )
      ).rows[0];
      expect(settledEvent.data).toEqual({
        jobId,
        chargedMicros: 125_000,
        billing: 'managed',
      });
      expect(JSON.stringify(settledEvent.data)).not.toContain('87500');
      expect(JSON.stringify(settledEvent.data)).not.toContain('upstreamCostMicros');
    } finally {
      try {
        await app?.close();
      } finally {
        try {
          await engine.close();
        } finally {
          await isolated.close();
        }
      }
    }
  });

  it('auto-settles Kling prepaid unit-pack jobs at public list price with optional record-supplier-cost, and supports separate private supplierCostMicros on manual settle/resolve', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'kling_unit_supplier');
    const klingRoute = catalog.routes.find(
      (r) => r.id === 'kling-ap-southeast-1/kling-kling-4.0-flash',
    )!;
    let seq = 0;
    let failUnitDownload = false;
    const kling = createKlingAdapter({
      env: { KLING_API_KEY: 'fixture-kling-key' },
      fetch: async (url, init) => {
        if (init?.method === 'POST') {
          seq += 1;
          return Response.json({ code: 0, data: { id: `kling-unit-${seq}` } });
        }
        const taskId = new URL(String(url)).searchParams.get('task_ids') ?? '';
        if (taskId === 'kling-unit-2' || taskId === 'kling-unit-7') {
          // Simulate failed unit-pack tasks requiring manual operator settle
          return Response.json({
            code: 0,
            data: [
              {
                id: taskId,
                status: 'failed',
                billing: [{ charge_type: 'unit', amount: '1.8', package_type: 'video' }],
              },
            ],
          });
        }
        if (taskId === 'kling-unit-3' || taskId === 'kling-unit-5' || taskId === 'kling-unit-6') {
          // Simulate stuck tasks requiring manual operator resolve
          return Response.json({
            code: 0,
            data: [{ id: taskId, status: 'processing' }],
          });
        }
        return Response.json({
          code: 0,
          data: [
            {
              id: taskId,
              status: 'succeeded',
              outputs: [{ type: 'video', url: `https://cdn.klingai.com/out/${taskId}.mp4` }],
              usage: { output_duration: '3' },
              billing: [{ charge_type: 'unit', amount: '1.8', package_type: 'video' }],
            },
          ],
        });
      },
    });
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage: privateStorageFixture(),
        pollIntervalMs: 0,
        delivery: {
          maxAttempts: 1,
          download: async () => {
            if (failUnitDownload) throw new Error('Synthetic Kling CDN download failure.');
            return privateInputBytesFixture('video/mp4').bytes;
          },
        },
        adapters: [kling],
      }),
    );
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      app = await buildApp({
        engine,
        workspaceId: 'operator-ws',
        apiToken: 'operator-bootstrap-token',
      });
      await engine.initialize();
      const ws = `kling-unit-ws-${randomUUID()}`;
      await engine.ensureWorkspace('operator-ws');
      await engine.ensureWorkspace(ws, 2_000_000);
      const userKey = await new AccountGovernanceStore(engine.pool).createKey(
        { workspaceId: ws, bootstrap: true, scopes: ['read', 'generate', 'keys:write'] },
        { name: 'customer-key', scopes: ['read', 'generate'] },
      );
      const basePayload = {
        modelId: klingRoute.modelId,
        routeId: klingRoute.id,
        operation: 'text-to-video',
        input: {
          prompt: 'Morning mist over cedar hills.',
          resolution: '720p',
          duration: 3,
          aspectRatio: '16:9',
        },
      };

      // 1. Succeeded Kling prepaid unit-pack job auto-settles customer at 282_000 list tariff
      //    and queues in supplier-cost (not customer-hold) with upstream_cost_micros = null
      const okSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-1' },
        payload: basePayload,
      });
      expect(okSubmit.statusCode, okSubmit.body).toBe(202);
      const okJobId = okSubmit.json().id as string;
      await workUntilJob(engine, ws, okJobId, (j) => j.settledMicros !== null);

      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [okJobId],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '282000', upstream_cost_micros: null });
      expect(
        await engine.pendingReconciliations({ workspaceId: ws, kind: 'customer-hold' }),
      ).toEqual([]);
      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' })).map(
          (i) => i.id,
        ),
      ).toEqual([okJobId]);

      // Operator optionally logs discounted unit-pack cost (190_000) via record-supplier-cost
      const recordRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${okJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'record-supplier-cost',
          reference: 'kling-pack-inv-1',
          note: 'Recorded discounted Kling prepaid unit-pack cost ($0.190 USD).',
          evidenceUrl: 'https://kling.ai/console/billing/pack-1',
          billedCostMicros: 190_000,
        },
      });
      expect(recordRes.statusCode, recordRes.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [okJobId],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '282000', upstream_cost_micros: '190000' });

      // 2. Failed Kling unit-pack job stays held until manual operator settle with separate private supplierCostMicros
      const failSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-2' },
        payload: basePayload,
      });
      expect(failSubmit.statusCode, failSubmit.body).toBe(202);
      const failJobId = failSubmit.json().id as string;
      await workUntilJob(engine, ws, failJobId, (j) => j.status === 'failed');
      expect((await engine.getJob(ws, failJobId))?.settledMicros).toBeNull();

      // Reject supplierCostMicros on unsupported actions (e.g. record-supplier-cost)
      const invalidAction = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${okJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'record-supplier-cost',
          reference: 'kling-bad-supplier-field',
          note: 'Attempt passing supplierCostMicros on record-supplier-cost.',
          evidenceUrl: 'https://kling.ai/console/billing/pack-1',
          billedCostMicros: 190_000,
          supplierCostMicros: 180_000,
        },
      });
      expect(invalidAction.statusCode).toBe(400);

      // Manual settle: customer charged list price 282_000 while private supplier cost is 190_000
      const manualSettle = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${failJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'settle',
          reference: 'kling-manual-settle-2',
          note: 'Settled failed task at public tariff with discounted unit-pack COGS.',
          evidenceUrl: 'https://kling.ai/console/billing/task-2',
          costBasis: 'operator-audited',
          billedCostMicros: 282_000,
          supplierCostMicros: 190_000,
        },
      });
      expect(manualSettle.statusCode, manualSettle.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [failJobId],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '282000', upstream_cost_micros: '190000' });

      // 3. Stuck job resolved via manual resolve with separate private supplierCostMicros (0 customer refund, 150_000 absorbed supplier cost)
      const stuckSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-3' },
        payload: basePayload,
      });
      expect(stuckSubmit.statusCode, stuckSubmit.body).toBe(202);
      const stuckJobId = stuckSubmit.json().id as string;
      await workUntilJob(engine, ws, stuckJobId, (j) => j.status === 'running');

      const manualResolve = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${stuckJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'resolve',
          terminalStatus: 'failed',
          reference: 'kling-manual-resolve-3',
          note: 'Refunded customer $0 while absorbing discounted supplier cost privately.',
          evidenceUrl: 'https://kling.ai/console/billing/task-3',
          costBasis: 'operator-audited',
          billedCostMicros: 0,
          supplierCostMicros: 150_000,
        },
      });
      expect(manualResolve.statusCode, manualResolve.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT status,settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [stuckJobId],
          )
        ).rows[0],
      ).toEqual({ status: 'failed', settled_micros: '0', upstream_cost_micros: '150000' });

      // 4. Succeeded Kling unit-pack job whose output download FAILS must remain unsettled (never charge undelivered)
      failUnitDownload = true;
      const undeliveredSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-4' },
        payload: basePayload,
      });
      expect(undeliveredSubmit.statusCode, undeliveredSubmit.body).toBe(202);
      const undeliveredJobId = undeliveredSubmit.json().id as string;
      await workUntilJob(
        engine,
        ws,
        undeliveredJobId,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'failed',
      );
      failUnitDownload = false;
      expect(await engine.getJob(ws, undeliveredJobId)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'failed',
        settledMicros: null,
      });
      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'customer-hold' })).map(
          (i) => i.id,
        ),
      ).toEqual([undeliveredJobId]);
      expect(
        await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' }),
      ).toEqual([]);

      // Manual settle with explicit supplierCostMicros: null settles customer at list price now
      // while leaving upstream_cost_micros null so record-supplier-cost can be applied later
      const deferredSupplierSettle = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${undeliveredJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'settle',
          reference: 'kling-manual-settle-deferred-4',
          note: 'Settled customer at public tariff while awaiting Kling monthly invoice.',
          evidenceUrl: 'https://kling.ai/console/billing/task-4',
          costBasis: 'operator-audited',
          billedCostMicros: 282_000,
          supplierCostMicros: null,
        },
      });
      expect(deferredSupplierSettle.statusCode, deferredSupplierSettle.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros FROM mr_jobs WHERE id=$1',
            [undeliveredJobId],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '282000', upstream_cost_micros: null });
      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' })).map(
          (i) => i.id,
        ),
      ).toEqual([undeliveredJobId]);
      const laterSupplierCost = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${undeliveredJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'record-supplier-cost',
          reference: 'kling-pack-inv-4',
          note: 'Recorded discounted Kling unit-pack invoice cost after customer settlement.',
          evidenceUrl: 'https://kling.ai/console/billing/pack-4',
          billedCostMicros: 185_000,
        },
      });
      expect(laterSupplierCost.statusCode, laterSupplierCost.body).toBe(200);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [undeliveredJobId],
          )
        ).rows[0],
      ).toEqual({ settled_micros: '282000', upstream_cost_micros: '185000' });

      // 5. Deferred supplierCostMicros: null on resolve->failed, resolve->cancelled, and settle on already-failed
      //    remains discoverable in pendingReconciliations(kind='supplier-cost') until record-supplier-cost completes
      const resolveFailedSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-5' },
        payload: basePayload,
      });
      expect(resolveFailedSubmit.statusCode, resolveFailedSubmit.body).toBe(202);
      const resolveFailedJobId = resolveFailedSubmit.json().id as string;
      await workUntilJob(engine, ws, resolveFailedJobId, (j) => j.status === 'running');
      const resolveFailedRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${resolveFailedJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'resolve',
          terminalStatus: 'failed',
          reference: 'kling-resolve-failed-deferred-5',
          note: 'Resolved failed task to $0 customer refund while awaiting monthly supplier invoice.',
          evidenceUrl: 'https://kling.ai/console/billing/task-5',
          costBasis: 'operator-audited',
          billedCostMicros: 0,
          supplierCostMicros: null,
        },
      });
      expect(resolveFailedRes.statusCode, resolveFailedRes.body).toBe(200);

      const resolveCancelledSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-6' },
        payload: basePayload,
      });
      expect(resolveCancelledSubmit.statusCode, resolveCancelledSubmit.body).toBe(202);
      const resolveCancelledJobId = resolveCancelledSubmit.json().id as string;
      await workUntilJob(engine, ws, resolveCancelledJobId, (j) => j.status === 'running');
      const resolveCancelledRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${resolveCancelledJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'resolve',
          terminalStatus: 'cancelled',
          reference: 'kling-resolve-cancelled-deferred-6',
          note: 'Resolved cancelled task to $0 customer refund while awaiting monthly supplier invoice.',
          evidenceUrl: 'https://kling.ai/console/billing/task-6',
          costBasis: 'operator-audited',
          billedCostMicros: 0,
          supplierCostMicros: null,
        },
      });
      expect(resolveCancelledRes.statusCode, resolveCancelledRes.body).toBe(200);

      const settledFailedSubmit = await app.inject({
        method: 'POST',
        url: '/v1/generations',
        headers: { authorization: `Bearer ${userKey.token}`, 'idempotency-key': 'kling-u-7' },
        payload: basePayload,
      });
      expect(settledFailedSubmit.statusCode, settledFailedSubmit.body).toBe(202);
      const settledFailedJobId = settledFailedSubmit.json().id as string;
      await workUntilJob(engine, ws, settledFailedJobId, (j) => j.status === 'failed');
      const settleFailedDeferredRes = await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/generations/${settledFailedJobId}/reconcile`,
        headers: { authorization: 'Bearer operator-bootstrap-token' },
        payload: {
          action: 'settle',
          reference: 'kling-settle-failed-deferred-7',
          note: 'Settled already-failed task to $0 customer refund while awaiting supplier invoice.',
          evidenceUrl: 'https://kling.ai/console/billing/task-7',
          costBasis: 'operator-audited',
          billedCostMicros: 0,
          supplierCostMicros: null,
        },
      });
      expect(settleFailedDeferredRes.statusCode, settleFailedDeferredRes.body).toBe(200);

      expect(
        (await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' }))
          .map((i) => ({ id: i.id, status: i.status, pendingKind: i.pendingKind }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      ).toEqual(
        [
          { id: resolveFailedJobId, status: 'failed', pendingKind: 'supplier-cost' },
          { id: resolveCancelledJobId, status: 'cancelled', pendingKind: 'supplier-cost' },
          { id: settledFailedJobId, status: 'failed', pendingKind: 'supplier-cost' },
        ].sort((a, b) => a.id.localeCompare(b.id)),
      );

      for (const [idx, targetId, cost] of [
        ['5', resolveFailedJobId, 140_000],
        ['6', resolveCancelledJobId, 110_000],
        ['7', settledFailedJobId, 95_000],
      ] as const) {
        const rec = await app.inject({
          method: 'POST',
          url: `/v1/workspaces/${ws}/generations/${targetId}/reconcile`,
          headers: { authorization: 'Bearer operator-bootstrap-token' },
          payload: {
            action: 'record-supplier-cost',
            reference: `kling-pack-inv-${idx}`,
            note: 'Recorded deferred supplier invoice cost for resolved/failed unit-pack job.',
            evidenceUrl: `https://kling.ai/console/billing/pack-${idx}`,
            billedCostMicros: cost,
          },
        });
        expect(rec.statusCode, rec.body).toBe(200);
      }
      expect(
        await engine.pendingReconciliations({ workspaceId: ws, kind: 'supplier-cost' }),
      ).toEqual([]);

      // Customer ledger, export, and webhooks NEVER disclose private supplier costs
      const ledgerRes = await app.inject({
        url: '/v1/ledger',
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(ledgerRes.statusCode).toBe(200);
      for (const secretCost of ['190000', '150000', '185000', '140000', '110000', '95000']) {
        expect(ledgerRes.body).not.toContain(secretCost);
      }
      expect(ledgerRes.body).not.toContain('upstreamCostMicros');

      const csvRes = await app.inject({
        url: '/v1/ledger/export?format=csv',
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(csvRes.statusCode).toBe(200);
      for (const secretCost of ['190000', '150000', '185000', '140000', '110000', '95000']) {
        expect(csvRes.body).not.toContain(secretCost);
      }

      const events = (
        await engine.pool.query(
          "SELECT data FROM mr_events WHERE workspace_id=$1 AND type='billing.settled'",
          [ws],
        )
      ).rows;
      expect(events).toHaveLength(7);
      for (const secretCost of ['190000', '150000', '185000', '140000', '110000', '95000']) {
        expect(JSON.stringify(events)).not.toContain(secretCost);
      }
      expect(JSON.stringify(events)).not.toContain('upstreamCostMicros');
    } finally {
      try {
        await app?.close();
      } finally {
        try {
          await engine.close();
        } finally {
          await isolated.close();
        }
      }
    }
  });

  it('settles succeeded delivered jobs at listed price when usage is missing/ambiguous or deferred billing times out, while preserving failure/delivery/relief guards', async () => {
    const googleRoute = catalog.routes.find(
      (r) => r.adapter === 'google' && r.upstreamModelId === 'gemini-nano-banana-2.1',
    )!;
    const falTurbo = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;
    const pikaRoute = catalog.routes.find((r) => r.id === 'pika-undisclosed/pika-h3-flex')!;
    const bflVideo = catalog.routes.find((r) => r.id === 'bfl-undisclosed/bfl-flux-3-video')!;

    // Unit verification of listedPriceFallbackQuote across fixed-tariff, token-quoted, BYOK, and synthetic fixture routes
    const googleInput: GenerateInput = {
      modelId: googleRoute.modelId,
      routeId: googleRoute.id,
      operation: 'text-to-image',
      input: { prompt: 'Sunlit cedar desk.', resolution: '1K', aspectRatio: '1:1' },
    };
    const expectedGoogleQuote = boundedTokenEstimate(googleRoute, googleInput)!.estimatedCostMicros;
    expect(listedPriceFallbackQuote(googleRoute, googleInput)).toEqual({
      kind: 'listed-quote',
      amountMicros: expectedGoogleQuote,
    });
    expect(
      listedPriceFallbackQuote(bflVideo, {
        modelId: bflVideo.modelId,
        routeId: bflVideo.id,
        operation: 'text-to-video',
        input: { prompt: 'Ocean tide.', resolution: '720p', duration: 5 },
      }),
    ).toMatchObject({ kind: 'published-tariff', amountMicros: 750_000 });
    expect(
      listedPriceFallbackQuote(
        { ...bflVideo, adapter: 'fixture' as typeof bflVideo.adapter },
        {
          modelId: bflVideo.modelId,
          routeId: bflVideo.id,
          operation: 'text-to-video',
          input: { prompt: 'Ocean tide.', resolution: '720p', duration: 5 },
        },
      ),
    ).toBeNull();
    expect(listedPriceFallbackQuote(googleRoute, { ...googleInput, billing: 'byok' })).toBeNull();

    const isolated = await isolatedEngineDatabase(databaseUrl!, 'listed_price_fb');
    const storage = privateStorageFixture();
    const pngBase64 = privateInputBytesFixture('image/png').bytes.toString('base64');
    let googleSeq = 0;
    let falSeq = 0;
    let pikaSeq = 0;
    let failFalDownload = false;
    let falPersistReqId: string | null = null;
    let falPersistIndexed = false;
    const falForbiddenReqIds = new Set<string>();

    const google = createGoogleImageAdapter({
      env: { GEMINI_API_KEY: 'fixture-google-key' },
      storeOutput: (input) => storage.putOutput(input),
      fetch: async (_url, init) => {
        if (init?.method === 'POST') {
          googleSeq += 1;
          return Response.json({ id: `google-inter-${googleSeq}` });
        }
        // Ambiguous usage (cached tokens > 0) causes observedGoogleImageCostMicros to return null
        return Response.json({
          status: 'completed',
          usage: {
            total_input_tokens: 100,
            total_cached_tokens: 5,
            total_output_tokens: 1120,
            total_thought_tokens: 0,
          },
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'image', mime_type: 'image/png', data: pngBase64 }],
            },
          ],
        });
      },
    });
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fixture-fal-key', FAL_BILLING_KEY: 'fixture-billing-key' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          falSeq += 1;
          const reqId = `fal-fb-${falSeq}`;
          const body =
            typeof init.body === 'string' ? (JSON.parse(init.body) as { prompt?: string }) : {};
          if (body.prompt === 'Revoked billing key.') falForbiddenReqIds.add(reqId);
          if (body.prompt === 'Persist retry billing.') falPersistReqId = reqId;
          return Response.json({ request_id: reqId });
        }
        if (u.includes('billing-events')) {
          const reqId = new URL(u).searchParams.get('request_id');
          // Revoked billing key simulates a 403 error on pollBilling
          if (reqId && falForbiddenReqIds.has(reqId)) {
            return new Response('Forbidden', { status: 403 });
          }
          // Persist retry simulates an exact billing event that indexes later and whose first DB persist fails
          if (reqId && reqId === falPersistReqId && falPersistIndexed) {
            return Response.json({
              billing_events: [
                {
                  request_id: reqId,
                  cost_subtotal: '0.125',
                  cost_estimate_nano_usd: 82_000_000,
                },
              ],
              has_more: false,
              next_cursor: null,
            });
          }
          // All other fal-fb-* submissions simulate billing events never indexing
          return Response.json({ billing_events: [], has_more: false, next_cursor: null });
        }
        if (u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
        return Response.json({
          video: { url: `https://v3b.fal.media/files/b/fixture/${falSeq}.mp4` },
        });
      },
    });
    const pika = createPikaAdapter({
      env: { PIKA_API_KEY: 'fixture-pika-key' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          pikaSeq += 1;
          return Response.json({ id: `pika-fb-${pikaSeq}` });
        }
        if (u.includes('pika-fb-2')) {
          return Response.json({
            id: 'pika-fb-2',
            status: 'failed',
            billing: { state: 'pending' },
          });
        }
        return Response.json({
          id: 'pika-fb-1',
          status: 'completed',
          billing: { state: 'pending' },
          output: { video: { url: 'https://cdn.example.com/pika-fb-1.mp4' } },
        });
      },
    });
    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage,
        pollIntervalMs: 0,
        adapters: [google, fal, pika],
        delivery: {
          maxAttempts: 1,
          download: async (source) => {
            if (failFalDownload) throw new Error('Synthetic fal CDN failure.');
            return privateInputBytesFixture(
              source.mediaType === 'image/png' ? 'image/png' : 'video/mp4',
            ).bytes;
          },
        },
      }),
    );
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      app = await buildApp({ engine, installationToken: 'operator-bootstrap-token' });
      await engine.initialize();
      const ws = 'ws_listed_price_fb';
      await engine.ensureWorkspace(ws, 10_000_000);
      const userKey = await new AccountGovernanceStore(engine.pool).createKey(
        { workspaceId: ws, bootstrap: true, scopes: [...keyScopes] },
        { name: 'user-key', scopes: ['read', 'generate'] },
      );

      // 1. Token-billed Google Nano Banana with ambiguous usage settles immediately at bounded listed quote
      const googleJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'google-ambiguous-usage',
        input: googleInput,
      });
      await workUntilJob(
        engine,
        ws,
        googleJob.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(await engine.getJob(ws, googleJob.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        settledMicros: expectedGoogleQuote,
      });
      expect(
        (
          await engine.pool.query(
            "SELECT settled_micros::text,upstream_cost_micros,details FROM mr_jobs j JOIN mr_ledger l ON l.job_id=j.id AND l.kind='settle' WHERE j.id=$1",
            [googleJob.id],
          )
        ).rows[0],
      ).toMatchObject({
        settled_micros: String(expectedGoogleQuote),
        upstream_cost_micros: null,
        details: {
          settlementBasis: 'verified-delivery-listed-quote',
          supplierReconciliationPending: true,
        },
      });

      // 2. fal with FAL_BILLING_KEY returning empty billing events stays pending within 10m grace window,
      // then auto-settles at listed tariff (125_000) once completed_at is past 10m
      const falInput: GenerateInput = {
        modelId: falTurbo.modelId,
        routeId: falTurbo.id,
        operation: 'text-to-video',
        input: {
          prompt: 'Mist over canyon.',
          resolution: '480p',
          duration: 5,
          aspectRatio: '16:9',
        },
      };
      const falEmpty = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-empty-timeout',
        input: falInput,
      });
      await workUntilJob(
        engine,
        ws,
        falEmpty.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros,billing_poll_pending FROM mr_jobs WHERE id=$1',
            [falEmpty.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: null, billing_poll_pending: true });

      // Backdate completed_at past the 10-minute grace window and make poll due
      await engine.pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '11 minutes',next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [falEmpty.id],
      );
      await workUntilJob(engine, ws, falEmpty.id, (j) => j.settledMicros !== null);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros,billing_poll_pending FROM mr_jobs WHERE id=$1',
            [falEmpty.id],
          )
        ).rows[0],
      ).toEqual({
        settled_micros: '125000',
        upstream_cost_micros: null,
        billing_poll_pending: false,
      });

      // 3. fal with revoked billing key (HTTP 403 error on pollBilling) also auto-settles past grace window
      // and clears transient status_unavailable error
      const falErr = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-403-timeout',
        input: { ...falInput, input: { ...falInput.input, prompt: 'Revoked billing key.' } },
      });
      await workUntilJob(
        engine,
        ws,
        falErr.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      // Trigger one 403 error within grace window (should stay pending and record transient error)
      await engine.pool.query(
        "UPDATE mr_jobs SET next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [falErr.id],
      );
      await engine.workOnce();
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros,billing_poll_pending FROM mr_jobs WHERE id=$1',
            [falErr.id],
          )
        ).rows[0],
      ).toEqual({ settled_micros: null, billing_poll_pending: true });
      // Past grace window, 403 triggers listed-price settlement and clears transient error
      await engine.pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '11 minutes',next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [falErr.id],
      );
      await workUntilJob(engine, ws, falErr.id, (j) => j.settledMicros !== null);
      expect(await engine.getJob(ws, falErr.id)).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        settledMicros: 125_000,
        error: null,
      });

      // 4. Pika stuck in billing.state='pending' auto-settles at listed tariff past grace window,
      // while a failed Pika job with pending billing MUST remain held (never charge customer for failure)
      const pikaInput: GenerateInput = {
        modelId: pikaRoute.modelId,
        routeId: pikaRoute.id,
        operation: 'text-to-video',
        input: { prompt: 'Lantern light.', resolution: '768p', duration: 5, aspectRatio: '16:9' },
      };
      const pikaOk = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'pika-pending-timeout',
        input: pikaInput,
      });
      await workUntilJob(
        engine,
        ws,
        pikaOk.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      expect((await engine.getJob(ws, pikaOk.id))?.settledMicros).toBeNull();
      await engine.pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '11 minutes',next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [pikaOk.id],
      );
      await workUntilJob(engine, ws, pikaOk.id, (j) => j.settledMicros !== null);
      const expectedPikaList = listedPriceFallbackQuote(pikaRoute, pikaInput)!.amountMicros;
      expect((await engine.getJob(ws, pikaOk.id))?.settledMicros).toBe(expectedPikaList);

      const pikaFailed = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'pika-failed-pending',
        input: pikaInput,
      });
      await workUntilJob(engine, ws, pikaFailed.id, (j) => j.status === 'failed');
      await engine.pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '11 minutes',next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [pikaFailed.id],
      );
      await engine.workOnce();
      expect((await engine.getJob(ws, pikaFailed.id))?.settledMicros).toBeNull();

      // 5. Undelivered succeeded job MUST NOT settle at listed price even past grace window
      failFalDownload = true;
      const falUndelivered = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-undelivered-guard',
        input: falInput,
      });
      await workUntilJob(
        engine,
        ws,
        falUndelivered.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'failed',
      );
      failFalDownload = false;
      await engine.pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '11 minutes',next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [falUndelivered.id],
      );
      await engine.workOnce();
      expect((await engine.getJob(ws, falUndelivered.id))?.settledMicros).toBeNull();

      // 6. A DB persistence failure in applyProviderResult after a successful billing read
      // must reschedule instead of running listed-price fallback without supplier cost
      const falPersistFail = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-persist-retry',
        input: { ...falInput, input: { ...falInput.input, prompt: 'Persist retry billing.' } },
      });
      await workUntilJob(
        engine,
        ws,
        falPersistFail.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      falPersistIndexed = true;
      await engine.pool.query(
        "UPDATE mr_jobs SET completed_at=now()-interval '11 minutes',next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [falPersistFail.id],
      );
      const persistSpy = vi
        .spyOn(engine, 'applyProviderResult')
        .mockRejectedValueOnce(new Error('Transient DB write failure.'));
      await engine.workOnce();
      persistSpy.mockRestore();
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros,upstream_cost_micros,billing_poll_pending FROM mr_jobs WHERE id=$1',
            [falPersistFail.id],
          )
        ).rows[0],
      ).toEqual({
        settled_micros: null,
        upstream_cost_micros: null,
        billing_poll_pending: true,
      });
      await engine.pool.query(
        "UPDATE mr_jobs SET next_poll_at=clock_timestamp()-interval '1 second' WHERE id=$1",
        [falPersistFail.id],
      );
      await workUntilJob(engine, ws, falPersistFail.id, (j) => j.settledMicros !== null);
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text,upstream_cost_micros::text,billing_poll_pending FROM mr_jobs WHERE id=$1',
            [falPersistFail.id],
          )
        ).rows[0],
      ).toEqual({
        settled_micros: '125000',
        upstream_cost_micros: '82000',
        billing_poll_pending: false,
      });

      // Customer ledger & billing.settled events strip private internal fallback/supplier fields
      const ledgerRes = await app.inject({
        url: '/v1/ledger',
        headers: { authorization: `Bearer ${userKey.token}` },
      });
      expect(ledgerRes.statusCode).toBe(200);
      expect(ledgerRes.body).not.toContain('upstreamCostMicros');
      expect(ledgerRes.body).not.toContain('supplierReconciliationPending');
      expect(ledgerRes.body).not.toContain('deferredBillingFallback');

      const settledEvents = (
        await engine.pool.query(
          "SELECT data FROM mr_events WHERE workspace_id=$1 AND type='billing.settled'",
          [ws],
        )
      ).rows;
      expect(settledEvents).toHaveLength(5);
      expect(JSON.stringify(settledEvents)).not.toContain('upstreamCostMicros');
      expect(JSON.stringify(settledEvents)).not.toContain('supplierReconciliationPending');
      expect(JSON.stringify(settledEvents)).not.toContain('deferredBillingFallback');
    } finally {
      try {
        await app?.close();
      } finally {
        try {
          await engine.close();
        } finally {
          await isolated.close();
        }
      }
    }
  });

  it('settles HappyWan Prime video-edit at exact DashScope usage (not 90s cap), releases DataInspectionFailed holds at $0, and frees dispatch slots on fal COMPLETED+404', async () => {
    const isolated = await isolatedEngineDatabase(databaseUrl!, 'happywan_fal_fixes');
    const storage = privateStorageFixture();
    const hwRoute = catalog.routes.find(
      (r) => r.id === 'alibaba-model-studio-us-east-1/alibaba-happy-wan-prime',
    )!;
    const falRoute = catalog.routes.find(
      (r) =>
        r.adapter === 'fal' &&
        resolveRouteUpstreamModelId(r, 'text-to-video') === 'minimax/h3-max-turbo/text-to-video',
    )!;

    let hwSubmitCount = 0;
    const alibaba = createAlibabaMediaAdapter({
      env: {
        ALIBABA_US_EAST_1_API_KEY: 'va-fixture-key',
        ALIBABA_US_EAST_1_ENDPOINT: 'https://ws-us-east-1.example.com/api/v1',
      },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') {
          hwSubmitCount += 1;
          return Response.json({ output: { task_id: `hw-live-${hwSubmitCount}` } });
        }
        if (u.endsWith('/hw-live-1')) {
          return Response.json({
            output: {
              task_status: 'SUCCEEDED',
              video_url: 'https://dashscope-result.example.com/edit-4s.mp4',
            },
            usage: {
              duration: 8.2,
              SR: 1080,
              video_count: 1,
              output_video_duration: 4,
              input_video_duration: 4.2,
            },
          });
        }
        return Response.json({
          output: {
            task_status: 'FAILED',
            code: 'DataInspectionFailed',
            message:
              '{"name":"DataInspectionFailed","code":400,"message":"Green net check rejected text (input)"}',
          },
        });
      },
    });
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-fixture-key', FAL_BILLING_KEY: 'fal-billing-key' },
      fetch: async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST') return Response.json({ request_id: 'fal-missing-404' });
        if (u.includes('billing-events')) {
          return Response.json({
            billing_events: [{ request_id: 'fal-missing-404', cost_estimate_nano_usd: 0 }],
            has_more: false,
            next_cursor: null,
          });
        }
        if (u.endsWith('/status')) {
          return Response.json({
            status: 'COMPLETED',
            request_id: 'fal-missing-404',
            response_url: null,
          });
        }
        return Response.json({ detail: 'Request not found' }, { status: 404 });
      },
    });

    const engine = isolated.bind(
      createEngine({
        databaseUrl: isolated.databaseUrl,
        storage,
        pollIntervalMs: 0,
        adapters: [alibaba, fal],
        inputDownloader: async () => {
          // Append a valid fragmented moof box so the MP4 passes container validation while
          // leaving probed duration null (forcing the 90s upper-bound $18.316710 reservation).
          const fixture = privateInputBytesFixture('video/mp4');
          const moof = Buffer.from([0, 0, 0, 8, 0x6d, 0x6f, 0x6f, 0x66]);
          // The shared clip says 16x16, and Alibaba takes at least 240 pixels a side.
          for (const offset of [
            fixture.bytes.indexOf('tkhd') + 80,
            fixture.bytes.indexOf('tkhd') + 84,
            fixture.bytes.indexOf('avc1', fixture.bytes.indexOf('stsd')) + 28,
            fixture.bytes.indexOf('avc1', fixture.bytes.indexOf('stsd')) + 30,
          ])
            fixture.bytes.writeUInt16BE(512, offset);
          return { bytes: Buffer.concat([fixture.bytes, moof]), mediaType: fixture.mediaType };
        },
        delivery: {
          maxAttempts: 1,
          download: async () => privateInputBytesFixture('video/mp4').bytes,
        },
      }),
    );

    try {
      await engine.initialize();
      const ws = 'ws_hw_fal_audit';
      const initialBalance = 50_000_000;
      await engine.ensureWorkspace(ws, initialBalance);

      // 1. HappyWan Prime 1080p video-edit reserves the 90s cap ($18.316710) when input duration is
      // unprobed, but settles at exact DashScope usage: 4*254_399 + 4.2*152_639 = 1_658_680 ($1.658680).
      const hwEditJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'hw-prime-edit-exact-usage',
        input: {
          modelId: hwRoute.modelId,
          routeId: hwRoute.id,
          operation: 'video-edit',
          input: {
            prompt: 'Restyle Video 1.',
            sourceVideo: { url: 'https://assets.example/source.mp4' },
            resolution: '1080p',
          },
        },
      });
      await workUntilJob(
        engine,
        ws,
        hwEditJob.id,
        (j) => j.status === 'succeeded' && j.deliveryStatus === 'available',
      );
      const settledHw = await engine.getJob(ws, hwEditJob.id);
      expect(settledHw).toMatchObject({
        status: 'succeeded',
        deliveryStatus: 'available',
        reservedMicros: 18_316_710,
        settledMicros: 1_658_680,
      });
      expect(
        (
          await engine.pool.query(
            'SELECT settled_micros::text, upstream_cost_micros::text FROM mr_jobs WHERE id=$1',
            [hwEditJob.id],
          )
        ).rows[0],
      ).toEqual({
        settled_micros: '1658680',
        upstream_cost_micros: '1658680',
      });

      // 2. HappyWan DataInspectionFailed settles at $0 with provider_policy_rejected and releases 100% hold.
      const hwModJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'hw-prime-policy-fail',
        input: {
          modelId: hwRoute.modelId,
          routeId: hwRoute.id,
          operation: 'video-edit',
          input: {
            prompt: 'Blocked text prompt.',
            sourceVideo: { url: 'https://assets.example/source.mp4' },
            resolution: '1080p',
          },
        },
      });
      await workUntilJob(engine, ws, hwModJob.id, (j) => j.status === 'failed');
      const failedHw = await engine.getJob(ws, hwModJob.id);
      expect(failedHw).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: { code: 'provider_policy_rejected' },
      });

      // 3. fal COMPLETED + response_url: null + 404 transitions to failed (not stuck running),
      // releases mr_dispatch_slots, and settles $0 from billing-events.
      const falJob = await engine.submit({
        workspaceId: ws,
        idempotencyKey: 'fal-completed-404-slot-release',
        input: {
          modelId: falRoute.modelId,
          routeId: falRoute.id,
          operation: 'text-to-video',
          input: { prompt: 'Test clip.', resolution: '480p', duration: 5 },
        },
      });
      await workUntilJob(engine, ws, falJob.id, (j) => j.status === 'failed');
      const failedFal = await engine.getJob(ws, falJob.id);
      expect(failedFal).toMatchObject({
        status: 'failed',
        settledMicros: 0,
        structuredError: { code: 'provider_failed' },
      });
      const occupiedSlots = (
        await engine.pool.query(
          "SELECT count(*)::int AS c FROM mr_dispatch_slots WHERE job_id=$1 AND state='occupied'",
          [falJob.id],
        )
      ).rows[0]?.c;
      expect(occupiedSlots).toBe(0);

      // Final workspace balance reflects ONLY the exact $1.658680 HappyWan edit charge!
      const balance = (
        await engine.pool.query(
          'SELECT available_micros::text, reserved_micros::text FROM mr_workspaces WHERE id=$1',
          [ws],
        )
      ).rows[0];
      expect(balance).toEqual({
        available_micros: String(initialBalance - 1_658_680),
        reserved_micros: '0',
      });
    } finally {
      try {
        await engine.close();
      } finally {
        await isolated.close();
      }
    }
  });
});
