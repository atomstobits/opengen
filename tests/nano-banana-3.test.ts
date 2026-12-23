import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  boundedTokenEstimate,
  catalog,
  getCollectionDetail,
  getModel,
  getModelRoutes,
  getRoute,
  getSeries,
  listRoutePricing,
  planGeneration,
  validateCatalog,
} from '@media-router/catalog';
import {
  GenerationValidationError,
  getGenerationDefinition,
  getGenerationSchema,
  parseGenerationRequest,
  validateRouteInput,
} from '@media-router/contracts/generation';
import {
  createFalAdapter,
  createGoogleImageAdapter,
  createPikaAdapter,
  createReplicateAdapter,
} from '@media-router/engine';
import { observedGoogleImageCostMicros } from '../packages/engine/src/google-usage';
import type { GenerateInput, Operation } from '@media-router/contracts';
import {
  computeControlRouteCompatibility,
  getAssetOperationShortcuts,
  getPlaygroundFields,
} from '../apps/web/app/playground-fields';

const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const jpegBytes = Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]);
/** Our kind of mask: one see-through pixel, which may change, and one solid pixel. */
const maskBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGPg5ORk4OTk/A8AAhYBNhaS/9sAAAAASUVORK5CYII=',
  'base64',
);
/** The gray values of a mask that we made: 255 may change and 0 stays. */
const grayValues = (base64: string) => {
  const bytes = Buffer.from(base64, 'base64');
  expect([bytes[24], bytes[25]]).toEqual([8, 0]);
  return [...inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)))].slice(1);
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function adapterContext(
  routeId: string,
  operation: Operation,
  input: GenerateInput['input'],
  billing: 'managed' | 'byok' = 'managed',
) {
  const route = getRoute(routeId)!;
  const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
  const parsed = parseGenerationRequest({
    modelId: 'google/nano-banana-3',
    operation,
    billing,
    input,
  });
  return {
    jobId: 'job-nb3-test',
    route,
    deployment,
    input: parsed,
  };
}

