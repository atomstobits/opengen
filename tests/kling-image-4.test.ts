import { describe, expect, it } from 'vitest';
import {
  boundedManagedRouteQuote,
  catalog,
  getSeriesDetail,
  listRoutePricing,
  planGeneration,
  validateCatalog,
  validateCatalogPricing,
  validateManagedBillingCoverage,
} from '@media-router/catalog';
import type { GenerateInput } from '@media-router/contracts';
import {
  GenerationValidationError,
  getGenerationDefinition,
  parseGenerationRequest,
} from '@media-router/contracts/generation';
import {
  createFalAdapter,
  createKlingAdapter,
  listedPriceFallbackQuote,
  type AdapterContext,
} from '@media-router/engine';

const OFFICIAL_ROUTE_ID = 'kling-ap-southeast-1/kling-kling-image-4.0';
const FAL_ROUTE_ID = 'fal-undisclosed/kling-kling-image-4.0';
const REF_IMAGE_URL = 'https://assets.example.invalid/ref-dog.png';

function adapterContext(routeId: string, input: GenerateInput): AdapterContext {
  const route = catalog.routes.find((item) => item.id === routeId)!;
  const deployment = catalog.deployments.find((item) => item.id === route.deploymentId)!;
  const model = catalog.models.find((item) => item.id === route.modelId)!;
  return {
    jobId: 'job-kling-image-4-test',
    workspaceId: 'ws-test',
    model,
    route,
    deployment,
    input,
  };
}

function makeFetchMock(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return handler(url, init);
  }) as typeof fetch;
}