describe('Google Nano Banana 3 onboarding (catalog, contracts, pricing, adapters, playground)', () => {
  it('registers google/nano-banana-3, its series, collections, and 4 unified routes cleanly', () => {
    expect(validateCatalog()).toEqual([]);

    const model = getModel('google/nano-banana-3');
    expect(model).toBeDefined();
    expect(model?.name).toBe('Nano Banana 3');
    expect(model?.creator).toBe('Google');
    expect(model?.familyId).toBe('nano-banana');
    expect(model?.aliases).toContain('gemini-nano-banana-3');
    expect(getModel('gemini-nano-banana-3')?.id).toBe('google/nano-banana-3');

    const series = getSeries('google/nano-banana-3');
    expect(series?.modelIds).toEqual(['google/nano-banana-3']);

    const editing = getCollectionDetail('image-editing', catalog)!;
    expect(editing.models.map((m) => m.id)).toContain('google/nano-banana-3');
    const utilities = getCollectionDetail('image-utilities', catalog)!;
    expect(utilities.models.map((m) => m.id)).toContain('google/nano-banana-3');

    const routes = getModelRoutes('google/nano-banana-3');
    expect(routes.map((r) => r.id)).toEqual([
      'google-undisclosed/google-nano-banana-3',
      'fal-undisclosed/google-nano-banana-3',
      'pika-undisclosed/google-nano-banana-3',
      'replicate-undisclosed/google-nano-banana-3',
      'atlascloud-undisclosed/google-nano-banana-3',
    ]);
    for (const r of routes.filter((entry) => entry.adapter !== 'atlascloud')) {
      expect(r.status).toBe('live-verified');
      expect(r.liveVerification).toEqual({
        checkedAt: '2026-12-09',
        operation: 'text-to-image',
        resolution: '1K',
      });
    }
    expect(routes.find((r) => r.adapter === 'atlascloud')?.status).toBe('documented');

    const googleRoute = getRoute('google-undisclosed/google-nano-banana-3')!;
    expect(googleRoute.operations).toEqual(['text-to-image', 'image-edit', 'image-upscale']);
    expect(googleRoute.resolutions).toEqual(['1K', '2K', '4K', '8K']);
    expect(googleRoute.operationCapabilities?.['image-upscale']?.resolutions).toEqual([
      '2K',
      '4K',
      '8K',
    ]);

    const falRoute = getRoute('fal-undisclosed/google-nano-banana-3')!;
    expect(falRoute.operations).toEqual(['text-to-image', 'image-edit', 'image-upscale']);
    expect(falRoute.upstreamEndpoints).toEqual({
      'text-to-image': 'google/nano-banana-3',
      'image-edit': 'google/nano-banana-3/edit',
      'image-upscale': 'google/nano-banana-3/upsample',
    });
    expect(falRoute.operationCapabilities?.['image-upscale']?.resolutions).toEqual([
      '2K',
      '4K',
      '8K',
    ]);
    expect(getRoute('fal-undisclosed/google/nano-banana-3/upsample')?.id).toBe(
      'fal-undisclosed/google-nano-banana-3',
    );

    const pikaRoute = getRoute('pika-undisclosed/google-nano-banana-3')!;
    expect(pikaRoute.operations).toEqual(['text-to-image', 'image-edit']);
    expect(pikaRoute.upstreamEndpoints).toEqual({
      'text-to-image': 'google/gemini-nano-banana-3/text-to-image',
      'image-edit': 'google/gemini-nano-banana-3/image-to-image',
    });

    const replicateRoute = getRoute('replicate-undisclosed/google-nano-banana-3')!;
    expect(replicateRoute.operations).toEqual(['text-to-image', 'image-edit']);
    expect(replicateRoute.resolutions).toEqual(['1K', '2K', '4K', '8K']);
    expect(replicateRoute.adapter).toBe('replicate');
  });

  it('enforces canonical schemas for text-to-image, image-edit, and 2K-8K image-upscale', () => {
    const t2iDef = getGenerationDefinition('google/nano-banana-3', 'text-to-image')!;
    expect(t2iDef.capabilities.resolutions).toEqual(['1K', '2K', '4K', '8K']);
    expect(t2iDef.commonArguments).not.toContain('mask');
    expect(t2iDef.commonArguments).not.toContain('size');
    expect(t2iDef.modelSpecificArguments).toEqual([
      'background',
      'thinkingLevel',
      'systemPrompt',
      'grounding',
    ]);

    const editDef = getGenerationDefinition('google/nano-banana-3', 'image-edit')!;
    expect(editDef.commonArguments).toContain('mask');
    expect(editDef.capabilities.references.types).toEqual(['image', 'video', 'document']);

    const upscaleDef = getGenerationDefinition('google/nano-banana-3', 'image-upscale')!;
    expect(upscaleDef.promptRequired).toBe(false);
    expect(upscaleDef.defaults).toEqual({ resolution: '2K' });
    expect(upscaleDef.capabilities.resolutions).toEqual(['2K', '4K', '8K']);
    expect(upscaleDef.capabilities.aspectRatios).toEqual([]);
    expect(upscaleDef.capabilities.references).toEqual({
      types: ['image'],
      maximum: { image: 1 },
      totalMaximum: 1,
    });
    expect(upscaleDef.commonArguments).toEqual(['references', 'resolution', 'outputFormat']);
    expect(upscaleDef.modelSpecificArguments).toEqual([]);

    const upscaleSchema = getGenerationSchema('google/nano-banana-3', 'image-upscale')!;
    expect(upscaleSchema.required).toEqual(['references']);

    // Transparent background requires PNG (rejects both JPEG and WebP)
    for (const fmt of ['jpeg', 'webp'] as const) {
      expect(() =>
        parseGenerationRequest({
          modelId: 'google/nano-banana-3',
          operation: 'text-to-image',
          input: { prompt: 'Compass icon.', background: 'transparent', outputFormat: fmt },
        }),
      ).toThrow(GenerationValidationError);
    }

    // Upscale accepts default 2K, 4K, 8K without prompt and rejects 1K or prompt
    const parsedUpscale = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'image-upscale',
      input: { references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }] },
    });
    expect(parsedUpscale.input.resolution).toBe('2K');

    expect(() =>
      parseGenerationRequest({
        modelId: 'google/nano-banana-3',
        operation: 'image-upscale',
        input: {
          references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
          resolution: '1K',
        },
      }),
    ).toThrow(GenerationValidationError);
    expect(() =>
      parseGenerationRequest({
        modelId: 'google/nano-banana-3',
        operation: 'image-upscale',
        input: {
          references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
          prompt: 'not allowed',
        },
      }),
    ).toThrow(GenerationValidationError);
  });

  it('validates route-specific constraints across Google, fal, Pika, and Replicate', () => {
    const googleRoute = getRoute('google-undisclosed/google-nano-banana-3')!;
    const falRoute = getRoute('fal-undisclosed/google-nano-banana-3')!;
    const pikaRoute = getRoute('pika-undisclosed/google-nano-banana-3')!;
    const replicateRoute = getRoute('replicate-undisclosed/google-nano-banana-3')!;

    // Replicate rejects medium thinking, opaque background, 1:4 ratio, and webp
    const repMed = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'text-to-image',
      input: {
        prompt: 'Test.',
        thinkingLevel: 'medium',
        background: 'opaque',
        aspectRatio: '1:4',
        outputFormat: 'webp',
      },
    });
    const repIssues = validateRouteInput(repMed, replicateRoute);
    expect(repIssues.map((i) => i.field)).toEqual(
      expect.arrayContaining([
        'input.thinkingLevel',
        'input.background',
        'input.aspectRatio',
        'input.outputFormat',
      ]),
    );

    // Pika rejects mask, seed, systemPrompt, grounding, webp
    const pikaReq = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'image-edit',
      input: {
        prompt: 'Edit.',
        references: [{ type: 'image', asset: { url: 'https://example.com/a.png' } }],
        mask: { url: 'https://example.com/m.png' },
        seed: 7,
        systemPrompt: 'Crisp lighting',
        grounding: false,
        outputFormat: 'webp',
      },
    });
    const pikaIssues = validateRouteInput(pikaReq, pikaRoute);
    expect(pikaIssues.map((i) => i.field)).toEqual(
      expect.arrayContaining([
        'input.mask',
        'input.seed',
        'input.systemPrompt',
        'input.grounding',
        'input.outputFormat',
      ]),
    );

    // Google rejects auto aspectRatio, webp, and 14 refs + mask
    const googleMasked = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'image-edit',
      input: {
        prompt: 'Mask.',
        references: Array.from({ length: 14 }, (_, i) => ({
          type: 'image' as const,
          asset: { url: `https://example.com/${i}.png` },
        })),
        mask: { url: 'https://example.com/m.png' },
        aspectRatio: 'auto',
        outputFormat: 'webp',
      },
    });
    const googleIssues = validateRouteInput(googleMasked, googleRoute);
    expect(googleIssues.map((i) => i.field)).toEqual(
      expect.arrayContaining(['input.outputFormat', 'input.aspectRatio', 'input.references']),
    );

    // fal accepts 14 images + 1 video + 1 PDF + mask, but rejects 2 videos or 2 PDFs
    const falTooManyDocs = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'image-edit',
      input: {
        prompt: 'Use PDFs.',
        references: [
          { type: 'document', asset: { url: 'https://example.com/1.pdf' } },
          { type: 'document', asset: { url: 'https://example.com/2.pdf' } },
        ],
      },
    });
    expect(validateRouteInput(falTooManyDocs, falRoute).map((i) => i.code)).toContain(
      'too_many_references',
    );
  });

  it('computes exact bounded quotes, published pricing projections, and Google usage billing across 1K-8K', () => {
    const googleRoute = getRoute('google-undisclosed/google-nano-banana-3')!;
    const pikaRoute = getRoute('pika-undisclosed/google-nano-banana-3')!;

    // 8K text-to-image bounded reservation on Google and Pika:
    // prompt "Test" = 4 bytes + 64 framing = 68 tokens * 1,500 nano = 102,000 nano
    // medium thinking = 8,192 * 7,500 nano = 61,440,000 nano
    // 8K image = 11,340 * 30,000 nano = 340,200,000 nano
    // Total = 401,742,000 nano -> 401,742 micros
    const req8k = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'text-to-image',
      input: { prompt: 'Test', resolution: '8K', background: 'transparent', outputFormat: 'png' },
    });
    const google8k = boundedTokenEstimate(googleRoute, req8k)!;
    const pika8k = boundedTokenEstimate(pikaRoute, req8k)!;
    expect(google8k.reservationMicros).toBe(401_742);
    expect(pika8k.reservationMicros).toBe(401_742);
    expect(google8k.estimatedCostMicros).toBeLessThan(google8k.reservationMicros!);
    expect(pika8k.estimatedCostMicros).toBe(google8k.estimatedCostMicros);

    // 1K minimal thinking: reserve 49,062 micros; normal-case estimate uses typical ~256 thinking tokens (~$0.0355)
    const req1kMin = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'text-to-image',
      input: { prompt: 'Test', resolution: '1K', thinkingLevel: 'minimal' },
    });
    const google1kMin = boundedTokenEstimate(googleRoute, req1kMin)!;
    expect(google1kMin.reservationMicros).toBe(49_062);
    expect(google1kMin.estimatedCostMicros).toBeLessThan(40_000);

    // Upscale and image-edit produce conservative internal holds alongside normal-case estimates
    const upscaleReq = parseGenerationRequest({
      modelId: 'google/nano-banana-3',
      operation: 'image-upscale',
      input: {
        references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
        resolution: '4K',
      },
    });
    // 4K upscale reserve: (64 framing + 3,000 image input) * 1,500n + 2,048 * 7,500n + 3,780 * 30,000n = 133,356 micros
    const upscaleQuote = boundedTokenEstimate(googleRoute, upscaleReq)!;
    expect(upscaleQuote.reservationMicros).toBe(133_356);
    expect(upscaleQuote.estimatedCostMicros).toBeLessThan(upscaleQuote.reservationMicros!);

    // Observed Google Interactions usage math at 8K:
    // 250 input ($1.50/1M = 375,000n) + 1,000 thought ($7.50/1M = 7,500,000n) + 11,340 image ($30/1M = 340,200,000n)
    // = 348,075,000n -> 348,075 micros
    const observed = observedGoogleImageCostMicros(
      {
        usage: {
          total_input_tokens: 250,
          total_output_tokens: 11_340,
          total_thought_tokens: 1_000,
          total_tokens: 12_590,
          output_tokens_by_modality: [{ modality: 'image', tokens: 11_340 }],
        },
      },
      'gemini-nano-banana-3',
    );
    expect(observed).toBe(348_075);

    // Pricing API projection for image-upscale exposes ONLY 2K, 4K, 8K on Google, fal, and Atlas Cloud
    const upscalePricing = listRoutePricing({
      modelId: 'google/nano-banana-3',
      operation: 'image-upscale',
    });
    expect(upscalePricing.map((p) => p.routeId)).toEqual([
      'google-undisclosed/google-nano-banana-3',
      'fal-undisclosed/google-nano-banana-3',
      'atlascloud-undisclosed/google-nano-banana-3',
    ]);
    for (const entry of upscalePricing) {
      expect(entry.resolutions).toEqual(['2K', '4K', '8K']);
      expect(entry.publishedPricing?.outputRates?.map((r) => r.resolution)).toEqual([
        '2K',
        '4K',
        '8K',
      ]);
    }

    // planGeneration picks Google or Pika with bounded quote when executable
    const plan = planGeneration(
      {
        modelId: 'google/nano-banana-3',
        operation: 'text-to-image',
        input: { prompt: 'Test', resolution: '4K', thinkingLevel: 'minimal' },
      },
      { executableRouteIds: ['google-undisclosed/google-nano-banana-3'] },
    );
    expect(plan.selectedRouteId).toBe('google-undisclosed/google-nano-banana-3');
    // Internal conservative reservation: 68 * 1,500 + 2,048 * 7,500 + 3,780 * 30,000 = 128,862 micros
    expect(plan.reservationMicros).toBe(128_862);
    expect(plan.candidateReservationMicros?.['google-undisclosed/google-nano-banana-3']).toBe(
      128_862,
    );
    expect(plan.candidateReservationMicros?.['pika-undisclosed/google-nano-banana-3']).toBe(
      128_862,
    );
    const google4kEst = plan.candidates.find(
      (c) => c.routeId === 'google-undisclosed/google-nano-banana-3',
    )?.estimatedCostMicros;
    const pika4kEst = plan.candidates.find(
      (c) => c.routeId === 'pika-undisclosed/google-nano-banana-3',
    )?.estimatedCostMicros;
    expect(google4kEst).toBeGreaterThan(113_400);
    expect(google4kEst).toBeLessThan(128_862);
    expect(pika4kEst).toBe(google4kEst);
  });

  it('executes Google Nano Banana 3 text-to-image (8K transparent), masked image-edit, and 4K image-upscale', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createGoogleImageAdapter({
      env: { GEMINI_API_KEY: 'test-gemini-key' },
      readAsset: async (url) => ({
        bytes: url.endsWith('.jpg') ? jpegBytes : url.endsWith('/mask.png') ? maskBytes : pngBytes,
        mediaType: url.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
      }),
      storeOutput: async ({ mediaType }) => ({
        url: 'https://storage.example/out.png',
        storageKey: 'out.png',
        sha256: 'a'.repeat(64),
        byteLength: pngBytes.length,
        mediaType,
      }),
      fetch: async (input, init) => {
        const url = String(input);
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url, body });
        if (init?.method === 'POST') return jsonResponse({ id: 'inter_nb3_1' });
        return jsonResponse({
          id: 'inter_nb3_1',
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [
                { type: 'image', mime_type: 'image/png', data: pngBytes.toString('base64') },
              ],
            },
          ],
          usage: {
            total_input_tokens: 100,
            total_output_tokens: 11_340,
            total_thought_tokens: 200,
            total_tokens: 11_640,
            output_tokens_by_modality: [{ modality: 'image', tokens: 11_340 }],
          },
        });
      },
    });

    const route = getRoute('google-undisclosed/google-nano-banana-3')!;
    const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
    expect(adapter.isConfigured(route, deployment)).toBe(true);
    expect(adapter.supportedOperations).toContain('image-upscale');

    // 1. 8K transparent text-to-image
    const t2iCtx = adapterContext('google-undisclosed/google-nano-banana-3', 'text-to-image', {
      prompt: 'Brass compass icon',
      resolution: '8K',
      aspectRatio: '1:1',
      background: 'transparent',
      outputFormat: 'png',
      thinkingLevel: 'minimal',
    });
    const t2iSub = await adapter.submit(t2iCtx);
    expect(t2iSub.upstreamId).toBe('inter_nb3_1');
    expect(calls[0]?.body).toMatchObject({
      model: 'gemini-nano-banana-3',
      generation_config: { thinking_level: 'minimal' },
      response_format: {
        type: 'image',
        mime_type: 'image/png',
        image_size: '8K',
        aspect_ratio: '1:1',
        background: 'transparent',
      },
    });
    const polled = await adapter.poll({ ...t2iCtx, upstreamId: 'inter_nb3_1' });
    expect(polled.status).toBe('succeeded');
    // 100 * 1,500 + 200 * 7,500 + 11,340 * 30,000 = 150,000 + 1,500,000 + 340,200,000 = 341,850,000 -> 341,850
    expect(polled.billedCostMicros).toBe(341_850);

    // 2. Masked image-edit sends base_image + mask annotations
    const maskCtx = adapterContext('google-undisclosed/google-nano-banana-3', 'image-edit', {
      prompt: 'Replace mug with terracotta ceramic mug',
      references: [{ type: 'image', asset: { url: 'https://example.com/base.png' } }],
      mask: { url: 'https://example.com/mask.png' },
      resolution: '2K',
      outputFormat: 'png',
    });
    await adapter.submit(maskCtx);
    const maskInput = calls[2]?.body?.input as Array<Record<string, unknown>>;
    expect(maskInput).toHaveLength(3);
    expect(maskInput[0]).toMatchObject({
      type: 'image',
      mime_type: 'image/png',
      annotations: [{ type: 'image_metadata', reference_type: 'base_image' }],
    });
    expect(maskInput[1]).toMatchObject({
      type: 'image',
      mime_type: 'image/png',
      annotations: [{ type: 'image_metadata', reference_type: 'mask' }],
    });
    // Google changes what is white.
    expect(grayValues(String(maskInput[1]!.data))).toEqual([255, 0]);
    expect(maskInput[2]).toEqual({ type: 'text', text: 'Replace mug with terracotta ceramic mug' });

    // Non-PNG mask is rejected cleanly
    const badMaskCtx = adapterContext('google-undisclosed/google-nano-banana-3', 'image-edit', {
      prompt: 'Edit',
      references: [{ type: 'image', asset: { url: 'https://example.com/base.png' } }],
      mask: { url: 'https://example.com/mask.jpg' },
      resolution: '2K',
    });
    await expect(adapter.submit(badMaskCtx)).rejects.toThrow(/valid PNG/i);

    // 3. Direct upsampling (image-upscale)
    const upCtx = adapterContext('google-undisclosed/google-nano-banana-3', 'image-upscale', {
      references: [{ type: 'image', asset: { url: 'https://example.com/in.jpg' } }],
      resolution: '4K',
      outputFormat: 'png',
    });
    await adapter.submit(upCtx);
    expect(calls[3]?.body).toEqual({
      model: 'gemini-nano-banana-3',
      input: [{ type: 'image', mime_type: 'image/jpeg', data: jpegBytes.toString('base64') }],
      generation_config: { image_config: { task: 'upscale' } },
      store: true,
      response_format: {
        type: 'image',
        mime_type: 'image/png',
        image_size: '4K',
      },
    });
  });

  it('executes fal Nano Banana 3 text-to-image, edit (mask + video + pdf), and upsample endpoints', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createFalAdapter({
      env: { FAL_KEY: 'test-fal-key' },
      // The mask: one black pixel and one white pixel, which is how fal wants it.
      readAsset: async () => ({
        bytes: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR42mNg+A8AAQIBANEay48AAAAASUVORK5CYII=',
          'base64',
        ),
        mediaType: 'image/png',
      }),
      fetch: async (input, init) => {
        const url = String(input);
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url, body });
        if (init?.method === 'POST') return jsonResponse({ request_id: 'fal_nb3_req' });
        if (url.endsWith('/status')) return jsonResponse({ status: 'COMPLETED' });
        return jsonResponse({
          images: [{ url: 'https://v3.fal.media/files/nb3.png', content_type: 'image/png' }],
        });
      },
    });

    const route = getRoute('fal-undisclosed/google-nano-banana-3')!;
    const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
    expect(adapter.isConfigured(route, deployment)).toBe(true);
    expect(adapter.supportedOperations).toContain('image-upscale');

    // text-to-image
    const t2iCtx = adapterContext('fal-undisclosed/google-nano-banana-3', 'text-to-image', {
      prompt: 'Studio glass vessel',
      resolution: '8K',
      aspectRatio: '1:4',
      background: 'transparent',
      outputFormat: 'png',
      thinkingLevel: 'high',
      count: 2,
    });
    await adapter.submit(t2iCtx);
    expect(calls[0]).toEqual({
      url: 'https://queue.fal.run/google/nano-banana-3',
      body: {
        prompt: 'Studio glass vessel',
        num_images: 2,
        output_format: 'png',
        sync_mode: false,
        resolution: '8K',
        aspect_ratio: '1:4',
        background: 'transparent',
        thinking_level: 'high',
        enable_web_search: false,
        limit_generations: true,
      },
    });

    // image-edit with mask + video + pdf
    const editCtx = adapterContext('fal-undisclosed/google-nano-banana-3', 'image-edit', {
      prompt: 'Composite with video lighting and spec sheet',
      references: [
        { type: 'image', asset: { url: 'https://example.com/base.png' } },
        { type: 'video', asset: { url: 'https://example.com/clip.mp4' } },
        { type: 'document', asset: { url: 'https://example.com/spec.pdf' } },
      ],
      mask: { url: 'https://example.com/mask.png' },
      resolution: '4K',
      background: 'opaque',
      outputFormat: 'webp',
    });
    await adapter.submit(editCtx);
    expect(calls[1]).toEqual({
      url: 'https://queue.fal.run/google/nano-banana-3/edit',
      body: {
        prompt: 'Composite with video lighting and spec sheet',
        num_images: 1,
        output_format: 'webp',
        sync_mode: false,
        image_urls: ['https://example.com/base.png'],
        resolution: '4K',
        aspect_ratio: 'auto',
        background: 'opaque',
        mask_url: 'https://example.com/mask.png',
        thinking_level: 'medium',
        enable_web_search: false,
        video_url: 'https://example.com/clip.mp4',
        pdf_url: 'https://example.com/spec.pdf',
        limit_generations: true,
      },
    });

    // image-upscale
    const upCtx = adapterContext('fal-undisclosed/google-nano-banana-3', 'image-upscale', {
      references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
      resolution: '8K',
      outputFormat: 'png',
    });
    await adapter.submit(upCtx);
    expect(calls[2]).toEqual({
      url: 'https://queue.fal.run/google/nano-banana-3/upsample',
      body: {
        image_urls: ['https://example.com/in.png'],
        resolution: '8K',
        output_format: 'png',
        sync_mode: false,
      },
    });

    const polled = await adapter.poll({ ...upCtx, upstreamId: 'fal_nb3_req' });
    expect(polled.status).toBe('succeeded');
    expect(polled.outputs?.[0]).toEqual({
      url: 'https://v3.fal.media/files/nb3.png',
      mediaType: 'image/png',
      fidelity: 'unverified',
    });
    expect(calls[3]?.url).toBe(
      'https://queue.fal.run/google/nano-banana-3/requests/fal_nb3_req/status',
    );
  });

  it('executes Pika Nano Banana 3 text-to-image and image-edit with settled image billing', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createPikaAdapter({
      env: { PIKA_API_KEY: 'test-pika-key' },
      fetch: async (input, init) => {
        const url = String(input);
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url, body });
        if (init?.method === 'POST') return jsonResponse({ id: 'pika_nb3_1', status: 'queued' });
        return jsonResponse({
          id: 'pika_nb3_1',
          status: 'completed',
          output: {
            media_type: 'image',
            images: [
              {
                url: 'https://cdn.pika.art/v2/media/out.png',
                content_type: 'image/png',
              },
            ],
          },
          billing: {
            state: 'settled',
            charge_micro_usd: 41_250,
          },
        });
      },
    });

    const route = getRoute('pika-undisclosed/google-nano-banana-3')!;
    const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
    expect(adapter.isConfigured(route, deployment)).toBe(true);
    expect(adapter.supportedOperations).toEqual(
      expect.arrayContaining(['text-to-image', 'image-edit']),
    );

    const t2iCtx = adapterContext('pika-undisclosed/google-nano-banana-3', 'text-to-image', {
      prompt: 'Folded red paper crane',
      resolution: '1K',
      aspectRatio: '1:1',
      outputFormat: 'png',
      thinkingLevel: 'minimal',
      background: 'transparent',
    });
    const sub = await adapter.submit(t2iCtx);
    expect(sub.upstreamId).toBe('pika_nb3_1');
    expect(calls[0]).toEqual({
      url: 'https://api.dev.pika.art/v1/media/google/gemini-nano-banana-3/text-to-image',
      body: {
        prompt: 'Folded red paper crane',
        num_images: 1,
        aspect_ratio: '1:1',
        output_format: 'png',
        resolution: '1K',
        thinking_level: 'minimal',
        background: 'transparent',
      },
    });

    const polled = await adapter.poll({ ...t2iCtx, upstreamId: 'pika_nb3_1' });
    expect(polled.status).toBe('succeeded');
    expect(polled.billedCostMicros).toBe(41_250);
    expect(polled.outputs).toEqual([
      {
        url: 'https://cdn.pika.art/v2/media/out.png',
        mediaType: 'image/png',
        fidelity: 'unverified',
      },
    ]);

    const editCtx = adapterContext('pika-undisclosed/google-nano-banana-3', 'image-edit', {
      prompt: 'Turn the crane cobalt blue',
      references: [{ type: 'image', asset: { url: 'https://example.com/crane.png' } }],
      resolution: '2K',
      aspectRatio: 'source',
      outputFormat: 'png',
      background: 'transparent',
    });
    await adapter.submit(editCtx);
    expect(calls[2]).toEqual({
      url: 'https://api.dev.pika.art/v1/media/google/gemini-nano-banana-3/image-to-image',
      body: {
        prompt: 'Turn the crane cobalt blue',
        num_images: 1,
        aspect_ratio: 'auto',
        output_format: 'png',
        resolution: '2K',
        thinking_level: 'medium',
        background: 'transparent',
        image_urls: ['https://example.com/crane.png'],
      },
    });
  });

  it('executes Replicate Nano Banana 3 with single-URI output and strict enum preflight checks', async () => {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const adapter = createReplicateAdapter({
      env: { REPLICATE_API_TOKEN: 'r8_test_token' },
      readAsset: async (url) => ({
        bytes: url.endsWith('.jpg') ? jpegBytes : pngBytes,
        mediaType: url.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
      }),
      storeOutput: async ({ mediaType }) => ({
        url: 'https://storage.example/rep-out',
        storageKey: 'rep-out',
        sha256: 'b'.repeat(64),
        byteLength: pngBytes.length,
        mediaType,
      }),
      fetch: async (input, init) => {
        const url = String(input);
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ url, body });
        if (init?.method === 'POST') return jsonResponse({ id: 'pred_nb3_1' });
        const outUrl = url.includes('pred_nb3_jpg')
          ? 'https://replicate.delivery/pbxt/nb3-out.jpg'
          : 'https://replicate.delivery/pbxt/nb3-out.png';
        return jsonResponse({
          id: 'pred_nb3_1',
          status: 'succeeded',
          output: outUrl, // Single URI string (not array)
          metrics: { predict_time: 4.5 },
        });
      },
    });

    const route = getRoute('replicate-undisclosed/google-nano-banana-3')!;
    const deployment = catalog.deployments.find((d) => d.id === route.deploymentId)!;
    expect(adapter.isConfigured(route, deployment)).toBe(true);

    // Reject medium thinking, opaque background, extreme 1:4 ratio, webp, and non-transparent PNG
    expect(
      adapter.preflight(
        adapterContext('replicate-undisclosed/google-nano-banana-3', 'text-to-image', {
          prompt: 'Test',
          thinkingLevel: 'medium',
        }),
      ),
    ).toMatch(/minimal or high/i);
    expect(
      adapter.preflight(
        adapterContext('replicate-undisclosed/google-nano-banana-3', 'text-to-image', {
          prompt: 'Test',
          background: 'opaque',
        }),
      ),
    ).toMatch(/auto or transparent/i);
    expect(
      adapter.preflight(
        adapterContext('replicate-undisclosed/google-nano-banana-3', 'text-to-image', {
          prompt: 'Test',
          aspectRatio: '1:4',
        }),
      ),
    ).toMatch(/aspect ratio/i);
    expect(
      adapter.preflight(
        adapterContext('replicate-undisclosed/google-nano-banana-3', 'text-to-image', {
          prompt: 'Test',
          outputFormat: 'png',
        }),
      ),
    ).toMatch(/JPEG bytes for non-transparent PNG/i);
    expect(
      validateRouteInput(
        parseGenerationRequest({
          modelId: 'google/nano-banana-3',
          operation: 'text-to-image',
          input: { prompt: 'Test', outputFormat: 'png' },
        }),
        route,
      ).map((i) => i.field),
    ).toContain('input.outputFormat');

    // Omitted outputFormat without transparent background defaults to Replicate's jpg / image/jpeg
    const defaultJpgCtx = adapterContext(
      'replicate-undisclosed/google-nano-banana-3',
      'text-to-image',
      {
        prompt: 'Notebook study',
        resolution: '1K',
        thinkingLevel: 'minimal',
      },
    );
    await adapter.submit(defaultJpgCtx);
    expect(calls[0]).toEqual({
      url: 'https://api.replicate.com/v1/models/google/nano-banana-3/predictions',
      body: {
        input: {
          prompt: 'Notebook study',
          resolution: '1K',
          aspect_ratio: '1:1',
          output_format: 'jpg',
          thinking_level: 'minimal',
          transparent_background: false,
        },
      },
    });
    const polledDefaultJpg = await adapter.poll({ ...defaultJpgCtx, upstreamId: 'pred_nb3_jpg' });
    expect(polledDefaultJpg.status).toBe('succeeded');
    expect(polledDefaultJpg.outputs?.[0]?.mediaType).toBe('image/jpeg');

    // Valid 8K transparent PNG text-to-image
    const t2iCtx = adapterContext('replicate-undisclosed/google-nano-banana-3', 'text-to-image', {
      prompt: 'Crystal prism icon',
      resolution: '8K',
      aspectRatio: '16:9',
      outputFormat: 'png',
      thinkingLevel: 'high',
      background: 'transparent',
    });
    const sub = await adapter.submit(t2iCtx);
    expect(sub.upstreamId).toBe('pred_nb3_1');
    expect(calls[2]).toEqual({
      url: 'https://api.replicate.com/v1/models/google/nano-banana-3/predictions',
      body: {
        input: {
          prompt: 'Crystal prism icon',
          resolution: '8K',
          aspect_ratio: '16:9',
          output_format: 'png',
          thinking_level: 'high',
          transparent_background: true,
        },
      },
    });
    const polledPng = await adapter.poll({ ...t2iCtx, upstreamId: 'pred_nb3_1' });
    expect(polledPng.status).toBe('succeeded');
    expect(polledPng.outputs?.[0]?.mediaType).toBe('image/png');
    expect(polledPng.billedCostMicros).toBeNull();

    // Valid JPEG image-edit with match_input_image
    const editCtx = adapterContext('replicate-undisclosed/google-nano-banana-3', 'image-edit', {
      prompt: 'Make it sunset',
      references: [{ type: 'image', asset: { url: 'https://example.com/in.png' } }],
      resolution: '2K',
      aspectRatio: 'source',
      outputFormat: 'jpeg',
      thinkingLevel: 'minimal',
    });
    await adapter.submit(editCtx);
    expect(calls[4]).toEqual({
      url: 'https://api.replicate.com/v1/models/google/nano-banana-3/predictions',
      body: {
        input: {
          prompt: 'Make it sunset',
          resolution: '2K',
          aspect_ratio: 'match_input_image',
          output_format: 'jpg',
          thinking_level: 'minimal',
          transparent_background: false,
          image_input: ['https://example.com/in.png'],
        },
      },
    });
    const polledJpg = await adapter.poll({ ...editCtx, upstreamId: 'pred_nb3_jpg' });
    expect(polledJpg.status).toBe('succeeded');
    expect(polledJpg.outputs?.[0]?.mediaType).toBe('image/jpeg');
  });

  it('wires Playground fields, pinned route narrowing, shortcuts, and starter presets cleanly', () => {
    const replicateRoute = getRoute('replicate-undisclosed/google-nano-banana-3')!;
    const pinnedFields = getPlaygroundFields(
      'google/nano-banana-3',
      'text-to-image',
      replicateRoute,
      catalog.routes,
    );
    expect(pinnedFields.find((f) => f.name === 'thinkingLevel')?.choices).toEqual([
      'minimal',
      'high',
    ]);
    expect(pinnedFields.find((f) => f.name === 'background')?.choices).toEqual([
      'auto',
      'transparent',
    ]);
    expect(pinnedFields.find((f) => f.name === 'outputFormat')?.choices).toEqual(['png', 'jpeg']);
    expect(pinnedFields.find((f) => f.name === 'aspectRatio')?.choices).not.toContain('1:4');
    expect(pinnedFields.find((f) => f.name === 'count')?.maximum).toBe(1);

    const compat = computeControlRouteCompatibility({
      modelId: 'google/nano-banana-3',
      operation: 'text-to-image',
      routes: catalog.routes,
      args: { thinkingLevel: 'medium', outputFormat: 'png' },
    });
    expect(compat.totalEligible).toBe(5);
    expect(compat.byField.thinkingLevel?.supportedRouteIds).toEqual([
      'google-undisclosed/google-nano-banana-3',
      'fal-undisclosed/google-nano-banana-3',
      'pika-undisclosed/google-nano-banana-3',
      'atlascloud-undisclosed/google-nano-banana-3',
    ]);
    expect(compat.byField.outputFormat?.supportedRouteIds).toEqual([
      'google-undisclosed/google-nano-banana-3',
      'fal-undisclosed/google-nano-banana-3',
      'pika-undisclosed/google-nano-banana-3',
    ]);

    const shortcuts = getAssetOperationShortcuts('google/nano-banana-3', 'text-to-image', [
      'text-to-image',
      'image-edit',
      'image-upscale',
    ]);
    expect(shortcuts.map((s) => s.operation)).toEqual(['image-edit', 'image-upscale']);
  });
});