describe('Kling Image 4.0 onboarding across official Kling AI Singapore and fal', () => {
  it('registers model, series, routes, single-source pricing, and passes all catalog/managed-billing validators', () => {
    expect(validateCatalog(catalog)).toEqual([]);
    expect(validateCatalogPricing(catalog)).toEqual([]);
    expect(validateManagedBillingCoverage(catalog)).toEqual([]);

    const model = catalog.models.find((item) => item.id === 'kling/kling-image-4.0');
    expect(model).toMatchObject({
      id: 'kling/kling-image-4.0',
      name: 'Kling Image 4.0',
      creator: 'Kling AI',
      authorProviderIds: ['kling'],
      modality: 'image',
      openness: 'closed',
    });

    const series = getSeriesDetail('kling/kling-image-4');
    expect(series?.models.map((m) => m.id)).toEqual(['kling/kling-image-4.0']);
    expect(series?.routes.map((r) => r.id)).toEqual([
      OFFICIAL_ROUTE_ID,
      FAL_ROUTE_ID,
      'atlascloud-undisclosed/kling-kling-image-4.0',
    ]);

    const official = catalog.routes.find((r) => r.id === OFFICIAL_ROUTE_ID)!;
    const fal = catalog.routes.find((r) => r.id === FAL_ROUTE_ID)!;
    expect(official).toMatchObject({
      adapter: 'kling',
      deploymentId: 'kling-ap-southeast-1',
      status: 'live-verified',
      liveVerification: {
        checkedAt: '2026-12-10',
        operation: 'text-to-image',
        resolution: '2K',
      },
      operations: ['text-to-image', 'image-edit'],
      resolutions: ['2K', '4K', '8K'],
    });
    expect(fal).toMatchObject({
      adapter: 'fal',
      deploymentId: 'fal-undisclosed',
      status: 'live-verified',
      liveVerification: {
        checkedAt: '2026-12-10',
        operation: 'text-to-image',
        resolution: '2K',
      },
      operations: ['text-to-image', 'image-edit'],
      resolutions: ['2K', '4K', '8K'],
    });

    const pricing = listRoutePricing({ modelId: 'kling/kling-image-4.0' }, catalog);
    expect(pricing).toHaveLength(3);
    for (const row of pricing.filter((entry) => entry.providerId !== 'atlascloud')) {
      expect(row.rates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operation: 'text-to-image',
            resolution: '2K',
            unit: 'image',
            usdMicros: 63_000,
          }),
          expect.objectContaining({
            operation: 'text-to-image',
            resolution: '4K',
            unit: 'image',
            usdMicros: 94_000,
          }),
          expect.objectContaining({
            operation: 'text-to-image',
            resolution: '8K',
            unit: 'image',
            usdMicros: 157_000,
          }),
        ]),
      );
    }
  });

  it('enforces canonical schemas, mixed-language prompt limits, and exact managed quotes for text-to-image and image-edit', () => {
    const t2iDef = getGenerationDefinition('kling/kling-image-4.0', 'text-to-image')!;
    const editDef = getGenerationDefinition('kling/kling-image-4.0', 'image-edit')!;
    expect(t2iDef.capabilities.resolutions).toEqual(['2K', '4K', '8K']);
    expect(t2iDef.capabilities.countMaximum).toBe(9);
    expect(t2iDef.commonArguments).not.toContain('outputFormat');
    expect(t2iDef.commonArguments).not.toContain('size');
    expect(editDef.capabilities.references.maximum.image).toBe(10);

    // Valid <=7 ref prompt and rejected >10,000 English prompt with 8 refs.
    const eightRefs = Array.from({ length: 8 }, (_, idx) => ({
      type: 'image' as const,
      asset: { url: `https://assets.example.invalid/ref-${idx + 1}.png` },
    }));
    const valid8Ref = parseGenerationRequest({
      modelId: 'kling/kling-image-4.0',
      operation: 'image-edit',
      input: { prompt: 'a'.repeat(10_000), references: eightRefs, resolution: '2K', count: 1 },
    });
    expect(valid8Ref.modelId).toBe('kling/kling-image-4.0');
    expect(valid8Ref.input.resolution).toBe('2K');

    expect(() =>
      parseGenerationRequest({
        modelId: 'kling/kling-image-4.0',
        operation: 'image-edit',
        input: { prompt: 'a'.repeat(10_001), references: eightRefs, resolution: '2K', count: 1 },
      }),
    ).toThrow(GenerationValidationError);

    expect(() =>
      parseGenerationRequest({
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        input: { prompt: '图'.repeat(21_001), resolution: '2K' },
      }),
    ).toThrow(GenerationValidationError);

    // The limit in the message is the one for this mix of characters, never above what was sent.
    for (const [prompt, references, limit, received] of [
      ['a'.repeat(10_001), eightRefs, 10_000, 10_001],
      ['图'.repeat(4_201), eightRefs, 4_200, 4_201],
      ['🎬'.repeat(26_000), eightRefs.slice(0, 1), 21_000, 26_000],
      ['a'.repeat(25_000) + '图'.repeat(15_000), eightRefs.slice(0, 1), 32_941, 40_000],
    ] as const) {
      let issue: unknown;
      try {
        parseGenerationRequest({
          modelId: 'kling/kling-image-4.0',
          operation: 'image-edit',
          input: { prompt, references: [...references], resolution: '2K' },
        });
      } catch (error) {
        issue = (error as GenerationValidationError).issues[0];
      }
      expect(issue).toMatchObject({ field: 'input.prompt', limit, received });
    }

    // Managed quotes across text-to-image and multi-reference image-edit (2K/4K/8K)
    const officialRoute = catalog.routes.find((r) => r.id === OFFICIAL_ROUTE_ID)!;
    const falRoute = catalog.routes.find((r) => r.id === FAL_ROUTE_ID)!;

    for (const route of [officialRoute, falRoute]) {
      // 4 outputs at 2K + 3 references = 3 * $0.003 + 4 * $0.063 = $0.261 (261,000 micros)
      const editInput: GenerateInput = {
        modelId: 'kling/kling-image-4.0',
        operation: 'image-edit',
        billing: 'managed',
        input: {
          prompt: 'Compose a cohesive campaign shot referencing @Image1 @Image2 @Image3',
          resolution: '2K',
          count: 4,
          references: [
            { type: 'image', asset: { url: `${REF_IMAGE_URL}?1` } },
            { type: 'image', asset: { url: `${REF_IMAGE_URL}?2` } },
            { type: 'image', asset: { url: `${REF_IMAGE_URL}?3` } },
          ],
        },
      };
      expect(boundedManagedRouteQuote(route, editInput)?.estimatedCostMicros).toBe(261_000);
      expect(listedPriceFallbackQuote(route, editInput)?.amountMicros).toBe(261_000);

      // 1 output at 8K with 1 reference = $0.003 + $0.157 = $0.160 (160,000 micros)
      const edit8k: GenerateInput = {
        ...editInput,
        input: {
          prompt: '8K hero render from @Image1',
          resolution: '8K',
          count: 1,
          references: [{ type: 'image', asset: { url: REF_IMAGE_URL } }],
        },
      };
      expect(boundedManagedRouteQuote(route, edit8k)?.estimatedCostMicros).toBe(160_000);
    }

    // planGeneration succeeds on both routes with managed billing
    const plan = planGeneration(
      {
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        billing: 'managed',
        input: { prompt: 'Editorial ceramic cup', resolution: '4K', count: 2 },
      },
      {
        sourceCatalog: catalog,
        executableRouteIds: [
          OFFICIAL_ROUTE_ID,
          FAL_ROUTE_ID,
          'atlascloud-undisclosed/kling-kling-image-4.0',
        ],
      },
    );
    expect(plan.candidates.every((c) => c.executable)).toBe(true);
    expect(plan.candidates.find((c) => c.routeId === OFFICIAL_ROUTE_ID)?.estimatedCostMicros).toBe(
      188_000,
    );
    expect(plan.candidates.find((c) => c.routeId === FAL_ROUTE_ID)?.estimatedCostMicros).toBe(
      188_000,
    );
    const pinnedOfficial = planGeneration(
      {
        modelId: 'kling/kling-image-4.0',
        operation: 'text-to-image',
        routeId: OFFICIAL_ROUTE_ID,
        billing: 'managed',
        input: { prompt: 'Editorial ceramic cup', resolution: '4K', count: 2 },
      },
      {
        sourceCatalog: catalog,
        executableRouteIds: [
          OFFICIAL_ROUTE_ID,
          FAL_ROUTE_ID,
          'atlascloud-undisclosed/kling-kling-image-4.0',
        ],
      },
    );
    expect(pinnedOfficial.selectedRouteId).toBe(OFFICIAL_ROUTE_ID);
  });

  it('submits exact POST /image-generation/kling-4.0 payload and polls multi-image outputs + cash/unit billing on official Kling AI adapter', async () => {
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    let pollMode: 'cash' | 'unit' = 'cash';
    const adapter = createKlingAdapter({
      env: { KLING_API_KEY: 'kling-test-key' },
      fetch: makeFetchMock(async (url, init) => {
        const method = init?.method ?? 'GET';
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        requests.push({ url, method, body });
        if (
          method === 'POST' &&
          url === 'https://api-singapore.klingai.com/image-generation/kling-4.0'
        ) {
          return new Response(
            JSON.stringify({
              code: 0,
              message: 'SUCCEED',
              data: { id: 'kling-img-task-1', status: 'submitted' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          method === 'GET' &&
          url === 'https://api-singapore.klingai.com/tasks?task_ids=kling-img-task-1'
        ) {
          return new Response(
            JSON.stringify({
              code: 0,
              message: 'SUCCEED',
              data: [
                {
                  id: 'kling-img-task-1',
                  status: 'succeeded',
                  outputs: [
                    { type: 'image', url: 'https://cdn.klingai.example/out-1.png' },
                    { type: 'image', url: 'https://cdn.klingai.example/out-2.jpg' },
                  ],
                  billing:
                    pollMode === 'cash'
                      ? [
                          {
                            charge_type: 'cash',
                            cash_type: 'balance',
                            amount: '0.191',
                            currency: 'USD',
                          },
                        ]
                      : [{ charge_type: 'unit', package_type: 'image', amount: '48.8' }],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      }),
    });

    const editInput: GenerateInput = {
      modelId: 'kling/kling-image-4.0',
      operation: 'image-edit',
      billing: 'managed',
      input: {
        prompt: 'Using @Image1, render a two-shot architectural poster.',
        references: [{ type: 'image', asset: { url: REF_IMAGE_URL } }],
        resolution: '4K',
        aspectRatio: '3:4',
        count: 2,
        watermark: false,
      },
    };
    const ctx = adapterContext(OFFICIAL_ROUTE_ID, editInput);
    expect(adapter.isConfigured(ctx.route, ctx.deployment)).toBe(true);
    expect(adapter.preflight(ctx)).toBeNull();

    const submitted = await adapter.submit(ctx);
    expect(submitted.upstreamId).toBe('kling-img-task-1');
    expect(requests[0]).toMatchObject({
      url: 'https://api-singapore.klingai.com/image-generation/kling-4.0',
      method: 'POST',
      body: {
        contents: [
          { type: 'prompt', text: 'Using @Image1, render a two-shot architectural poster.' },
          { type: 'refer_image', url: REF_IMAGE_URL, id: 'Image1' },
        ],
        settings: {
          result_type: 'single',
          n: 2,
          resolution: '4k',
          aspect_ratio: '3:4',
        },
        options: {
          external_task_id: 'job-kling-image-4-test',
          watermark_info: { enabled: false },
        },
      },
    });

    const polledCash = await adapter.poll({ ...ctx, upstreamId: 'kling-img-task-1' });
    expect(polledCash).toMatchObject({
      status: 'succeeded',
      billedCostMicros: 191_000,
      outputs: [
        { url: 'https://cdn.klingai.example/out-1.png', mediaType: 'image/png' },
        { url: 'https://cdn.klingai.example/out-2.jpg', mediaType: 'image/jpeg' },
      ],
    });

    // Resource-pack unit billing returns billedCostMicros: null so Engine settles via listed-price fallback
    pollMode = 'unit';
    const polledUnit = await adapter.poll({ ...ctx, upstreamId: 'kling-img-task-1' });
    expect(polledUnit.status).toBe('succeeded');
    expect(polledUnit.billedCostMicros).toBeNull();

    // Unsupported fields rejected in preflight
    expect(
      adapter.preflight(
        adapterContext(OFFICIAL_ROUTE_ID, {
          ...editInput,
          input: { ...editInput.input, outputFormat: 'png' },
        }),
      ),
    ).not.toBeNull();
  });

  it('translates fal Kling Image 4.0 text-to-image and image-to-image payloads and rejects unsupported watermark', async () => {
    const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fal = createFalAdapter({
      env: { FAL_KEY: 'fal-test-key' },
      fetch: makeFetchMock(async (url, init) => {
        posted.push({
          url,
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        return new Response(JSON.stringify({ request_id: 'fal-kling-img-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    });

    const t2iCtx = adapterContext(FAL_ROUTE_ID, {
      modelId: 'kling/kling-image-4.0',
      operation: 'text-to-image',
      billing: 'managed',
      input: {
        prompt: 'Sunlit Kyoto ceramic studio',
        resolution: '8K',
        aspectRatio: '16:9',
        count: 3,
      },
    });
    expect(fal.isConfigured(t2iCtx.route, t2iCtx.deployment)).toBe(true);
    expect(fal.preflight(t2iCtx)).toBeNull();
    await fal.submit(t2iCtx);
    expect(posted[0]).toMatchObject({
      url: 'https://queue.fal.run/kling/v4/text-to-image',
      body: {
        prompt: 'Sunlit Kyoto ceramic studio',
        result_type: 'single',
        num_images: 3,
        resolution: '8K',
        aspect_ratio: '16:9',
        sync_mode: false,
      },
    });

    const editCtx = adapterContext(FAL_ROUTE_ID, {
      modelId: 'kling/kling-image-4.0',
      operation: 'image-edit',
      billing: 'managed',
      input: {
        prompt: 'Turn @Image1 into a studio product render.',
        references: [{ type: 'image', asset: { url: REF_IMAGE_URL } }],
        resolution: '2K',
        aspectRatio: 'auto',
        count: 1,
      },
    });
    expect(fal.preflight(editCtx)).toBeNull();
    await fal.submit(editCtx);
    expect(posted[1]).toMatchObject({
      url: 'https://queue.fal.run/kling/v4/image-to-image',
      body: {
        prompt: 'Turn @Image1 into a studio product render.',
        result_type: 'single',
        num_images: 1,
        resolution: '2K',
        aspect_ratio: 'auto',
        image_urls: [REF_IMAGE_URL],
        sync_mode: false,
      },
    });

    // Watermark is unsupported on fal Kling Image 4.0 and must fail preflight cleanly
    expect(
      fal.preflight(
        adapterContext(FAL_ROUTE_ID, {
          ...t2iCtx.input,
          input: { ...t2iCtx.input.input, watermark: true },
        }),
      ),
    ).not.toBeNull();
  });
});
